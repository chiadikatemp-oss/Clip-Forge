#!/usr/bin/env python3
"""
ClipForge Studio Server — lightweight local HTTP backend (pure Python stdlib)
powering the desktop HTML5 studio UI with zero-copy byte-range video streaming.
"""
import atexit
import gzip
import hashlib
import json
import mimetypes
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import clipforge_engine as eng

_DISCONNECT_ERRORS = (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError, socket.timeout)
_CAPS_LOCK = threading.Lock()
_CAPS_CACHE = None
_STATIC_LOCK = threading.Lock()
_STATIC_CACHE = {}  # abs_path -> (mtime_ns, size, raw_bytes, gz_bytes, etag, ctype)
_COMPRESSIBLE_EXTS = frozenset({".html", ".css", ".js", ".json", ".svg", ".txt", ".xml"})

mimetypes.add_type("video/mp4", ".mp4")
mimetypes.add_type("video/quicktime", ".mov")
mimetypes.add_type("video/webm", ".webm")
mimetypes.add_type("video/x-matroska", ".mkv")
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")


def get_studio_dir():
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        cand = os.path.join(sys._MEIPASS, "studio")
        if os.path.isdir(cand):
            return cand
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "studio")


class StudioState:
    def __init__(self):
        self.lock = threading.RLock()
        self.temp_root = tempfile.mkdtemp(prefix="clipforge_studio_")
        self.uploads_dir = os.path.join(self.temp_root, "uploads")
        self.yt_dir = os.path.join(self.temp_root, "youtube")
        os.makedirs(self.uploads_dir, exist_ok=True)
        os.makedirs(self.yt_dir, exist_ok=True)
        self.tokens = {}         # token -> abs file path
        self.path_to_token = {}  # abs file path -> token
        self.jobs = {}           # job_id -> dict
        self.project = None      # active project dict
        self.selected_video = None  # {"path", "name", "size", "duration", "width", "height", "token"}
        self.last_outdir = ""
        self.next_manual_id = 1
        atexit.register(self.cleanup)

    def active_heavy_jobs(self):
        heavy = {"analyze", "export"}
        with self.lock:
            return sum(1 for j in self.jobs.values() if j.get("status") == "running" and j.get("kind") in heavy)

    def cleanup(self):
        shutil.rmtree(self.temp_root, ignore_errors=True)

    def register_file(self, path):
        abs_p = os.path.abspath(path)
        with self.lock:
            existing = self.path_to_token.get(abs_p)
            if existing:
                return existing
            tok = secrets.token_urlsafe(16)
            self.tokens[tok] = abs_p
            self.path_to_token[abs_p] = tok
            return tok

    def resolve_token(self, tok):
        with self.lock:
            p = self.tokens.get(tok)
        if p and os.path.isfile(p):
            return p
        return None

    def new_job(self, kind, label):
        jid = secrets.token_hex(8)
        job = {
            "id": jid,
            "kind": kind,
            "label": label,
            "status": "running",
            "progress": 0,
            "stage": "Starting...",
            "started_at": time.time(),
            "finished_at": None,
            "logs": [],
            "error": None,
            "result": None,
            "cancel_event": threading.Event(),
        }
        with self.lock:
            self.jobs[jid] = job
            self._prune_jobs_locked()
        return job

    def _prune_jobs_locked(self, max_finished=40):
        finished = [
            (j.get("finished_at") or j["started_at"], jid)
            for jid, j in self.jobs.items()
            if j["status"] != "running"
        ]
        if len(finished) <= max_finished:
            return
        finished.sort()
        for _ts, jid in finished[:-max_finished]:
            self.jobs.pop(jid, None)

    def set_project(self, new_proj):
        """Swap active project and asynchronously clean up replaced temp work_dir."""
        old_wd = None
        with self.lock:
            old = self.project
            self.project = new_proj
            if old and not old.get("is_demo"):
                cand = old.get("work_dir") or ""
                if (
                    cand
                    and cand != (new_proj or {}).get("work_dir")
                    and os.path.abspath(cand).startswith(os.path.abspath(self.temp_root) + os.sep)
                ):
                    old_wd = cand
        if old_wd and os.path.isdir(old_wd):
            threading.Thread(
                target=lambda p=old_wd: shutil.rmtree(p, ignore_errors=True),
                daemon=True,
            ).start()

    def job_log(self, job, msg):
        line = str(msg).encode("ascii", "replace").decode("ascii")
        with self.lock:
            job["logs"].append(line)
            if len(job["logs"]) > 400:
                job["logs"] = job["logs"][-400:]

    def job_progress(self, job, pct, stage=None):
        with self.lock:
            job["progress"] = max(0, min(100, int(pct)))
            if stage is not None:
                job["stage"] = str(stage)

    def serialize_job(self, job):
        with self.lock:
            elapsed = (job["finished_at"] or time.time()) - job["started_at"]
            return {
                "id": job["id"],
                "kind": job["kind"],
                "label": job["label"],
                "status": job["status"],
                "progress": job["progress"],
                "stage": job["stage"],
                "elapsed": round(elapsed, 1),
                "logs": list(job["logs"]),
                "error": job["error"],
                "result": job["result"],
            }

    def serialize_project(self):
        with self.lock:
            p = self.project
            if not p:
                return None
            is_demo = bool(p.get("is_demo"))
            vid_token = "" if is_demo else self.register_file(p["video_path"])
            clips_out = []
            for c in p["clips"]:
                c_copy = {k: v for k, v in c.items() if k != "thumb_path"}
                c_copy["has_thumb"] = bool(c.get("thumb_path") and os.path.isfile(c["thumb_path"]))
                clips_out.append(c_copy)
            default_out = p.get("default_outdir") or self.last_outdir or (
                os.path.join(os.path.dirname(p["video_path"]), "clips") if not is_demo else os.path.join(self.temp_root, "demo_clips")
            )
            return {
                "is_demo": is_demo,
                "video_name": p["video_name"],
                "video_path": p["video_path"],
                "video_url": f"/api/media/{vid_token}" if vid_token else "",
                "duration": p["duration"],
                "width": p["width"],
                "height": p["height"],
                "fps": p["fps"],
                "language": p["language"],
                "language_probability": p["language_probability"],
                "model": p["model"],
                "topic_prompt": p["topic_prompt"],
                "used_whisper": p["used_whisper"],
                "range_start": p.get("range_start", 0.0),
                "range_end": p.get("range_end", p["duration"]),
                "default_outdir": default_out,
                "segments": p["segments"],
                "clips": clips_out,
            }


