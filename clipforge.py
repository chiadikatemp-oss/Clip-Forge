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
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import wave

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
def transcribe(audio, sr, model_size, logf):
    from faster_whisper import WhisperModel
    logf(f"[1/4] Loading Whisper model '{model_size}' on CPU (first run downloads it, free)...")
    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    logf("[2/4] Transcribing audio (word timestamps on)...")
    segments, _info = model.transcribe(audio,
                                       word_timestamps=True, vad_filter=True)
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
def run_pipeline(inp, outdir, model="base", clips=3, min_len=15, max_len=45,
                 captions=True, vertical=True, smart_crop=True, logf=print):
    os.makedirs(outdir, exist_ok=True)
    dur, w, h = probe(inp)
    logf(f"Input: {inp}  ({dur:.1f}s, {w}x{h})")
    if dur < min_len:
        logf("Video shorter than min clip length - exporting the whole thing as one clip.")
        clips = 1
        min_len = max(3.0, dur * 0.9)
    ff = get_ffmpeg()
    tmpdir = os.path.join(tempfile.mkdtemp(prefix="clipforge_"), )
    wav = os.path.join(tmpdir, "audio16k.wav")
    subprocess.run([ff, "-y", "-i", inp, "-vn", "-ac", "1", "-ar", "16000",
                    "-c:a", "pcm_s16le", wav], capture_output=True, check=True)
    data, sr = read_wav_mono(wav)

    segs = []
    used_whisper = True
    try:
        segs = transcribe(data, sr, model, logf)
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
        ok = render_clip(inp, c["start"], c["end"], out, vertical, smart_crop, ass, logf)
        if ok:
            made.append(out)
            logf(f"      saved {out}")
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
    p.add_argument("--no-captions", action="store_true")
    p.add_argument("--no-vertical", action="store_true")
    p.add_argument("--no-smart-crop", action="store_true")
    a = p.parse_args(argv)
    run_pipeline(a.input, a.output, a.model, a.clips, a.min_len, a.max_len,
                 not a.no_captions, not a.no_vertical, not a.no_smart_crop, logf=print)
    return 0


# --------------------------------------------------------------------------- #
# GUI
# --------------------------------------------------------------------------- #
def gui():
    import queue
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    class App:
        def __init__(self, root):
            self.root = root
            root.title(f"{APP_NAME} - free AI clipper")
            root.geometry("720x560")
            self.q = queue.Queue()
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
            self.vars["captions"] = tk.BooleanVar(value=True)
            self.vars["vertical"] = tk.BooleanVar(value=True)
            self.vars["smart"] = tk.BooleanVar(value=True)
            ttk.Checkbutton(opt, text="Burn captions", variable=self.vars["captions"]
                            ).grid(row=2, column=0, sticky="w", pady=(6, 0))
            ttk.Checkbutton(opt, text="Vertical 9:16", variable=self.vars["vertical"]
                            ).grid(row=2, column=1, sticky="w", pady=(6, 0))
            ttk.Checkbutton(opt, text="Face-aware crop", variable=self.vars["smart"]
                            ).grid(row=2, column=2, sticky="w", pady=(6, 0), columnspan=2)
            self.btn = ttk.Button(frm, text="Start clipping", command=self.start)
            self.btn.grid(row=3, column=0, columnspan=3, pady=8)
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
                    self.logw.configure(state="normal")
                    self.logw.insert("end", msg + "\n")
                    self.logw.see("end")
                    self.logw.configure(state="disabled")
            except queue.Empty:
                pass
            self.root.after(150, self.poll)

        def start(self):
            inp = self.vars["input"].get()
            if not inp or not os.path.exists(inp):
                messagebox.showerror(APP_NAME, "Pick a video file first.")
                return
            out = self.vars["output"].get() or os.path.join(os.path.dirname(inp), "clips")
            self.btn.configure(state="disabled")
            threading.Thread(target=self.worker, args=(inp, out), daemon=True).start()

        def worker(self, inp, out):
            try:
                made = run_pipeline(
                    inp, out,
                    model=self.vars["model"].get(),
                    clips=int(self.vars["clips"].get()),
                    min_len=float(self.vars["minlen"].get()),
                    max_len=float(self.vars["maxlen"].get()),
                    captions=self.vars["captions"].get(),
                    vertical=self.vars["vertical"].get(),
                    smart_crop=self.vars["smart"].get(),
                    logf=self.log)
                self.log("")
                self.log("DONE. Clips:")
                for m in made:
                    self.log("  " + m)
            except Exception as e:  # noqa: BLE001
                self.log(f"ERROR: {e}")
            finally:
                self.root.after(0, lambda: self.btn.configure(state="normal"))

    root = tk.Tk()
    App(root)
    root.mainloop()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        sys.exit(cli())
    gui()