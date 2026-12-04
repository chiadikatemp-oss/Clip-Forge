#!/usr/bin/env python3
"""
ClipForge — a 100% free, offline AI clipper.
Long video  ->  scored highlight clips, reframed 9:16, with burned-in captions.

Everything runs locally: faster-whisper (open-source Whisper) for transcription,
ffmpeg for cutting/reframing/burning captions. No API keys, no subscriptions.
First run downloads a free Whisper model (~75 MB for "base") from Hugging Face.

Usage (GUI):        python clipforge.py
Usage (CLI):        python clipforge.py --input video.mp4 --output clips --model base --clips 3
"""
import argparse
import faulthandler
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import wave

# Prevent OpenMP duplicate-library aborts and thread oversubscription in frozen Windows builds
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
os.environ.setdefault("OMP_NUM_THREADS", str(max(1, min(4, os.cpu_count() or 1))))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

APP_NAME = "ClipForge"
_CRASH_LOG = os.path.join(tempfile.gettempdir(), "clipforge_crash.log")
try:
    _crash_fh = open(_CRASH_LOG, "w", encoding="utf-8")
    faulthandler.enable(file=_crash_fh, all_threads=True)
except Exception:
    _crash_fh = None


def _disable_win_quickedit():
    """Prevent accidental clicks in the Windows console from freezing stdout/stderr."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        k32 = ctypes.windll.kernel32
        handle = k32.GetStdHandle(-10)  # STD_INPUT_HANDLE
        mode = ctypes.c_uint32()
        if k32.GetConsoleMode(handle, ctypes.byref(mode)):
            ENABLE_QUICK_EDIT = 0x0040
            ENABLE_EXTENDED_FLAGS = 0x0080
            new_mode = (mode.value & ~ENABLE_QUICK_EDIT) | ENABLE_EXTENDED_FLAGS
            k32.SetConsoleMode(handle, new_mode)
    except Exception:
        pass


def _fmt_mmss(sec):
    sec = max(0, int(sec))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"
HOOK_RE = re.compile(
    r"(number one|number 1|secret|never|nobody|nothing|you won't believe|unbelievable|"
    r"shocking|insane|crazy|wild|million|billion|trillion|record|world's most|"
    r"\$[\d,.]+|\d[\d,.]*(?:\s*(?:thousand|million|billion|k|m)\b| dollars?))", re.I)

# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def get_ffmpeg():
    try:
        import imageio_ffmpeg
        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.exists(p):
            return p
    except Exception:
        pass
    p = shutil.which("ffmpeg")
    if p:
        return p
    raise RuntimeError("ffmpeg not found (install ffmpeg or the imageio-ffmpeg package)")


def probe(path):
    import av
    with av.open(path) as c:
        dur = 0.0
        w = h = 0
        for s in c.streams:
            if s.type == "video":
                w, h = s.codec_context.width, s.codec_context.height
                if s.duration:
                    dur = float(s.duration * s.time_base)
            elif s.type == "audio" and s.duration and not dur:
                dur = float(s.duration * s.time_base)
        if not dur and c.duration:
            dur = float(c.duration / av.time_base)
    return dur, w, h


def read_wav_mono(path):
    import numpy as np
    with wave.open(path, "rb") as wf:
        sr = wf.getframerate()
        data = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
    return np.ascontiguousarray(data.astype(np.float32) / np.float32(32768.0)), sr


def rms_range(data, sr, a, b):
    import numpy as np
    a = max(0, int(a * sr)); b = min(len(data), int(b * sr))
    if b <= a:
        return 0.0
    seg = data[a:b]
    return float(np.sqrt(np.mean(seg * seg)))


def density(data, sr, a, b, thresh=0.02):
    import numpy as np
    a = max(0, int(a * sr)); b = min(len(data), int(b * sr))
    frame = sr // 20
    if b - a < frame:
        return 0.0
    n = ((b - a) // frame) * frame
    seg = data[a:a + n].reshape(-1, frame)
    r = np.sqrt(np.mean(seg * seg, axis=1))
    return float(np.mean(r > thresh))


# --------------------------------------------------------------------------- #
# transcription
# --------------------------------------------------------------------------- #
def transcribe(audio, sr, model_size, logf, use_vad=True, cancel_event=None):
    from faster_whisper import WhisperModel
    cpu_threads = max(1, min(4, os.cpu_count() or 1))
    total_dur = len(audio) / float(sr) if sr else 0.0
    if total_dur <= 0.0:
        return []

    logf(f"[1/4] Loading Whisper model '{model_size}' on CPU "
         f"({cpu_threads} threads; first run downloads it, free)...")
    compute_type = "int8"
    try:
        model = WhisperModel(model_size, device="cpu", compute_type=compute_type,
                             cpu_threads=cpu_threads)
    except Exception as e:
        logf(f"      int8 load failed ({e}), retrying with float32...")
        compute_type = "float32"
        model = WhisperModel(model_size, device="cpu", compute_type=compute_type,
                             cpu_threads=cpu_threads)

    logf(f"[2/4] Transcribing {_fmt_mmss(total_dur)} of audio "
         f"(model='{model_size}', {compute_type}, word timestamps on)...")

    last_tick = [time.monotonic()]
    started = time.monotonic()
    stop_hb = threading.Event()
    phase = ["VAD / initializing"]

    def _heartbeat():
        while not stop_hb.wait(15.0):
            now = time.monotonic()
            if now - last_tick[0] >= 14.0:
                elapsed = int(now - started)
                logf(f"      Still working ({phase[0]}, {_fmt_mmss(elapsed)} elapsed) - "
                     f"CPU transcription can take a few minutes; 'tiny' is fastest.")

    hb = threading.Thread(target=_heartbeat, daemon=True)
    hb.start()

    def _run_once(vad_enabled):
        phase[0] = "running VAD" if vad_enabled else "preparing audio"
        last_tick[0] = time.monotonic()
        if vad_enabled:
            logf("      Running voice-activity detection (VAD)...")
        else:
            logf("      Transcribing without VAD filter...")

        segments, info = model.transcribe(
            audio,
            word_timestamps=True,
            vad_filter=vad_enabled,
            beam_size=1,
            condition_on_previous_text=False,
        )
        lang = getattr(info, "language", "?")
        prob = float(getattr(info, "language_probability", 0.0) or 0.0)
        vad_dur = float(getattr(info, "duration_after_vad", total_dur) or 0.0)
        logf(f"      Language: '{lang}' ({prob * 100:.0f}%) | "
             f"speech audio: {_fmt_mmss(vad_dur)} / {_fmt_mmss(total_dur)}")
        last_tick[0] = time.monotonic()
        phase[0] = "decoding speech"

        segs = []
        last_log = time.monotonic()
        for s in segments:
            if cancel_event is not None and cancel_event.is_set():
                raise InterruptedError("Cancelled by user.")
            words = [(float(w.start), float(w.end), w.word) for w in (s.words or [])]
            end_t = float(s.end)
            segs.append({"start": float(s.start), "end": end_t,
                         "text": s.text.strip(), "words": words})
            now = time.monotonic()
            last_tick[0] = now
            if now - last_log >= 3.0 or len(segs) == 1:
                pct = min(100, int((end_t / total_dur) * 100)) if total_dur > 0 else 0
                logf(f"      Transcribing... {_fmt_mmss(end_t)} / {_fmt_mmss(total_dur)} "
                     f"({pct}%) - {len(segs)} segment(s)")
                last_log = now
        return segs

    try:
        try:
            segs = _run_once(use_vad)
        except InterruptedError:
            raise
        except Exception as e:
            if not use_vad:
                raise
            logf(f"      VAD transcription failed ({e}) - retrying without VAD filter...")
            segs = _run_once(False)
    finally:
        stop_hb.set()

    elapsed = int(time.monotonic() - started)
    logf(f"      Transcription complete: {len(segs)} segment(s) in {_fmt_mmss(elapsed)}.")
    return segs


# --------------------------------------------------------------------------- #
# highlight scoring
# --------------------------------------------------------------------------- #
def score_windows(segs, data, sr, min_len, max_len):
    import numpy as np
    global_rms = float(np.sqrt(np.mean(data * data))) + 1e-9
    cands = []
    n = len(segs)
    for i in range(n):
        for j in range(i, n):
            length = segs[j]["end"] - segs[i]["start"]
            if length > max_len:
                break
            if length < min_len:
                continue
            text = " ".join(segs[k]["text"] for k in range(i, j + 1))
            words = max(1, len(text.split()))
            hooks = len(HOOK_RE.findall(text))
            hooks_n = hooks * 10.0 / words * 4
            energy = min(2.0, rms_range(data, sr, segs[i]["start"], segs[j]["end"]) / global_rms)
            dens = density(data, sr, segs[i]["start"], segs[j]["end"])
            len_bonus = math.exp(-((length - 30.0) / 25.0) ** 2)
            q_bonus = 0.5 * min(3, text.count("?"))
            start_bonus = 0.6 if HOOK_RE.search(segs[i]["text"]) else 0.0
            score = hooks_n + 0.8 * energy + 0.5 * dens + 1.0 * len_bonus + q_bonus + start_bonus
            cands.append({"start": segs[i]["start"], "end": segs[j]["end"],
                          "score": score, "text": text})
    # non-max suppression on overlap
    cands.sort(key=lambda c: -c["score"])
    picked = []
    for c in cands:
        bad = False
        for p in picked:
            ov = min(c["end"], p["end"]) - max(c["start"], p["start"])
            if ov > 0.4 * min(c["end"] - c["start"], p["end"] - p["start"]):
                bad = True
                break
        if not bad:
            picked.append(c)
        if len(picked) >= 12:
            break
    return picked


# --------------------------------------------------------------------------- #
# captions (ASS)
# --------------------------------------------------------------------------- #
def _ass_ts(t):
    t = max(0.0, t)
    h = int(t // 3600); m = int((t % 3600) // 60); s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def build_ass(words, clip_start, clip_end, path):
    chunks = []
    cur = []
    cur_start = None
    for (ws, we, wt) in words:
        ws -= clip_start; we -= clip_start
        if ws < -0.05 or ws > (clip_end - clip_start):
            continue
        if cur and (len(cur) >= 4 or (we - cur_start) > 2.2 or ws - cur[-1][1] > 0.6):
            chunks.append(cur)
            cur = []
            cur_start = None
        if not cur:
            cur_start = max(0.0, ws)
        cur.append((max(0.0, ws), max(0.0, we), wt.strip()))
    if cur:
        chunks.append(cur)
    header = (
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 0\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        "Style: Cap,Arial Black,84,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,"
        "100,100,0,0,1,6,3,2,60,60,300,1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n")
    lines = [header]
    for idx, ch in enumerate(chunks):
        a = ch[0][0]
        b = ch[-1][1] + 0.15
        if idx + 1 < len(chunks):
            b = min(b, chunks[idx + 1][0][0])
        if b <= a:
            b = a + 0.4
        txt = " ".join(w[2] for w in ch).upper()
        lines.append(f"Dialogue: 0,{_ass_ts(a)},{_ass_ts(b)},Cap,,0,0,0,,{txt}\n")
    with open(path, "w", encoding="utf-8") as f:
        f.write("".join(lines))
    return len(chunks)





REFRAME_CHOICES = [
    ("fit+blur", "Fit + blur (9:16)"),
    ("auto", "Auto (face / fit+blur)"),
    ("smart-crop", "Face crop (9:16)"),
    ("center-crop", "Center crop (9:16)"),
    ("original", "Original (no crop)"),
]
REFRAME_ALIASES = {
    "fit+blur": "fit+blur",
    "fit-blur": "fit+blur",
    "fit_blur": "fit+blur",
    "blur": "fit+blur",
    "auto": "auto",
    "smart-crop": "smart-crop",
    "smart": "smart-crop",
    "face-crop": "smart-crop",
    "center-crop": "center-crop",
    "center": "center-crop",
    "original": "original",
    "none": "original",
}


def normalize_reframe(reframe=None, vertical=True, smart_crop=True):
    if reframe is not None:
        key = reframe.strip().lower()
        if key not in REFRAME_ALIASES:
            valid = ", ".join(k for k, _ in REFRAME_CHOICES)
            raise ValueError(f"Unknown reframe mode '{reframe}' (expected: {valid})")
        return REFRAME_ALIASES[key]
    if not vertical:
        return "original"
    return "smart-crop" if smart_crop else "center-crop"


# --------------------------------------------------------------------------- #
# face-aware analysis
# --------------------------------------------------------------------------- #
def analyze_faces(inp, start, end):
    """Sample clip frames and return (avg_face_x, multi_face).

    multi_face is True when at least two sampled frames show 2+ faces spread
    wider than a 9:16 crop would comfortably fit (e.g. a wide two-shot).
    """
    try:
        import cv2
        cap = cv2.VideoCapture(inp)
        cascade = cv2.CascadeClassifier(
            os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))
        if cascade.empty():
            cap.release()
            return None, False
        xs = []
        multi_hits = 0
        samples = 0
        t = start
        step = max(0.5, (end - start) / 8)
        while t < end and samples < 8:
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
            ok, frame = cap.read()
            if not ok:
                break
            samples += 1
            fh, _fw = frame.shape[:2]
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = cascade.detectMultiScale(gray, 1.15, 5, minSize=(60, 60))
            if len(faces):
                # Track largest face for single-speaker framing
                main = max(faces, key=lambda f: f[2] * f[3])
                xs.append(float(main[0] + main[2] / 2))
                if len(faces) >= 2:
                    centers = [float(f[0] + f[2] / 2) for f in faces]
                    crop_w = fh * 9.0 / 16.0
                    if (max(centers) - min(centers)) > crop_w * 0.72:
                        multi_hits += 1
            t += step
        cap.release()
        avg_x = (sum(xs) / len(xs)) if xs else None
        return avg_x, (multi_hits >= 2)
    except Exception:
        pass
    return None, False


def detect_face_x(inp, start, end):
    avg_x, _multi = analyze_faces(inp, start, end)
    return avg_x


def build_fit_blur_filter(ass_basename=None, target_w=1080, target_h=1920):
    """Build an FFmpeg filter_complex that fits the full frame over a blurred backdrop."""
    # Downscale background to 1/4 res before Gaussian blur for smooth, fast CPU rendering
    bw = max(64, (target_w // 4) & ~1)
    bh = max(64, (target_h // 4) & ~1)
    tail = f",ass='{ass_basename}'" if ass_basename else ""
    return (
        "[0:v]split=2[bg][fg];"
        f"[bg]scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=bilinear,"
        f"crop={target_w}:{target_h},"
        f"scale={bw}:{bh}:flags=bilinear,"
        "gblur=sigma=12,"
        "eq=brightness=-0.08:saturation=0.92,"
        f"scale={target_w}:{target_h}:flags=bilinear,setsar=1[bg_out];"
        f"[fg]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=lanczos,"
        "setsar=1[fg_out];"
        f"[bg_out][fg_out]overlay=(W-w)/2:(H-h)/2:shortest=1{tail},format=yuv420p[vout]"
    )


# --------------------------------------------------------------------------- #
# render
# --------------------------------------------------------------------------- #
def render_clip(inp, start, end, out, vertical=True, smart_crop=True,
                ass_path=None, logf=print, reframe=None, src_size=None):
    ff = get_ffmpeg()
    mode = normalize_reframe(reframe, vertical=vertical, smart_crop=smart_crop)
    cwd = os.path.dirname(os.path.abspath(ass_path)) if ass_path else None
    ass_name = os.path.basename(ass_path) if ass_path else None

    src_w, src_h = src_size if src_size else (0, 0)
    already_9x16 = src_w > 0 and src_h > 0 and abs((src_w / float(src_h)) - (9.0 / 16.0)) <= 0.02

    face_x = None
    effective_mode = mode
    if mode == "auto":
        if already_9x16:
            effective_mode = "center-crop"
            logf("      reframe: auto -> already 9:16")
        else:
            face_x, multi_face = analyze_faces(inp, start, end)
            if multi_face:
                effective_mode = "fit+blur"
                logf("      reframe: auto -> fit+blur (wide multi-speaker shot)")
            elif face_x is None:
                effective_mode = "fit+blur"
                logf("      reframe: auto -> fit+blur (no single face detected)")
            else:
                effective_mode = "smart-crop"
                logf(f"      reframe: auto -> face crop (x={face_x:.0f})")
    elif mode == "smart-crop" and not already_9x16:
        face_x = detect_face_x(inp, start, end)
    elif mode == "fit+blur":
        if already_9x16:
            logf("      reframe: source already 9:16 (scaling cleanly)")
        else:
            logf("      reframe: fit+blur (1080x1920)")

    base_cmd = [ff, "-y", "-ss", f"{start:.3f}", "-to", f"{end:.3f}", "-i", os.path.abspath(inp)]
    encode_args = [
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", os.path.abspath(out),
    ]

    if effective_mode == "fit+blur" and not already_9x16:
        fc = build_fit_blur_filter(ass_basename=ass_name)
        cmd = base_cmd + ["-filter_complex", fc, "-map", "[vout]", "-map", "0:a?"] + encode_args
    else:
        vf = []
        if effective_mode != "original":
            if already_9x16:
                vf.append("scale=1080:1920:flags=lanczos")
            else:
                cw = "min(iw,ih*9/16)"
                if effective_mode == "smart-crop" and face_x is not None:
                    x = f"clip({face_x:.1f}-{cw}/2,0,iw-{cw})"
                else:
                    x = f"(iw-{cw})/2"
                vf.append(f"crop=w='{cw}':h=ih:x='{x}':y=0")
                vf.append("scale=1080:1920:flags=lanczos")
        if ass_name:
            # relative name + cwd avoids Windows path-escaping issues in filtergraphs
            vf.append(f"ass='{ass_name}'")
        cmd = base_cmd + ["-vf", ",".join(vf) if vf else "null"] + encode_args

    r = subprocess.run(cmd, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", cwd=cwd)
    if r.returncode != 0:
        logf("ffmpeg failed:\n" + r.stderr[-1500:])
        return False
    return True


# --------------------------------------------------------------------------- #
# pipeline
# --------------------------------------------------------------------------- #
def run_pipeline(inp, outdir, model="base", clips=3, min_len=15, max_len=45,
                 captions=True, vertical=True, smart_crop=True, logf=print,
                 use_vad=True, cancel_event=None, reframe=None):
    os.makedirs(outdir, exist_ok=True)
    mode = normalize_reframe(reframe, vertical=vertical, smart_crop=smart_crop)
    dur, w, h = probe(inp)
    logf(f"Input: {inp}  ({dur:.1f}s, {w}x{h}, reframe={mode})")
    if dur < min_len:
        logf("Video shorter than min clip length - exporting the whole thing as one clip.")
        clips = 1
        min_len = max(3.0, dur * 0.9)
    ff = get_ffmpeg()
    tmpdir = tempfile.mkdtemp(prefix="clipforge_")
    try:
        wav = os.path.join(tmpdir, "audio16k.wav")
        logf("Extracting 16 kHz mono audio...")
        r = subprocess.run(
            [ff, "-y", "-i", inp, "-vn", "-ac", "1", "-ar", "16000",
             "-c:a", "pcm_s16le", wav],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        if r.returncode != 0 or not os.path.exists(wav):
            raise RuntimeError("Audio extraction failed:\n" + r.stderr[-1000:])
        data, sr = read_wav_mono(wav)

        if cancel_event is not None and cancel_event.is_set():
            raise InterruptedError("Cancelled by user.")

        segs = []
        used_whisper = True
        try:
            segs = transcribe(data, sr, model, logf,
                              use_vad=use_vad, cancel_event=cancel_event)
        except InterruptedError:
            raise
        except Exception as e:
            logf(f"Whisper unavailable ({e}) - falling back to speech-energy scoring, no captions.")
            used_whisper = False
        if not segs:
            logf("No speech detected - cutting by speech energy instead.")
            used_whisper = False
        if not segs:
            segs = _fallback_segments(data, sr)

        cands = score_windows(segs, data, sr, min(min_len, max(3.0, dur)), max(min_len + 30, max_len))
        cands = cands[:clips]
        if not cands:
            cands = [{"start": 0.0, "end": min(dur, max_len), "score": 0, "text": ""}]
        cands.sort(key=lambda c: c["start"])

        made = []
        for i, c in enumerate(cands, 1):
            if cancel_event is not None and cancel_event.is_set():
                raise InterruptedError("Cancelled by user.")
            logf(f"[3/4] Rendering clip {i}/{len(cands)}  {c['start']:.1f}s -> {c['end']:.1f}s  "
                 f"(score {c['score']:.2f})")
            stem = os.path.splitext(os.path.basename(inp))[0]
            out = os.path.join(outdir, f"{stem}_clip{i}_{int(c['start'])}s_{int(c['end'] - c['start'])}s.mp4")
            ass = None
            if captions and used_whisper:
                words = []
                for s in segs:
                    if c["start"] - 0.5 <= s["start"] <= c["end"]:
                        words.extend(s["words"])
                if words:
                    ass = os.path.join(tmpdir, f"clip{i}.ass")
                    build_ass(words, c["start"], c["end"], ass)
            ok = render_clip(inp, c["start"], c["end"], out,
                             vertical=vertical, smart_crop=smart_crop,
                             ass_path=ass, logf=logf, reframe=mode,
                             src_size=(w, h))
            if ok:
                made.append(out)
                logf(f"      saved {out}")
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
    logf(f"[4/4] Done. {len(made)} clip(s) in {outdir}")
    return made


def _fallback_segments(data, sr):
    """Energy-based pseudo-sentences when Whisper is unavailable."""
    import numpy as np
    step = int(sr * 0.5)
    segs = []
    n = (len(data) // step) * step
    r = np.sqrt(np.mean(data[:n].reshape(-1, step) ** 2, axis=1))
    thr = float(r.mean() * 0.8) + 1e-6
    start = None
    for i, v in enumerate(r):
        if v > thr and start is None:
            start = i * 0.5
        elif v <= thr and start is not None:
            if i * 0.5 - start >= 2.0:
                segs.append({"start": start, "end": i * 0.5, "text": "", "words": []})
            start = None
    if start is not None:
        segs.append({"start": start, "end": len(data) / sr, "text": "", "words": []})
    return segs


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def cli(argv=None):
    p = argparse.ArgumentParser(prog=APP_NAME, description="Free AI clipper")
    p.add_argument("--input", "-i", required=True)
    p.add_argument("--output", "-o", default="clips")
    p.add_argument("--model", default="base", choices=["tiny", "base", "small", "medium"])
    p.add_argument("--clips", type=int, default=3)
    p.add_argument("--min-len", type=float, default=15)
    p.add_argument("--max-len", type=float, default=45)
    p.add_argument(
        "--reframe", default=None,
        choices=["fit+blur", "fit-blur", "auto", "smart-crop", "center-crop", "original"],
        help="Vertical framing mode (default: fit+blur)",
    )
    p.add_argument("--no-captions", action="store_true")
    p.add_argument("--no-vertical", action="store_true",
                   help="Alias for --reframe original")
    p.add_argument("--no-smart-crop", action="store_true",
                   help="Use center-crop instead of smart-crop when reframing by crop")
    p.add_argument("--no-vad", action="store_true")
    a = p.parse_args(argv)
    if a.reframe is not None:
        reframe = normalize_reframe(a.reframe)
    elif a.no_vertical:
        reframe = "original"
    elif a.no_smart_crop:
        reframe = "center-crop"
    else:
        reframe = "fit+blur"
    run_pipeline(a.input, a.output, a.model, a.clips, a.min_len, a.max_len,
                 not a.no_captions, not a.no_vertical, not a.no_smart_crop,
                 logf=lambda m: print(m, flush=True), use_vad=not a.no_vad,
                 reframe=reframe)
    return 0


# --------------------------------------------------------------------------- #
# GUI
# --------------------------------------------------------------------------- #
def gui():
    import queue
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    _disable_win_quickedit()
    _DONE = object()
    reframe_label_to_key = {label: key for key, label in REFRAME_CHOICES}
    reframe_labels = [label for _key, label in REFRAME_CHOICES]

    class App:
        def __init__(self, root):
            self.root = root
            root.title(f"{APP_NAME} - free AI clipper")
            root.geometry("740x580")
            self.q = queue.Queue()
            self.cancel_event = None
            frm = ttk.Frame(root, padding=12)
            frm.pack(fill="both", expand=True)
            self.vars = {}
            rows = [("input", "Video file:"), ("output", "Output folder:")]
            for i, (key, label) in enumerate(rows):
                ttk.Label(frm, text=label).grid(row=i, column=0, sticky="w")
                var = tk.StringVar()
                self.vars[key] = var
                ttk.Entry(frm, textvariable=var, width=60).grid(row=i, column=1, sticky="we", padx=4)
                ttk.Button(frm, text="Browse...",
                           command=lambda k=key: self.browse(k)).grid(row=i, column=2)
            frm.columnconfigure(1, weight=1)
            opt = ttk.LabelFrame(frm, text="Settings", padding=8)
            opt.grid(row=2, column=0, columnspan=3, sticky="we", pady=8)
            self.vars["model"] = tk.StringVar(value="base")
            ttk.Label(opt, text="Whisper model:").grid(row=0, column=0, sticky="w")
            ttk.Combobox(opt, textvariable=self.vars["model"], width=8,
                         values=["tiny", "base", "small", "medium"],
                         state="readonly").grid(row=0, column=1, sticky="w")
            ttk.Label(opt, text="Clips:").grid(row=0, column=2, sticky="e", padx=(12, 2))
            self.vars["clips"] = tk.StringVar(value="3")
            ttk.Spinbox(opt, from_=1, to=10, width=4, textvariable=self.vars["clips"]
                        ).grid(row=0, column=3, sticky="w")
            ttk.Label(opt, text="Min/Max length (s):").grid(row=1, column=0, sticky="w", pady=(6, 0))
            self.vars["minlen"] = tk.StringVar(value="15")
            self.vars["maxlen"] = tk.StringVar(value="45")
            ttk.Spinbox(opt, from_=5, to=120, width=4, textvariable=self.vars["minlen"]
                        ).grid(row=1, column=1, sticky="w", pady=(6, 0))
            ttk.Spinbox(opt, from_=10, to=300, width=4, textvariable=self.vars["maxlen"]
                        ).grid(row=1, column=3, sticky="w", pady=(6, 0))
            ttk.Label(opt, text="Auto reframe:").grid(row=2, column=0, sticky="w", pady=(6, 0))
            self.vars["reframe"] = tk.StringVar(value=reframe_labels[0])
            ttk.Combobox(opt, textvariable=self.vars["reframe"], width=23,
                         values=reframe_labels,
                         state="readonly").grid(row=2, column=1, columnspan=2, sticky="w", pady=(6, 0))
            self.vars["captions"] = tk.BooleanVar(value=True)
            self.vars["vad"] = tk.BooleanVar(value=True)
            ttk.Checkbutton(opt, text="Burn captions", variable=self.vars["captions"]
                            ).grid(row=3, column=0, sticky="w", pady=(6, 0))
            ttk.Checkbutton(opt, text="VAD filter", variable=self.vars["vad"]
                            ).grid(row=3, column=1, sticky="w", pady=(6, 0))
            btn_row = ttk.Frame(frm)
            btn_row.grid(row=3, column=0, columnspan=3, pady=8)
            self.btn = ttk.Button(btn_row, text="Start clipping", command=self.start)
            self.btn.pack(side="left", padx=4)
            self.cancel_btn = ttk.Button(btn_row, text="Cancel", command=self.cancel,
                                         state="disabled")
            self.cancel_btn.pack(side="left", padx=4)
            self.logw = tk.Text(frm, height=16, wrap="word", state="disabled")
            self.logw.grid(row=4, column=0, columnspan=3, sticky="nsew")
            frm.rowconfigure(4, weight=1)
            self.poll()

        def browse(self, key):
            if key == "input":
                p = filedialog.askopenfilename(filetypes=[("Video", "*.mp4 *.mov *.mkv *.avi *.webm")])
            else:
                p = filedialog.askdirectory()
            if p:
                self.vars[key].set(p)

        def log(self, msg):
            self.q.put(msg)

        def poll(self):
            try:
                while True:
                    msg = self.q.get_nowait()
                    if msg is _DONE:
                        self.btn.configure(state="normal")
                        self.cancel_btn.configure(state="disabled")
                        continue
                    self.logw.configure(state="normal")
                    self.logw.insert("end", msg + "\n")
                    self.logw.see("end")
                    self.logw.configure(state="disabled")
            except queue.Empty:
                pass
            self.root.after(150, self.poll)

        def cancel(self):
            if self.cancel_event is not None:
                self.cancel_event.set()
                self.cancel_btn.configure(state="disabled")
                self.log("Cancelling after current step...")

        def start(self):
            inp = self.vars["input"].get()
            if not inp or not os.path.exists(inp):
                messagebox.showerror(APP_NAME, "Pick a video file first.")
                return
            out = self.vars["output"].get() or os.path.join(os.path.dirname(inp), "clips")
            try:
                cfg = {
                    "model": self.vars["model"].get(),
                    "clips": int(self.vars["clips"].get()),
                    "min_len": float(self.vars["minlen"].get()),
                    "max_len": float(self.vars["maxlen"].get()),
                    "reframe": reframe_label_to_key.get(self.vars["reframe"].get(), "fit+blur"),
                    "captions": bool(self.vars["captions"].get()),
                    "use_vad": bool(self.vars["vad"].get()),
                }
            except ValueError as e:
                messagebox.showerror(APP_NAME, f"Invalid setting: {e}")
                return
            self.cancel_event = threading.Event()
            self.btn.configure(state="disabled")
            self.cancel_btn.configure(state="normal")
            threading.Thread(
                target=self.worker, args=(inp, out, cfg, self.cancel_event), daemon=True
            ).start()

        def worker(self, inp, out, cfg, cancel_event):
            try:
                made = run_pipeline(
                    inp, out,
                    model=cfg["model"],
                    clips=cfg["clips"],
                    min_len=cfg["min_len"],
                    max_len=cfg["max_len"],
                    captions=cfg["captions"],
                    reframe=cfg["reframe"],
                    use_vad=cfg["use_vad"],
                    cancel_event=cancel_event,
                    logf=self.log)
                self.log("")
                self.log("DONE. Clips:")
                for m in made:
                    self.log("  " + m)
            except InterruptedError:
                self.log("Cancelled.")
            except Exception as e:  # noqa: BLE001
                self.log(f"ERROR: {e}")
                self.log(traceback.format_exc())
            finally:
                self.q.put(_DONE)

    root = tk.Tk()
    App(root)
    root.mainloop()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        sys.exit(cli())
    gui()