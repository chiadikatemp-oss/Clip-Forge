#!/usr/bin/env python3
"""
ClipForge — a 100% free, offline AI clipper.
Long video  ->  scored highlight clips, reframed 9:16, with burned-in captions.

Everything runs locally: faster-whisper (open-source Whisper) for transcription,
ffmpeg for cutting/reframing/burning captions. No API keys, no subscriptions.
First run downloads a free Whisper model (~75 MB for "base") from Hugging Face.

Usage (workspace):  python clipforge.py
Usage (CLI):        python clipforge.py --input video.mp4 --output clips --model base --clips 3
Usage (CLI link):   python clipforge.py --input "https://vm.tiktok.com/ZM12345/" --output clips

A mandatory Community Guidelines preflight checks the complete source before
any output is created. Violations and incomplete checks block clipping.
"""
import argparse
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import wave

from moderation import (
    GUIDELINES_URL,
    ModerationBlocked,
    check_metadata,
    check_source_url,
    check_transcript,
    clean_source_input,
    finish_moderation,
    looks_like_link,
    moderation_failed,
)
from source_loader import open_video_source

APP_NAME = "ClipForge"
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
            if s.type == "video" and s.duration:
                dur = float(s.duration * s.time_base)
                w, h = s.codec_context.width, s.codec_context.height
            elif s.type == "audio" and s.duration and not dur:
                dur = float(s.duration * s.time_base)
    return dur, w, h


def read_wav_mono(path):
    import numpy as np
    with wave.open(path, "rb") as wf:
        sr = wf.getframerate()
        data = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
    return data.astype(np.float32) / 32768.0, sr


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
def transcribe(audio, sr, model_size, logf, language=None):
    from faster_whisper import WhisperModel
    logf(f"      Loading Whisper model '{model_size}' on CPU (first run downloads it, free)...")
    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    logf("      Transcribing audio (word timestamps on)...")
    options = {"word_timestamps": True, "vad_filter": True}
    if language and language != "auto":
        options["language"] = language
    segments, _info = model.transcribe(audio, **options)
    segs = []
    for s in segments:
        words = [(float(w.start), float(w.end), w.word) for w in (s.words or [])]
        segs.append({"start": float(s.start), "end": float(s.end),
                     "text": s.text.strip(), "words": words})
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
        if len(picked) >= 15:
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





# --------------------------------------------------------------------------- #
# face-aware crop
# --------------------------------------------------------------------------- #
def detect_face_x(inp, start, end):
    try:
        import cv2
        cap = cv2.VideoCapture(inp)
        cascade = cv2.CascadeClassifier(
            os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))
        xs = []
        t = start
        step = max(0.5, (end - start) / 8)
        while t < end and len(xs) < 8:
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
            ok, frame = cap.read()
            if not ok:
                break
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = cascade.detectMultiScale(gray, 1.15, 5, minSize=(60, 60))
            if len(faces):
                xs.append(float(faces[0][0] + faces[0][2] / 2))
            t += step
        cap.release()
        if xs:
            return sum(xs) / len(xs)
    except Exception:
        pass
    return None