def _native_pick_file(title="Choose a video file", filetypes=None):
    """Open native OS file dialog via tkinter (returns path or None)."""
    if sys.platform != "win32" and not os.environ.get("DISPLAY") and sys.platform != "darwin":
        return None, False
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        try:
            root.attributes("-topmost", True)
        except Exception:
            pass
        ft = filetypes or [
            ("Video files", "*.mp4 *.mov *.mkv *.avi *.webm *.m4v"),
            ("All files", "*.*"),
        ]
        path = filedialog.askopenfilename(title=title, filetypes=ft)
        root.destroy()
        return (path or ""), True
    except Exception:
        return None, False


def _native_pick_folder(title="Choose output folder"):
    if sys.platform != "win32" and not os.environ.get("DISPLAY") and sys.platform != "darwin":
        return None, False
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        try:
            root.attributes("-topmost", True)
        except Exception:
            pass
        path = filedialog.askdirectory(title=title)
        root.destroy()
        return (path or ""), True
    except Exception:
        return None, False


def _build_demo_project():
    """Sample interactive project so users can explore the full studio UI immediately."""
    script = [
        (4.0, 22.5, "Would you have thought ten years ago that a single open source tool would reach 2,000 contributors? Definitely not. We started with zero funding, wrote the code on a laptop, and today over 165 people work on it full time."),
        (23.2, 41.0, "Here is the number one secret about local AI video tools: why wait twenty minutes uploading gigabytes to someone else's server when your own computer can render 1080p clips offline with no watermark?"),
        (42.0, 62.5, "Most people think viral shorts need complicated editing. Actually, three things do 90 percent of the work: a sharp hook in the first two seconds, clean word-by-word captions, and cutting dead-air silence so pacing never drops."),
        (63.5, 81.0, "What happens when cloud accounts switch off overnight? You lose control of your own recordings. That is why keeping your files on your own drive matters more now than ever before."),
    ]
    segments = []
    for sa, sb, txt in script:
        toks = txt.split()
        step = (sb - sa) / max(1, len(toks))
        words = []
        for k, tok in enumerate(toks):
            ws = round(sa + k * step, 3)
            we = round(ws + step * 0.92, 3)
            words.append({"start": ws, "end": we, "word": tok})
        segments.append({"start": sa, "end": sb, "text": txt, "words": words})

    meta = [
        ("From zero funding to 2,000 contributors", "Would you have thought 10 years ago...", 84,
         "Story Arc", "Origin hook, engaging question, concrete numbers/details.", 0),
        ("The number one secret about local AI", "Why wait 20 minutes uploading gigabytes?", 88,
         "Hard Truth", "Strong opening hook, engaging question, concrete numbers/details.", 1),
        ("Three things that do 90% of viral shorts", "Most people think viral shorts need complicated editing.", 79,
         "Listicle", "Contrarian opening hook, multi-step breakdown, tight pacing.", 2),
        ("What happens when accounts switch off?", "What happens when cloud accounts switch off overnight?", 74,
         "Q&A Breakdown", "Engaging question, clear payoff at the close.", 3),
    ]
    clips = []
    for rank, (title, hook, score, arch, reason, seg_idx) in enumerate(meta, 1):
        seg = segments[seg_idx]
        c_words = [dict(w, deleted=False) for w in seg["words"]]
        niches = [lbl for _nid, lbl, _sc, _tags in eng.detect_clip_niches(seg["text"], "", title)[:2]]
        clips.append({
            "id": f"demo_{rank}",
            "rank": rank,
            "start": seg["start"],
            "end": seg["end"],
            "score": score,
            "archetype": arch,
            "title": title,
            "hook": hook,
            "reason": reason,
            "text": seg["text"],
            "niches": niches,
            "caption_platform": "all",
            "caption_tone": "viral",
            "caption_variant": rank - 1,
            "social_caption": eng.generate_social_caption(
                title, hook, seg["text"], platform="all", tone="viral", variant=rank - 1,
            ),
            "words": c_words,
            "settings": dict(eng.DEFAULT_CLIP_SETTINGS),
            "thumb_path": "",
        })
    eng.reannotate_storyline(clips)
    for c in clips:
        if c.get("story_link"):
            c["reason"] = f"{c['story_part']} ({c['story_role']}): {c['reason'].rstrip('.')}. {c['story_link']}"

    return {
        "is_demo": True,
        "video_path": "demo_interview_1080p.mp4",
        "video_name": "founder-interview-demo.mp4",
        "duration": 90.0,
        "width": 1920,
        "height": 1080,
        "fps": 30.0,
        "language": "en",
        "language_probability": 0.99,
        "model": "base",
        "topic_prompt": "",
        "used_whisper": True,
        "work_dir": "",
        "wav_path": "",
        "range_start": 0.0,
        "range_end": 90.0,
        "segments": segments,
        "clips": clips,
    }


def _check_capabilities(refresh=False):
    global _CAPS_CACHE
    with _CAPS_LOCK:
        if _CAPS_CACHE is not None and not refresh:
            return dict(_CAPS_CACHE)
    caps = {
        "yt_dlp": False,
        "yt_dlp_ejs": False,
        "twitch": False,
        "js_runtime": None,
        "js_runtimes": [],
        "native_dialog": False,
        "ffmpeg": False,
        "whisper": False,
    }
    try:
        __import__("yt_dlp")
        caps["yt_dlp"] = True
        caps["twitch"] = True
    except Exception:
        pass
    try:
        __import__("yt_dlp_ejs")
        caps["yt_dlp_ejs"] = True
    except Exception:
        pass
    try:
        rts = list(eng.find_js_runtimes().keys())
        caps["js_runtimes"] = rts
        caps["js_runtime"] = rts[0] if rts else None
    except Exception:
        pass
    try:
        eng.get_ffmpeg()
        caps["ffmpeg"] = True
    except Exception:
        pass
    try:
        __import__("faster_whisper")
        caps["whisper"] = True
    except Exception:
        pass
    caps["native_dialog"] = bool(
        sys.platform == "win32" or sys.platform == "darwin" or os.environ.get("DISPLAY")
    )
    with _CAPS_LOCK:
        _CAPS_CACHE = dict(caps)
    return caps


def _resolve_writable_outdir(requested, video_path, is_link_source=False):
    """Expand and verify an export folder is writable, falling back if OS blocks default Videos."""
    raw = str(requested or "").strip().strip('"').strip("'")
    candidates = []
    if raw:
        exp = os.path.expandvars(os.path.expanduser(raw))
        if not os.path.isabs(exp):
            base_dir = os.path.dirname(os.path.abspath(video_path)) if video_path else os.getcwd()
            exp = os.path.join(base_dir, exp)
        candidates.append(os.path.abspath(exp))
    home = os.path.expanduser("~")
    if is_link_source or not candidates:
        candidates.extend([
            os.path.join(home, "Videos", "ClipForge_Clips"),
            os.path.join(home, "Downloads", "ClipForge_Clips"),
            os.path.join(home, "ClipForge_Clips"),
        ])
    if video_path:
        candidates.append(os.path.join(os.path.dirname(os.path.abspath(video_path)), "clips"))

    seen = set()
    last_err = None
    for idx, cand in enumerate(candidates):
        norm = os.path.normcase(os.path.abspath(cand))
        if norm in seen:
            continue
        seen.add(norm)
        try:
            os.makedirs(cand, exist_ok=True)
            probe_f = os.path.join(cand, f".cf_write_test_{os.getpid()}_{threading.get_ident() & 0xffff:x}")
            with open(probe_f, "wb") as tf:
                tf.write(b"1")
            os.remove(probe_f)
            return cand, (idx > 0 and bool(raw))
        except OSError as e:
            last_err = e
    raise OSError(f"Cannot write to export folder '{raw or 'clips'}': {last_err}")