# --------------------------------------------------------------------------- #
# render
# --------------------------------------------------------------------------- #
def render_clip(inp, start, end, out, vertical, smart_crop, ass_path, logf):
    ff = get_ffmpeg()
    vf = []
    cwd = None
    if vertical:
        face_x = detect_face_x(inp, start, end) if smart_crop else None
        cw = "min(iw,ih*9/16)"
        if face_x is not None:
            x = f"clip({face_x:.1f}-{cw}/2,0,iw-{cw})"
        else:
            x = f"(iw-{cw})/2"
        vf.append(f"crop=w='{cw}':h=ih:x='{x}':y=0")
        vf.append("scale=1080:1920:flags=lanczos")
    if ass_path:
        # relative name + cwd avoids Windows path-escaping issues in filtergraphs
        vf.append(f"ass='{os.path.basename(ass_path)}'")
        cwd = os.path.dirname(os.path.abspath(ass_path))
    cmd = [ff, "-y", "-ss", f"{start:.3f}", "-to", f"{end:.3f}", "-i", os.path.abspath(inp),
           "-vf", ",".join(vf) if vf else "null",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", os.path.abspath(out)]
    r = subprocess.run(cmd, capture_output=True, text=True, cwd=cwd)
    if r.returncode != 0:
        logf("ffmpeg failed:\n" + r.stderr[-1500:])
        return False
    return True


# --------------------------------------------------------------------------- #
# pipeline
# --------------------------------------------------------------------------- #
def _require_allowed(result):
    """Single enforcement point: no render may start after a failed check."""
    if not result.allowed:
        raise ModerationBlocked(result)


def _extract_audio(inp, ff, wav):
    result = subprocess.run(
        [ff, "-y", "-i", inp, "-vn", "-ac", "1", "-ar", "16000",
         "-c:a", "pcm_s16le", wav],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        raise ModerationBlocked(moderation_failed(
            "Audio could not be extracted from this video, so its speech could not be checked."
        ))
    return read_wav_mono(wav)


def run_pipeline(inp, outdir, model="base", clips=3, min_len=15, max_len=45,
                 captions=True, vertical=True, smart_crop=True, logf=print, language=None):
    """Safety-check the complete source before creating any clip or output folder."""
    if not str(inp or "").strip():
        raise ValueError("Choose a video file or paste a public video link.")
    if looks_like_link(inp):
        # Reject unsafe URLs before even resolving ffmpeg or starting a download.
        _require_allowed(check_source_url(clean_source_input(inp)))

    ff = get_ffmpeg()
    with tempfile.TemporaryDirectory(prefix="clipforge_") as tmpdir:
        with open_video_source(inp, ff, logf) as source:
            source_path = source.path
            logf("[1/5] Community Guidelines check: link and metadata...")
            metadata_result = check_metadata(source.metadata)
            _require_allowed(metadata_result)

            dur, w, h = probe(source_path)
            logf(f"Input: {source.source}  ({dur:.1f}s, {w}x{h})")
            if dur < min_len:
                logf("Video shorter than min clip length - exporting the whole thing as one clip.")
                clips = 1
                min_len = max(3.0, dur * 0.9)

            logf("[2/5] Community Guidelines check: speech and subtitles...")
            wav = os.path.join(tmpdir, "audio16k.wav")
            data, sr = _extract_audio(source_path, ff, wav)
            subtitles = str(source.metadata.get("subtitle") or "")
            segs = []
            used_whisper = True
            transcription_ran = False
            transcript = ""
            try:
                segs = transcribe(data, sr, model, logf, language=language)
                transcription_ran = True
                transcript = " ".join(segment["text"] for segment in segs if segment.get("text"))
            except Exception as exc:
                if not subtitles.strip():
                    raise ModerationBlocked(moderation_failed(
                        "Speech recognition is unavailable and this video has no readable subtitle track. "
                        "Install faster-whisper or add an .srt/.vtt sidecar before clipping."
                    )) from exc
                logf(f"Whisper unavailable ({exc}) - using subtitles for moderation "
                     "and speech-energy scoring, no captions.")
                used_whisper = False

            if not segs:
                logf("No speech detected - cutting by speech energy instead.")
                used_whisper = False

            # Check both speech and subtitles when present; a mismatch can itself
            # hide prohibited spoken content that the caption track omitted.
            transcript_result = (check_transcript(transcript) if transcription_ran
                                 else finish_moderation([]))
            findings = list(transcript_result.findings)
            checked = list(transcript_result.checked_sources)
            if subtitles.strip() and subtitles.strip() != transcript.strip():
                subtitle_result = check_transcript(subtitles, source="Video subtitles")
                findings.extend(subtitle_result.findings)
                checked.extend(subtitle_result.checked_sources)
            moderation_result = finish_moderation(findings, tuple(dict.fromkeys(checked)))
            _require_allowed(moderation_result)
            logf("      No policy violations found in the checked content.")

            if not segs:
                segs = _fallback_segments(data, sr)

            cands = score_windows(segs, data, sr, min(min_len, max(3.0, dur)), max(min_len + 30, max_len))
            cands = cands[:clips]
            if not cands:
                cands = [{"start": 0.0, "end": min(dur, max_len), "score": 0, "text": ""}]
            cands.sort(key=lambda c: c["start"])

            # Only a passed preflight is allowed to create the output directory.
            os.makedirs(outdir, exist_ok=True)
            made = []
            for i, c in enumerate(cands, 1):
                _require_allowed(moderation_result)
                logf(f"[3/5] Rendering clip {i}/{len(cands)}  {c['start']:.1f}s -> {c['end']:.1f}s  "
                     f"(score {c['score']:.2f})")
                stem = os.path.splitext(os.path.basename(source_path))[0]
                out = os.path.join(outdir, f"{stem}_clip{i}_{int(c['start'])}s_{int(c['end'] - c['start'])}s.mp4")
                ass = None
                if captions and used_whisper:
                    words = []
                    for segment in segs:
                        if c["start"] - 0.5 <= segment["start"] <= c["end"]:
                            words.extend(segment["words"])
                    if words:
                        ass = os.path.join(tmpdir, f"clip{i}.ass")
                        build_ass(words, c["start"], c["end"], ass)
                ok = render_clip(source_path, c["start"], c["end"], out,
                                 vertical, smart_crop, ass, logf)
                if ok:
                    made.append(out)
                    logf(f"      saved {out}")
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
    p = argparse.ArgumentParser(
        prog=APP_NAME,
        description="Free AI clipper with a mandatory Community Guidelines safety check",
    )
    p.add_argument("--input", "-i", required=True,
                   help="Local video file or a supported public video link (including TikTok share links)")
    p.add_argument("--output", "-o", default="clips")
    p.add_argument("--model", default="base", choices=["tiny", "base", "small", "medium"])
    p.add_argument("--language", default="auto", help="Spoken language code, or auto (default)")
    p.add_argument("--clips", type=int, default=3)
    p.add_argument("--min-len", type=float, default=15)
    p.add_argument("--max-len", type=float, default=45)
    p.add_argument("--no-captions", action="store_true")
    p.add_argument("--no-vertical", action="store_true")
    p.add_argument("--no-smart-crop", action="store_true")
    a = p.parse_args(argv)
    try:
        run_pipeline(a.input, a.output, a.model, a.clips, a.min_len, a.max_len,
                     not a.no_captions, not a.no_vertical, not a.no_smart_crop, logf=print,
                     language=a.language)
        return 0
    except ModerationBlocked as exc:
        result = exc.result
        print("\n" + "=" * 68, file=sys.stderr)
        print(" CLIPPING BLOCKED - COMMUNITY GUIDELINES CHECK", file=sys.stderr)
        print("=" * 68, file=sys.stderr)
        print(" " + result.summary, file=sys.stderr)
        for finding in result.findings:
            print(f" - [{finding.category}] {finding.description}", file=sys.stderr)
            print(f"   {finding.source}: {finding.evidence}", file=sys.stderr)
        if result.note:
            print(" Details: " + result.note, file=sys.stderr)
        print(" Guidelines: " + GUIDELINES_URL, file=sys.stderr)
        return 3
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


# --------------------------------------------------------------------------- #
# GUI
# --------------------------------------------------------------------------- #
def show_policy_warning(root, result):
    """Show a bright, modal warning without accusing the user of a violation."""
    import tkinter as tk
    from tkinter import scrolledtext
    import webbrowser

    existing = getattr(root, "_clipforge_policy_warning", None)
    if existing is not None:
        try:
            existing.deiconify()
            existing.lift()
            return existing
        except tk.TclError:
            pass

    class PolicyWarning(tk.Toplevel):
        def __init__(self, parent):
            super().__init__(parent)
            self.title(f"{APP_NAME} - clipping blocked")
            self.configure(bg="#991B1B")
            self.minsize(660, 460)
            self.geometry("780x610")
            self.transient(parent)

            header = tk.Frame(self, bg="#FACC15", padx=20, pady=16)
            header.pack(fill="x")
            icon = tk.Label(header, text="!", font=("Arial", 28, "bold"),
                            bg="#DC2626", fg="white", width=3, height=1)
            icon.pack(side="left", padx=(0, 16))
            heading = tk.Frame(header, bg="#FACC15")
            heading.pack(side="left", fill="x", expand=True)
            if result.status == "error":
                status = "SAFETY CHECK INCOMPLETE"
            elif result.findings and all(
                    finding.category == "Unsafe or unsupported link" for finding in result.findings):
                status = "UNSAFE OR UNSUPPORTED LINK"
            else:
                status = "POTENTIAL GUIDELINES VIOLATION"
            tk.Label(heading, text=status, font=("Arial", 11, "bold"),
                     bg="#FACC15", fg="#7F1D1D").pack(anchor="w")
            tk.Label(heading, text="CLIPPING BLOCKED", font=("Arial", 23, "bold"),
                     bg="#FACC15", fg="#450A0A").pack(anchor="w")

            body = tk.Frame(self, bg="#FFF1F2", padx=20, pady=16)
            body.pack(fill="both", expand=True)
            tk.Label(body, text=result.summary, font=("Arial", 11, "bold"),
                     bg="#FFF1F2", fg="#991B1B", justify="left",
                     wraplength=720).pack(anchor="w", pady=(0, 10))

            detail = scrolledtext.ScrolledText(
                body, wrap="word", height=13, font=("Consolas", 10),
                bg="#FFFFFF", fg="#450A0A", relief="solid", borderwidth=1,
                insertbackground="#450A0A",
            )
            detail.pack(fill="both", expand=True)
            if result.findings:
                for index, finding in enumerate(result.findings[:8], 1):
                    if index > 1:
                        detail.insert("end", "\n\n")
                    label = "REVIEW" if finding.severity == "review" else "BLOCK"
                    detail.insert("end", f"{index}. [{label}] {finding.category}\n",
                                  "heading")
                    detail.insert("end", finding.description + "\n")
                    detail.insert("end", f"Source: {finding.source}\n")
                    detail.insert("end", f"Evidence: {finding.evidence}\n")
                if len(result.findings) > 8:
                    detail.insert("end", "\n\nAdditional matches are listed in the app log.\n")
            else:
                detail.insert("end", result.note or
                              "The content could not be verified safely. No clips were created.")
            detail.tag_configure("heading", font=("Consolas", 10, "bold"),
                                 foreground="#B91C1C")
            detail.configure(state="disabled")

            tk.Label(
                body,
                text=("No clips were created. This offline screen is not an official TikTok "
                      "decision and cannot certify visual-only content."),
                font=("Arial", 9), bg="#FFF1F2", fg="#7F1D1D",
                justify="left", wraplength=720,
            ).pack(anchor="w", pady=(10, 0))

            buttons = tk.Frame(self, bg="#991B1B", padx=20, pady=14)
            buttons.pack(fill="x")
            tk.Button(
                buttons, text="Review another video", command=self.close,
                font=("Arial", 10, "bold"), bg="#FACC15", fg="#450A0A",
                activebackground="#FDE68A", activeforeground="#450A0A",
                relief="flat", padx=16, pady=8,
            ).pack(side="right")
            tk.Button(
                buttons, text="Open TikTok Community Guidelines",
                command=lambda: webbrowser.open(GUIDELINES_URL),
                font=("Arial", 10), bg="#FEE2E2", fg="#7F1D1D",
                activebackground="#FECACA", activeforeground="#7F1D1D",
                relief="flat", padx=14, pady=8,
            ).pack(side="left")

            self.protocol("WM_DELETE_WINDOW", self.close)
            self.bind("<Escape>", lambda _event: self.close())

        def close(self):
            root._clipforge_policy_warning = None
            self.grab_release()
            self.destroy()

    warning = PolicyWarning(root)
    root._clipforge_policy_warning = warning
    warning.grab_set()
    warning.focus_force()
    try:
        root.bell()
    except tk.TclError:
        pass
    return warning


def gui():
    import queue
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    class App:
        def __init__(self, root):
            self.root = root
            root.title(f"{APP_NAME} - free AI clipper")
            root.geometry("800x690")
            self.q = queue.Queue()
            frm = ttk.Frame(root, padding=12)
            frm.pack(fill="both", expand=True)
            self.vars = {}

            ttk.Label(frm, text="Video file:").grid(row=0, column=0, sticky="w")
            self.vars["input"] = tk.StringVar()
            ttk.Entry(frm, textvariable=self.vars["input"], width=62).grid(
                row=0, column=1, sticky="we", padx=4)
            ttk.Button(frm, text="Browse...", command=lambda: self.browse("input")).grid(
                row=0, column=2)

            ttk.Label(frm, text="Or video link:").grid(row=1, column=0, sticky="w", pady=(5, 0))
            self.vars["link"] = tk.StringVar()
            ttk.Entry(frm, textvariable=self.vars["link"], width=62).grid(
                row=1, column=1, sticky="we", padx=4, pady=(5, 0))
            ttk.Button(frm, text="Paste link", command=self.paste_link).grid(
                row=1, column=2, pady=(5, 0))

            ttk.Label(frm, text="Output folder:").grid(row=2, column=0, sticky="w", pady=(5, 0))
            self.vars["output"] = tk.StringVar()
            ttk.Entry(frm, textvariable=self.vars["output"], width=62).grid(
                row=2, column=1, sticky="we", padx=4, pady=(5, 0))
            ttk.Button(frm, text="Browse...", command=lambda: self.browse("output")).grid(
                row=2, column=2, pady=(5, 0))
            frm.columnconfigure(1, weight=1)

            safety = tk.Label(
                frm,
                text=("Safety check: link + title/description + full audio transcript. "
                      "If anything is flagged or cannot be checked, clipping is blocked."),
                font=("Arial", 9), fg="#7F1D1D", justify="left", wraplength=730,
            )
            safety.grid(row=3, column=0, columnspan=3, sticky="w", pady=(8, 0))

            opt = ttk.LabelFrame(frm, text="Settings", padding=8)
            opt.grid(row=4, column=0, columnspan=3, sticky="we", pady=8)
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
            self.vars["captions"] = tk.BooleanVar(value=True)
            self.vars["vertical"] = tk.BooleanVar(value=True)
            self.vars["smart"] = tk.BooleanVar(value=True)
            ttk.Checkbutton(opt, text="Burn captions", variable=self.vars["captions"]
                            ).grid(row=2, column=0, sticky="w", pady=(6, 0))
            ttk.Checkbutton(opt, text="Vertical 9:16", variable=self.vars["vertical"]
                            ).grid(row=2, column=1, sticky="w", pady=(6, 0))
            ttk.Checkbutton(opt, text="Face-aware crop", variable=self.vars["smart"]
                            ).grid(row=2, column=2, sticky="w", pady=(6, 0), columnspan=2)
            self.btn = ttk.Button(frm, text="Check guidelines & clip", command=self.start)
            self.btn.grid(row=5, column=0, columnspan=3, pady=8)
            self.logw = tk.Text(frm, height=14, wrap="word", state="disabled")
            self.logw.grid(row=6, column=0, columnspan=3, sticky="nsew")
            frm.rowconfigure(6, weight=1)
            self.poll()

        def browse(self, key):
            if key == "input":
                p = filedialog.askopenfilename(
                    filetypes=[("Video", "*.mp4 *.mov *.mkv *.avi *.webm *.m4v")])
                if p:
                    self.vars["input"].set(p)
                    self.vars["link"].set("")
            else:
                p = filedialog.askdirectory()
                if p:
                    self.vars["output"].set(p)

        def paste_link(self):
            try:
                link = self.root.clipboard_get().strip()
            except tk.TclError:
                messagebox.showwarning(APP_NAME, "Your clipboard is empty.")
                return
            if not link:
                messagebox.showwarning(APP_NAME, "Your clipboard is empty.")
                return
            self.vars["link"].set(link)
            self.vars["input"].set("")
            self.screen_link(link)

        def screen_link(self, link):
            result = check_source_url(link)
            if not result.allowed:
                show_policy_warning(self.root, result)
                self.log("LINK BLOCKED: " + result.summary)
                for finding in result.findings:
                    self.log(f"  - [{finding.category}] {finding.description} "
                             f"({finding.source}: {finding.evidence})")
                return False
            self.log("Link format accepted. The downloaded content will be checked before clipping.")
            return True

        def log(self, msg):
            self.q.put(msg)

        def poll(self):
            try:
                while True:
                    msg = self.q.get_nowait()
                    if isinstance(msg, tuple) and msg:
                        if msg[0] == "moderation":
                            show_policy_warning(self.root, msg[1])
                            continue
                        if msg[0] == "enable":
                            self.btn.configure(state="normal")
                            continue
                    self.logw.configure(state="normal")
                    self.logw.insert("end", str(msg) + "\n")
                    self.logw.see("end")
                    self.logw.configure(state="disabled")
            except queue.Empty:
                pass
            self.root.after(150, self.poll)

        def start(self):
            inp = self.vars["input"].get().strip()
            link = self.vars["link"].get().strip()
            if inp and link:
                messagebox.showerror(APP_NAME, "Choose either a video file or a video link, not both.")
                return
            source = link or inp
            if not source:
                messagebox.showerror(APP_NAME, "Pick a video file or paste a public video link first.")
                return
            if looks_like_link(source):
                if not self.screen_link(source):
                    return
            elif not os.path.isfile(source):
                messagebox.showerror(APP_NAME, "Pick an existing video file first.")
                return
            out = self.vars["output"].get().strip()
            if not out:
                out = (os.path.join(os.getcwd(), "clips") if looks_like_link(source)
                       else os.path.join(os.path.dirname(os.path.abspath(source)), "clips"))
            try:
                options = {
                    "model": self.vars["model"].get(),
                    "clips": int(self.vars["clips"].get()),
                    "min_len": float(self.vars["minlen"].get()),
                    "max_len": float(self.vars["maxlen"].get()),
                    "captions": self.vars["captions"].get(),
                    "vertical": self.vars["vertical"].get(),
                    "smart_crop": self.vars["smart"].get(),
                }
            except ValueError:
                messagebox.showerror(APP_NAME, "Clip count and lengths must be valid numbers.")
                return
            self.btn.configure(state="disabled")
            self.log("")
            self.log("Checking the complete source before clipping...")
            threading.Thread(target=self.worker, args=(source, out, options), daemon=True).start()

        def worker(self, inp, out, options):
            try:
                made = run_pipeline(inp, out, logf=self.log, **options)
                self.log("")
                self.log("DONE. Clips:")
                for m in made:
                    self.log("  " + m)
            except ModerationBlocked as exc:
                result = exc.result
                self.log("BLOCKED: " + result.summary)
                for finding in result.findings:
                    self.log(f"  - [{finding.category}] {finding.description} "
                             f"({finding.source}: {finding.evidence})")
                if result.note:
                    self.log("  Details: " + result.note)
                self.q.put(("moderation", result))
            except Exception as exc:  # noqa: BLE001
                self.log(f"ERROR: {exc}")
            finally:
                self.q.put(("enable", None))

    root = tk.Tk()
    App(root)
    root.mainloop()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        sys.exit(cli())
    from webapp import main as web_main
    web_main()