def make_handler(state: StudioState, studio_dir: str):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = 120

        def setup(self):
            super().setup()
            try:
                self.request.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            except Exception:
                pass

        def handle(self):
            try:
                super().handle()
            except _DISCONNECT_ERRORS:
                pass

        def log_message(self, fmt, *args):
            # Keep Windows console quiet unless debugging
            if os.environ.get("CLIPFORGE_HTTP_LOG"):
                super().log_message(fmt, *args)

        def _send_json(self, payload, status=200):
            raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
            self._send_bytes(raw, "application/json; charset=utf-8", status, {"Cache-Control": "no-store"})

        def _send_bytes(self, raw, ctype, status=200, extra_headers=None):
            try:
                self.send_response(status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(raw)))
                if extra_headers:
                    for k, v in extra_headers.items():
                        self.send_header(k, v)
                self.end_headers()
                if raw:
                    self.wfile.write(raw)
            except _DISCONNECT_ERRORS:
                pass

        def _read_json(self):
            raw_len = self.headers.get("Content-Length") or "0"
            try:
                length = int(raw_len)
            except ValueError as e:
                raise ValueError("Invalid Content-Length header") from e
            if length < 0:
                raise ValueError("Invalid Content-Length header")
            if length == 0:
                return {}
            if length > 16 * 1024 * 1024:
                raise ValueError("Request body too large (max 16 MB)")
            raw = self.rfile.read(length)
            if not raw.strip():
                return {}
            try:
                return json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as e:
                raise ValueError(f"Invalid JSON request body: {e}") from e

        def _stream_file(self, path, download_name=None):
            if not os.path.isfile(path):
                self._send_json({"error": "File not found"}, 404)
                return
            size = os.path.getsize(path)
            ctype, _ = mimetypes.guess_type(path)
            ctype = ctype or "application/octet-stream"
            rng = self.headers.get("Range")
            start, end = 0, size - 1
            status = HTTPStatus.OK
            if rng and rng.startswith("bytes=") and size > 0:
                try:
                    spec = rng[6:].split(",")[0].strip()
                    a_s, b_s = spec.split("-", 1)
                    if a_s == "":
                        suffix = int(b_s)
                        start = max(0, size - suffix)
                    else:
                        start = int(a_s)
                        if b_s:
                            end = int(b_s)
                        elif not download_name and (size - start) > 4 * 1024 * 1024:
                            # Cap open-ended streaming Range responses to 4 MB so browser
                            # <video> buffering never pins huge HTTP/1.1 sockets and stalls API calls.
                            end = start + (4 * 1024 * 1024) - 1
                        else:
                            end = size - 1
                    end = min(end, size - 1)
                    if start > end or start < 0:
                        self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                        self.send_header("Content-Range", f"bytes */{size}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    status = HTTPStatus.PARTIAL_CONTENT
                except Exception:
                    start, end = 0, size - 1
                    status = HTTPStatus.OK

            length = max(0, end - start + 1) if size > 0 else 0
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(length))
            if status == HTTPStatus.PARTIAL_CONTENT:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            if download_name:
                safe_dl = eng.sanitize_filename(download_name, "clip")
                self.send_header("Content-Disposition", f'attachment; filename="{safe_dl}"')
                self.send_header("Cache-Control", "no-cache")
            else:
                self.send_header("Cache-Control", "private, max-age=300")
            self.end_headers()

            if length == 0:
                return
            try:
                with open(path, "rb") as f:
                    f.seek(start)
                    rem = length
                    while rem > 0:
                        chunk = f.read(min(512 * 1024, rem))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        rem -= len(chunk)
            except _DISCONNECT_ERRORS:
                pass

        def _serve_static(self, rel_path):
            rel_path = rel_path.lstrip("/") or "index.html"
            if ".." in rel_path or rel_path.startswith("."):
                self._send_json({"error": "Forbidden"}, 403)
                return
            full = os.path.abspath(os.path.join(studio_dir, rel_path))
            base = os.path.abspath(studio_dir)
            if not (full == base or full.startswith(base + os.sep)) or not os.path.isfile(full):
                self._send_json({"error": "Not found"}, 404)
                return
            st = os.stat(full)
            with _STATIC_LOCK:
                entry = _STATIC_CACHE.get(full)
            if not entry or entry[0] != st.st_mtime_ns or entry[1] != st.st_size:
                ctype, _ = mimetypes.guess_type(full)
                ctype = ctype or "application/octet-stream"
                with open(full, "rb") as f:
                    raw = f.read()
                ext = os.path.splitext(full)[1].lower()
                gz = gzip.compress(raw, compresslevel=6) if (ext in _COMPRESSIBLE_EXTS and len(raw) >= 1024) else None
                etag = f'"{hashlib.md5(raw).hexdigest()[:16]}"'
                entry = (st.st_mtime_ns, st.st_size, raw, gz, etag, ctype)
                with _STATIC_LOCK:
                    _STATIC_CACHE[full] = entry
            _mt, _sz, raw, gz, etag, ctype = entry
            if self.headers.get("If-None-Match") == etag:
                self._send_bytes(b"", ctype, HTTPStatus.NOT_MODIFIED, {
                    "ETag": etag,
                    "Cache-Control": "no-cache",
                    "Vary": "Accept-Encoding",
                })
                return
            ae = (self.headers.get("Accept-Encoding") or "").lower()
            hdrs = {"Cache-Control": "no-cache", "ETag": etag, "Vary": "Accept-Encoding"}
            if gz is not None and "gzip" in ae:
                hdrs["Content-Encoding"] = "gzip"
                self._send_bytes(gz, ctype, 200, hdrs)
            else:
                self._send_bytes(raw, ctype, 200, hdrs)

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/api/health":
                return self._send_json({
                    "ok": True,
                    "app": eng.APP_NAME,
                    "version": eng.APP_VERSION,
                    "capabilities": _check_capabilities(),
                })

            if path == "/api/meta":
                kit = eng.load_brand_kit()
                return self._send_json({
                    "app": eng.APP_NAME,
                    "version": eng.APP_VERSION,
                    "languages": [{"code": c, "label": l} for c, l in eng.LANGUAGES],
                    "reframe_modes": [{"key": k, "label": l} for k, l in eng.REFRAME_CHOICES],
                    "caption_styles": eng.CAPTION_STYLES,
                    "aspects": list(eng.ASPECT_RATIOS.keys()),
                    "default_settings": eng.DEFAULT_CLIP_SETTINGS,
                    "brand_kit": self._public_brand(kit),
                    "capabilities": _check_capabilities(),
                    "selected_video": state.selected_video,
                    "project": state.serialize_project(),
                })

            if path == "/api/brand":
                return self._send_json(self._public_brand(eng.load_brand_kit()))

            if path == "/api/brand/logo":
                kit = eng.load_brand_kit()
                lp = kit.get("logo_path") or ""
                if lp and os.path.isfile(lp):
                    return self._stream_file(lp)
                return self._send_json({"error": "No logo set"}, 404)

            if path == "/api/project":
                return self._send_json({"project": state.serialize_project()})

            if path.startswith("/api/jobs/"):
                jid = path[len("/api/jobs/"):].strip("/")
                with state.lock:
                    job = state.jobs.get(jid)
                if not job:
                    return self._send_json({"error": "Job not found"}, 404)
                return self._send_json(state.serialize_job(job))

            if path.startswith("/api/media/"):
                tok = path[len("/api/media/"):].strip("/")
                fp = state.resolve_token(tok)
                if not fp:
                    return self._send_json({"error": "Media not found"}, 404)
                return self._stream_file(fp)

            if path.startswith("/api/download/"):
                tok = path[len("/api/download/"):].strip("/")
                fp = state.resolve_token(tok)
                if not fp:
                    return self._send_json({"error": "File not found"}, 404)
                return self._stream_file(fp, download_name=os.path.basename(fp))

            if path.startswith("/api/thumb/"):
                cid = path[len("/api/thumb/"):].strip("/")
                with state.lock:
                    proj = state.project
                    tpath = ""
                    if proj:
                        for c in proj["clips"]:
                            if c["id"] == cid:
                                tpath = c.get("thumb_path") or ""
                                break
                if tpath and os.path.isfile(tpath):
                    return self._stream_file(tpath)
                return self._send_json({"error": "Thumbnail not found"}, 404)

            if path in ("/", "/index.html"):
                return self._serve_static("index.html")
            return self._serve_static(path)

        def _public_brand(self, kit):
            out = dict(kit)
            lp = out.get("logo_path") or ""
            out["has_logo"] = bool(lp and os.path.isfile(lp))
            out["logo_name"] = os.path.basename(lp) if out["has_logo"] else ""
            out["logo_url"] = f"/api/brand/logo?v={int(os.path.getmtime(lp))}" if out["has_logo"] else ""
            return out

        def _set_selected_video(self, video_path, display_name=None, source_url=None):
            abs_p = os.path.abspath(video_path)
            if not os.path.isfile(abs_p):
                raise FileNotFoundError(f"File not found: {video_path}")
            dur, w, h = 0.0, 0, 0
            try:
                dur, w, h = eng.probe(abs_p)
            except Exception:
                pass
            tok = state.register_file(abs_p)
            if source_url:
                home = os.path.expanduser("~")
                vid_dir = os.path.join(home, "Videos") if os.path.isdir(os.path.join(home, "Videos")) else (
                    os.path.join(home, "Downloads") if os.path.isdir(os.path.join(home, "Downloads")) else os.path.dirname(abs_p)
                )
                default_out = os.path.join(vid_dir, "ClipForge_Clips")
            else:
                default_out = os.path.join(os.path.dirname(abs_p), "clips")
            info = {
                "path": abs_p,
                "name": str(display_name).strip() if display_name else os.path.basename(abs_p),
                "filename": os.path.basename(abs_p),
                "source_url": source_url or "",
                "source_kind": eng.detect_link_source(source_url) if source_url else "file",
                "size": os.path.getsize(abs_p),
                "duration": round(dur, 3),
                "width": w,
                "height": h,
                "token": tok,
                "url": f"/api/media/{tok}",
                "default_outdir": default_out,
            }
            with state.lock:
                state.selected_video = info
            return info

        def do_POST(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)

            try:
                if path == "/api/pick-file":
                    chosen, avail = _native_pick_file()
                    if not avail:
                        return self._send_json({"available": False, "video": None})
                    if not chosen:
                        return self._send_json({"available": True, "cancelled": True, "video": None})
                    return self._send_json({"available": True, "video": self._set_selected_video(chosen)})

                if path == "/api/select-path":
                    body = self._read_json()
                    vp = str(body.get("path") or "").strip().strip('"')
                    if not vp or not os.path.isfile(vp):
                        return self._send_json({"error": "Video file not found at that path."}, 400)
                    return self._send_json({"video": self._set_selected_video(vp)})

                if path == "/api/pick-folder":
                    chosen, avail = _native_pick_folder()
                    if not avail:
                        return self._send_json({"available": False, "path": ""})
                    if chosen:
                        with state.lock:
                            state.last_outdir = chosen
                    return self._send_json({"available": True, "path": chosen or ""})

                if path == "/api/open-folder":
                    body = self._read_json()
                    folder = str(body.get("path") or state.last_outdir or "").strip()
                    if not folder or not os.path.isdir(folder):
                        return self._send_json({"error": "Folder does not exist yet."}, 400)
                    if sys.platform == "win32":
                        os.startfile(folder)  # type: ignore[attr-defined]
                    elif sys.platform == "darwin":
                        subprocess.Popen(["open", folder])
                    elif shutil.which("xdg-open"):
                        subprocess.Popen(["xdg-open", folder])
                    return self._send_json({"ok": True})

                if path == "/api/upload":
                    raw_name = (qs.get("name") or ["video.mp4"])[0]
                    ext = os.path.splitext(raw_name)[1].lower() or ".mp4"
                    if ext not in (".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v"):
                        ext = ".mp4"
                    stem = eng.sanitize_filename(os.path.splitext(raw_name)[0], "video")
                    dest = os.path.join(state.uploads_dir, f"{stem}_{secrets.token_hex(3)}{ext}")
                    try:
                        length = int(self.headers.get("Content-Length") or 0)
                    except ValueError:
                        return self._send_json({"error": "Invalid Content-Length"}, 400)
                    if length <= 0:
                        return self._send_json({"error": "Empty upload"}, 400)
                    try:
                        self.request.settimeout(900)
                    except Exception:
                        pass
                    part = dest + ".part"
                    try:
                        with open(part, "wb") as f:
                            rem = length
                            while rem > 0:
                                chunk = self.rfile.read(min(2 * 1024 * 1024, rem))
                                if not chunk:
                                    break
                                f.write(chunk)
                                rem -= len(chunk)
                        if rem != 0:
                            try:
                                os.remove(part)
                            except OSError:
                                pass
                            return self._send_json({"error": "Upload interrupted before finishing."}, 400)
                        os.replace(part, dest)
                    except BaseException:
                        try:
                            if os.path.isfile(part):
                                os.remove(part)
                        except OSError:
                            pass
                        raise
                    return self._send_json({"video": self._set_selected_video(dest, display_name=os.path.basename(raw_name))})

                if path == "/api/brand":
                    body = self._read_json()
                    if body.get("clear_logo"):
                        body["logo_path"] = ""
                    kit = eng.save_brand_kit(body)
                    return self._send_json(self._public_brand(kit))

                if path == "/api/brand/pick-logo":
                    chosen, avail = _native_pick_file(
                        title="Choose Brand Kit logo image",
                        filetypes=[("Image files", "*.png *.jpg *.jpeg *.webp"), ("All files", "*.*")],
                    )
                    if not avail:
                        return self._send_json({"available": False})
                    if not chosen:
                        return self._send_json({"available": True, "cancelled": True})
                    ext = os.path.splitext(chosen)[1].lower() or ".png"
                    dest = os.path.join(eng.get_config_dir(), f"brand_logo{ext}")
                    shutil.copy2(chosen, dest)
                    kit = eng.save_brand_kit({"logo_path": dest})
                    return self._send_json({"available": True, "brand_kit": self._public_brand(kit)})

                if path == "/api/brand/logo":
                    raw_name = (qs.get("name") or ["logo.png"])[0]
                    ext = os.path.splitext(raw_name)[1].lower() or ".png"
                    if ext not in (".png", ".jpg", ".jpeg", ".webp"):
                        ext = ".png"
                    length = int(self.headers.get("Content-Length") or 0)
                    if length <= 0 or length > 20 * 1024 * 1024:
                        return self._send_json({"error": "Logo must be between 1 B and 20 MB"}, 400)
                    dest = os.path.join(eng.get_config_dir(), f"brand_logo{ext}")
                    part = dest + ".part"
                    try:
                        with open(part, "wb") as f:
                            rem = length
                            while rem > 0:
                                chunk = self.rfile.read(min(262144, rem))
                                if not chunk:
                                    break
                                f.write(chunk)
                                rem -= len(chunk)
                        if rem != 0:
                            try:
                                os.remove(part)
                            except OSError:
                                pass
                            return self._send_json({"error": "Logo upload interrupted."}, 400)
                        os.replace(part, dest)
                    except BaseException:
                        if os.path.isfile(part):
                            try:
                                os.remove(part)
                            except OSError:
                                pass
                        raise
                    kit = eng.save_brand_kit({"logo_path": dest})
                    return self._send_json({"brand_kit": self._public_brand(kit)})

                if path == "/api/demo":
                    state.set_project(_build_demo_project())
                    return self._send_json({"project": state.serialize_project()})

                if path in ("/api/youtube/info", "/api/import-url/info"):
                    body = self._read_json()
                    raw_url = str(body.get("url") or "").strip()
                    browser = str(body.get("cookies_from_browser") or "").strip().lower()
                    if browser not in eng.YOUTUBE_COOKIE_BROWSERS:
                        browser = ""
                    try:
                        norm_url = eng.normalize_video_url(raw_url)
                    except ValueError as ve:
                        return self._send_json({"error": str(ve)}, 400)
                    try:
                        meta = eng.probe_video_url(norm_url, cookies_from_browser=browser or None)
                        meta["source_kind"] = eng.detect_link_source(norm_url)
                        tw = eng.extract_twitch_info(norm_url)
                        if tw and tw.get("start_s") is not None:
                            meta["start_hint"] = tw["start_s"]
                        return self._send_json({"info": meta})
                    except Exception as e:
                        return self._send_json({"error": str(e)}, 400)

                if path in ("/api/youtube", "/api/import-url"):
                    body = self._read_json()
                    raw_url = str(body.get("url") or "").strip()
                    quality = str(body.get("quality") or "1080p").strip().lower()
                    if quality not in eng.YOUTUBE_QUALITIES:
                        quality = "1080p"
                    browser = str(body.get("cookies_from_browser") or "").strip().lower()
                    if browser not in eng.YOUTUBE_COOKIE_BROWSERS:
                        browser = ""
                    range_start = body.get("range_start")
                    range_end = body.get("range_end")
                    try:
                        norm_url = eng.normalize_video_url(raw_url)
                    except ValueError as ve:
                        return self._send_json({"error": str(ve)}, 400)

                    src_kind = eng.detect_link_source(norm_url)
                    src_label = "Twitch" if src_kind == "twitch" else ("YouTube" if src_kind == "youtube" else "Link")
                    job = state.new_job(src_kind, f"Import from {src_label}")

                    def _run_yt():
                        try:
                            state.job_progress(job, 4, f"Fetching {src_label} info...")
                            fp, title = eng.download_video_url(
                                norm_url, state.yt_dir,
                                logf=lambda m: state.job_log(job, m),
                                progress_cb=lambda p, s: state.job_progress(job, p, s),
                                cancel_event=job["cancel_event"],
                                quality=quality,
                                cookies_from_browser=browser or None,
                                range_start=range_start,
                                range_end=range_end,
                            )
                            info = self._set_selected_video(
                                fp, display_name=title, source_url=norm_url,
                            )
                            tw = eng.extract_twitch_info(norm_url)
                            if tw and tw.get("start_s") is not None:
                                info["start_hint"] = tw["start_s"]
                            with state.lock:
                                job["status"] = "done"
                                job["progress"] = 100
                                job["stage"] = f"Ready: {title}"
                                job["result"] = {"video": info}
                                job["finished_at"] = time.time()
                        except InterruptedError:
                            with state.lock:
                                job["status"] = "cancelled"
                                job["stage"] = "Import cancelled"
                                job["finished_at"] = time.time()
                        except Exception as e:
                            with state.lock:
                                job["status"] = "error"
                                job["error"] = str(e)
                                job["stage"] = "Import failed"
                                job["finished_at"] = time.time()
                            state.job_log(job, f"ERROR: {e}")

                    threading.Thread(target=_run_yt, daemon=True).start()
                    return self._send_json({"job": state.serialize_job(job)})

                if path == "/api/analyze":
                    if state.active_heavy_jobs() >= 2:
                        return self._send_json({"error": "Two analysis/export jobs are already running. Wait a moment or cancel one first."}, 429)
                    body = self._read_json()
                    vp = str(body.get("video_path") or "").strip()
                    if not vp and state.selected_video:
                        vp = state.selected_video["path"]
                    if not vp or not os.path.isfile(vp):
                        return self._send_json({"error": "Choose a video file first."}, 400)

                    model = str(body.get("model") or "base")
                    clips_n = max(1, min(15, int(body.get("clips") or 6)))
                    min_len = max(5.0, float(body.get("min_len") or 25))
                    max_len = max(min_len + 5.0, float(body.get("max_len") or 65))
                    language = str(body.get("language") or "auto")
                    topic = str(body.get("topic_prompt") or "")
                    r_start = body.get("range_start")
                    r_end = body.get("range_end")
                    use_vad = bool(body.get("use_vad", True))
                    reframe = eng.normalize_reframe(body.get("reframe") or "auto")
                    aspect = str(body.get("aspect") or "9:16")
                    caption_style = str(body.get("caption_style") or "bold")

                    job = state.new_job("analyze", f"Analyzing {os.path.basename(vp)}")
                    work_dir = os.path.join(state.temp_root, f"proj_{job['id']}")
                    sel_snap = None
                    if state.selected_video and state.selected_video.get("path"):
                        if os.path.normcase(os.path.abspath(state.selected_video["path"])) == os.path.normcase(os.path.abspath(vp)):
                            sel_snap = dict(state.selected_video)

                    def _run_analyze():
                        try:
                            proj = eng.analyze_video(
                                vp, model=model, clips=clips_n,
                                min_len=min_len, max_len=max_len,
                                language=language, topic_prompt=topic,
                                range_start=r_start, range_end=r_end,
                                use_vad=use_vad,
                                logf=lambda m: state.job_log(job, m),
                                progress_cb=lambda p, s: state.job_progress(job, p, s),
                                cancel_event=job["cancel_event"],
                                default_settings={
                                    "reframe": reframe,
                                    "aspect": aspect,
                                    "caption_style": caption_style,
                                },
                                work_dir=work_dir,
                            )
                            if sel_snap and sel_snap.get("source_url"):
                                proj["video_name"] = sel_snap.get("name") or proj["video_name"]
                                proj["source_url"] = sel_snap["source_url"]
                                if sel_snap.get("default_outdir"):
                                    proj["default_outdir"] = sel_snap["default_outdir"]
                                    if not state.last_outdir:
                                        state.last_outdir = sel_snap["default_outdir"]
                            state.set_project(proj)
                            with state.lock:
                                job["status"] = "done"
                                job["progress"] = 100
                                job["stage"] = f"Curated {len(proj['clips'])} connected clips (in timeline order)"
                                job["result"] = {"project": state.serialize_project()}
                                job["finished_at"] = time.time()
                        except InterruptedError:
                            shutil.rmtree(work_dir, ignore_errors=True)
                            with state.lock:
                                job["status"] = "cancelled"
                                job["stage"] = "Cancelled"
                                job["finished_at"] = time.time()
                        except Exception as e:
                            shutil.rmtree(work_dir, ignore_errors=True)
                            with state.lock:
                                job["status"] = "error"
                                job["error"] = str(e)
                                job["stage"] = "Analysis failed"
                                job["finished_at"] = time.time()
                            state.job_log(job, f"ERROR: {e}")

                    threading.Thread(target=_run_analyze, daemon=True).start()
                    return self._send_json({"job": state.serialize_job(job)})

                if path == "/api/project/clips":
                    body = self._read_json()
                    with state.lock:
                        proj = state.project
                        if not proj:
                            return self._send_json({"error": "No active project"}, 400)
                        sa = max(0.0, float(body.get("start", 0.0)))
                        sb = min(proj["duration"], max(sa + 1.0, float(body.get("end", sa + 20.0))))
                        cid = f"manual_{state.next_manual_id}"
                        state.next_manual_id += 1
                        # Collect words from project segments
                        raw_segs = [
                            {
                                "start": s["start"],
                                "end": s["end"],
                                "text": s["text"],
                                "words": [(w["start"], w["end"], w["word"]) for w in s.get("words", [])],
                            }
                            for s in proj["segments"]
                        ]
                        c_words = eng.collect_clip_words(raw_segs, sa, sb)
                        txt = " ".join(w["word"] for w in c_words).strip()
                        title = str(body.get("title") or "").strip() or eng._make_title(txt, len(proj["clips"]) + 1)
                        hook = eng._make_hook(txt)
                        tjpg = ""
                        if not proj.get("is_demo") and proj.get("work_dir"):
                            tdir = os.path.join(proj["work_dir"], "thumbs")
                            os.makedirs(tdir, exist_ok=True)
                            cand_jpg = os.path.join(tdir, f"{cid}.jpg")
                            if eng.extract_thumbnail(proj["video_path"], sa + 0.5, cand_jpg, width=420):
                                tjpg = cand_jpg
                        niches = [lbl for _nid, lbl, _sc, _tags in eng.detect_clip_niches(txt, proj.get("topic_prompt", ""), title)[:2]]
                        new_clip = {
                            "id": cid,
                            "rank": len(proj["clips"]) + 1,
                            "start": round(sa, 3),
                            "end": round(sb, 3),
                            "score": 80,
                            "title": title,
                            "hook": hook,
                            "reason": "Manual clip created from transcript.",
                            "text": txt,
                            "niches": niches,
                            "caption_platform": "all",
                            "caption_tone": "viral",
                            "caption_variant": len(proj["clips"]),
                            "social_caption": eng.generate_social_caption(
                                title, hook, txt, topic_prompt=proj.get("topic_prompt", ""),
                                platform="all", tone="viral", variant=len(proj["clips"]),
                            ),
                            "words": c_words,
                            "settings": dict(eng.DEFAULT_CLIP_SETTINGS),
                            "thumb_path": tjpg,
                        }
                        proj["clips"].append(new_clip)
                        eng.reannotate_storyline(proj["clips"])
                    return self._send_json({"clip_id": cid, "project": state.serialize_project()})

                if path.startswith("/api/project/clips/") and path.endswith("/caption"):
                    cid = path[len("/api/project/clips/"):-len("/caption")].strip("/")
                    body = self._read_json()
                    with state.lock:
                        proj = state.project
                        if not proj:
                            return self._send_json({"error": "No active project"}, 400)
                        clip = next((c for c in proj["clips"] if c["id"] == cid), None)
                        if not clip:
                            return self._send_json({"error": "Clip not found"}, 404)
                        plat = str(body.get("platform") or clip.get("caption_platform") or "all").lower()
                        tone = str(body.get("tone") or clip.get("caption_tone") or "viral").lower()
                        if body.get("remix"):
                            variant = int(clip.get("caption_variant", 0) or 0) + 1
                        elif "variant" in body:
                            variant = int(body.get("variant") or 0)
                        else:
                            variant = int(clip.get("caption_variant", 0) or 0)
                        active_words = [
                            w.get("word", "") for w in (clip.get("words") or [])
                            if not w.get("deleted")
                            and float(w.get("end", 0)) >= float(clip["start"])
                            and float(w.get("start", 0)) <= float(clip["end"])
                        ]
                        live_text = " ".join(active_words).strip() or clip.get("text", "")
                        topic = proj.get("topic_prompt", "")
                        caption = eng.generate_social_caption(
                            clip.get("title", ""), clip.get("hook", ""), live_text,
                            topic_prompt=topic, platform=plat, tone=tone, variant=variant,
                        )
                        niches = [lbl for _nid, lbl, _sc, _tags in eng.detect_clip_niches(live_text, topic, clip.get("title", ""))[:2]]
                        clip["caption_platform"] = plat
                        clip["caption_tone"] = tone
                        clip["caption_variant"] = variant
                        clip["niches"] = niches
                        clip["social_caption"] = caption
                    return self._send_json({
                        "social_caption": caption,
                        "platform": plat,
                        "tone": tone,
                        "variant": variant,
                        "niches": niches,
                    })

                if path in ("/api/export", "/api/export-all"):
                    if state.active_heavy_jobs() >= 2:
                        return self._send_json({
                            "error": "Two heavy jobs are already running. Wait a moment or cancel one first."
                        }, 429)
                    body = self._read_json()
                    with state.lock:
                        proj = state.project
                        if not proj:
                            return self._send_json({"error": "No active project"}, 400)
                        if proj.get("is_demo"):
                            return self._send_json({
                                "error": "This is the interactive demo project. Choose a local video file or paste a YouTube/Twitch link to export real MP4, SRT, and XML files."
                            }, 400)
                        video_path = proj["video_path"]
                        is_link_src = bool(proj.get("source_url"))
                        req_out = str(
                            body.get("outdir")
                            or proj.get("default_outdir")
                            or state.last_outdir
                            or os.path.join(os.path.dirname(video_path), "clips")
                        ).strip()
                        if path == "/api/export-all":
                            targets = [json.loads(json.dumps(c)) for c in proj["clips"]]
                        else:
                            cid = body.get("clip_id")
                            match = next((c for c in proj["clips"] if c["id"] == cid), None)
                            if not match:
                                return self._send_json({"error": "Clip not found"}, 404)
                            targets = [json.loads(json.dumps(match))]
                        wav_path = proj.get("wav_path")
                        wav_offset = proj.get("range_start", 0.0)
                        src_size = (proj["width"], proj["height"])
                        src_dur = proj["duration"]
                        fps = proj["fps"]

                    if not targets:
                        return self._send_json({"error": "No clips available to export."}, 400)
                    if not video_path or not os.path.isfile(video_path):
                        return self._send_json({
                            "error": "Source video file is missing or was removed from temp storage. Please re-import the link or reopen the file."
                        }, 400)
                    try:
                        outdir, used_fallback = _resolve_writable_outdir(req_out, video_path, is_link_source=is_link_src)
                    except OSError as oe:
                        return self._send_json({"error": str(oe)}, 400)
                    with state.lock:
                        state.last_outdir = outdir
                        if state.project is proj:
                            proj["default_outdir"] = outdir

                    override_settings = body.get("settings") or {}
                    kit = eng.load_brand_kit()
                    label = f"Exporting {len(targets)} clip(s)"
                    job = state.new_job("export", label)
                    if used_fallback:
                        state.job_log(job, f"Default folder unavailable; exporting to {outdir}")

                    def _run_export():
                        t_start = time.monotonic()
                        n_tot = len(targets)
                        cpu_n = os.cpu_count() or 2
                        # Parallel batch export (2 clips at once on >=4-core CPUs) for ~1.7x faster Export All
                        workers = 2 if (n_tot >= 2 and cpu_n >= 4) else 1
                        ff_threads = max(2, cpu_n // workers) if workers > 1 else 0
                        clip_pcts = [0] * n_tot
                        done_cnt = [0]
                        prog_lock = threading.Lock()
                        results_slot = [None] * n_tot

                        def _update_prog(stage_txt=None):
                            with prog_lock:
                                avg_pct = int(sum(clip_pcts) / max(1, n_tot))
                                cur_done = done_cnt[0]
                            pct = max(2, min(99, avg_pct))
                            if stage_txt is None:
                                if n_tot == 1:
                                    stage_txt = f"Rendering: {targets[0]['title'][:38]}... ({pct}%)"
                                else:
                                    stage_txt = f"Rendering {n_tot} clips ({cur_done}/{n_tot} done, {workers}x parallel)..."
                            state.job_progress(job, pct, stage_txt)

                        def _render_one(pos_idx, clip):
                            if job["cancel_event"].is_set():
                                raise InterruptedError("Cancelled by user.")
                            label_c = f"clip {pos_idx + 1}/{n_tot}: {clip['title'][:36]}"
                            state.job_log(job, f"Rendering {label_c}")
                            merged = dict(eng.DEFAULT_CLIP_SETTINGS)
                            merged.update(clip.get("settings") or {})
                            merged.update(override_settings)

                            def _on_clip_pct(p):
                                with prog_lock:
                                    clip_pcts[pos_idx] = max(clip_pcts[pos_idx], int(p))
                                _update_prog()

                            res = eng.export_clip_bundle(
                                video_path, clip, outdir,
                                settings=merged, brand_kit=kit,
                                wav_path=wav_path, wav_offset=wav_offset,
                                src_size=src_size, src_dur=src_dur, fps=fps,
                                logf=lambda m: state.job_log(job, m),
                                cancel_event=job["cancel_event"],
                                ff_threads=ff_threads,
                                progress_cb=_on_clip_pct,
                            )
                            dl_files = {}
                            for fkind, fpath in res["files"].items():
                                tok = state.register_file(fpath)
                                dl_files[fkind] = {
                                    "name": os.path.basename(fpath),
                                    "path": fpath,
                                    "size": os.path.getsize(fpath) if os.path.isfile(fpath) else 0,
                                    "url": f"/api/download/{tok}",
                                }
                            with prog_lock:
                                clip_pcts[pos_idx] = 100
                                done_cnt[0] += 1
                            _update_prog()
                            results_slot[pos_idx] = {
                                "clip_id": clip["id"],
                                "title": clip["title"],
                                "duration": res["duration"],
                                "segments": res["segments"],
                                "files": dl_files,
                            }

                        try:
                            if workers > 1:
                                from concurrent.futures import ThreadPoolExecutor, as_completed
                                state.job_progress(job, 2, f"Starting fast {workers}x parallel export ({n_tot} clips)...")
                                with ThreadPoolExecutor(max_workers=workers) as ex:
                                    futs = [ex.submit(_render_one, i, c) for i, c in enumerate(targets)]
                                    for fut in as_completed(futs):
                                        fut.result()
                            else:
                                for i, clip in enumerate(targets):
                                    _render_one(i, clip)
                            exported = [r for r in results_slot if r is not None]
                            elapsed_s = round(time.monotonic() - t_start, 1)
                            with state.lock:
                                job["status"] = "done"
                                job["progress"] = 100
                                job["stage"] = f"Exported {len(exported)} clip(s) in {elapsed_s}s to {outdir}"
                                job["result"] = {"outdir": outdir, "exported": exported, "elapsed": elapsed_s}
                                job["finished_at"] = time.time()
                        except InterruptedError:
                            with state.lock:
                                job["status"] = "cancelled"
                                job["stage"] = "Export cancelled"
                                job["finished_at"] = time.time()
                        except Exception as e:
                            job["cancel_event"].set()
                            with state.lock:
                                job["status"] = "error"
                                job["error"] = str(e)
                                job["stage"] = "Export failed"
                                job["finished_at"] = time.time()
                            state.job_log(job, f"ERROR: {e}")

                    threading.Thread(target=_run_export, daemon=True).start()
                    return self._send_json({"job": state.serialize_job(job), "outdir": outdir, "used_fallback": used_fallback})

                if path.startswith("/api/jobs/") and path.endswith("/cancel"):
                    jid = path[len("/api/jobs/"):-len("/cancel")].strip("/")
                    with state.lock:
                        job = state.jobs.get(jid)
                        if job:
                            job["cancel_event"].set()
                    return self._send_json({"ok": bool(job)})

                return self._send_json({"error": "Not found"}, 404)
            except ValueError as ve:
                return self._send_json({"error": str(ve)}, 400)
            except _DISCONNECT_ERRORS:
                pass
            except Exception as e:
                return self._send_json({"error": str(e)}, 500)

        def do_PATCH(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            if path.startswith("/api/project/clips/"):
                cid = path[len("/api/project/clips/"):].strip("/")
                try:
                    body = self._read_json()
                except Exception as e:
                    return self._send_json({"error": str(e)}, 400)
                with state.lock:
                    proj = state.project
                    if not proj:
                        return self._send_json({"error": "No active project"}, 400)
                    clip = next((c for c in proj["clips"] if c["id"] == cid), None)
                    if not clip:
                        return self._send_json({"error": "Clip not found"}, 404)
                    if "start" in body:
                        clip["start"] = round(max(0.0, float(body["start"])), 3)
                    if "end" in body:
                        clip["end"] = round(min(proj["duration"], max(clip["start"] + 0.5, float(body["end"]))), 3)
                    if "title" in body:
                        clip["title"] = str(body["title"])[:120]
                    if "hook" in body:
                        clip["hook"] = str(body["hook"])[:180]
                    if "social_caption" in body:
                        clip["social_caption"] = str(body["social_caption"])[:2000]
                    if "words" in body and isinstance(body["words"], list):
                        clip["words"] = body["words"]
                        clip["text"] = " ".join(w.get("word", "") for w in body["words"] if not w.get("deleted")).strip()
                    if "settings" in body and isinstance(body["settings"], dict):
                        cur = dict(eng.DEFAULT_CLIP_SETTINGS)
                        cur.update(clip.get("settings") or {})
                        cur.update(body["settings"])
                        clip["settings"] = cur
                    if body.get("apply_settings_all") and isinstance(body.get("settings"), dict):
                        for other in proj["clips"]:
                            cur = dict(eng.DEFAULT_CLIP_SETTINGS)
                            cur.update(other.get("settings") or {})
                            for k, v in body["settings"].items():
                                if k != "crop_offset":
                                    cur[k] = v
                            other["settings"] = cur
                return self._send_json({"ok": True, "project": state.serialize_project()})
            return self._send_json({"error": "Not found"}, 404)

        def do_DELETE(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            if path.startswith("/api/project/clips/"):
                cid = path[len("/api/project/clips/"):].strip("/")
                with state.lock:
                    proj = state.project
                    if not proj:
                        return self._send_json({"error": "No active project"}, 400)
                    proj["clips"] = [c for c in proj["clips"] if c["id"] != cid]
                    eng.reannotate_storyline(proj["clips"])
                return self._send_json({"ok": True, "project": state.serialize_project()})
            return self._send_json({"error": "Not found"}, 404)

    return Handler


def _pick_free_port(host="127.0.0.1"):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return s.getsockname()[1]


def _open_desktop_window(url):
    """Launch Edge or Chrome in clean borderless --app window mode on Windows, else default browser."""
    if sys.platform == "win32":
        candidates = [
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe"),
        ]
        for exe in candidates:
            if exe and os.path.isfile(exe):
                try:
                    subprocess.Popen([exe, f"--app={url}", "--window-size=1420,900"])
                    return
                except Exception:
                    pass
    try:
        webbrowser.open(url)
    except Exception:
        pass


def start_studio(host="127.0.0.1", port=0, open_browser=True):
    eng.ensure_ssl_certs()
    threading.Thread(target=eng.cleanup_stale_temp_dirs, args=(24,), daemon=True).start()
    studio_dir = get_studio_dir()
    if not os.path.isdir(studio_dir):
        raise RuntimeError(f"Missing studio UI directory: {studio_dir}")
    actual_port = int(port) if int(port or 0) > 0 else _pick_free_port(host)
    state = StudioState()
    handler_cls = make_handler(state, studio_dir)

    class ReusableThreadingHTTPServer(ThreadingHTTPServer):
        allow_reuse_address = True
        daemon_threads = True
        request_queue_size = 32

    server = ReusableThreadingHTTPServer((host, actual_port), handler_cls)
    browse_host = "127.0.0.1" if host in ("0.0.0.0", "::", "") else host
    url = f"http://{browse_host}:{actual_port}"
    print(f"{eng.APP_NAME} Studio v{eng.APP_VERSION} running at {url}", flush=True)
    print("Keep this window open while using ClipForge. Press Ctrl+C to quit.", flush=True)

    if open_browser:
        threading.Timer(0.35, lambda: _open_desktop_window(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        state.cleanup()
    return 0
