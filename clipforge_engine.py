#!/usr/bin/env python3
"""
ClipForge Engine — offline AI video analysis, highlight scoring, reframing,
caption rendering, pacing edits, Brand Kit overlay, and NLE export.
"""
import gc
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import wave
from collections import Counter, OrderedDict
from concurrent.futures import ThreadPoolExecutor
from xml.sax.saxutils import escape as xml_escape

APP_NAME = "ClipForge"
APP_VERSION = "2.0.0"

# Prevent OpenMP duplicate-library aborts and thread oversubscription in frozen Windows builds
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
os.environ.setdefault("OMP_NUM_THREADS", str(max(1, min(8, os.cpu_count() or 2))))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

_NO_WINDOW = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
_CACHE_LOCK = threading.RLock()
_FFMPEG_CACHE = None
_HW_ENC_CACHE = {"checked": False, "name": "libx264", "label": "CPU libx264 (superfast)"}
_WHISPER_LOCK = threading.Lock()
_WHISPER_CACHE = {"key": None, "model": None}
_FACE_CACHE = OrderedDict()   # (abs_path, mtime, round_start, round_end) -> dict
_FACE_CACHE_MAX = 32
_CASCADE_TLS = threading.local()
_RENDER_TLS = threading.local()

HOOK_RE = re.compile(
    r"(number one|number 1|secret|never|nobody|nothing|you won't believe|unbelievable|"
    r"shocking|insane|crazy|wild|truth is|hard truth|mistake|biggest mistake|actually|"
    r"here's why|here's how|here's the thing|how to|stop doing|don't ever|most people|"
    r"everyone thinks|the reason|what happens|changed everything|turned out|biggest|"
    r"worst|best thing|unpopular opinion|hot take|listen carefully|real talk|"
    r"wait a second|hold on|guess what|imagine if|no way|oh my god|clip that|"
    r"million|billion|trillion|record|world's most|100%|zero|overnight|"
    r"\$[\d,.]+|\d[\d,.]*(?:\s*(?:thousand|million|billion|percent|k|m|x|years?|days?|hours?|minutes?)\b|%|x\b| dollars?))",
    re.I,
)

PAYOFF_RE = re.compile(
    r"(that's why|and that is|in the end|the takeaway|the lesson|the moral|"
    r"turns out|which means|at the end of the day|and suddenly|out of nowhere|"
    r"never again|completely changed|worked immediately|finally|that's how|"
    r"moral of the story|remember this|that changed my|best decision|worst decision|"
    r"saved my|blew my mind|game changer|from that day|and boom|let's go)",
    re.I,
)

SKIP_RE = re.compile(
    r"(don't forget to subscribe|like and subscribe|hit the bell|smash that like|"
    r"today's sponsor|sponsored by|brought to you by|use code |promo code|"
    r"link in the description|welcome back to the channel|before we get started|"
    r"thanks for watching|thank you for watching|check out our patreon|"
    r"leave a comment below|see you in the next video|see you guys next time|"
    r"thank you for the sub|thanks for the sub|thanks for the bits|"
    r"gifted subs?|thank you for gifting|be right back|one second chat|audio check|mic check)",
    re.I,
)

CONTRAST_RE = re.compile(
    r"\b(but|however|instead|except|until|yet|actually|plot twist|turns out|"
    r"on the other hand|the problem is|the catch is|what they don't|meanwhile|"
    r"even though|despite|contrary|versus|rather than)\b",
    re.I,
)

EMOTION_RE = re.compile(
    r"\b(afraid|fear|scared|terrified|regret|proud|obsessed|brutal|hilarious|"
    r"broke|bankrupt|betrayed|viral|dream|nightmare|ruined|destroyed|saved|"
    r"genius|genius|stupid|insane|unreal|heartbreaking|furious|angry|crying|"
    r"laughing|panicking|clutch|legendary|embarrassing|awkward|painful|honest|"
    r"grateful|shocked|stunned|addicted|toxic|dangerous|impossible|magical)\b",
    re.I,
)

STORY_OPEN_RE = re.compile(
    r"\b(one day|one night|one time|two years ago|three years ago|five years ago|"
    r"ten years ago|last year|last week|back in \d{4}|when i was|i remember when|"
    r"the moment|so i walked|i got a call|story time|funny story|true story)\b",
    re.I,
)

LISTICLE_RE = re.compile(
    r"\b((?:three|two|four|five|six|seven|2|3|4|5|6|7)\s+(?:things?|steps?|rules?|reasons?|tips?|ways?|habits?|mistakes?|secrets?|lessons?)|"
    r"number\s+(?:one|two|three|four|five|1|2|3|4|5)|step\s+(?:one|two|three|1|2|3)|"
    r"first(?:ly)?\b.{4,180}\bsecond(?:ly)?\b)",
    re.I,
)

REACTION_RE = re.compile(
    r"\b(no way|oh my god|omg|what the|bro|clip that|wait what|holy|let's go|"
    r"shut up|are you kidding|you're joking|nah|insane|clutch|sheesh|wtf|lmao)\b",
    re.I,
)

SOFT_FILLERS = {
    "um", "uh", "umm", "uhh", "uhm", "erm", "er", "ah", "ahh", "hmm", "hm",
    "like", "literally", "basically", "actually", "honestly", "obviously",
}

FILLER_WORDS = {
    "um", "uh", "umm", "uhh", "uhm", "erm", "er", "ah", "ahh", "hmm", "hm",
}

STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "you", "your", "are", "was", "were",
    "have", "has", "had", "not", "but", "what", "when", "where", "who", "why", "how",
    "all", "can", "will", "just", "from", "they", "them", "their", "there", "then",
    "than", "about", "into", "out", "over", "like", "know", "think", "really", "very",
    "going", "because", "would", "could", "should", "been", "being", "some", "more",
    "also", "only", "even", "much", "many", "well", "yeah", "okay", "right", "mean",
    "kind", "sort", "thing", "things", "something", "anything", "everything", "people",
    "its", "it's", "i'm", "we're", "they're", "don't", "didn't", "can't", "won't",
    "actually", "basically", "literally", "got", "get", "make", "made", "take", "took",
    "one", "two", "three", "still", "here", "back", "down", "now", "way", "time",
}

LANGUAGES = [
    ("auto", "Auto-detect"),
    ("en", "English"),
    ("es", "Spanish"),
    ("pt", "Portuguese"),
    ("fr", "French"),
    ("de", "German"),
    ("it", "Italian"),
    ("nl", "Dutch"),
    ("pl", "Polish"),
    ("tr", "Turkish"),
    ("ru", "Russian"),
    ("ar", "Arabic"),
    ("hi", "Hindi"),
    ("id", "Indonesian"),
    ("vi", "Vietnamese"),
    ("ja", "Japanese"),
    ("ko", "Korean"),
    ("zh", "Chinese"),
]

ASPECT_RATIOS = {
    "9:16": {"1080p": (1080, 1920), "720p": (720, 1280)},
    "1:1": {"1080p": (1080, 1080), "720p": (720, 720)},
    "16:9": {"1080p": (1920, 1080), "720p": (1280, 720)},
}

REFRAME_CHOICES = [
    ("fit+blur", "Fit + blur"),
    ("auto", "Auto (smart)"),
    ("active-speaker", "Active speaker"),
    ("split-screen", "2-speaker split"),
    ("screen-cam", "Screen + cam"),
    ("smart-crop", "Face crop"),
    ("center-crop", "Center crop"),
    ("original", "Original"),
]

REFRAME_ALIASES = {
    "fit+blur": "fit+blur",
    "fit-blur": "fit+blur",
    "fit_blur": "fit+blur",
    "blur": "fit+blur",
    "auto": "auto",
    "active-speaker": "active-speaker",
    "active_speaker": "active-speaker",
    "speaker": "active-speaker",
    "split-screen": "split-screen",
    "split_screen": "split-screen",
    "split": "split-screen",
    "screen-cam": "screen-cam",
    "screen_cam": "screen-cam",
    "screen+cam": "screen-cam",
    "smart-crop": "smart-crop",
    "smart": "smart-crop",
    "face-crop": "smart-crop",
    "center-crop": "center-crop",
    "center": "center-crop",
    "original": "original",
    "none": "original",
}

CAPTION_STYLES = ["bold", "box", "glow", "karaoke", "clean", "pop", "off"]

DEFAULT_BRAND_KIT = {
    "font_name": "Arial Black",
    "primary_color": "#FFFFFF",
    "accent_color": "#FACC15",
    "box_color": "#111118",
    "logo_path": "",
    "logo_position": "top-right",
    "logo_size_pct": 14,
    "logo_opacity": 0.9,
}

DEFAULT_CLIP_SETTINGS = {
    "aspect": "9:16",
    "reframe": "auto",
    "crop_offset": 0.0,        # -1.0 (left) .. 0.0 (center) .. +1.0 (right)
    "cam_corner": "bottom-right",
    "caption_style": "bold",
    "font_size": 80,
    "margin_v": 340,
    "words_per_chunk": 3,
    "uppercase": True,
    "remove_silences": False,
    "silence_min_s": 0.65,
    "remove_fillers": False,
    "punch_zoom": False,
    "hook_teaser": False,
    "loudnorm": True,
    "quality": "1080p",
    "export_srt": True,
    "export_xml": False,
    "export_caption_txt": True,
}


# --------------------------------------------------------------------------- #
# Brand Kit persistence
# --------------------------------------------------------------------------- #
def get_config_dir():
    base = os.environ.get("APPDATA") if sys.platform == "win32" else os.path.expanduser("~")
    folder = os.path.join(base or os.path.expanduser("~"), "ClipForge" if sys.platform == "win32" else ".clipforge")
    os.makedirs(folder, exist_ok=True)
    return folder


def load_brand_kit():
    path = os.path.join(get_config_dir(), "brand_kit.json")
    kit = dict(DEFAULT_BRAND_KIT)
    if os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                for k in DEFAULT_BRAND_KIT:
                    if k in data:
                        kit[k] = data[k]
        except Exception:
            pass
    if kit.get("logo_path") and not os.path.isfile(kit["logo_path"]):
        kit["logo_path"] = ""
    return kit


def save_brand_kit(updates):
    kit = load_brand_kit()
    for k in DEFAULT_BRAND_KIT:
        if k in updates:
            kit[k] = updates[k]
    kit["logo_size_pct"] = max(4, min(40, int(kit.get("logo_size_pct", 14) or 14)))
    kit["logo_opacity"] = max(0.1, min(1.0, float(kit.get("logo_opacity", 0.9) or 0.9)))
    if kit.get("logo_position") not in ("top-left", "top-right", "bottom-left", "bottom-right"):
        kit["logo_position"] = "top-right"
    path = os.path.join(get_config_dir(), "brand_kit.json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(kit, f, indent=2)
    os.replace(tmp, path)
    return kit


def cleanup_stale_temp_dirs(max_age_hours=24):
    """Best-effort sweep of orphaned ClipForge temp directories from previous crashed runs."""
    prefixes = ("clipforge_studio_", "clipforge_cli_", "clipforge_exp_", "clipforge_proj_")
    tmp_root = tempfile.gettempdir()
    cutoff = time.time() - max(1.0, float(max_age_hours)) * 3600.0
    removed = 0
    try:
        for entry in os.scandir(tmp_root):
            if not entry.is_dir(follow_symlinks=False):
                continue
            if not entry.name.startswith(prefixes):
                continue
            try:
                if entry.stat(follow_symlinks=False).st_mtime < cutoff:
                    shutil.rmtree(entry.path, ignore_errors=True)
                    removed += 1
            except OSError:
                pass
    except OSError:
        pass
    return removed


def _run_subprocess_cancelable(cmd, cancel_event=None, timeout=None, cwd=None, stdout_line_cb=None):
    """Run a subprocess without pipe deadlocks, hidden console on Windows, and fast cancellation."""
    if cancel_event is not None and cancel_event.is_set():
        raise InterruptedError("Cancelled by user.")
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=cwd,
        creationflags=_NO_WINDOW,
    )
    out_chunks = []
    err_chunks = []

    def _drain(stream, bucket, max_bytes=262144, line_cb=None):
        kept = 0
        rem_line = b""
        try:
            while True:
                buf = stream.read(4096 if line_cb else 16384)
                if not buf:
                    break
                if line_cb is not None:
                    rem_line += buf
                    while b"\n" in rem_line:
                        ln, rem_line = rem_line.split(b"\n", 1)
                        try:
                            line_cb(ln.decode("utf-8", errors="replace").strip())
                        except Exception:
                            pass
                if kept < max_bytes:
                    bucket.append(buf)
                    kept += len(buf)
                else:
                    # Keep tail bytes so ffmpeg error diagnostics at the end are preserved
                    bucket.append(buf)
                    while len(bucket) > 8:
                        bucket.pop(0)
            if line_cb is not None and rem_line:
                try:
                    line_cb(rem_line.decode("utf-8", errors="replace").strip())
                except Exception:
                    pass
        except Exception:
            pass
        finally:
            try:
                stream.close()
            except Exception:
                pass

    t_out = threading.Thread(target=_drain, args=(proc.stdout, out_chunks, 262144, stdout_line_cb), daemon=True)
    t_err = threading.Thread(target=_drain, args=(proc.stderr, err_chunks, 262144, None), daemon=True)
    t_out.start()
    t_err.start()

    def _kill():
        try:
            proc.terminate()
            proc.wait(timeout=2.0)
        except Exception:
            try:
                proc.kill()
                proc.wait(timeout=2.0)
            except Exception:
                pass

    deadline = (time.monotonic() + float(timeout)) if timeout else None
    try:
        while True:
            rc = proc.poll()
            if rc is not None:
                break
            if cancel_event is not None and cancel_event.is_set():
                _kill()
                raise InterruptedError("Cancelled by user.")
            if deadline is not None and time.monotonic() > deadline:
                _kill()
                raise TimeoutError(f"Command timed out after {int(timeout)}s: {os.path.basename(str(cmd[0]))}")
            time.sleep(0.15)
    finally:
        t_out.join(timeout=2.0)
        t_err.join(timeout=2.0)

    stdout = b"".join(out_chunks).decode("utf-8", errors="replace")
    stderr = b"".join(err_chunks).decode("utf-8", errors="replace")
    return proc.returncode, stdout, stderr


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def fmt_mmss(sec):
    sec = max(0, int(round(sec)))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def normalize_reframe(reframe=None, vertical=True, smart_crop=True):
    if reframe is not None:
        key = str(reframe).strip().lower()
        if key not in REFRAME_ALIASES:
            valid = ", ".join(k for k, _ in REFRAME_CHOICES)
            raise ValueError(f"Unknown reframe mode '{reframe}' (expected: {valid})")
        return REFRAME_ALIASES[key]
    if not vertical:
        return "original"
    return "smart-crop" if smart_crop else "center-crop"


def hex_to_ass(hex_color, alpha=0):
    """Convert #RRGGBB hex string to ASS &HAABBGGRR color string."""
    s = str(hex_color or "#FFFFFF").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", s):
        s = "FFFFFF"
    rr, gg, bb = s[0:2].upper(), s[2:4].upper(), s[4:6].upper()
    aa = max(0, min(255, int(alpha)))
    return f"&H{aa:02X}{bb}{gg}{rr}"


def sanitize_filename(name, fallback="clip"):
    cleaned = re.sub(r"[^a-zA-Z0-9._ -]+", "", str(name or "")).strip()
    cleaned = re.sub(r"\s+", "_", cleaned)[:60].strip("._-")
    return cleaned or fallback


def get_target_size(aspect="9:16", quality="1080p", src_size=None, mode="fit+blur"):
    if mode == "original" and src_size and src_size[0] > 0 and src_size[1] > 0:
        sw, sh = int(src_size[0]), int(src_size[1])
        return (sw & ~1) or 2, (sh & ~1) or 2
    ar = ASPECT_RATIOS.get(aspect, ASPECT_RATIOS["9:16"])
    return ar.get(quality, ar["1080p"])


def get_ffmpeg():
    global _FFMPEG_CACHE
    with _CACHE_LOCK:
        if _FFMPEG_CACHE and os.path.exists(_FFMPEG_CACHE):
            return _FFMPEG_CACHE
        try:
            import imageio_ffmpeg
            p = imageio_ffmpeg.get_ffmpeg_exe()
            if p and os.path.exists(p):
                _FFMPEG_CACHE = p
                return p
        except Exception:
            pass
        p = shutil.which("ffmpeg")
        if p:
            _FFMPEG_CACHE = p
            return p
    raise RuntimeError("ffmpeg not found (install ffmpeg or the imageio-ffmpeg package)")


_PROBE_LOCK = threading.Lock()
_PROBE_CACHE = {}      # (abs_path, mtime_ns, size) -> (dur, w, h)
_PROBE_FPS_CACHE = {}  # (abs_path, mtime_ns, size) -> fps


def _probe_stat_key(path):
    try:
        ap = os.path.abspath(path)
        st = os.stat(ap)
        return (ap, st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def probe(path):
    """Return (duration_s, width, height) for a video file (stat-cached)."""
    skey = _probe_stat_key(path)
    if skey is not None:
        with _PROBE_LOCK:
            hit = _PROBE_CACHE.get(skey)
            if hit is not None:
                return hit
    result = None
    try:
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
        result = (dur, w, h)
    except Exception:
        # Fallback via ffmpeg stderr parsing
        ff = get_ffmpeg()
        _rc, _out, err = _run_subprocess_cancelable([ff, "-nostdin", "-i", path], timeout=20)
        dur = 0.0
        m = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", err or "")
        if m:
            dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
        w = h = 0
        ms = re.search(r"Video:.*?,\s*(\d{2,5})x(\d{2,5})", err or "")
        if ms:
            w, h = int(ms.group(1)), int(ms.group(2))
        result = (dur, w, h)
    if skey is not None and result is not None and (result[0] > 0 or result[1] > 0):
        with _PROBE_LOCK:
            if len(_PROBE_CACHE) >= 64:
                _PROBE_CACHE.pop(next(iter(_PROBE_CACHE)), None)
            _PROBE_CACHE[skey] = result
    return result


def probe_fps(path):
    skey = _probe_stat_key(path)
    if skey is not None:
        with _PROBE_LOCK:
            hit = _PROBE_FPS_CACHE.get(skey)
            if hit is not None:
                return hit
    out_fps = 30.0
    try:
        import av
        with av.open(path) as c:
            for s in c.streams:
                if s.type == "video" and s.average_rate:
                    fps = float(s.average_rate)
                    if 1.0 <= fps <= 240.0:
                        out_fps = fps
                        break
    except Exception:
        pass
    if skey is not None:
        with _PROBE_LOCK:
            if len(_PROBE_FPS_CACHE) >= 64:
                _PROBE_FPS_CACHE.pop(next(iter(_PROBE_FPS_CACHE)), None)
            _PROBE_FPS_CACHE[skey] = out_fps
    return out_fps


def extract_thumbnail(video_path, timestamp_s, out_jpg, width=480, cancel_event=None):
    """Extract a single JPEG preview frame at timestamp_s."""
    ff = get_ffmpeg()
    t = max(0.0, float(timestamp_s))
    try:
        rc, _out, _err = _run_subprocess_cancelable(
            [ff, "-nostdin", "-y", "-ss", f"{t:.3f}", "-i", os.path.abspath(video_path),
             "-frames:v", "1", "-vf", f"scale={int(width)}:-2:flags=fast_bilinear",
             "-q:v", "5", out_jpg],
            cancel_event=cancel_event,
            timeout=20,
        )
    except (TimeoutError, InterruptedError):
        return False
    return rc == 0 and os.path.isfile(out_jpg)


def extract_audio_wav(video_path, wav_path, range_start=None, range_end=None, cancel_event=None):
    ff = get_ffmpeg()
    cmd = [ff, "-nostdin", "-y"]
    if range_start is not None and float(range_start) > 0:
        cmd += ["-ss", f"{float(range_start):.3f}"]
    if range_end is not None and float(range_end) > 0:
        cmd += ["-to", f"{float(range_end):.3f}"]
    cmd += ["-i", os.path.abspath(video_path), "-vn", "-ac", "1", "-ar", "16000",
            "-c:a", "pcm_s16le", wav_path]
    rc, _out, err = _run_subprocess_cancelable(cmd, cancel_event=cancel_event, timeout=900)
    if rc != 0 or not os.path.exists(wav_path):
        raise RuntimeError("Audio extraction failed:\n" + (err or "")[-1000:])


def read_wav_mono(path):
    import numpy as np
    with wave.open(path, "rb") as wf:
        sr = wf.getframerate()
        data = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
    return np.ascontiguousarray(data.astype(np.float32) / np.float32(32768.0)), sr


def rms_range(data, sr, a, b):
    import numpy as np
    a = max(0, int(a * sr))
    b = min(len(data), int(b * sr))
    if b <= a:
        return 0.0
    seg = data[a:b]
    return float(np.sqrt(np.mean(seg * seg)))


def density(data, sr, a, b, thresh=0.02):
    import numpy as np
    a = max(0, int(a * sr))
    b = min(len(data), int(b * sr))
    frame = max(1, sr // 20)
    if b - a < frame:
        return 0.0
    n = ((b - a) // frame) * frame
    seg = data[a:a + n].reshape(-1, frame)
    r = np.sqrt(np.mean(seg * seg, axis=1))
    return float(np.mean(r > thresh))


YOUTUBE_QUALITIES = ("1080p", "720p", "480p", "best")
YOUTUBE_COOKIE_BROWSERS = ("", "chrome", "edge", "firefox", "brave", "opera", "vivaldi", "safari")

_ANSI_RE = re.compile(r"\x1b\[[0-9;]*[a-zA-Z]")
_YT_HOSTS = frozenset({
    "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
    "youtu.be", "www.youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com",
})
_TWITCH_HOSTS = frozenset({
    "twitch.tv", "www.twitch.tv", "m.twitch.tv", "clips.twitch.tv", "go.twitch.tv",
})
_YT_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")
_TWITCH_VOD_RE = re.compile(r"^\d{6,16}$")
_TWITCH_CLIP_RE = re.compile(r"^[a-zA-Z0-9_-]{4,120}$")
_BARE_HOST_RE = re.compile(
    r"^(?:www\.|m\.|music\.|clips\.|go\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com|twitch\.tv)(?:/|\?|$)",
    re.I,
)


def _strip_ansi(s):
    return _ANSI_RE.sub("", str(s or "")).strip()


def _safe_ascii(s):
    return str(s or "").encode("ascii", "replace").decode("ascii")


def ensure_ssl_certs():
    """Ensure SSL_CERT_FILE points to certifi CA bundle inside frozen Windows builds."""
    try:
        cur = os.environ.get("SSL_CERT_FILE", "")
        if cur and os.path.isfile(cur):
            return cur
        import certifi
        ca = certifi.where()
        if ca and os.path.isfile(ca):
            os.environ.setdefault("SSL_CERT_FILE", ca)
            os.environ.setdefault("REQUESTS_CA_BUNDLE", ca)
            return ca
    except Exception:
        pass
    return None


def is_video_url(value):
    """Return True if value looks like an http(s) URL or bare YouTube link."""
    s = str(value or "").strip().strip("\"'<>")
    if not s or " " in s or "\n" in s:
        return False
    if re.match(r"^https?://", s, re.I):
        return True
    return bool(_BARE_HOST_RE.match(s))


def extract_youtube_id(url):
    """Extract the 11-character YouTube video ID from any standard link format."""
    s = str(url or "").strip().strip("\"'<>")
    if not s:
        return None
    if _BARE_HOST_RE.match(s):
        s = "https://" + s
    try:
        p = urllib.parse.urlparse(s)
    except Exception:
        return None
    host = (p.hostname or "").lower()
    if host not in _YT_HOSTS:
        return None
    path = (p.path or "").strip("/")
    parts = [x for x in path.split("/") if x]
    cand = None
    if host.endswith("youtu.be"):
        cand = parts[0] if parts else None
    elif parts and parts[0] == "watch":
        qs = urllib.parse.parse_qs(p.query)
        cand = (qs.get("v") or [None])[0]
    elif len(parts) >= 2 and parts[0] in ("shorts", "embed", "live", "v", "e"):
        cand = parts[1]
    else:
        qs = urllib.parse.parse_qs(p.query)
        cand = (qs.get("v") or [None])[0]
    if cand and _YT_ID_RE.match(cand):
        return cand
    return None


def _parse_url_timestamp(raw_t):
    """Parse YouTube/Twitch query timestamp like '1h2m3s', '90s', '01:15:30', or '125' into seconds."""
    s = str(raw_t or "").strip().lower()
    if not s:
        return None
    if re.fullmatch(r"\d+(?:\.\d+)?s?", s):
        return float(s.rstrip("s"))
    m = re.fullmatch(r"(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?", s)
    if m and any(m.groups()):
        h = int(m.group(1) or 0)
        mi = int(m.group(2) or 0)
        sec = float(m.group(3) or 0)
        return float(h * 3600 + mi * 60 + sec)
    if ":" in s:
        parts = s.split(":")
        if all(p.replace(".", "", 1).isdigit() for p in parts):
            val = 0.0
            for p in parts:
                val = val * 60.0 + float(p)
            return val
    return None


def extract_twitch_info(url):
    """Parse a Twitch VOD, clip, highlight, collection, or channel link.

    Returns dict {kind: 'vod'|'clip'|'collection'|'channel', id, channel, start_s, canonical_url}
    or None if not a Twitch link.
    """
    s = str(url or "").strip().strip("\"'<>")
    if not s:
        return None
    if _BARE_HOST_RE.match(s):
        s = "https://" + s
    try:
        p = urllib.parse.urlparse(s)
    except Exception:
        return None
    host = (p.hostname or "").lower()
    if host not in _TWITCH_HOSTS:
        return None
    qs = urllib.parse.parse_qs(p.query)
    start_s = _parse_url_timestamp((qs.get("t") or [None])[0])
    parts = [x for x in (p.path or "").strip("/").split("/") if x]

    # clips.twitch.tv/<slug>  or clips.twitch.tv/embed?clip=<slug>
    if host == "clips.twitch.tv":
        slug = (qs.get("clip") or [None])[0] if (parts and parts[0].lower() == "embed") else (parts[0] if parts else None)
        if slug and _TWITCH_CLIP_RE.match(slug):
            return {
                "kind": "clip",
                "id": slug,
                "channel": "",
                "start_s": None,
                "canonical_url": f"https://clips.twitch.tv/{slug}",
            }
        return None

    # twitch.tv/videos/<id>  or twitch.tv/<channel>/v/<id> or twitch.tv/<channel>/video/<id>
    if len(parts) >= 2 and parts[0].lower() == "videos" and _TWITCH_VOD_RE.match(parts[1]):
        vid = parts[1]
        return {
            "kind": "vod",
            "id": vid,
            "channel": "",
            "start_s": start_s,
            "canonical_url": f"https://www.twitch.tv/videos/{vid}",
        }
    if len(parts) >= 3 and parts[1].lower() in ("v", "video") and _TWITCH_VOD_RE.match(parts[2]):
        return {
            "kind": "vod",
            "id": parts[2],
            "channel": parts[0],
            "start_s": start_s,
            "canonical_url": f"https://www.twitch.tv/videos/{parts[2]}",
        }
    # twitch.tv/<channel>/clip/<slug>
    if len(parts) >= 3 and parts[1].lower() == "clip" and _TWITCH_CLIP_RE.match(parts[2]):
        return {
            "kind": "clip",
            "id": parts[2],
            "channel": parts[0],
            "start_s": None,
            "canonical_url": f"https://www.twitch.tv/{parts[0]}/clip/{parts[2]}",
        }
    # twitch.tv/collections/<id>
    if len(parts) >= 2 and parts[0].lower() == "collections":
        return {
            "kind": "collection",
            "id": parts[1],
            "channel": "",
            "start_s": start_s,
            "canonical_url": f"https://www.twitch.tv/collections/{parts[1]}",
        }
    # twitch.tv/<channel>
    if len(parts) == 1 and re.fullmatch(r"[a-zA-Z0-9_]{2,40}", parts[0]):
        return {
            "kind": "channel",
            "id": parts[0].lower(),
            "channel": parts[0],
            "start_s": None,
            "canonical_url": f"https://www.twitch.tv/{parts[0]}",
        }
    return None


def detect_link_source(url):
    """Return 'youtube', 'twitch', or 'url' for a video link."""
    s = str(url or "").strip().strip("\"'<>")
    if _BARE_HOST_RE.match(s):
        s = "https://" + s
    try:
        host = (urllib.parse.urlparse(s).hostname or "").lower()
    except Exception:
        return "url"
    if host in _YT_HOSTS:
        return "youtube"
    if host in _TWITCH_HOSTS:
        return "twitch"
    return "url"


def normalize_video_url(url):
    """Validate and normalize a YouTube, Twitch (VOD/clip), or public http(s) video URL."""
    s = str(url or "").strip().strip("\"'<>")
    if not s:
        raise ValueError("Please paste a YouTube or Twitch URL first.")
    if re.search(r"[\r\n\t]", s):
        raise ValueError("Please paste a single video link (no line breaks).")
    m_scheme = re.match(r"^([a-zA-Z][a-zA-Z0-9+.-]*):", s)
    if m_scheme and m_scheme.group(1).lower() not in ("http", "https"):
        raise ValueError("Only http:// and https:// video links are supported.")
    if not m_scheme:
        if _BARE_HOST_RE.match(s) or re.match(r"^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/", s):
            s = "https://" + s
        else:
            raise ValueError(
                "Please paste a valid YouTube or Twitch link (e.g. youtube.com/watch?v=..., "
                "youtu.be/..., twitch.tv/videos/..., or clips.twitch.tv/...)."
            )
    parsed = urllib.parse.urlparse(s)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError("Please paste a valid http(s) YouTube or Twitch URL.")
    host = (parsed.hostname or "").lower()
    if "." not in host:
        raise ValueError("Please paste a valid video URL with a full domain name.")
    # Canonicalize YouTube video links cleanly
    vid = extract_youtube_id(s)
    if vid and host in _YT_HOSTS:
        return f"https://www.youtube.com/watch?v={vid}"
    # Canonicalize Twitch VOD / clip links cleanly
    tw = extract_twitch_info(s)
    if tw and host in _TWITCH_HOSTS:
        if tw["kind"] == "channel":
            raise ValueError(
                f"That looks like a Twitch channel link ({tw['channel']}). "
                "Paste a Twitch VOD (twitch.tv/videos/123456789) or Clip (clips.twitch.tv/...) link to import."
            )
        return tw["canonical_url"]
    return s


normalize_youtube_url = normalize_video_url


def find_js_runtimes():
    """Locate available JavaScript runtimes for yt-dlp YouTube EJS challenge solving."""
    runtimes = {}
    exe_names = ("qjs.exe", "qjs") if sys.platform == "win32" else ("qjs", "qjs-ng")
    search_dirs = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        search_dirs.extend([os.path.join(meipass, "bin"), meipass])
    if getattr(sys, "frozen", False):
        exe_dir = os.path.dirname(os.path.abspath(sys.executable))
        search_dirs.extend([os.path.join(exe_dir, "bin"), exe_dir])
    here = os.path.dirname(os.path.abspath(__file__))
    search_dirs.extend([os.path.join(here, "bin"), os.path.join(here, "build", "bin")])

    # System deno & node (highest priority when installed on user's machine)
    deno = shutil.which("deno")
    if deno:
        runtimes["deno"] = {"path": deno}
    node = shutil.which("node")
    if node:
        runtimes["node"] = {"path": node}

    # Bundled or system QuickJS / QuickJS-NG (shipped inside ClipForge.exe)
    qjs_found = None
    for d in search_dirs:
        for nm in exe_names:
            cand = os.path.join(d, nm)
            if os.path.isfile(cand):
                qjs_found = cand
                break
        if qjs_found:
            break
    if not qjs_found:
        for nm in ("qjs", "quickjs", "qjs-ng"):
            hit = shutil.which(nm)
            if hit:
                qjs_found = hit
                break
    if qjs_found:
        runtimes["quickjs"] = {"path": qjs_found}

    return runtimes


def _ensure_ytdlp_ffmpeg(ff, cache_dir):
    """Ensure yt-dlp finds a binary literally named ffmpeg(.exe).

    imageio-ffmpeg ships binaries named e.g. 'ffmpeg-win-x86_64-v7.1.exe', which
    yt-dlp skips if given only the parent directory. Create a lightweight hardlink
    (or symlink/copy) named ffmpeg.exe inside cache_dir so merging always works.
    """
    if not ff or not os.path.isfile(ff):
        return None
    target_name = "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"
    if os.path.basename(ff).lower() == target_name:
        return os.path.dirname(ff)
    shim_dir = os.path.join(cache_dir, "_ffmpeg_bin")
    os.makedirs(shim_dir, exist_ok=True)
    shim_path = os.path.join(shim_dir, target_name)
    try:
        src_size = os.path.getsize(ff)
        if os.path.isfile(shim_path) and os.path.getsize(shim_path) == src_size:
            return shim_dir
        if os.path.lexists(shim_path):
            os.remove(shim_path)
        try:
            os.link(ff, shim_path)
            return shim_dir
        except OSError:
            pass
        if sys.platform != "win32":
            try:
                os.symlink(ff, shim_path)
                return shim_dir
            except OSError:
                pass
        shutil.copy2(ff, shim_path)
        return shim_dir
    except Exception:
        return ff


def _format_ytdlp_error(raw_err, has_cookies=False, has_js=True):
    """Turn verbose yt-dlp trace errors into short, actionable user messages."""
    msg = _safe_ascii(_strip_ansi(raw_err))
    msg = re.sub(r"^ERROR:\s*(\[[^\]]+\]\s*[^:]+:\s*)?", "", msg).strip()
    low = msg.lower()
    if "sign in to confirm you're not a bot" in low or "confirm you are not a bot" in low:
        if not has_cookies:
            return (
                "YouTube asked to verify you're not a bot. Open 'Import options' below, "
                "select your browser under Cookies (e.g. Chrome or Edge where you're signed into YouTube), and retry."
            )
        return (
            "YouTube rejected the session cookie. Make sure you are signed into YouTube "
            "in that browser (close the browser first on Windows if Chromium locks its cookie file), then retry."
        )
    if "sign in to confirm your age" in low or "age-restricted" in low:
        return (
            "This YouTube video is age-restricted. Open 'Import options' below and select "
            "a browser under Cookies where you are signed into YouTube."
        )
    if "only available to subscribers" in low or "sub-only" in low or "vod is subscriber-only" in low:
        if not has_cookies:
            return (
                "This Twitch VOD is subscriber-only. Open 'Import options' below and choose a browser "
                "under Cookies (e.g. Chrome, Edge, or Firefox) where you are signed into Twitch and subscribed."
            )
        return (
            "This Twitch VOD is subscriber-only and your browser cookies did not grant access. "
            "Verify your Twitch subscription in that browser (close Chromium browsers first if locked on Windows)."
        )
    if "twitch" in low and ("is offline" in low or "channel is offline" in low):
        return "This Twitch channel is offline. Paste a specific VOD (twitch.tv/videos/...) or Clip link instead."
    if "twitch" in low and ("404" in low or "does not exist" in low or "no video found" in low):
        return "This Twitch VOD or clip could not be found (it may have expired or been deleted)."
    if "private video" in low:
        return "This video is set to Private and cannot be imported unless you select signed-in browser cookies."
    if "video unavailable" in low or "has been removed" in low or "account associated" in low:
        return "This video is unavailable or has been removed."
    if "members-only" in low or "join this channel" in low:
        return "This is a members-only video."
    if "live event will begin" in low or "premieres in" in low:
        return "This premiere/live event has not started yet."
    if "could not copy chrome cookie database" in low or "permission denied" in low and "cookie" in low:
        return (
            "Could not read browser cookies because the browser is locking its cookie database. "
            "Close the browser completely (or try Firefox / no cookies) and retry."
        )
    if "failed to decrypt" in low and "dpapi" in low:
        return (
            "Could not unlock Chromium cookies on Windows. Try selecting Firefox under Cookies, "
            "or leave Cookies on 'None' for public videos."
        )
    if ("javascript runtime" in low or "n challenge" in low or "js challenge" in low) and not has_js:
        return (
            "YouTube challenge solver requires a JS runtime (QuickJS, Deno, or Node.js). "
            "Use the official ClipForge.exe build (bundles QuickJS) or install Deno/Node."
        )
    if "getaddrinfo failed" in low or "name or service not known" in low or "failed to resolve" in low or "timed out" in low:
        return "Could not reach the video server (network offline, blocked, or timed out). Check your internet connection and retry."
    if len(msg) > 260:
        msg = msg[:257].rstrip() + "..."
    return msg or "Could not download video from this link."


def _is_non_retryable_yt_error(raw_err):
    low = _strip_ansi(raw_err).lower()
    return any(tok in low for tok in (
        "only available to subscribers",
        "vod is subscriber-only",
        "channel is offline",
        "is offline",
        "does not exist",
        "private video",
        "video unavailable",
        "has been removed",
        "members-only",
        "join this channel",
        "live event will begin",
        "premieres in",
        "not a valid url",
        "unsupported url",
        "copyright claim",
        "getaddrinfo failed",
        "name or service not known",
        "failed to resolve",
        "could not copy chrome cookie database",
    ))


def _yt_base_opts(logf=None, cookies_from_browser=None, js_runtimes=None):
    ensure_ssl_certs()

    class _SafeLogger:
        def debug(self, msg):
            pass

        def warning(self, msg):
            if logf:
                clean = _safe_ascii(_strip_ansi(msg))
                if clean and "deprecated" not in clean.lower():
                    logf(f"[yt-dlp] {clean[:240]}")

        def error(self, msg):
            if logf:
                clean = _safe_ascii(_strip_ansi(msg))
                if clean:
                    logf(f"[yt-dlp] ERROR: {clean[:280]}")

    opts = {
        "noplaylist": True,
        "quiet": True,
        "no_warnings": False,
        "nocolor": True,
        "socket_timeout": 25,
        "retries": 4,
        "fragment_retries": 4,
        "extractor_retries": 2,
        "logger": _SafeLogger(),
        "remote_components": ["ejs:github"],
    }
    if js_runtimes:
        opts["js_runtimes"] = js_runtimes
    browser = str(cookies_from_browser or "").strip().lower()
    if browser and browser in YOUTUBE_COOKIE_BROWSERS:
        opts["cookiesfrombrowser"] = (browser,)
    return opts


def probe_youtube_url(url, cookies_from_browser=None):
    """Fetch metadata for a YouTube (or public video) link without downloading it."""
    norm_url = normalize_youtube_url(url)
    try:
        import yt_dlp
    except ImportError as e:
        raise RuntimeError(
            "YouTube import requires yt-dlp. Install it with: pip install \"yt-dlp[default]\""
        ) from e

    js_rt = find_js_runtimes()
    opts = _yt_base_opts(cookies_from_browser=cookies_from_browser, js_runtimes=js_rt)
    opts.update({
        "skip_download": True,
        "socket_timeout": 15,
        "retries": 1,
        "extractor_retries": 1,
    })
    last_err = None
    attempts = [
        None,
        {"youtube": {"player_client": ["android", "web_safari"]}},
    ]
    for ext_args in attempts:
        run_opts = dict(opts)
        if ext_args:
            run_opts["extractor_args"] = ext_args
        try:
            with yt_dlp.YoutubeDL(run_opts) as ydl:
                info = ydl.extract_info(norm_url, download=False)
            if not info:
                raise RuntimeError("No video metadata returned.")
            if info.get("_type") == "playlist" and info.get("entries"):
                info = next((e for e in info["entries"] if e), info)
            dur = float(info.get("duration") or 0.0)
            vid = info.get("id") or extract_youtube_id(norm_url) or ""
            thumb = info.get("thumbnail") or (
                f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if vid and "youtube" in norm_url else ""
            )
            return {
                "url": norm_url,
                "video_id": vid,
                "title": str(info.get("title") or "Untitled video"),
                "channel": str(info.get("channel") or info.get("uploader") or ""),
                "duration": dur,
                "duration_str": fmt_mmss(dur) if dur > 0 else "",
                "thumbnail": thumb,
                "view_count": info.get("view_count"),
                "is_live": bool(info.get("is_live")),
                "extractor": str(info.get("extractor_key") or info.get("extractor") or ""),
            }
        except Exception as e:
            last_err = e
            if _is_non_retryable_yt_error(str(e)):
                break
    raise RuntimeError(
        _format_ytdlp_error(last_err, has_cookies=bool(cookies_from_browser), has_js=bool(js_rt))
    ) from last_err


def _remux_to_mp4(src_path, ff, logf=print, cancel_event=None):
    """Ensure downloaded container is a browser-friendly MP4 file (atomic + cancelable)."""
    ext = os.path.splitext(src_path)[1].lower()
    if ext == ".mp4":
        return src_path
    if not ff or not os.path.isfile(ff):
        return src_path
    out_mp4 = os.path.splitext(src_path)[0] + ".mp4"
    part_mp4 = out_mp4 + ".part.mp4"
    try:
        # Fast stream-copy first (normalize non-zero HLS/TS start timestamps to 0)
        rc, _o, _e = _run_subprocess_cancelable(
            [ff, "-nostdin", "-y", "-i", src_path, "-c", "copy",
             "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", part_mp4],
            cancel_event=cancel_event, timeout=600,
        )
        if rc == 0 and os.path.isfile(part_mp4) and os.path.getsize(part_mp4) > 0:
            os.replace(part_mp4, out_mp4)
            try:
                os.remove(src_path)
            except OSError:
                pass
            return out_mp4
        if os.path.isfile(part_mp4):
            os.remove(part_mp4)
        # Fallback transcode to H.264/AAC MP4 (handles vp9/opus webm)
        logf("Converting downloaded stream to compatible H.264 MP4...")
        rc2, _o2, _e2 = _run_subprocess_cancelable(
            [
                ff, "-nostdin", "-y", "-i", src_path,
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-threads", "0", part_mp4,
            ],
            cancel_event=cancel_event, timeout=1800,
        )
        if rc2 == 0 and os.path.isfile(part_mp4) and os.path.getsize(part_mp4) > 0:
            os.replace(part_mp4, out_mp4)
            try:
                os.remove(src_path)
            except OSError:
                pass
            return out_mp4
    finally:
        if os.path.isfile(part_mp4):
            try:
                os.remove(part_mp4)
            except OSError:
                pass
    return src_path


def download_youtube_url(url, out_dir, logf=print, progress_cb=None, cancel_event=None,
                         quality="1080p", cookies_from_browser=None,
                         range_start=None, range_end=None):
    """Download a public YouTube, Twitch (VOD/clip), or yt-dlp supported video with fallbacks."""
    norm_url = normalize_video_url(url)
    source_kind = detect_link_source(norm_url)
    try:
        import yt_dlp
    except ImportError as e:
        raise RuntimeError(
            "Link import requires yt-dlp (not installed). "
            "Install it with 'pip install \"yt-dlp[default]\"' or drop a local video file."
        ) from e

    os.makedirs(out_dir, exist_ok=True)
    ff = None
    ff_loc = None
    try:
        ff = get_ffmpeg()
        ff_loc = _ensure_ytdlp_ffmpeg(ff, out_dir)
    except Exception:
        ff = None
        ff_loc = None

    js_rt = find_js_runtimes()
    if source_kind == "youtube":
        if js_rt:
            logf(f"YouTube JS runtimes available: {', '.join(js_rt.keys())}")
        else:
            logf("No external JS runtime found; using fallback YouTube player clients.")

    q = str(quality or "1080p").strip().lower()
    if q not in YOUTUBE_QUALITIES:
        q = "1080p"
    max_h = {"480p": 480, "720p": 720, "1080p": 1080}.get(q)

    if source_kind == "twitch":
        # Twitch serves HLS MPEG-TS VODs & direct MP4 clips (prefer exact height cap, incl. 60fps)
        if max_h:
            fmt_primary = f"best[height<={max_h}]/bestvideo[height<={max_h}]+bestaudio/best"
            fmt_simple = f"best[height<={max_h}]/best"
        else:
            fmt_primary = "best/bestvideo+bestaudio"
            fmt_simple = "best"
    elif ff_loc:
        if max_h:
            fmt_primary = (
                f"bestvideo[vcodec^=avc1][height<={max_h}]+bestaudio[ext=m4a]/"
                f"bestvideo[ext=mp4][height<={max_h}]+bestaudio[ext=m4a]/"
                f"bestvideo[height<={max_h}]+bestaudio/"
                f"best[ext=mp4][height<={max_h}]/best[height<={max_h}]/best"
            )
            fmt_simple = f"best[ext=mp4][height<={max_h}]/best[height<={max_h}]/best"
        else:
            fmt_primary = (
                "bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/"
                "bestvideo[ext=mp4]+bestaudio[ext=m4a]/"
                "bestvideo+bestaudio/best[ext=mp4]/best"
            )
            fmt_simple = "best[ext=mp4]/best"
    else:
        fmt_primary = f"best[ext=mp4][height<={max_h}]/best[ext=mp4]/best" if max_h else "best[ext=mp4]/best"
        fmt_simple = "best[ext=mp4]/best"

    # Optional section range download (huge speedup for multi-hour Twitch VODs & podcasts!)
    def _to_sec(val):
        if val in (None, ""):
            return None
        if isinstance(val, (int, float)):
            return float(val)
        parsed_t = _parse_url_timestamp(str(val).strip())
        if parsed_t is None:
            raise ValueError(f"Invalid import range time '{val}'. Use seconds or mm:ss / hh:mm:ss (e.g. 12:00).")
        return float(parsed_t)

    sec_start = _to_sec(range_start)
    sec_end = _to_sec(range_end)
    if sec_start is not None and sec_start < 0:
        sec_start = 0.0
    use_range = (sec_start is not None and sec_start > 0) or (sec_end is not None and sec_end > 0)
    if use_range and sec_start is not None and sec_end is not None and sec_end <= sec_start:
        raise ValueError("Import range end time must be after start time.")

    def _fmt_speed(bps):
        if not bps or bps <= 0:
            return ""
        mb = bps / (1024.0 * 1024.0)
        return f"{mb:.1f} MB/s" if mb >= 1.0 else f"{bps / 1024.0:.0f} KB/s"

    # Build ordered retry strategies
    is_yt = source_kind == "youtube"
    if is_yt:
        strategies = [
            ("default", fmt_primary, None),
            ("android/web_safari", fmt_primary, {"youtube": {"player_client": ["android", "web_safari"]}}),
            ("tv/mweb/ios", fmt_simple, {"youtube": {"player_client": ["tv_embedded", "mweb", "ios"]}}),
        ]
    elif source_kind == "twitch":
        strategies = [
            ("twitch-default", fmt_primary, None),
            ("twitch-fallback", fmt_simple, None),
        ]
    else:
        strategies = [
            ("default", fmt_primary, None),
            ("fallback", fmt_simple, None),
        ]

    src_label = {"youtube": "YouTube", "twitch": "Twitch"}.get(source_kind, "URL")
    range_note = ""
    if use_range:
        range_note = f" [range {fmt_mmss(sec_start or 0)} -> {fmt_mmss(sec_end) if sec_end else 'end'}]"
    logf(f"Downloading {src_label} video ({q}){range_note}: {norm_url}")
    last_err = None

    for idx, (label, fmt_str, ext_args) in enumerate(strategies, 1):
        if cancel_event is not None and cancel_event.is_set():
            raise InterruptedError("Cancelled by user.")

        final_files = []
        stream_idx = [0]

        def _hook(d):
            if cancel_event is not None and cancel_event.is_set():
                raise InterruptedError("Cancelled by user.")
            st = d.get("status")
            if st == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                done = d.get("downloaded_bytes") or 0
                frag_i = d.get("fragment_index") or 0
                frag_n = d.get("fragment_count") or 0
                pct_raw = None
                if total:
                    pct_raw = min(100.0, done * 100.0 / float(total))
                elif frag_n and frag_i:
                    pct_raw = min(100.0, frag_i * 100.0 / float(frag_n))
                if pct_raw is not None and progress_cb:
                    pct = max(8, min(92, int(8 + pct_raw * 0.84)))
                    spd = _fmt_speed(d.get("speed"))
                    eta = d.get("eta")
                    extras = []
                    if spd:
                        extras.append(spd)
                    if eta is not None and eta >= 0:
                        extras.append(f"ETA {fmt_mmss(eta)}")
                    suffix = f" ({', '.join(extras)})" if extras else ""
                    what = "audio" if (source_kind == "youtube" and stream_idx[0] >= 1) else "video"
                    progress_cb(pct, f"Downloading {src_label} {what}... {int(pct_raw)}%{suffix}")
            elif st == "finished":
                fn = d.get("filename")
                if fn:
                    final_files.append(fn)
                stream_idx[0] += 1
                if progress_cb:
                    progress_cb(94, "Merging video and audio into MP4...")

        def _pp_hook(d):
            if cancel_event is not None and cancel_event.is_set():
                raise InterruptedError("Cancelled by user.")
            if d.get("status") == "finished":
                fp = (d.get("info_dict") or {}).get("filepath")
                if fp:
                    final_files.append(fp)

        opts = _yt_base_opts(
            logf=logf,
            cookies_from_browser=cookies_from_browser,
            js_runtimes=js_rt,
        )
        opts.update({
            "format": fmt_str,
            "outtmpl": os.path.join(out_dir, "%(title).60s_%(id)s.%(ext)s"),
            "restrictfilenames": True,
            "overwrites": bool(use_range),
            "continuedl": not use_range,
            "concurrent_fragment_downloads": 6 if source_kind == "twitch" else 3,
            "progress_hooks": [_hook],
            "postprocessor_hooks": [_pp_hook],
        })
        if use_range:
            s_a = sec_start or 0.0
            s_b = sec_end if sec_end is not None else float("inf")
            opts["outtmpl"] = os.path.join(
                out_dir, f"%(title).50s_%(id)s_{int(s_a)}s.%(ext)s"
            )
            try:
                from yt_dlp.utils import download_range_func
                opts["download_ranges"] = download_range_func(None, [(s_a, s_b)])
                opts["force_keyframes_at_cuts"] = False
            except Exception:
                pass
        if ff_loc:
            opts["ffmpeg_location"] = ff_loc
            opts["merge_output_format"] = "mp4"
        if ext_args:
            opts["extractor_args"] = ext_args

        if idx > 1:
            logf(f"Retrying {src_label} download with fallback client ({label})...")
            if progress_cb:
                progress_cb(6, f"Retrying via fallback client ({label})...")

        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(norm_url, download=False)
                if info and info.get("is_live"):
                    raise ValueError(
                        f"This {src_label} stream is currently live. Wait for the stream to finish, "
                        "or paste a completed VOD / clip link."
                    )
                if info and progress_cb:
                    ttl = _safe_ascii(info.get("title") or "video")[:52]
                    progress_cb(8, f"Found: {ttl}")
                info = ydl.extract_info(norm_url, download=True)
                if info and info.get("_type") == "playlist" and info.get("entries"):
                    info = next((e for e in info["entries"] if e), info)

                chosen = None
                req_dls = (info or {}).get("requested_downloads") or []
                for rd in req_dls:
                    cand = rd.get("filepath")
                    if cand and os.path.isfile(cand):
                        chosen = cand
                        break
                if not chosen and info:
                    path = ydl.prepare_filename(info)
                    mp4 = os.path.splitext(path)[0] + ".mp4"
                    for cand in (mp4, path):
                        if os.path.isfile(cand):
                            chosen = cand
                            break
                if not chosen:
                    for fn in reversed(final_files):
                        if os.path.isfile(fn) and not fn.endswith((".part", ".ytdl")):
                            chosen = fn
                            break
                if not chosen:
                    raise RuntimeError("Download finished but output video file could not be found.")

                if progress_cb:
                    progress_cb(97, "Finalizing MP4 for Studio...")
                chosen = _remux_to_mp4(chosen, ff, logf=logf, cancel_event=cancel_event)
                title = str((info or {}).get("title") or os.path.basename(chosen))
                logf(f"Downloaded ready: {_safe_ascii(title)} -> {os.path.basename(chosen)}")
                return chosen, title
        except InterruptedError:
            raise
        except ValueError:
            raise
        except Exception as e:
            last_err = e
            logf(f"Attempt {idx} ({label}) failed: {_safe_ascii(_strip_ansi(e))[:220]}")
            if _is_non_retryable_yt_error(str(e)):
                break

    raise RuntimeError(
        _format_ytdlp_error(last_err, has_cookies=bool(cookies_from_browser), has_js=bool(js_rt))
    ) from last_err


download_video_url = download_youtube_url
probe_video_url = probe_youtube_url


# --------------------------------------------------------------------------- #
# Transcription
# --------------------------------------------------------------------------- #
def _get_whisper_model(model_size, cpu_threads, logf=print):
    """Return a cached faster-whisper WhisperModel (max 1 in RAM to avoid OOM)."""
    from faster_whisper import WhisperModel
    with _WHISPER_LOCK:
        cached_key = _WHISPER_CACHE.get("key")
        cached_model = _WHISPER_CACHE.get("model")
        if cached_model is not None and cached_key and cached_key[0] == model_size and cached_key[2] == cpu_threads:
            logf(f"[1/4] Reusing cached Whisper model '{model_size}' ({cached_key[1]}, {cpu_threads} threads).")
            return cached_model, cached_key[1]
        # Evict previous model before loading a different size so memory stays bounded
        if cached_model is not None:
            _WHISPER_CACHE["model"] = None
            _WHISPER_CACHE["key"] = None
            del cached_model
            gc.collect()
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
        _WHISPER_CACHE["key"] = (model_size, compute_type, cpu_threads)
        _WHISPER_CACHE["model"] = model
        return model, compute_type


def transcribe(audio, sr, model_size, logf=print, use_vad=True, cancel_event=None,
               language=None, time_offset=0.0, progress_cb=None):
    cpu_threads = max(1, min(8, os.cpu_count() or 2))
    total_dur = len(audio) / float(sr) if sr else 0.0
    if total_dur <= 0.0:
        return [], {"language": language or "en", "language_probability": 0.0}

    lang_arg = None if (not language or language == "auto") else language
    if progress_cb:
        progress_cb(12, f"Loading Whisper '{model_size}' model...")
    model, compute_type = _get_whisper_model(model_size, cpu_threads, logf=logf)

    logf(f"[2/4] Transcribing {fmt_mmss(total_dur)} of audio "
         f"(model='{model_size}', {compute_type}, word timestamps on)...")
    if progress_cb:
        progress_cb(20, "Running voice-activity detection...")

    last_tick = [time.monotonic()]
    started = time.monotonic()
    stop_hb = threading.Event()
    phase = ["VAD / initializing"]

    def _heartbeat():
        while not stop_hb.wait(15.0):
            now = time.monotonic()
            if now - last_tick[0] >= 14.0:
                elapsed = int(now - started)
                logf(f"      Still working ({phase[0]}, {fmt_mmss(elapsed)} elapsed) - "
                     f"CPU transcription can take a few minutes; 'tiny' is fastest.")

    hb = threading.Thread(target=_heartbeat, daemon=True)
    hb.start()

    meta = {"language": lang_arg or "?", "language_probability": 0.0, "duration_after_vad": total_dur}

    def _run_once(vad_enabled):
        phase[0] = "running VAD" if vad_enabled else "preparing audio"
        last_tick[0] = time.monotonic()
        if vad_enabled:
            logf("      Running voice-activity detection (VAD)...")
        else:
            logf("      Transcribing without VAD filter...")

        segments, info = model.transcribe(
            audio,
            language=lang_arg,
            word_timestamps=True,
            vad_filter=vad_enabled,
            beam_size=1,
            condition_on_previous_text=False,
        )
        lang = getattr(info, "language", "?")
        prob = float(getattr(info, "language_probability", 0.0) or 0.0)
        vad_dur = float(getattr(info, "duration_after_vad", total_dur) or 0.0)
        meta["language"] = lang
        meta["language_probability"] = prob
        meta["duration_after_vad"] = vad_dur
        logf(f"      Language: '{lang}' ({prob * 100:.0f}%) | "
             f"speech audio: {fmt_mmss(vad_dur)} / {fmt_mmss(total_dur)}")
        last_tick[0] = time.monotonic()
        phase[0] = "decoding speech"

        segs = []
        last_log = time.monotonic()
        off = float(time_offset or 0.0)
        for s in segments:
            if cancel_event is not None and cancel_event.is_set():
                raise InterruptedError("Cancelled by user.")
            words = [
                (float(w.start) + off, float(w.end) + off, w.word.strip())
                for w in (s.words or [])
                if (w.word or "").strip()
            ]
            end_local = float(s.end)
            segs.append({
                "start": float(s.start) + off,
                "end": end_local + off,
                "text": s.text.strip(),
                "words": words,
            })
            now = time.monotonic()
            last_tick[0] = now
            if now - last_log >= 2.5 or len(segs) == 1:
                pct_local = min(100, int((end_local / total_dur) * 100)) if total_dur > 0 else 0
                logf(f"      Transcribing... {fmt_mmss(end_local)} / {fmt_mmss(total_dur)} "
                     f"({pct_local}%) - {len(segs)} segment(s)")
                if progress_cb:
                    progress_cb(22 + int(pct_local * 0.65),
                                f"Transcribing {fmt_mmss(end_local)} / {fmt_mmss(total_dur)} ({pct_local}%)")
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
    logf(f"      Transcription complete: {len(segs)} segment(s) in {fmt_mmss(elapsed)}.")
    return segs, meta


def fallback_segments(data, sr, time_offset=0.0):
    """Energy-based pseudo-sentences when Whisper is unavailable or no speech detected."""
    import numpy as np
    step = max(1, int(sr * 0.5))
    segs = []
    n = (len(data) // step) * step
    if n <= 0:
        return segs
    r = np.sqrt(np.mean(data[:n].reshape(-1, step) ** 2, axis=1))
    thr = float(r.mean() * 0.8) + 1e-6
    start = None
    off = float(time_offset or 0.0)
    for i, v in enumerate(r):
        if v > thr and start is None:
            start = i * 0.5
        elif v <= thr and start is not None:
            if i * 0.5 - start >= 2.0:
                segs.append({"start": start + off, "end": i * 0.5 + off, "text": "", "words": []})
            start = None
    if start is not None:
        segs.append({"start": start + off, "end": len(data) / sr + off, "text": "", "words": []})
    return segs


# --------------------------------------------------------------------------- #
# Editorial Highlight Scoring (0-100) + Titles, Hooks, Reasons, Post Captions
# --------------------------------------------------------------------------- #
def _extract_topic_terms(topic_prompt):
    if not topic_prompt:
        return []
    tokens = re.findall(r"[a-zA-Z0-9']{3,}", str(topic_prompt).lower())
    return [t for t in dict.fromkeys(tokens) if t not in STOPWORDS]


_LEAD_FILLER_RE = re.compile(
    r"^(?:(?:um+|uh+|ah+|erm+|hmm+|so yeah|yeah so|like i said|you know|i mean|"
    r"so|well|yeah|okay|ok|alright|right|anyway|anyways|listen|look|like|basically|"
    r"honestly|literally|and uh|and um)[\s,.:;-]+)+",
    re.I,
)


def _make_title(text, idx):
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return f"Highlight Clip #{idx}"
    sents = re.split(r"(?<=[.!?])\s+", cleaned)
    best = ""
    best_sc = -1e9
    for s_idx, s in enumerate(sents):
        s_clean = _LEAD_FILLER_RE.sub("", s.strip(" ,;:-")).strip(" ,;:-")
        wc = len(s_clean.split())
        if wc < 3 or wc > 18:
            continue
        sc = 0.0
        if 5 <= wc <= 12:
            sc += 2.0
        elif 4 <= wc <= 14:
            sc += 1.0
        if HOOK_RE.search(s_clean):
            sc += 2.6
        if "?" in s_clean:
            sc += 2.1
        if CONTRAST_RE.search(s_clean):
            sc += 0.8
        if EMOTION_RE.search(s_clean):
            sc += 0.8
        if LISTICLE_RE.search(s_clean):
            sc += 2.2
        if PAYOFF_RE.search(s_clean):
            sc += 1.0
        if s_idx == 0:
            sc += 0.9
        if s_clean.endswith((".", "!", "?")):
            sc += 0.5
        if sc > best_sc:
            best_sc = sc
            best = s_clean
    if not best:
        stripped = _LEAD_FILLER_RE.sub("", cleaned).strip() or cleaned
        words = stripped.split()[:9]
        best = " ".join(words)
        if len(stripped.split()) > 9:
            best = _strip_dangling_tail(best)
    elif len(best) > 60:
        best = _strip_dangling_tail(best[:58].rsplit(" ", 1)[0])
    best = best.rstrip(".,;:- ") if (best and not best.endswith(("?", "!"))) else best
    best = best[0].upper() + best[1:] if best else f"Highlight Clip #{idx}"
    return best[:62].rstrip()


def _make_hook(first_text, full_text=""):
    """Craft a concise 4-9 word Clipping AI-style teaser hook line."""
    src = re.sub(r"\s+", " ", (first_text or "").strip())
    if not src and full_text:
        src = re.sub(r"\s+", " ", str(full_text).strip())
    if not src:
        return "High-energy moment"
    sents = re.split(r"(?<=[.!?])\s+", src)
    cand = ""
    for s in sents:
        sc = _LEAD_FILLER_RE.sub("", s.strip(" ,;:-")).strip(" ,;:-")
        if not sc:
            continue
        if "?" in sc or HOOK_RE.search(sc):
            cand = sc
            break
        if not cand:
            cand = sc
    if not cand:
        cand = sents[0]
    # Trim cleanly to <= 9 crisp words (preferring clause break on comma/colon if present)
    words = cand.split()
    if len(words) > 9:
        short = " ".join(words[:9])
        for sep in (": ", " - ", " \u2014 "):
            if sep in cand and 3 <= len(cand.split(sep, 1)[0].split()) <= 9:
                short = cand.split(sep, 1)[0]
                break
        cand = _strip_dangling_tail(short)
        if cand and cand[-1] not in ".!?":
            cand = cand.rstrip(",;:- ")
    else:
        cand = cand.rstrip(".,;:- ") if (cand and not cand.endswith(("?", "!"))) else cand
    return (cand[0].upper() + cand[1:]) if cand else "High-energy moment"


CAPTION_PLATFORMS = ["all", "tiktok", "reels", "shorts", "x", "linkedin"]
CAPTION_TONES = ["viral", "debate", "story", "clean"]

# Curated niche taxonomy: keywords/phrases -> (display label, popular high-reach hashtags)
NICHE_TAXONOMY = [
    ("ai_tech", "AI & Tech",
     {"ai", "chatgpt", "openai", "claude", "gemini", "llm", "whisper", "model", "machine learning",
      "artificial intelligence", "neural", "automation", "agent", "local ai", "offline", "gpu",
      "software", "code", "coding", "developer", "developers", "programming", "engineer",
      "open source", "opensource", "github", "linux", "cloud", "aws", "server", "servers",
      "privacy", "security", "cybersecurity", "sovereignty", "digital sovereignty", "encryption",
      "saas", "api", "app", "tech", "technology", "hardware", "laptop", "computer", "algorithm",
      "data", "database", "hacker", "hackers", "contributors", "self host", "self hosted"},
     ["#ai", "#tech", "#artificialintelligence", "#software", "#coding", "#opensource", "#technews", "#developer", "#privacy"]),
    ("business", "Business & Startups",
     {"business", "startup", "startups", "founder", "founders", "company", "companies", "ceo",
      "revenue", "profit", "margin", "customer", "customers", "client", "clients", "scaling",
      "scale", "employee", "employees", "funding", "funded", "investor", "investors", "vc",
      "bootstrap", "bootstrapped", "agency", "b2b", "enterprise", "hiring", "hire", "team",
      "leadership", "management", "product", "market", "competitor", "acquisition", "exit",
      "strategy", "operations", "organization", "organizations", "commercial"},
     ["#entrepreneur", "#business", "#startup", "#founder", "#businesstips", "#leadership", "#entrepreneurship", "#smallbusiness"]),
    ("finance", "Money & Investing",
     {"money", "dollar", "dollars", "million", "billion", "trillion", "price", "pricing",
      "income", "salary", "wealth", "rich", "poor", "invest", "investing", "investment",
      "stock", "stocks", "crypto", "bitcoin", "ethereum", "real estate", "mortgage", "debt",
      "tax", "taxes", "budget", "saving", "savings", "credit", "passive income", "roi",
      "cashflow", "dividend", "portfolio", "economy", "inflation", "bank", "financial"},
     ["#personalfinance", "#money", "#investing", "#wealth", "#financetips", "#moneymindset", "#financialfreedom"]),
    ("creator", "Content & Marketing",
     {"viral", "views", "youtube", "tiktok", "instagram", "reels", "shorts", "content",
      "creator", "creators", "thumbnail", "hook", "hooks", "caption", "captions", "subtitle",
      "editing", "editor", "video", "videos", "upload", "uploading", "watermark", "audience",
      "subscriber", "subscribers", "follower", "followers", "marketing", "sales", "copywriting",
      "branding", "brand", "seo", "growth", "ads", "funnel", "conversion", "retention",
      "pacing", "engagement", "posting", "short form", "clip", "clips"},
     ["#contentcreator", "#videomarketing", "#creatortips", "#socialmediamarketing", "#videoediting", "#marketingtips", "#growthhacks"]),
    ("podcast", "Podcast & Interviews",
     {"podcast", "interview", "interviews", "guest", "host", "episode", "conversation",
      "debate", "opinion", "unpopular", "perspective", "mic", "studio", "talk", "asked"},
     ["#podcast", "#podcastclips", "#interview", "#podcasting", "#clips"]),
    ("mindset", "Mindset & Productivity",
     {"habit", "habits", "discipline", "focus", "routine", "morning", "mindset", "success",
      "failure", "fail", "goal", "goals", "productivity", "productive", "procrastination",
      "burnout", "motivation", "confidence", "consistency", "consistent", "stress", "anxiety",
      "time management", "deep work", "comfort zone", "resilience", "patience", "effort"},
     ["#mindset", "#productivity", "#selfimprovement", "#motivation", "#habits", "#discipline", "#successmindset"]),
    ("career", "Career & Learning",
     {"career", "job", "jobs", "resume", "college", "degree", "university", "learn", "learning",
      "skill", "skills", "study", "student", "teacher", "book", "books", "advice", "mentor",
      "promotion", "remote", "freelance", "freelancer", "internship", "layoff", "workplace"},
     ["#careertips", "#careeradvice", "#learning", "#edutok", "#skills", "#worklife"]),
    ("fitness", "Health & Fitness",
     {"workout", "gym", "muscle", "protein", "diet", "nutrition", "calorie", "calories",
      "weight", "fat", "cardio", "running", "sleep", "recovery", "health", "healthy",
      "doctor", "brain", "dopamine", "fasting", "supplement", "fitness", "training", "strength",
      "longevity", "metabolism", "testosterone", "steps", "lift", "lifting"},
     ["#fitness", "#health", "#workout", "#gym", "#nutrition", "#healthtips", "#wellness", "#fitnesstips"]),
    ("relationships", "Relationships & Psychology",
     {"relationship", "relationships", "dating", "marriage", "love", "partner", "friend",
      "friends", "family", "communication", "trust", "psychology", "emotion", "emotional",
      "boundary", "boundaries", "toxic", "parenting", "therapy", "breakup", "respect"},
     ["#relationships", "#psychology", "#datingadvice", "#communication", "#mentalhealth", "#relationshipadvice"]),
    ("gaming", "Gaming & Streaming",
     {"game", "gaming", "gamer", "twitch", "stream", "streamer", "streaming", "esports",
      "fps", "clutch", "ranked", "boss", "nerf", "buff", "minecraft", "fortnite", "valorant",
      "gta", "playstation", "xbox", "nintendo", "steam", "lobby", "kill", "match", "vod"},
     ["#gaming", "#gamer", "#gamingclips", "#twitch", "#streamer", "#esports", "#gameplay"]),
    ("comedy", "Comedy & Stories",
     {"funny", "laugh", "laughing", "joke", "comedy", "hilarious", "prank", "meme", "crazy",
      "wild", "storytime", "awkward", "embarrassing", "reaction", "movie", "film", "music",
      "song", "concert", "celebrity", "roast", "banter"},
     ["#comedy", "#funny", "#storytime", "#entertainment", "#relatable", "#humor"]),
    ("sports", "Sports",
     {"football", "soccer", "basketball", "nba", "nfl", "ufc", "mma", "boxing", "tennis",
      "formula", "cricket", "baseball", "championship", "coach", "athlete", "playoffs",
      "premier league", "world cup", "trophy", "league", "stadium", "score", "season"},
     ["#sports", "#athlete", "#sportsnews", "#highlights", "#sportsclips"]),
    ("news", "News & Society",
     {"government", "politics", "political", "politicians", "policy", "president", "election",
      "law", "court", "regulation", "country", "countries", "europe", "war", "climate",
      "society", "history", "culture", "global", "rights", "geopolitics", "sanctions",
      "espionage", "sovereign", "account", "accounts", "switch off", "switched off"},
     ["#news", "#worldnews", "#currentevents", "#politics", "#commentary", "#techpolicy"]),
    ("food", "Food & Cooking",
     {"recipe", "recipes", "cook", "cooking", "chef", "kitchen", "food", "meal", "bake",
      "baking", "restaurant", "taste", "flavor", "ingredient", "ingredients", "spicy",
      "chicken", "pasta", "steak", "coffee", "breakfast", "dinner", "dessert"},
     ["#cooking", "#foodie", "#recipe", "#foodtok", "#easyrecipes", "#chef"]),
    ("faith", "Faith & Philosophy",
     {"god", "faith", "church", "bible", "prayer", "sermon", "jesus", "spiritual", "soul",
      "purpose", "meaning", "wisdom", "stoic", "stoicism", "philosophy", "grace", "blessing",
      "grateful", "gratitude", "peace", "truth"},
     ["#faith", "#wisdom", "#philosophy", "#inspiration", "#purpose", "#mindfulness"]),
    ("travel", "Travel & Lifestyle",
     {"travel", "flight", "hotel", "city", "trip", "vacation", "adventure", "passport",
      "airport", "beach", "mountain", "lifestyle", "vlog", "living", "apartment", "explore"},
     ["#travel", "#lifestyle", "#traveltips", "#vlog", "#adventure", "#explore"]),
    ("design", "Design & Creative",
     {"design", "designer", "architecture", "art", "photography", "camera", "lighting",
      "color", "typography", "aesthetic", "creative", "portfolio", "cinematic", "color grade"},
     ["#design", "#creative", "#photography", "#filmmaking", "#aesthetic"]),
]

# Multi-word phrases mapped directly to clean popular compound hashtags
PHRASE_HASHTAGS = [
    ("open source", "#opensource"),
    ("local ai", "#localai"),
    ("digital sovereignty", "#digitalsovereignty"),
    ("machine learning", "#machinelearning"),
    ("artificial intelligence", "#artificialintelligence"),
    ("personal finance", "#personalfinance"),
    ("passive income", "#passiveincome"),
    ("real estate", "#realestate"),
    ("short form", "#shortformcontent"),
    ("viral shorts", "#viralshorts"),
    ("side hustle", "#sidehustle"),
    ("cold email", "#coldemail"),
    ("deep work", "#deepwork"),
    ("mental health", "#mentalhealth"),
    ("self improvement", "#selfimprovement"),
    ("content creation", "#contentcreation"),
    ("video editing", "#videoediting"),
    ("social media", "#socialmedia"),
    ("cloud computing", "#cloudcomputing"),
    ("big tech", "#bigtech"),
    ("no watermark", "#nowatermark"),
    ("zero funding", "#bootstrapped"),
    ("dead air", "#videoediting"),
    ("word by word", "#captions"),
    ("hiring story", "#hiring"),
    ("pricing advice", "#pricingstrategy"),
    ("funny moments", "#funnymoments"),
    ("premier league", "#premierleague"),
    ("world cup", "#worldcup"),
    ("world record", "#worldrecord"),
    ("time management", "#timemanagement"),
    ("remote work", "#remotework"),
]

# Extra generic verbs/adverbs/fillers to keep out of clip-specific hashtags
GENERIC_TAG_WORDS = STOPWORDS | {
    "thought", "think", "thinking", "started", "start", "starting", "begin", "beginning",
    "wrote", "write", "writing", "happens", "happened", "happen", "happening", "switch",
    "switched", "believe", "definitely", "totally", "probably", "maybe", "always", "never",
    "nobody", "nothing", "everyone", "someone", "anyone", "everybody", "somebody",
    "anything", "another", "other", "others", "every", "first", "second", "third",
    "already", "without", "through", "between", "against", "under", "until", "while",
    "since", "during", "around", "before", "after", "today", "tomorrow", "yesterday",
    "years", "year", "months", "month", "weeks", "week", "days", "day", "hours", "hour",
    "minutes", "minute", "seconds", "second", "becomes", "became", "become", "comes",
    "coming", "doing", "having", "using", "used", "working", "worked", "work", "works",
    "looking", "look", "looked", "getting", "taking", "making", "giving", "give", "gave",
    "finding", "find", "found", "keeping", "keep", "kept", "putting", "seeing", "seen",
    "waiting", "wait", "feeling", "feel", "felt", "needing", "need", "needs", "needed",
    "wanting", "want", "wants", "wanted", "telling", "tell", "tells", "told", "saying",
    "said", "says", "talking", "talk", "talks", "talked", "trying", "tried", "tries",
    "shows", "show", "showed", "means", "meant", "matters", "matter", "mattered",
    "called", "calls", "going", "gone", "went", "knows", "knew", "known", "single",
    "whole", "many", "most", "much", "more", "less", "better", "best", "worst", "worse",
    "good", "great", "little", "large", "larger", "small", "smaller", "long", "longer",
    "short", "high", "higher", "different", "same", "important", "interesting", "clear",
    "real", "true", "hard", "easy", "fast", "slow", "simple", "complicated", "completely",
    "suddenly", "overnight", "especially", "exactly", "basically", "simply", "actually",
    "however", "therefore", "though", "although", "whether", "either", "neither",
    "instead", "rather", "quite", "pretty", "enough", "almost", "nearly", "worth",
    "number", "percent", "million", "billion", "thousand", "hundred", "twenty", "thirty",
    "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "four", "five", "seven",
    "eight", "nine", "else", "does", "doesn", "isn", "wasn", "weren", "haven", "hasn",
    "couldn", "wouldn", "shouldn", "must", "might", "shall", "these", "those", "whose",
    "which", "whom", "ever", "both", "each", "such", "own", "self", "ours", "yours",
    "theirs", "myself", "yourself", "themselves", "ourselves", "part", "place", "point",
    "fact", "case", "idea", "kind", "type", "form", "side", "line", "turn", "turns",
    "live", "away", "open", "close", "drop", "drops", "lose", "lost", "reach", "reached",
    "stay", "stays", "drive", "drives", "full", "free", "secret", "crazy", "wild",
    "insane", "shocking", "unbelievable", "control", "controls", "computer", "files",
    "server", "own", "someone", "some", "over", "into", "onto", "upon", "off", "out",
    "build", "building", "built", "stop", "stopped", "stopping", "extra", "break",
    "breaking", "broken", "skip", "skipping", "skipped", "international", "national",
    "general", "special", "local", "global", "forever", "sudden", "entire", "final",
    "alive", "left", "kill", "kills", "tank", "tanks", "stall", "stalls", "raise",
    "raised", "drop", "dropped", "triple", "tripled", "double", "doubled", "launch",
    "launched", "ignore", "ignored", "access", "change", "changed", "across",
    "criminal", "court", "office", "department", "center", "centre", "committee",
    "united", "states", "south", "north", "east", "west", "shorts",
}

PLATFORM_DISCOVERY_TAGS = {
    "all": ["#shorts", "#reels", "#fyp", "#viral"],
    "tiktok": ["#fyp", "#foryou", "#tiktok", "#learnontiktok"],
    "reels": ["#reels", "#instagramreels", "#explorepage", "#viralreels"],
    "shorts": ["#shorts", "#youtubeshorts", "#ytshorts", "#viralshorts"],
    "x": [],
    "linkedin": ["#insights", "#innovation", "#video"],
}

EDU_NICHES = {"ai_tech", "business", "finance", "creator", "career", "mindset", "fitness", "design"}


def _clean_sentence(s):
    return re.sub(r"\s+", " ", (s or "").strip()).strip(" ,;:-")


def _split_sentences(text):
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return []
    parts = re.split(r"(?<=[.!?])\s+", cleaned)
    return [_clean_sentence(p) for p in parts if len(_clean_sentence(p).split()) >= 3]


def _extract_key_stat(text):
    """Find the most compelling concrete figure + unit/noun phrase in the clip."""
    m = re.search(
        r"(\$[\d,.]+(?:\s*(?:k|m|b|million|billion|thousand))?|"
        r"\b\d[\d,.]*(?:\s*(?:percent|%|million|billion|thousand|years?|months?|days?|minutes?|hours?|x|contributors?|employees?|people|users?|clients?|customers?|founders?|dollars?))\b)",
        text or "",
        re.I,
    )
    return _clean_sentence(m.group(0)) if m else ""


def detect_clip_niches(text, topic_prompt="", title=""):
    """Return sorted list of (niche_id, label, score, popular_tags) matched to this clip."""
    blob = f" {topic_prompt} {topic_prompt} {title} {text} ".lower()
    blob_norm = re.sub(r"[^a-z0-9\s]+", " ", blob)
    tokens = set(blob_norm.split())
    scored = []
    for nid, label, kw_set, tags in NICHE_TAXONOMY:
        hits = 0.0
        for kw in kw_set:
            if " " in kw:
                if f" {kw} " in f" {blob_norm} ":
                    hits += 2.2
            elif kw in tokens:
                hits += 1.0
        if hits > 0:
            scored.append((nid, label, hits, tags))
    scored.sort(key=lambda x: (-x[2], x[0]))
    return scored


def generate_hashtags(text, topic_prompt="", title="", platform="all", limit=None):
    """Generate a balanced 3-tier hashtag set: specific clip tags + popular niche tags + platform tags."""
    plat = str(platform or "all").strip().lower()
    if plat not in PLATFORM_DISCOVERY_TAGS:
        plat = "all"
    if limit is None:
        limit = 3 if plat == "x" else (5 if plat == "linkedin" else 8)
    limit = max(2, min(12, int(limit)))

    tags = []
    seen = set()

    def _add(tag):
        t = "#" + re.sub(r"[^a-zA-Z0-9]+", "", str(tag or "").lstrip("#")).lower()
        if len(t) < 3 or len(t) > 28 or t in seen:
            return False
        seen.add(t)
        tags.append(t)
        return True

    combined = f"{topic_prompt} {title} {text}"
    low_norm = " " + re.sub(r"[^a-z0-9\s]+", " ", combined.lower()) + " "

    # Tier 1a: High-value compound phrases directly in this clip
    specific_added = 0
    max_specific = 1 if plat == "x" else 2
    for phrase, htag in PHRASE_HASHTAGS:
        if f" {phrase} " in low_norm:
            if _add(htag):
                specific_added += 1
            if specific_added >= max_specific:
                break

    # Tier 1b: Named brands / proper nouns inside the transcript (mid-sentence capitalized words)
    if specific_added < (2 if plat == "x" else 2):
        for sent in _split_sentences(f"{title}. {text}"):
            toks = sent.split()
            for tok in toks[1:]:
                clean = re.sub(r"[^a-zA-Z0-9]", "", tok)
                if (
                    len(clean) >= 3
                    and (clean[0].isupper() or clean.isupper())
                    and clean.lower() not in GENERIC_TAG_WORDS
                    and not clean.isdigit()
                ):
                    if _add(clean):
                        specific_added += 1
                    if specific_added >= 2:
                        break
            if specific_added >= 2:
                break

    # Tier 1c: Topic prompt keywords explicitly requested by user
    if topic_prompt and plat != "x":
        for tok in re.findall(r"[a-zA-Z]{3,}", str(topic_prompt).lower()):
            if tok not in GENERIC_TAG_WORDS and specific_added < 3:
                if _add(tok):
                    specific_added += 1

    # Tier 2: Popular high-reach niche tags matched to the clip's top 1-2 niches
    niches = detect_clip_niches(text, topic_prompt, title)
    plat_reserve = 0 if plat == "x" else (1 if plat == "linkedin" else 2)
    niche_budget = max(1, limit - len(tags) - plat_reserve)
    niche_added = 0
    for n_idx, (_nid, _label, _sc, ntags) in enumerate(niches[:2]):
        if len(niches) == 1:
            cap_here = niche_budget
        elif n_idx == 0:
            cap_here = max(1, (niche_budget + 1) // 2)
        else:
            cap_here = niche_budget - niche_added
        taken = 0
        for nt in ntags:
            if niche_added >= niche_budget or taken >= cap_here or len(tags) >= limit - plat_reserve:
                break
            if _add(nt):
                niche_added += 1
                taken += 1

    # Guarantee at least 1 flagship tag from the top niche on ultra-short platforms like X
    if niches and plat == "x" and len(tags) >= limit:
        top_tags = set(niches[0][3])
        if not any(t in top_tags for t in tags):
            tags[-1] = niches[0][3][0]

    # Fallback domain words only if niche tags didn't already fill the budget
    if len(tags) < max(2, limit - plat_reserve):
        counts = Counter(
            w for w in re.findall(r"[a-zA-Z]{4,}", combined.lower())
            if w not in GENERIC_TAG_WORDS
        )
        for w, _cnt in counts.most_common(6):
            if len(tags) >= limit - plat_reserve:
                break
            _add(w)

    # Tier 3: Platform-tuned high-volume discovery tags
    plat_tags = list(PLATFORM_DISCOVERY_TAGS.get(plat, []))
    if plat == "tiktok" and niches and niches[0][0] in EDU_NICHES:
        plat_tags = ["#learnontiktok", "#fyp", "#foryou", "#tiktok"]
    elif plat == "linkedin" and niches:
        plat_tags = ["#insights", "#futureofwork", "#leadership"]
    for pt in plat_tags:
        if len(tags) >= limit:
            break
        _add(pt)

    # Top up with secondary niche tags if still under budget
    if len(tags) < limit and niches:
        for _nid, _label, _sc, ntags in niches[:2]:
            for nt in ntags:
                if len(tags) >= limit:
                    break
                _add(nt)

    return tags[:limit]


def _is_distinct_sentence(cand, avoid_text):
    cl = (cand or "").strip().lower()
    al = (avoid_text or "").strip().lower().rstrip(".")
    if not cl:
        return False
    prefix = al[:32]
    if len(prefix) >= 16 and (cl.startswith(prefix) or al.startswith(cl[:32])):
        return False
    sw = set(re.findall(r"[a-z0-9]{3,}", cl))
    aw = set(re.findall(r"[a-z0-9]{3,}", al))
    if not sw or not aw:
        return True
    overlap = len(sw & aw)
    if overlap / float(min(len(sw), len(aw))) > 0.55:
        return False
    return len(sw - aw) >= 3


def _pick_distinct_sentence(sents, avoid_text, prefer_re=None, from_end=False):
    pool = list(reversed(sents)) if from_end else list(sents)
    if prefer_re is not None:
        for s in pool:
            if prefer_re.search(s) and _is_distinct_sentence(s, avoid_text):
                return s
    for s in pool:
        if _is_distinct_sentence(s, avoid_text):
            return s
    return ""


_DANGLING_TAIL = frozenset({
    "and", "or", "but", "the", "a", "an", "to", "of", "in", "on", "at", "for",
    "with", "by", "from", "that", "which", "who", "when", "while", "if",
    "because", "so", "as", "into", "than", "then",
})


def _strip_dangling_tail(text):
    parts = text.rstrip(",;:- ").split()
    while len(parts) > 3 and re.sub(r"[^a-z]", "", parts[-1].lower()) in _DANGLING_TAIL:
        parts.pop()
    return " ".join(parts).rstrip(",;:- ")


def _trim_sentence(s, max_chars=125):
    s = _clean_sentence(s)
    if not s:
        return ""
    if len(s) <= max_chars:
        if s[-1] not in ".!?":
            trimmed = _strip_dangling_tail(s)
            if trimmed != s.rstrip(",;:- "):
                return trimmed + "..."
        return s
    cut = _strip_dangling_tail(s[:max_chars].rsplit(" ", 1)[0])
    return cut + "..."


def generate_social_caption(title, hook, text, topic_prompt="", platform="all",
                            tone="viral", variant=0):
    """Generate a tailored, scroll-stopping social post caption + 3-tier viral hashtags."""
    plat = str(platform or "all").strip().lower()
    if plat not in PLATFORM_DISCOVERY_TAGS:
        plat = "all"
    tn = str(tone or "viral").strip().lower()
    if tn not in CAPTION_TONES:
        tn = "viral"
    v = int(variant or 0)

    clean_text = re.sub(r"\s+", " ", (text or "").strip())
    clean_title = _clean_sentence(title) or "Watch till the end"
    clean_hook = _clean_sentence(hook) or clean_title
    sents = _split_sentences(clean_text)
    stat = _extract_key_stat(clean_text)
    niches = detect_clip_niches(clean_text, topic_prompt, clean_title)
    top_niche = niches[0][0] if niches else "general"

    # Extract sharpest question, secret/contrarian line, and payoff sentence
    question_sent = next((s for s in sents if "?" in s and len(s) <= 130), "")
    contrarian_re = re.compile(r"\b(most people|actually|truth is|mistake|stop doing|nobody tells|never|wrong|myth|secret)\b", re.I)
    warning_re = re.compile(r"\b(lose control|switch off|switched off|risk|danger|warning|careful|too late|ban|mistake|fail)\b", re.I)
    contrarian_sent = next((s for s in sents if contrarian_re.search(s)), "")
    is_warning = bool(warning_re.search(clean_text))
    is_listicle = bool(re.search(r"\b(three|two|four|five|3|4|5)\s+(things?|steps?|rules?|reasons?|tips?|ways?|habits?|mistakes?)\b", clean_text, re.I))

    # Pick core hook line tailored to the clip's strongest rhetorical signal
    hook_options = []
    if question_sent:
        hook_options.append(_trim_sentence(question_sent, 105))
    if contrarian_sent and len(contrarian_sent) <= 112:
        hook_options.append(_trim_sentence(contrarian_sent, 108))
    elif contrarian_sent and ":" in contrarian_sent:
        head_part = contrarian_sent.split(":", 1)[0].strip()
        if 18 <= len(head_part) <= 95:
            hook_options.append(head_part)
    if stat and stat.lower() not in clean_title.lower():
        hook_options.append(_trim_sentence(f"{clean_title} ({stat}).", 105))
    if is_warning and question_sent:
        hook_options.append(_trim_sentence(f"Nobody talks about this: {question_sent}", 108))
    if is_listicle:
        hook_options.append(_trim_sentence(f"Save this: {clean_title}", 105))
    hook_options.append(_trim_sentence(clean_title, 105))
    if clean_hook.lower() != clean_title.lower():
        hook_options.append(_trim_sentence(clean_hook, 105))

    # Deduplicate hook options while preserving priority
    uniq_hooks = []
    seen_h = set()
    for h in hook_options:
        k = re.sub(r"[^a-z0-9]", "", h.lower())
        if k and k not in seen_h:
            seen_h.add(k)
            uniq_hooks.append(h)

    lead = uniq_hooks[v % len(uniq_hooks)] if uniq_hooks else clean_title
    if lead and lead[-1] not in ".!?":
        lead += "."

    # Pick a distinct value / payoff / curiosity line (never repeat the lead verbatim!)
    payoff = _pick_distinct_sentence(sents, lead, prefer_re=PAYOFF_RE, from_end=True)
    if not payoff:
        payoff = _pick_distinct_sentence(sents, lead, prefer_re=HOOK_RE, from_end=False)
    payoff_line = _trim_sentence(payoff, 132) if payoff else ""

    # Tailored, authentic engagement CTA matched to niche + angle
    if tn == "debate":
        ctas = [
            "Hot take or hard truth? Drop your side in the comments.",
            "Agree or disagree? Tell me why below.",
            "Where do you stand on this? Reading every comment.",
            "Unpopular opinion or 100% facts? Let's debate below.",
        ]
        debate_leads = [
            f"Unpopular opinion: {lead}",
            f"Most people aren't ready for this take: {lead}",
            question_sent if question_sent else f"Be honest: {lead}",
            lead,
        ]
        lead = _trim_sentence(debate_leads[v % len(debate_leads)], 125)
    elif tn == "story":
        ctas = [
            "Wait for the ending - send this to someone building right now.",
            "Save this clip for when you need the reminder.",
            "Proof that starting small adds up. What are you building?",
            "Tag someone who needs to hear this story today.",
        ]
        if stat:
            story_leads = [
                f"{stat} - and it almost never happened.",
                f"Look at how this started: {lead}",
                lead,
            ]
            lead = _trim_sentence(story_leads[v % len(story_leads)], 120)
    elif tn == "clean":
        ctas = [
            "Thoughts?",
            "Save for later.",
            "What do you think?",
            "Follow for more clips like this.",
        ]
    else:  # viral (default)
        if is_listicle:
            ctas = [
                "Save this so you actually remember it before your next project.",
                "Which one of these makes the biggest difference for you?",
                "Bookmark this and send it to a friend who needs it.",
            ]
        elif is_warning or question_sent:
            ctas = [
                "Would you have seen this coming? Drop your take below.",
                "What would you do in this situation? Comment below.",
                "Curious where everyone stands on this - tell me below.",
            ]
        elif top_niche in ("ai_tech", "creator"):
            ctas = [
                "Would you switch to this workflow? Drop your setup below.",
                "Save this for your next upload and follow for more practical breakdowns.",
                "Underrated move or overkill? Let me know in the comments.",
            ]
        elif top_niche in ("business", "finance", "career"):
            ctas = [
                "Save this - most people learn this lesson the hard way.",
                "Agree with this strategy? Tell me what worked for you below.",
                "Send this to a founder or friend who needs to hear it.",
            ]
        elif top_niche in ("fitness", "mindset"):
            ctas = [
                "Save this and try it this week. Follow for daily clips.",
                "Which part hit hardest? Drop a comment below.",
                "Send this to your accountability partner.",
            ]
        else:
            ctas = [
                "Wait for the takeaway at the end. Drop your thoughts below.",
                "Save this clip and share it with someone who needs to see it.",
                "What's your take on this? Comment below.",
            ]

    if plat == "linkedin":
        cta = [
            "Curious how others in your space are handling this - what's your take?",
            "Key takeaway from the conversation. Where do you agree or push back?",
            "Worth a quick watch. How does your team approach this?",
        ][v % 3]
    else:
        cta = ctas[v % len(ctas)]

    tags = generate_hashtags(clean_text, topic_prompt=topic_prompt, title=clean_title, platform=plat)
    tags_str = " ".join(tags)

    # X (Twitter) hard 280-char formatting
    if plat == "x":
        core = lead
        if payoff_line and len(core) + len(payoff_line) + len(tags_str) + 4 <= 278:
            body = f"{core}\n\n{payoff_line}\n\n{tags_str}".strip()
        elif len(core) + len(cta) + len(tags_str) + 4 <= 278:
            body = f"{core}\n\n{cta}\n\n{tags_str}".strip()
        else:
            budget = max(60, 275 - len(tags_str) - 2)
            body = f"{_trim_sentence(core, budget)}\n\n{tags_str}".strip()
        return body

    if tn == "clean":
        parts = [lead]
        if payoff_line and len(payoff_line) <= 105:
            parts.append(payoff_line)
        parts.append(tags_str)
        return "\n\n".join(p for p in parts if p).strip()

    parts = [lead]
    if payoff_line:
        parts.append(payoff_line)
    parts.append(cta)
    parts.append(tags_str)
    return "\n\n".join(p for p in parts if p).strip()


def _make_hashtags(text, topic_prompt="", limit=8):
    return generate_hashtags(text, topic_prompt=topic_prompt, limit=limit)


def _make_social_caption(title, hook, text, topic_prompt="", platform="all", tone="viral", variant=0):
    return generate_social_caption(
        title, hook, text, topic_prompt=topic_prompt,
        platform=platform, tone=tone, variant=variant,
    )


_NUM_HIT_RE = re.compile(r"(\$[\d,.]+|\b\d+(?:[.,]\d+)?[%kKmMbBxX]?\b)")
_WEAK_OPEN_RE = re.compile(
    r"^(?:so yeah|yeah so|like i said|as i said|as i mentioned|going back to|"
    r"speaking of that|anyway|anyways|and uh|and um|um\b|uh\b|yeah[,. ]|okay so|"
    r"right so|which is why|which means|because of that|other than that)",
    re.I,
)
_DANGLING_START_RE = re.compile(
    r"^(?:and|but|or|so|because|also|however|though|although|then|yet|nor|"
    r"which|that's why|therefore|plus|besides|instead|otherwise|still)\b",
    re.I,
)
_PRONOUN_COLD_RE = re.compile(
    r"^(?:he|she|they|them|him|her|his|their|it|those|these)\s+(?:said|told|did|was|were|is|are|had|got|went|just|also|really)\b",
    re.I,
)
_SECOND_PERSON_RE = re.compile(r"\b(you|your|you're|you've|you'll|yourself)\b", re.I)
_SENT_END_RE = re.compile(r"[.!?][\"')\]]*$")
_DANGLING_END_WORDS = {
    "and", "or", "but", "so", "because", "if", "when", "while", "where", "which",
    "that", "who", "to", "of", "for", "with", "in", "on", "at", "by", "from",
    "about", "into", "the", "a", "an", "my", "your", "our", "their", "his", "her",
    "is", "are", "was", "were", "be", "have", "has", "had", "will", "would",
    "can", "could", "should", "um", "uh", "like", "just", "very", "really",
}
_OPEN_FILLER_TOKENS = {"um", "uh", "umm", "uhh", "uhm", "erm", "er", "ah", "ahh", "hmm", "hm"}
_STRONG_OPEN_CONJUNCTION_RE = re.compile(
    r"^(?:but\s+(?:here's|the\s+truth|nobody|most\s+people|wait|what)|"
    r"so\s+(?:here's|how|why|what)|and\s+that's\s+why)",
    re.I,
)


def _content_tokens(text):
    """Extract lowercase content tokens (excluding stopwords & short tokens) for cohesion."""
    out = set()
    for tok in re.findall(r"[a-zA-Z][a-zA-Z0-9']{2,}", (text or "").lower()):
        t = tok.strip("'")
        if len(t) >= 3 and t not in STOPWORDS and t not in SOFT_FILLERS:
            out.add(t)
    return out


def _split_into_editorial_units(segs):
    """Reconstruct sentence- and pause-aligned editorial units using word timestamps.

    Whisper segments often lump the tail of one sentence together with the start of
    the next topic. Splitting at exact sentence punctuation (.!?) and natural pauses
    (>= 0.85s) lets score_windows() cut clean, self-contained clips without slicing
    through words or starting on a stray 'um'/'uh'.
    """
    units = []
    for s in segs:
        st = float(s.get("start", 0.0))
        en = float(s.get("end", st))
        txt = (s.get("text") or "").strip()
        wlist = s.get("words") or []
        if not wlist:
            units.append({
                "start": st,
                "end": max(st + 0.05, en),
                "text": txt,
                "words": [],
                "clean_end": bool(_SENT_END_RE.search(txt)) if txt else True,
            })
            continue

        buf = []
        for idx_w, witem in enumerate(wlist):
            ws, we, wt = float(witem[0]), float(witem[1]), str(witem[2]).strip()
            if not wt:
                continue
            if buf:
                gap = ws - float(buf[-1][1])
                buf_dur = float(buf[-1][1]) - float(buf[0][0])
                if gap >= 0.85 and len(buf) >= 3 and buf_dur >= 1.2:
                    utxt = " ".join(x[2] for x in buf).strip()
                    units.append({
                        "start": float(buf[0][0]),
                        "end": max(float(buf[0][0]) + 0.05, float(buf[-1][1])),
                        "text": utxt,
                        "words": buf,
                        "clean_end": bool(_SENT_END_RE.search(utxt)),
                    })
                    buf = []
            buf.append((ws, max(ws + 0.04, we), wt))
            is_end_punct = bool(_SENT_END_RE.search(wt)) and not re.match(
                r"^(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e)\.$", wt, re.I
            )
            rem = len(wlist) - idx_w - 1
            if is_end_punct and len(buf) >= 3 and rem >= 2:
                utxt = " ".join(x[2] for x in buf).strip()
                units.append({
                    "start": float(buf[0][0]),
                    "end": max(float(buf[0][0]) + 0.05, float(buf[-1][1])),
                    "text": utxt,
                    "words": buf,
                    "clean_end": True,
                })
                buf = []
        if buf:
            utxt = " ".join(x[2] for x in buf).strip()
            units.append({
                "start": float(buf[0][0]),
                "end": max(float(buf[0][0]) + 0.05, float(buf[-1][1])),
                "text": utxt,
                "words": buf,
                "clean_end": bool(_SENT_END_RE.search(utxt)),
            })

    # Merge tiny trailing fragments (< 2 words and < 0.7s) onto neighbor if tightly spaced
    merged = []
    for u in units:
        wc = len(u["text"].split())
        if (
            merged
            and wc <= 2
            and (u["end"] - u["start"]) < 0.75
            and (u["start"] - merged[-1]["end"]) < 0.45
            and not merged[-1]["clean_end"]
        ):
            prev = merged[-1]
            prev["end"] = max(prev["end"], u["end"])
            prev["text"] = (prev["text"] + " " + u["text"]).strip()
            prev["words"] = list(prev["words"]) + list(u["words"])
            prev["clean_end"] = u["clean_end"]
        else:
            merged.append(u)

    # Precompute clean trimmed start timestamp if a unit opens with hesitation filler ('um'/'uh')
    for u in merged:
        trim_s = u["start"]
        trim_txt = u["text"]
        wl = u["words"]
        if len(wl) >= 4:
            drop = 0
            while drop < min(2, len(wl) - 3):
                core = re.sub(r"[^a-z]", "", wl[drop][2].lower())
                if core in _OPEN_FILLER_TOKENS:
                    drop += 1
                else:
                    break
            if drop > 0:
                trim_s = float(wl[drop][0])
                trim_txt = " ".join(x[2] for x in wl[drop:]).strip()
        u["trim_start"] = trim_s
        u["trim_text"] = trim_txt
    return merged


def _classify_clip_archetype(text, first_text, has_q, has_list, has_story, has_react,
                             has_contrast, has_num, payoff_strong, burst_rate):
    """Assign a crisp editorial viral-clip archetype label."""
    if has_list:
        return "Listicle"
    if has_story and payoff_strong:
        return "Story Arc"
    if has_react and burst_rate >= 0.14:
        return "Hype Moment"
    if has_q and (has_contrast or payoff_strong):
        return "Q&A Breakdown"
    if re.search(r"\b(unpopular opinion|hot take|wrong|myth|stop doing|don't ever|most people|mistake)\b", text, re.I):
        return "Hot Take"
    if re.search(r"\b(how to|here's how|step|tip|trick|rule|strategy|framework|do this)\b", text, re.I):
        return "Actionable Tip"
    if re.search(r"\b(truth is|hard truth|nobody tells|secret|reality is|warning|risk)\b", text, re.I):
        return "Hard Truth"
    if has_num and (has_contrast or payoff_strong):
        return "Data Insight"
    if has_story:
        return "Storytime"
    if has_q:
        return "Curiosity Hook"
    if burst_rate >= 0.18:
        return "High Energy"
    return "Key Insight"


_PROPER_ENTITY_RE = re.compile(r"(?<![.!?]\s)(?<!^)\b([A-Z][a-zA-Z0-9]{2,})\b")


def _extract_story_entities(text):
    """Extract capitalized names/brands/terms & concrete numbers that anchor a storyline."""
    ents = set()
    for m in _PROPER_ENTITY_RE.findall(text or ""):
        low = m.lower()
        if low not in STOPWORDS and low not in SOFT_FILLERS and low not in ("the", "and", "but", "this", "that", "here", "there", "what", "when", "why", "how"):
            ents.add(low)
    for m in re.findall(r"\$[\d,.]+[kKmMbB]?|\b\d{4}\b", text or ""):
        ents.add(m.lower())
    return ents


def _weighted_overlap(a_toks, b_toks, idf):
    """Return (weighted_jaccard, top_shared_terms) emphasizing rare story-specific words."""
    if not a_toks or not b_toks:
        return 0.0, []
    inter = a_toks & b_toks
    if not inter:
        return 0.0, []
    inter_w = sum(idf.get(t, 1.0) for t in inter)
    union_w = sum(idf.get(t, 1.0) for t in (a_toks | b_toks))
    sim = inter_w / union_w if union_w > 0 else 0.0
    shared_sorted = sorted(
        (t for t in inter if t not in GENERIC_TAG_WORDS and len(t) >= 3),
        key=lambda t: (-idf.get(t, 1.0), -len(t), t),
    )
    if not shared_sorted:
        shared_sorted = sorted(inter, key=lambda t: (-idf.get(t, 1.0), -len(t), t))
    return sim, shared_sorted[:3]


def _pick_story_role(pos, total, clip):
    """Assign a macro narrative role for clip position pos (0-indexed) out of total."""
    if total <= 1:
        return "Standalone Highlight"
    if pos == 0:
        return "Opening Hook"
    if pos == total - 1:
        return "Climax & Payoff"
    frac = pos / float(max(1, total - 1))
    arch = str(clip.get("archetype") or "")
    txt = str(clip.get("text") or "")
    if arch in ("Hot Take", "Hard Truth") or CONTRAST_RE.search(txt):
        return "Turning Point" if frac >= 0.45 else "Rising Tension"
    if arch in ("Listicle", "Actionable Tip", "Data Insight", "Q&A Breakdown"):
        return "Key Breakdown"
    if arch in ("Hype Moment", "High Energy"):
        return "Peak Escalation"
    return "Setup & Context" if frac < 0.38 else ("Escalation" if frac < 0.72 else "Pre-Climax")


def reannotate_storyline(clips):
    """Sort clips chronologically and annotate Part X/N, role, and storyline bridges."""
    if not clips:
        return clips
    clips.sort(key=lambda c: (float(c.get("start", 0.0)), float(c.get("end", 0.0))))
    total = len(clips)
    toks_list = [_content_tokens((c.get("text") or "") + " " + (c.get("title") or "")) for c in clips]
    df = {}
    for ts in toks_list:
        for t in ts:
            df[t] = df.get(t, 0) + 1
    idf = {t: math.log((total + 1.5) / (cnt + 0.5)) + 1.0 for t, cnt in df.items()}

    for idx, c in enumerate(clips):
        part_no = idx + 1
        c["rank"] = part_no
        c["story_part"] = f"Part {part_no}/{total}" if total > 1 else "Highlight"
        role = _pick_story_role(idx, total, c)
        c["story_role"] = role

        prev_shared = []
        next_shared = []
        if idx > 0:
            _, prev_shared = _weighted_overlap(toks_list[idx - 1], toks_list[idx], idf)
        if idx + 1 < total:
            _, next_shared = _weighted_overlap(toks_list[idx], toks_list[idx + 1], idf)

        threads = list(dict.fromkeys(prev_shared[:2] + next_shared[:2]))[:3]
        c["story_threads"] = threads

        if total == 1:
            c["story_link"] = "Complete standalone viral moment."
        elif idx == 0:
            if next_shared:
                c["story_link"] = f"Opens the storyline -> sets up Part 2 ({', '.join(next_shared[:2])})."
            else:
                c["story_link"] = "Opens the storyline from the earliest viral moment."
        elif idx == total - 1:
            if prev_shared:
                c["story_link"] = f"Pays off Part {part_no - 1} ({', '.join(prev_shared[:2])}) to close the arc."
            else:
                c["story_link"] = f"Closes the storyline following Part {part_no - 1}."
        else:
            if prev_shared and next_shared:
                nxt_only = [w for w in next_shared if w not in prev_shared]
                if nxt_only:
                    c["story_link"] = f"Continues Part {part_no - 1} ({', '.join(prev_shared[:2])}) -> bridges to Part {part_no + 1} ({nxt_only[0]})."
                else:
                    c["story_link"] = f"Builds on Part {part_no - 1} ({', '.join(prev_shared[:2])}) toward Part {part_no + 1}."
            elif prev_shared:
                c["story_link"] = f"Continues Part {part_no - 1} on {', '.join(prev_shared[:2])}."
            elif next_shared:
                c["story_link"] = f"Transitions into Part {part_no + 1} on {', '.join(next_shared[:2])}."
            else:
                c["story_link"] = f"Next key beat after Part {part_no - 1} in timeline order."
    return clips


def _select_storyline_chain(nodes, max_results, total_span, max_ov_ratio, min_gap_s):
    """Select up to max_results non-overlapping clips in chronological order via DP.

    Maximizes individual viral quality PLUS storyline continuity (Goldilocks shared
    themes/entities without repetition, tail-to-head keyword handoff, shared niche,
    and macro 3-act Opening -> Escalation -> Payoff flow).
    """
    m = len(nodes)
    if m == 0:
        return []
    # Sort strictly chronologically by start time
    ordered = sorted(nodes, key=lambda x: (x["start"], x["end"], -x["raw_score"]))
    if max_results <= 1 or m == 1:
        best = max(ordered, key=lambda x: x["raw_score"] + 0.15 * x["open_hook"])
        return [best]

    # IDF weights across the candidate pool so specific story concepts outweigh generic words
    df = {}
    for nd in ordered:
        for t in nd["_toks"]:
            df[t] = df.get(t, 0) + 1
    idf = {t: math.log((m + 1.5) / (cnt + 0.5)) + 1.0 for t, cnt in df.items()}

    # Precompute valid chronological edges (u -> v) and storyline transition weights
    raw_vals = [nd["raw_score"] for nd in ordered]
    top_raw = max(raw_vals)
    span_start = ordered[0]["start"]

    # Determine feasible max chain length (greedy earliest-finish interval scheduling)
    feas = 0
    last_end = -1e18
    for nd in ordered:
        if nd["start"] >= last_end + min_gap_s - 0.01:
            feas += 1
            last_end = nd["end"]
    target_k = min(max_results, max(1, feas))
    # Also allow slight overlap if max_ov_ratio > 0 to reach max_results on tighter videos
    edges = [[] for _ in range(m)]
    ideal_stride = total_span / float(max(1, target_k))
    inv_stride = 1.0 / max(20.0, ideal_stride * 0.85)

    for v in range(m):
        nv = ordered[v]
        vs, ve = nv["start"], nv["end"]
        vd = max(1.0, ve - vs)
        for u in range(v):
            nu = ordered[u]
            us, ue = nu["start"], nu["end"]
            if vs <= us + 0.5:
                continue
            ov = min(ve, ue) - max(vs, us)
            min_d = min(vd, max(1.0, ue - us))
            if ov > max_ov_ratio * min_d:
                continue
            if min_gap_s > 0.0 and ov > -min_gap_s:
                continue

            # 1. Goldilocks lexical storyline thread (connected topic, NOT duplicate)
            wsim, _shared = _weighted_overlap(nu["_toks"], nv["_toks"], idf)
            if wsim > 0.62:
                # Near-duplicate talking point -> penalize repetition
                thread_sc = -2.2 * (wsim - 0.50)
            elif wsim >= 0.05:
                # Smooth bell peaking around wsim = 0.24 (shared thread + fresh progression)
                d = (wsim - 0.24) / 0.19
                thread_sc = 1.35 * math.exp(-(d * d))
            else:
                thread_sc = 0.0

            # 2. Proper-noun / entity carry-over (same person, brand, product, dollar stake)
            shared_ents = len(nu["_ents"] & nv["_ents"])
            ent_sc = min(0.85, shared_ents * 0.32)

            # 3. Tail-to-head narrative handoff (end of Part t sets up start of Part t+1)
            handoff_inter = nu["_tail_toks"] & nv["_head_toks"]
            handoff_sc = min(0.55, 0.28 * len(handoff_inter)) if handoff_inter else 0.0

            # 4. Thematic niche consistency
            niche_sc = 0.35 if (nu["_niches"] and nv["_niches"] and (nu["_niches"] & nv["_niches"])) else 0.0

            # 5. Subtle rising-energy flow bonus (keeps momentum climbing across parts)
            rise_sc = 0.18 if (nv["energy"] >= nu["energy"] * 0.95 and nv["burst"] >= nu["burst"]) else 0.0

            # 6. Gentle chronological pacing stride on longer videos (>= 2.5 min)
            stride_sc = 0.0
            if total_span >= 150.0 and target_k >= 2:
                gap_mid = ((vs + ve) - (us + ue)) * 0.5
                ds = (gap_mid - ideal_stride) * inv_stride
                stride_sc = 0.30 * math.exp(-(ds * ds))

            trans = thread_sc + ent_sc + handoff_sc + niche_sc + rise_sc + stride_sc
            edges[v].append((u, trans))

    def _node_role_bonus(nd, step_idx, k_len):
        b = 0.0
        if step_idx == 0:
            # Favor strong cold-open / story setup & slightly favor earliest viral hook
            b += 0.38 * nd["open_hook"] + (0.45 if nd["has_story"] else 0.0) + (0.25 if nd["has_q"] else 0.0)
            if total_span >= 60.0 and nd["raw_score"] >= top_raw - 2.6:
                early_ratio = max(0.0, 1.0 - (nd["start"] - span_start) / max(1.0, total_span * 0.65))
                b += 0.35 * early_ratio
        elif step_idx == k_len - 1 and k_len >= 2:
            # Favor strong closing payoff / resolution / emotional climax
            b += (0.65 if nd["tail_payoff"] else 0.0) + 0.25 * nd["payoff_ax"] + min(0.35, nd["burst"] * 1.2)
        else:
            # Middle parts: tension, contrast twists, frameworks, concrete stats
            b += (0.35 if nd["has_contrast"] else 0.0) + (0.30 if nd["has_list"] else 0.0) + (0.20 if nd["has_num"] else 0.0)
        return b

    # Run DP for chain lengths up to max_results; pick the longest valid chain (up to max_results)
    # whose average editorial quality remains strong.
    k_cap = min(max_results, m)
    neg_inf = -1e18
    dp = [[neg_inf] * m for _ in range(k_cap)]
    parent = [[-1] * m for _ in range(k_cap)]

    for v in range(m):
        dp[0][v] = ordered[v]["raw_score"] + _node_role_bonus(ordered[v], 0, k_cap)

    best_len = 1
    for step in range(1, k_cap):
        any_valid = False
        for v in range(m):
            nv = ordered[v]
            base_v = nv["raw_score"] + _node_role_bonus(nv, step, k_cap)
            best_prev = neg_inf
            best_u = -1
            for u, trans in edges[v]:
                prev_val = dp[step - 1][u]
                if prev_val <= neg_inf * 0.5:
                    continue
                cand_val = prev_val + base_v + trans
                if cand_val > best_prev:
                    best_prev = cand_val
                    best_u = u
            if best_u >= 0:
                dp[step][v] = best_prev
                parent[step][v] = best_u
                any_valid = True
        if any_valid:
            best_len = step + 1
        else:
            break

    # If the actual longest chain is shorter than k_cap, re-score final step with payoff bonus
    last_step = best_len - 1
    end_v = -1
    best_total = neg_inf
    for v in range(m):
        val = dp[last_step][v]
        if val <= neg_inf * 0.5:
            continue
        if best_len < k_cap and best_len >= 2:
            val += (0.55 if ordered[v]["tail_payoff"] else 0.0) + 0.18 * ordered[v]["payoff_ax"]
        if val > best_total:
            best_total = val
            end_v = v

    if end_v < 0:
        return [max(ordered, key=lambda x: x["raw_score"])]

    chain_idx = []
    cur = end_v
    for step in range(last_step, -1, -1):
        chain_idx.append(cur)
        cur = parent[step][cur]
    chain_idx.reverse()
    return [ordered[idx] for idx in chain_idx]


_ANSWER_OPEN_RE = re.compile(
    r"^(?:yeah|yes|yep|definitely|absolutely|no|nope|exactly|right|sure|totally|"
    r"well|honestly|basically|actually|because|for me|i think|i mean|i believe|"
    r"i would say|it's interesting|that's interesting|that's a great|good question|"
    r"great question|fast growing|so for me|in my opinion|at the beginning)\b",
    re.I,
)


def _expand_with_question_lead(picked, units, max_len, min_gap=0.4):
    """Include the immediately preceding interviewer question when a clip opens on an answer.

    Follows the Clipping AI editorial brief: 'A viewer who never saw the full episode
    understands it. If an answer needs its question, the question is included.'
    """
    if not picked or not units:
        return picked
    n_u = len(units)
    for idx_c, c in enumerate(picked):
        ui = c.get("_ui")
        uj = c.get("_uj")
        if ui is None or uj is None or ui <= 0 or ui >= n_u:
            continue
        first_txt = (c.get("first_text") or "").strip()
        if "?" in first_txt.split(".")[0]:
            continue  # Already opens with a question
        if not _ANSWER_OPEN_RE.match(first_txt):
            continue
        prev_end_limit = (picked[idx_c - 1]["end"] + min_gap) if idx_c > 0 else -1e9
        best_q = None
        for back in (1, 2):
            qi = ui - back
            if qi < 0:
                break
            q_u = units[qi]
            if q_u["trim_start"] < prev_end_limit:
                break
            # Check gap isn't a long unrelated pause
            gap_q = units[qi + 1]["start"] - q_u["end"]
            if gap_q > 2.6:
                break
            added_s = c["start"] - q_u["trim_start"]
            if added_s > 11.0 or (c["end"] - q_u["trim_start"]) > (max_len + 10.0):
                break
            qt = (q_u["trim_text"] or "").strip()
            if "?" in qt and not SKIP_RE.search(qt):
                best_q = qi
                break
        if best_q is not None:
            q_u = units[best_q]
            gb = (q_u["start"] - units[best_q - 1]["end"]) if best_q > 0 else 1.0
            new_start = max(0.0, q_u["trim_start"] - min(0.06, max(0.0, gb) * 0.25))
            if new_start >= prev_end_limit:
                c["start"] = new_start
                c["_ui"] = best_q
                c["first_text"] = q_u["trim_text"]
                c["text"] = " ".join(
                    [units[best_q]["trim_text"]] + [units[k]["text"] for k in range(best_q + 1, uj + 1)]
                ).strip()
                c["_included_q"] = True
    return picked


def score_windows(segs, data, sr, min_len, max_len, topic_prompt="", time_offset=0.0, max_results=15):
    """Curate and rank well-constructed, self-contained viral clips using 3-act arc analysis.

    Combines sentence/pause boundary reconstruction, cold-open hook quality,
    standalone context checks, topic cohesion & loop closure, dynamic audio climax
    profiling (O(1) prefix sums), WPM pacing, filler/dead-air penalties, and
    MMR-style temporal + semantic diversity selection.
    """
    import numpy as np
    if not segs:
        return []

    units = _split_into_editorial_units(segs)
    n = len(units)
    if n == 0:
        return []

    n_samples = len(data)
    global_rms = float(np.sqrt(np.mean(data * data))) + 1e-9 if n_samples else 1.0
    topic_terms = _extract_topic_terms(topic_prompt)
    off = float(time_offset or 0.0)
    span_start = units[0]["start"]
    span_end = units[-1]["end"]
    total_span = max(1.0, span_end - span_start)

    # Ideal viral short sweet spot (mirrors clippingai.org's 37-65s self-contained shorts)
    if min_len <= 48 <= max_len:
        target_len = 48.0
    elif min_len <= 38 <= max_len:
        target_len = min(max_len, 42.0)
    else:
        target_len = (min_len + max_len) * 0.5
    inv_len_denom = 1.0 / max(12.0, (max_len - min_len) * 0.58)

    # Precompute 50 ms audio energy, active speech, and excitement-burst prefix sums (O(1) queries)
    frame = max(1, int(sr) // 20) if sr else 1
    n_frames = n_samples // frame if n_samples >= frame else 0
    if n_frames > 0:
        frames_sq = data[:n_frames * frame].reshape(n_frames, frame)
        frame_mean_sq = np.mean(frames_sq * frames_sq, axis=1, dtype=np.float64)
        frame_rms = np.sqrt(np.maximum(0.0, frame_mean_sq))
        # Adaptive active & burst thresholds relative to actual recording level
        active_thr = max(0.012, min(0.035, global_rms * 0.28))
        burst_thr = max(active_thr * 2.5, global_rms * 1.55)
        sq_prefix = np.empty(n_frames + 1, dtype=np.float64)
        sq_prefix[0] = 0.0
        np.cumsum(frame_mean_sq, out=sq_prefix[1:])
        rms_prefix = np.empty(n_frames + 1, dtype=np.float64)
        rms_prefix[0] = 0.0
        np.cumsum(frame_rms, out=rms_prefix[1:])
        active_prefix = np.empty(n_frames + 1, dtype=np.int32)
        active_prefix[0] = 0
        np.cumsum((frame_rms > active_thr).astype(np.int32), out=active_prefix[1:])
        burst_prefix = np.empty(n_frames + 1, dtype=np.int32)
        burst_prefix[0] = 0
        np.cumsum((frame_rms > burst_thr).astype(np.int32), out=burst_prefix[1:])
        inv_frame_s = float(sr) / float(frame)
    else:
        sq_prefix = rms_prefix = active_prefix = burst_prefix = None
        inv_frame_s = 0.0

    def _audio_stats(ta, tb):
        if n_frames <= 0 or tb <= ta:
            return 0.0, 0.0, 0.0, 0.0
        fa = max(0, min(n_frames, int((ta - off) * inv_frame_s)))
        fb = max(fa, min(n_frames, int((tb - off) * inv_frame_s)))
        cnt = fb - fa
        if cnt <= 0:
            r = min(2.0, rms_range(data, sr, ta - off, tb - off) / global_rms)
            return r, 0.0, 0.0, 0.0
        mean_sq = max(0.0, (sq_prefix[fb] - sq_prefix[fa]) / cnt)
        mean_rms = max(0.0, (rms_prefix[fb] - rms_prefix[fa]) / cnt)
        rms_val = math.sqrt(mean_sq)
        energy = min(2.0, rms_val / global_rms)
        # Dynamic variance (crest/contrast) rewards punchy animated delivery over flat drone
        var_ratio = math.sqrt(max(0.0, mean_sq - mean_rms * mean_rms)) / (mean_rms + 1e-6)
        dens = (active_prefix[fb] - active_prefix[fa]) / float(cnt)
        burst = (burst_prefix[fb] - burst_prefix[fa]) / float(cnt)
        return energy, dens, burst, min(1.5, var_ratio)

    # Precompute per-unit rhetorical, structural, and lexical features once (O(n))
    u_starts = [u["start"] for u in units]
    u_trim_starts = [u["trim_start"] for u in units]
    u_ends = [u["end"] for u in units]
    u_texts = [u["text"] for u in units]
    u_trim_texts = [u["trim_text"] for u in units]
    u_clean_end = [u["clean_end"] for u in units]
    u_tokens = [_content_tokens(t) for t in u_texts]

    # Gaps before unit k and after unit k
    gap_before = [0.0] * n
    gap_after = [0.0] * n
    for k in range(n):
        gap_before[k] = max(0.0, u_starts[k] - u_ends[k - 1]) if k > 0 else 1.0
        gap_after[k] = max(0.0, u_starts[k + 1] - u_ends[k]) if k + 1 < n else 1.0

    # Prefix sums for fast O(1) window evaluation
    words_p = [0] * (n + 1)
    hooks_p = [0] * (n + 1)
    payoff_p = [0] * (n + 1)
    q_p = [0] * (n + 1)
    excl_p = [0] * (n + 1)
    num_p = [0] * (n + 1)
    skip_p = [0] * (n + 1)
    contrast_p = [0] * (n + 1)
    emotion_p = [0] * (n + 1)
    story_p = [0] * (n + 1)
    react_p = [0] * (n + 1)
    you_p = [0] * (n + 1)
    filler_p = [0] * (n + 1)
    dead_gap_p = [0] * (n + 1)       # count of long internal dead-air voids (>= 2.1s)
    topic_break_p = [0] * (n + 1)    # count of hard topic shifts (long pause + zero word overlap)
    topic_prefixes = {t: [0] * (n + 1) for t in topic_terms}

    open_hook_sc = [0.0] * n
    open_pen_sc = [0.0] * n
    close_bonus_sc = [0.0] * n
    close_pen_sc = [0.0] * n
    is_payoff_u = [False] * n
    is_sent_start = [False] * n

    for k in range(n):
        txt = u_texts[k]
        ttxt = u_trim_texts[k]
        low = txt.lower()
        t_words = txt.split()
        wc = len(t_words)
        words_p[k + 1] = words_p[k] + wc

        hh = len(HOOK_RE.findall(txt))
        ph = 1 if PAYOFF_RE.search(txt) else 0
        qc = txt.count("?")
        ec = txt.count("!")
        nh = 1 if _NUM_HIT_RE.search(txt) else 0
        sk = len(SKIP_RE.findall(txt))
        ch = len(CONTRAST_RE.findall(txt))
        eh = len(EMOTION_RE.findall(txt))
        sh = 1 if STORY_OPEN_RE.search(txt) else 0
        rh = len(REACTION_RE.findall(txt))
        yh = len(_SECOND_PERSON_RE.findall(txt))
        fc = sum(1 for w in t_words if re.sub(r"[^a-z]", "", w.lower()) in SOFT_FILLERS)

        hooks_p[k + 1] = hooks_p[k] + hh
        payoff_p[k + 1] = payoff_p[k] + ph
        q_p[k + 1] = q_p[k] + qc
        excl_p[k + 1] = excl_p[k] + ec
        num_p[k + 1] = num_p[k] + nh
        skip_p[k + 1] = skip_p[k] + sk
        contrast_p[k + 1] = contrast_p[k] + ch
        emotion_p[k + 1] = emotion_p[k] + eh
        story_p[k + 1] = story_p[k] + sh
        react_p[k + 1] = react_p[k] + rh
        you_p[k + 1] = you_p[k] + yh
        filler_p[k + 1] = filler_p[k] + fc
        is_payoff_u[k] = bool(ph)

        # Internal gap & hard topic-shift boundary between unit k-1 and k
        is_dead = 1 if (k > 0 and gap_before[k] >= 2.1) else 0
        is_tbreak = 0
        if k > 0 and gap_before[k] >= 1.5 and u_clean_end[k - 1]:
            left_tok = u_tokens[k - 1] | (u_tokens[k - 2] if k >= 2 else set())
            right_tok = u_tokens[k] | (u_tokens[k + 1] if k + 1 < n else set())
            if len(left_tok) >= 3 and len(right_tok) >= 3 and not (left_tok & right_tok):
                is_tbreak = 1
        dead_gap_p[k + 1] = dead_gap_p[k] + is_dead
        topic_break_p[k + 1] = topic_break_p[k] + is_tbreak

        # Is unit k a clean sentence start?
        sent_start = (k == 0) or u_clean_end[k - 1] or (gap_before[k] >= 0.75)
        is_sent_start[k] = sent_start

        # Opening hook strength (evaluated on filler-trimmed opening text)
        oh = 0.0
        if hh > 0:
            oh += min(1.5, 0.95 + 0.3 * (hh - 1))
        if qc > 0:
            oh += 0.95
        if sh > 0:
            oh += 0.85
        if nh > 0:
            oh += 0.45
        if rh > 0:
            oh += 0.55
        if yh > 0:
            oh += 0.3
        if eh > 0:
            oh += 0.3
        if gap_before[k] >= 0.65 and sent_start:
            oh += 0.3  # Clean fresh breath / thought launch
        open_hook_sc[k] = min(2.6, oh)

        # Opening cold-open penalties (mid-sentence, weak filler, dangling conjunction/pronoun)
        op = 0.0
        if txt:
            if not sent_start:
                op += 1.35
            if _WEAK_OPEN_RE.match(ttxt):
                op += 1.05
            elif _DANGLING_START_RE.match(ttxt) and not _STRONG_OPEN_CONJUNCTION_RE.match(ttxt):
                op += 0.75 if oh < 0.8 else 0.25
            if _PRONOUN_COLD_RE.match(ttxt) and oh < 0.9:
                op += 0.55
            if wc <= 2 and rh == 0 and qc == 0 and ec == 0:
                op += 0.35
        open_pen_sc[k] = op

        # Closing resolution & cleanliness (unit k as final unit of a clip)
        cb = 0.0
        cp = 0.0
        if txt:
            last_w = re.sub(r"[^a-z]", "", t_words[-1].lower()) if t_words else ""
            if u_clean_end[k]:
                cb += 0.75
            else:
                cp += 0.85
            if last_w in _DANGLING_END_WORDS:
                cp += 1.15
            if txt.endswith((",", ";", ":", "-")):
                cp += 0.7
            if ph:
                cb += 0.95
            if ec > 0 or rh > 0:
                cb += 0.35
            if gap_after[k] >= 0.45:
                cb += 0.35
            if gap_after[k] >= 1.1 and u_clean_end[k]:
                cb += 0.25  # Strong natural paragraph end
        close_bonus_sc[k] = cb
        close_pen_sc[k] = cp

        for t, tp in topic_prefixes.items():
            tp[k + 1] = tp[k] + (1 if t in low else 0)

    # On very long transcripts (e.g. 3-hour VOD), skip weak mid-sentence starts if plenty of clean starts exist
    start_indices = list(range(n))
    if n > 420:
        clean_starts = [k for k in range(n) if is_sent_start[k] or open_hook_sc[k] >= 0.8]
        if len(clean_starts) >= max(40, max_results * 4):
            start_indices = clean_starts

    cands = []
    has_any_text = words_p[n] > 0

    for i in start_indices:
        start_t = u_trim_starts[i]
        # Skip sponsor / intro starts directly if heavily flagged
        if skip_p[i + 1] > skip_p[i] and open_hook_sc[i] < 1.0:
            continue

        # Precompute opening-window text hook boost (first <= 2 units within ~6s)
        open_hook = open_hook_sc[i]
        if i + 1 < n and (u_ends[i + 1] - start_t) <= 7.0:
            open_hook = max(open_hook, open_hook_sc[i] + 0.45 * open_hook_sc[i + 1])
        open_hook = min(3.0, open_hook)
        open_pen = open_pen_sc[i]

        # Early audio presence (first 3.5s should sound alive, not dead silence)
        open_e, open_dens, open_burst, _ = _audio_stats(start_t, start_t + 3.5)

        for j in range(i, n):
            end_t = u_ends[j]
            length = end_t - start_t
            if length > max_len:
                break
            if length < min_len:
                continue
            # On very large transcripts, ignore awkward mid-sentence endings when cleaner ends exist
            if n > 600 and has_any_text and not u_clean_end[j] and gap_after[j] < 0.65 and j > i:
                continue

            words_n = max(1, words_p[j + 1] - words_p[i])
            w_scale = 45.0 / max(24.0, float(words_n))
            hook_hits = hooks_p[j + 1] - hooks_p[i]
            hooks_density = min(2.4, hook_hits * w_scale)

            q_cnt = q_p[j + 1] - q_p[i]
            q_bonus = 0.48 * min(3, q_cnt)
            excl_cnt = excl_p[j + 1] - excl_p[i]
            num_cnt = num_p[j + 1] - num_p[i]
            contrast_cnt = contrast_p[j + 1] - contrast_p[i]
            emotion_cnt = emotion_p[j + 1] - emotion_p[i]
            story_cnt = story_p[j + 1] - story_p[i]
            react_cnt = react_p[j + 1] - react_p[i]
            you_cnt = you_p[j + 1] - you_p[i]
            skip_cnt = skip_p[j + 1] - skip_p[i]
            filler_cnt = filler_p[j + 1] - filler_p[i]

            # Count internal dead-air gaps & hard topic breaks STRICTLY inside (i+1..j)
            dead_gaps = dead_gap_p[j + 1] - dead_gap_p[i + 1]
            topic_breaks = topic_break_p[j + 1] - topic_break_p[i + 1]

            # 1. Hook / Cold-open axis
            hook_axis = (
                1.05 * open_hook
                + 0.45 * hooks_density
                + (0.35 if open_e >= 0.85 and open_dens >= 0.55 else (-0.4 if n_frames and open_dens < 0.25 else 0.0))
                + min(0.4, open_burst * 1.4)
                + (0.25 if you_cnt >= 2 else 0.0)
                - open_pen
            )

            # 2. Story / Value density / Topic cohesion axis
            story_axis = (
                min(1.1, contrast_cnt * 0.36)
                + min(0.95, emotion_cnt * 0.34)
                + min(0.75, num_cnt * 0.35)
                + (0.55 if story_cnt > 0 else 0.0)
                + q_bonus
            )
            # Loop closure & topic cohesion: compare opening slice vs closing slice tokens
            cohesion_bonus = 0.0
            if j - i >= 2 and has_any_text:
                mid = i + max(1, (j - i) // 2)
                open_tok = u_tokens[i] | u_tokens[i + 1]
                close_tok = u_tokens[j] | u_tokens[j - 1]
                shared_loop = len(open_tok & close_tok)
                if shared_loop >= 2:
                    cohesion_bonus = 0.65
                elif shared_loop == 1:
                    cohesion_bonus = 0.30
                elif len(open_tok) >= 4 and len(close_tok) >= 4 and topic_breaks > 0:
                    cohesion_bonus = -0.55
            story_axis += cohesion_bonus - 0.85 * topic_breaks

            # 3. Payoff / Close axis (final ~25% of clip should land cleanly with climax)
            tail_payoff = is_payoff_u[j] or (j > i and is_payoff_u[j - 1])
            any_payoff = (payoff_p[j + 1] - payoff_p[i]) > 0
            tail_t = max(start_t, end_t - max(4.0, length * 0.28))
            tail_e, _tail_d, tail_burst, _ = _audio_stats(tail_t, end_t)
            energy, dens, burst, dyn_var = _audio_stats(start_t, end_t)

            # Rising energy arc into payoff/punchline
            rising_arc = 0.45 if (n_frames and tail_e > energy * 1.08 and tail_e > 0.75) else 0.0
            payoff_axis = (
                close_bonus_sc[j]
                + (0.45 if (tail_payoff and not is_payoff_u[j]) else (0.2 if any_payoff and not tail_payoff else 0.0))
                + rising_arc
                + min(0.45, tail_burst * 1.6)
                + (0.2 if excl_cnt > 0 else 0.0)
                - close_pen_sc[j]
            )

            # 4. Energy / Excitement / Dynamic pacing axis
            energy_axis = (
                0.70 * energy
                + 0.55 * dens
                + min(0.85, burst * 2.4)
                + min(0.55, dyn_var * 0.48)
                + min(0.55, react_cnt * 0.28)
            )

            # 5. Clarity / Speech cadence (WPM sweet spot + filler & dead-air penalties)
            clarity_axis = 0.0
            if has_any_text:
                wpm = (words_n / max(1.0, length)) * 60.0
                if 130.0 <= wpm <= 215.0:
                    clarity_axis += 0.75
                elif 105.0 <= wpm <= 245.0:
                    clarity_axis += 0.35
                elif wpm < 75.0:
                    clarity_axis -= 0.75
                elif wpm > 280.0:
                    clarity_axis -= 0.45
                filler_ratio = filler_cnt / float(words_n)
                if filler_ratio > 0.14:
                    clarity_axis -= min(1.1, (filler_ratio - 0.14) * 5.0)
                elif filler_ratio <= 0.04 and words_n >= 20:
                    clarity_axis += 0.25
            clarity_axis -= 0.65 * dead_gaps

            # Length curve favoring crisp viral pacing
            d_len = (length - target_len) * inv_len_denom
            len_bonus = 0.85 * math.exp(-(d_len * d_len))

            # Optional user topic focus
            if topic_terms:
                topic_hits = [t for t, tp in topic_prefixes.items() if tp[j + 1] > tp[i]]
                topic_bonus = min(3.4, len(topic_hits) * 1.25)
            else:
                topic_hits = ()
                topic_bonus = 0.0

            skip_penalty = 2.6 * skip_cnt

            raw = (
                hook_axis
                + story_axis
                + payoff_axis
                + energy_axis
                + clarity_axis
                + len_bonus
                + topic_bonus
                - skip_penalty
            )

            # Clean word-boundary cut edges: first syllable start (<=60ms lead), ~250ms payoff breath
            pad_start = max(off, start_t - min(0.06, gap_before[i] * 0.25))
            pad_end = end_t + min(0.25, max(0.14, gap_after[j] * 0.45))

            cands.append((
                raw, pad_start, pad_end, i, j,
                hook_axis, story_axis, payoff_axis, energy_axis, clarity_axis,
                open_hook, num_cnt > 0, q_cnt > 0, tail_payoff, contrast_cnt > 0,
                story_cnt > 0, react_cnt > 0, cohesion_bonus >= 0.3,
                energy, dens, burst, topic_hits,
            ))

    if not cands:
        return []

    # Sort top pool and boost multi-item listicles (checked only on top ~400 candidates for speed)
    cands.sort(key=lambda c: -c[0])
    pool = cands[:min(len(cands), max(250, max_results * 35))]
    enriched = []
    for row in pool:
        (raw, pad_start, pad_end, i, j,
         hook_ax, story_ax, payoff_ax, energy_ax, clarity_ax,
         open_hook, has_num, has_q, tail_payoff, has_contrast,
         has_story, has_react, has_loop, energy, dens, burst, topic_hits) = row
        full_txt = " ".join([u_trim_texts[i]] + u_texts[i + 1:j + 1]).strip()
        has_list = bool(LISTICLE_RE.search(full_txt))
        if has_list:
            raw += 0.9
            story_ax += 0.9
        tok_set = set()
        for k in range(i, j + 1):
            tok_set.update(u_tokens[k])
        enriched.append((
            raw, pad_start, pad_end, i, j, full_txt, tok_set, has_list,
            hook_ax, story_ax, payoff_ax, energy_ax, clarity_ax,
            open_hook, has_num, has_q, tail_payoff, has_contrast,
            has_story, has_react, has_loop, energy, dens, burst, topic_hits,
        ))

    # Build a rich, timeline-diverse pool of strong viral candidate nodes for storyline DP.
    # Also ensure strong early/late sections aren't shut out when one section is extra loud.
    def _build_node(it):
        (raw, pa, pb, i, j, full_txt, toks, has_list,
         hook_ax, story_ax, payoff_ax, energy_ax, clarity_ax,
         open_hook, has_num, has_q, tail_payoff, has_contrast,
         has_story, has_react, has_loop, energy, dens, burst, topic_hits) = it

        archetype = _classify_clip_archetype(
            full_txt, u_trim_texts[i], has_q, has_list, has_story, has_react,
            has_contrast, has_num, tail_payoff, burst,
        )
        reasons = []
        if topic_hits:
            reasons.append(f"matches topic ({', '.join(topic_hits[:3])})")
        if open_hook >= 1.1:
            reasons.append("scroll-stopping opening hook")
        elif open_hook >= 0.7:
            reasons.append("strong cold open")
        if has_list:
            reasons.append("complete multi-step breakdown")
        if has_story:
            reasons.append("narrative story arc")
        if has_contrast:
            reasons.append("tension/twist beat")
        if has_num:
            reasons.append("concrete stats/details")
        if has_q:
            reasons.append("curiosity question")
        if tail_payoff:
            reasons.append("clean closing payoff")
        elif u_clean_end[j]:
            reasons.append("clean sentence close")
        if has_loop:
            reasons.append("tight topic loop")
        if burst >= 0.15 or energy >= 1.2:
            reasons.append("high vocal excitement")
        elif dens >= 0.75:
            reasons.append("punchy pacing")
        if not reasons:
            reasons.append("balanced pacing and self-contained speech")

        def _ax100(x, center, slope):
            return int(round(max(28, min(99, 100.0 / (1.0 + math.exp(-(x - center) * slope))))))

        subscores = {
            "hook": _ax100(hook_ax, 1.0, 0.95),
            "story": _ax100(story_ax, 1.1, 0.85),
            "payoff": _ax100(payoff_ax, 0.95, 1.0),
            "energy": _ax100(energy_ax, 1.25, 1.05),
            "clarity": _ax100(clarity_ax, 0.35, 1.25),
        }
        # Split head vs tail tokens for narrative handoff detection between consecutive parts
        head_toks = set()
        tail_toks = set()
        mid_k = i + (j - i) // 2
        for k in range(i, min(j + 1, mid_k + 1)):
            head_toks.update(u_tokens[k])
        for k in range(max(i, mid_k), j + 1):
            tail_toks.update(u_tokens[k])
        niche_ids = {nid for nid, _lbl, _sc, _tags in detect_clip_niches(full_txt, topic_prompt)[:2]}
        return {
            "start": pa,
            "end": pb,
            "_ui": i,
            "_uj": j,
            "raw_score": raw,
            "text": full_txt,
            "first_text": u_trim_texts[i],
            "archetype": archetype,
            "subscores": subscores,
            "reason": f"{archetype} - " + ", ".join(reasons[:3]) + ".",
            "open_hook": open_hook,
            "payoff_ax": payoff_ax,
            "tail_payoff": tail_payoff,
            "has_story": has_story,
            "has_q": has_q,
            "has_contrast": has_contrast,
            "has_list": has_list,
            "has_num": has_num,
            "energy": energy,
            "burst": burst,
            "_toks": toks,
            "_head_toks": head_toks,
            "_tail_toks": tail_toks,
            "_ents": _extract_story_entities(full_txt),
            "_niches": niche_ids,
        }

    # Re-sort enriched after listicle boost, then pick up to M distinct candidate nodes
    enriched.sort(key=lambda x: -x[0])
    max_nodes = min(64, max(24, max_results * 5))
    nodes = []

    def _too_close_in_pool(pa, pb):
        d = max(1.0, pb - pa)
        for nd in nodes:
            ov = min(pb, nd["end"]) - max(pa, nd["start"])
            if ov > 0.58 * min(d, max(1.0, nd["end"] - nd["start"])):
                return True
        return False

    # First reserve top candidate per timeline bucket (so earliest/middle/closing moments compete fairly)
    n_buckets = min(max_results * 2, 12)
    if n_buckets >= 2 and total_span >= min_len * 3.0:
        bucket_w = total_span / float(n_buckets)
        seen_b = set()
        for it in enriched:
            b_idx = max(0, min(n_buckets - 1, int(((it[1] + it[2]) * 0.5 - span_start) / bucket_w)))
            if b_idx in seen_b:
                continue
            seen_b.add(b_idx)
            if not _too_close_in_pool(it[1], it[2]):
                nodes.append(_build_node(it))
            if len(seen_b) >= n_buckets:
                break

    for it in enriched:
        if len(nodes) >= max_nodes:
            break
        if _too_close_in_pool(it[1], it[2]):
            continue
        nodes.append(_build_node(it))

    # Select optimal connected storyline chain in chronological order (strict non-overlap first)
    gap_req = 2.0 if total_span >= max_len * 2.5 else 0.0
    picked = _select_storyline_chain(nodes, max_results, total_span, 0.12, gap_req)
    min_desired = min(max_results, max(1, int(total_span // max(10.0, min_len * 1.15))))
    if len(picked) < min_desired:
        relaxed = _select_storyline_chain(nodes, max_results, total_span, 0.28, 0.0)
        if len(relaxed) > len(picked):
            picked = relaxed

    # Always order strictly chronologically from the earliest viral clip found
    picked.sort(key=lambda c: (float(c["start"]), float(c["end"])))

    # Auto-include immediately preceding question when a clip opens on an answer (Clipping AI rule)
    _expand_with_question_lead(picked, units, max_len)

    # Calibrate raw scores into crisp, discriminative 0-100 viral scores
    results = []
    for idx, c in enumerate(picked, 1):
        raw = c["raw_score"]
        score_100 = int(round(max(32, min(98, 38 + 60 * (1.0 / (1.0 + math.exp(-(raw - 4.6) * 0.45)))))))
        title = _make_title(c["text"], idx)
        hook = _make_hook(c["first_text"], c["text"])
        reason_txt = c["reason"]
        if c.get("_included_q") and "includes question" not in reason_txt.lower():
            reason_txt = reason_txt.rstrip(".") + ", includes setup question."
        niches = [lbl for _nid, lbl, _sc, _tags in detect_clip_niches(c["text"], topic_prompt, title)[:2]]
        results.append({
            "id": f"clip_{idx}",
            "rank": idx,
            "start": round(float(c["start"]), 3),
            "end": round(float(c["end"]), 3),
            "score": score_100,
            "archetype": c["archetype"],
            "subscores": c["subscores"],
            "title": title,
            "hook": hook,
            "reason": reason_txt,
            "text": c["text"],
            "niches": niches,
            "caption_platform": "all",
            "caption_tone": "viral",
            "caption_variant": idx - 1,
            "social_caption": generate_social_caption(
                title, hook, c["text"], topic_prompt=topic_prompt,
                platform="all", tone="viral", variant=idx - 1,
            ),
        })

    # Annotate Part X/N, narrative role, and storyline link bridges between consecutive clips
    reannotate_storyline(results)
    for c in results:
        if len(results) > 1 and c.get("story_link"):
            base_r = c["reason"].rstrip(".")
            c["reason"] = f"{c['story_part']} ({c['story_role']}): {base_r}. {c['story_link']}"
    return results


def collect_clip_words(segs, clip_start, clip_end):
    """Extract editable word dicts [{'start', 'end', 'word', 'deleted'}] within a clip range."""
    words = []
    for s in segs:
        if s["end"] < clip_start - 0.5 or s["start"] > clip_end + 0.5:
            continue
        if s.get("words"):
            for ws, we, wt in s["words"]:
                if we >= clip_start - 0.05 and ws <= clip_end + 0.05:
                    wtxt = str(wt).strip()
                    if wtxt:
                        words.append({
                            "start": round(float(ws), 3),
                            "end": round(float(max(ws + 0.04, we)), 3),
                            "word": wtxt,
                            "deleted": False,
                        })
        elif s.get("text"):
            toks = s["text"].split()
            if toks:
                span = max(0.1, s["end"] - s["start"])
                step = span / len(toks)
                for k, tok in enumerate(toks):
                    ws = s["start"] + k * step
                    we = ws + step
                    if we >= clip_start and ws <= clip_end:
                        words.append({
                            "start": round(float(ws), 3),
                            "end": round(float(we), 3),
                            "word": tok,
                            "deleted": False,
                        })
    return words


# --------------------------------------------------------------------------- #
# Pacing Timeline Planner (silence removal, filler removal, 3s hook teaser)
# --------------------------------------------------------------------------- #
def _subtract_intervals(intervals, cuts):
    if not cuts:
        return intervals
    cuts_sorted = sorted((min(a, b), max(a, b)) for a, b in cuts if b > a)
    out = list(intervals)
    for ca, cb in cuts_sorted:
        nxt = []
        for a, b in out:
            if cb <= a or ca >= b:
                nxt.append((a, b))
            else:
                if ca > a:
                    nxt.append((a, ca))
                if cb < b:
                    nxt.append((cb, b))
        out = nxt
    return out


def _detect_silences_in_wav(wav_path, clip_start, clip_end, min_silence_s=0.65, wav_offset=0.0):
    try:
        import numpy as np
        data, sr = read_wav_mono(wav_path)
    except Exception:
        return []
    off = float(wav_offset or 0.0)
    a_idx = max(0, int((clip_start - off) * sr))
    b_idx = min(len(data), int((clip_end - off) * sr))
    if b_idx - a_idx < int(sr * min_silence_s):
        return []
    seg = data[a_idx:b_idx]
    hop = max(1, int(sr * 0.05))
    n = (len(seg) // hop) * hop
    if n <= 0:
        return []
    rms = np.sqrt(np.mean(seg[:n].reshape(-1, hop) ** 2, axis=1))
    peak = float(np.percentile(rms, 90)) if len(rms) else 0.0
    thr = max(0.008, peak * 0.14)
    silences = []
    cur = None
    for i, v in enumerate(rms):
        if v < thr and cur is None:
            cur = i * 0.05
        elif v >= thr and cur is not None:
            dur = i * 0.05 - cur
            if dur >= min_silence_s:
                pad = 0.10
                sa = clip_start + cur + pad
                sb = clip_start + i * 0.05 - pad
                if sb - sa >= 0.25:
                    silences.append((sa, sb))
            cur = None
    return silences


def _pick_hook_teaser(kept_intervals, words, clip_start, clip_end, teaser_len=3.0):
    """Pick an exciting ~3s climax phrase not already right at the start."""
    clip_dur = clip_end - clip_start
    if clip_dur < 8.0 or not kept_intervals:
        return None
    active_words = [w for w in (words or []) if not w.get("deleted")]
    min_t = clip_start + min(4.0, clip_dur * 0.25)
    max_t = clip_end - 1.5
    best = None
    if len(active_words) >= 4:
        best_score = -1.0
        for i, wi in enumerate(active_words):
            if wi["start"] < min_t or wi["start"] > max_t:
                continue
            j = i
            while j + 1 < len(active_words) and (active_words[j + 1]["end"] - wi["start"]) <= teaser_len + 0.6:
                j += 1
            span = active_words[j]["end"] - wi["start"]
            if span < 1.6:
                continue
            txt = " ".join(w["word"] for w in active_words[i:j + 1])
            sc = len(HOOK_RE.findall(txt)) * 2.5 + txt.count("?") * 1.2 + txt.count("!") * 1.0
            sc += 0.3 * (wi["start"] - clip_start) / max(1.0, clip_dur)
            if sc > best_score:
                best_score = sc
                best = (max(clip_start, wi["start"] - 0.05), min(clip_end, active_words[j]["end"] + 0.08))
    if best is None:
        mid = clip_start + clip_dur * 0.55
        best = (max(clip_start, mid - teaser_len / 2), min(clip_end, mid + teaser_len / 2))
    return best if (best[1] - best[0]) >= 1.2 else None


def build_edit_timeline(clip_start, clip_end, words=None, wav_path=None,
                        remove_silences=False, silence_min_s=0.65,
                        remove_fillers=False, hook_teaser=False, wav_offset=0.0):
    """Build list of (src_start, src_end, dst_start, dst_end, is_teaser) segments."""
    clip_start = float(clip_start)
    clip_end = max(clip_start + 0.2, float(clip_end))
    kept = [(clip_start, clip_end)]
    cuts = []

    if remove_silences and wav_path and os.path.isfile(wav_path):
        cuts.extend(_detect_silences_in_wav(
            wav_path, clip_start, clip_end, float(silence_min_s or 0.65), wav_offset=wav_offset
        ))

    if words:
        for w in words:
            clean_tok = re.sub(r"[^a-zA-Z']", "", str(w.get("word", "")).lower())
            if w.get("deleted") or (remove_fillers and clean_tok in FILLER_WORDS):
                wa = max(clip_start, float(w["start"]) + 0.01)
                wb = min(clip_end, float(w["end"]) - 0.01)
                if wb - wa >= 0.08:
                    cuts.append((wa, wb))

    if cuts:
        kept = _subtract_intervals(kept, cuts)
        # Drop tiny fragments and merge tiny gaps
        kept = [(a, b) for a, b in kept if (b - a) >= 0.14]
        merged = []
        for a, b in kept:
            if merged and (a - merged[-1][1]) < 0.09:
                merged[-1] = (merged[-1][0], b)
            else:
                merged.append((a, b))
        kept = merged
        # Safety cap on jump-cut segments so FFmpeg filtergraph stays fast
        while len(kept) > 36:
            # Merge the two segments with the smallest gap between them
            min_i = min(range(len(kept) - 1), key=lambda k: kept[k + 1][0] - kept[k][1])
            kept[min_i] = (kept[min_i][0], kept[min_i + 1][1])
            del kept[min_i + 1]
        if not kept or sum(b - a for a, b in kept) < 0.5:
            kept = [(clip_start, clip_end)]

    raw_pieces = [(a, b, False) for a, b in kept]
    if hook_teaser:
        teaser = _pick_hook_teaser(kept, words, clip_start, clip_end, teaser_len=3.0)
        if teaser:
            raw_pieces.insert(0, (teaser[0], teaser[1], True))

    timeline = []
    cursor = 0.0
    for sa, sb, is_teaser in raw_pieces:
        dur = max(0.05, sb - sa)
        timeline.append((round(sa, 3), round(sb, 3), round(cursor, 3), round(cursor + dur, 3), is_teaser))
        cursor += dur
    return timeline


def remap_words_to_timeline(words, timeline):
    """Map editable source-time word dicts onto the output timeline."""
    out = []
    if not words:
        return out
    active = [w for w in words if not w.get("deleted") and str(w.get("word", "")).strip()]
    for sa, sb, da, db, is_teaser in timeline:
        for w in active:
            ws = float(w["start"])
            we = float(w["end"])
            mid = 0.5 * (ws + we)
            if sa - 0.04 <= mid <= sb + 0.04:
                nws = da + max(0.0, ws - sa)
                nwe = da + min(sb - sa, max(ws - sa + 0.05, we - sa))
                if nwe > nws:
                    out.append((nws, nwe, str(w["word"]).strip(), is_teaser))
    return out


# --------------------------------------------------------------------------- #
# Captions: ASS (6 styles + off) & SRT
# --------------------------------------------------------------------------- #
def _ass_ts(t):
    t = max(0.0, float(t))
    h = int(t // 3600)
    m = int((t % 3600) // 60)
    s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def _srt_ts(t):
    t = max(0.0, float(t))
    ms = int(round((t - int(t)) * 1000))
    total = int(t)
    if ms >= 1000:
        ms -= 1000
        total += 1
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _ass_escape(txt):
    return str(txt).replace("\\", r"\\").replace("{", r"\{").replace("}", r"\}").replace("\n", " ")


def _group_word_chunks(remapped_words, max_words=4, max_dur=2.2, max_gap=0.55):
    chunks = []
    cur = []
    cur_start = None
    cur_teaser = None
    max_words = max(1, min(8, int(max_words or 4)))
    for item in remapped_words:
        if len(item) == 4:
            ws, we, wt, is_t = item
        else:
            ws, we, wt = item
            is_t = False
        if cur and (
            len(cur) >= max_words
            or (we - cur_start) > max_dur
            or (ws - cur[-1][1]) > max_gap
            or is_t != cur_teaser
        ):
            chunks.append(cur)
            cur = []
            cur_start = None
        if not cur:
            cur_start = max(0.0, ws)
            cur_teaser = is_t
        cur.append((max(0.0, ws), max(0.0, we), str(wt).strip()))
    if cur:
        chunks.append(cur)
    return chunks


def build_ass(words, clip_start, clip_end, path, style="bold", brand_kit=None,
              play_res=(1080, 1920), font_size=80, margin_v=340,
              words_per_chunk=3, uppercase=True, already_remapped=False):
    """Generate ASS subtitle file in one of 6 styles: bold, box, glow, karaoke, clean, pop."""
    st = str(style or "bold").strip().lower()
    if st == "off":
        return 0
    if st not in CAPTION_STYLES:
        st = "bold"

    kit = dict(DEFAULT_BRAND_KIT)
    if brand_kit:
        kit.update(brand_kit)

    if already_remapped:
        rel_words = list(words)
    else:
        rel_words = []
        for item in words:
            if isinstance(item, dict):
                if item.get("deleted"):
                    continue
                ws, we, wt = float(item["start"]), float(item["end"]), item["word"]
            else:
                ws, we, wt = float(item[0]), float(item[1]), item[2]
            ws -= clip_start
            we -= clip_start
            if ws < -0.05 or ws > (clip_end - clip_start):
                continue
            rel_words.append((max(0.0, ws), max(0.0, we), str(wt).strip(), False))

    chunks = _group_word_chunks(rel_words, max_words=words_per_chunk)
    if not chunks:
        return 0

    res_x, res_y = int(play_res[0]), int(play_res[1])
    # Scale font & margin gracefully for 720p / 1:1 / 16:9
    scale_f = min(res_x, res_y) / 1080.0
    fs = max(24, int(round(int(font_size or 78) * scale_f)))
    mv = max(36, int(round(int(margin_v or 300) * (res_y / 1920.0))))
    font_name = str(kit.get("font_name") or "Arial Black").replace(",", " ")

    prim = hex_to_ass(kit.get("primary_color", "#FFFFFF"), 0)
    accent = hex_to_ass(kit.get("accent_color", "#FACC15"), 0)
    box_bg = hex_to_ass(kit.get("box_color", "#111118"), 48)
    black = "&H00000000"
    shadow_col = "&H80000000"

    bold_flag = -1
    border_style = 1
    outline = 6
    shadow = 3
    outline_col = black
    back_col = shadow_col
    spacing = 0

    if st == "bold":
        outline, shadow = 7, 3
    elif st == "box":
        border_style = 3
        outline = max(10, int(round(16 * scale_f)))
        shadow = 0
        outline_col = box_bg
        back_col = box_bg
    elif st == "glow":
        outline = max(4, int(round(6 * scale_f)))
        shadow = 0
        outline_col = hex_to_ass(kit.get("accent_color", "#FACC15"), 40)
        back_col = "&H00000000"
    elif st == "karaoke":
        outline, shadow = 6, 2
    elif st == "clean":
        bold_flag = 0
        outline = max(2, int(round(3 * scale_f)))
        shadow = 2
        fs = max(22, int(round(fs * 0.84)))
    elif st == "pop":
        outline, shadow = 7, 4
        spacing = 1

    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {res_x}\n"
        f"PlayResY: {res_y}\n"
        "WrapStyle: 0\n"
        "ScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Cap,{font_name},{fs},{prim},{accent},{outline_col},{back_col},"
        f"{bold_flag},0,0,0,100,100,{spacing},0,{border_style},{outline},{shadow},"
        f"2,60,60,{mv},1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )

    lines = [header]
    use_upper = bool(uppercase) and st != "clean"
    for idx, ch in enumerate(chunks):
        a = ch[0][0]
        b = ch[-1][1] + 0.14
        if idx + 1 < len(chunks):
            b = min(b, chunks[idx + 1][0][0])
        if b <= a:
            b = a + 0.35

        if st in ("karaoke", "pop"):
            # Per-word active highlight line for crisp TikTok/Reels rendering in libass
            for wi, (ws, we, _wt) in enumerate(ch):
                seg_a = a if wi == 0 else max(a, ws)
                seg_b = ch[wi + 1][0] if (wi + 1 < len(ch)) else b
                seg_b = max(seg_a + 0.04, min(b, seg_b))
                parts = []
                for k, (_kws, _kwe, kwt) in enumerate(ch):
                    tok = _ass_escape(kwt.upper() if use_upper else kwt)
                    if k == wi:
                        if st == "pop":
                            parts.append(f"{{\\c{accent}\\fscx110\\fscy110}}{tok}{{\\c{prim}\\fscx100\\fscy100}}")
                        else:
                            parts.append(f"{{\\c{accent}}}{tok}{{\\c{prim}}}")
                    else:
                        parts.append(tok)
                lines.append(f"Dialogue: 0,{_ass_ts(seg_a)},{_ass_ts(seg_b)},Cap,,0,0,0,,{' '.join(parts)}\n")
        else:
            raw_txt = " ".join(w[2] for w in ch)
            txt = _ass_escape(raw_txt.upper() if use_upper else raw_txt)
            prefix = r"{\blur5}" if st == "glow" else ""
            lines.append(f"Dialogue: 0,{_ass_ts(a)},{_ass_ts(b)},Cap,,0,0,0,,{prefix}{txt}\n")

    with open(path, "w", encoding="utf-8") as f:
        f.write("".join(lines))
    return len(chunks)


def build_srt(remapped_words, path, words_per_chunk=5):
    chunks = _group_word_chunks(remapped_words, max_words=words_per_chunk, max_dur=2.8)
    lines = []
    for idx, ch in enumerate(chunks, 1):
        a = ch[0][0]
        b = ch[-1][1] + 0.14
        if idx < len(chunks):
            b = min(b, chunks[idx][0][0])
        if b <= a:
            b = a + 0.35
        txt = " ".join(w[2] for w in ch)
        lines.append(f"{idx}\n{_srt_ts(a)} --> {_srt_ts(b)}\n{txt}\n\n")
    with open(path, "w", encoding="utf-8") as f:
        f.write("".join(lines))
    return len(chunks)


def build_fcpxml(video_path, clip_title, timeline, out_path, src_size=(1920, 1080),
                 src_dur=60.0, fps=30.0, hook_text=""):
    """Export Premiere Pro / DaVinci Resolve compatible FCPXML v1.9 timeline."""
    abs_src = os.path.abspath(video_path)
    if sys.platform == "win32":
        uri = "file:///" + urllib.parse.quote(abs_src.replace("\\", "/"), safe="/:")
    else:
        uri = "file://" + urllib.parse.quote(abs_src, safe="/")

    fps_int = max(1, int(round(fps or 30.0)))
    fdur = f"1/{fps_int}s"

    def _rt(sec):
        frames = max(0, int(round(float(sec) * fps_int)))
        return f"{frames}/{fps_int}s"

    total_out = timeline[-1][3] if timeline else 0.0
    sw = max(2, int(src_size[0] or 1920))
    sh = max(2, int(src_size[1] or 1080))
    safe_title = xml_escape(str(clip_title or "ClipForge Clip"))
    safe_name = xml_escape(os.path.basename(abs_src))

    clip_nodes = []
    for idx, (sa, sb, da, db, is_teaser) in enumerate(timeline, 1):
        label = f"{clip_title} (Hook Teaser)" if is_teaser else f"{clip_title} #{idx}"
        marker = ""
        if idx == 1 and hook_text:
            marker = f'\n                        <marker start="{_rt(sa)}" duration="{fdur}" value="{xml_escape(hook_text[:80])}"/>'
        clip_nodes.append(
            f'                    <asset-clip name="{xml_escape(label)}" ref="r2" '
            f'offset="{_rt(da)}" start="{_rt(sa)}" duration="{_rt(max(0.05, sb - sa))}" '
            f'tcFormat="NDF" audioRole="dialogue">{marker}</asset-clip>'
        )

    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<!DOCTYPE fcpxml>\n'
        '<fcpxml version="1.9">\n'
        '    <resources>\n'
        f'        <format id="r1" name="FFVideoFormat{sh}p{fps_int}" '
        f'frameDuration="{fdur}" width="{sw}" height="{sh}"/>\n'
        f'        <asset id="r2" name="{safe_name}" start="0s" duration="{_rt(max(src_dur, total_out))}" '
        f'hasVideo="1" hasAudio="1" format="r1">\n'
        f'            <media-rep kind="original-media" src="{xml_escape(uri)}"/>\n'
        '        </asset>\n'
        '    </resources>\n'
        '    <library>\n'
        f'        <event name="ClipForge Exports">\n'
        f'            <project name="{safe_title}">\n'
        f'                <sequence format="r1" duration="{_rt(total_out)}" tcStart="0s" tcFormat="NDF">\n'
        '                    <spine>\n'
        + "\n".join(clip_nodes) + "\n"
        '                    </spine>\n'
        '                </sequence>\n'
        '            </project>\n'
        '        </event>\n'
        '    </library>\n'
        '</fcpxml>\n'
    )
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(xml)
    return out_path


# --------------------------------------------------------------------------- #
# Face & Active-Speaker Tracking
# --------------------------------------------------------------------------- #
def _get_face_cascade():
    """Return a thread-local cached Haar frontal-face cascade classifier."""
    cas = getattr(_CASCADE_TLS, "frontal", None)
    if cas is not None:
        return cas
    import cv2
    cas = cv2.CascadeClassifier(
        os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
    )
    _CASCADE_TLS.frontal = cas
    return cas


def analyze_faces(inp, start, end):
    """Sample clip frames (downscaled for 8-15x faster detection) with bounded LRU cache."""
    info = {"avg_x": None, "multi_face": False, "pair_x": None, "shots": [], "frame_size": (0, 0)}
    abs_p = os.path.abspath(str(inp))
    try:
        mtime = int(os.path.getmtime(abs_p))
    except OSError:
        mtime = 0
    cache_key = (abs_p, mtime, round(float(start), 1), round(float(end), 1))
    with _CACHE_LOCK:
        cached = _FACE_CACHE.get(cache_key)
        if cached is not None:
            _FACE_CACHE.move_to_end(cache_key)
            return dict(cached)

    cap = None
    try:
        import cv2
        import numpy as np
        cascade = _get_face_cascade()
        if cascade.empty():
            return info
        cap = cv2.VideoCapture(abs_p)
        if not cap.isOpened():
            return info

        dur = max(0.5, float(end) - float(start))
        step = max(0.8, min(2.0, dur / 10.0))
        prev_small = None
        xs = []
        lefts, rights = [], []
        multi_hits = 0
        raw_shots = []
        t = float(start)
        samples = 0
        while t < end and samples < 12:
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000.0)
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            samples += 1
            fh, fw = frame.shape[:2]
            info["frame_size"] = (fw, fh)
            # Downscale wide frames to <= 480px for ultra-fast Haar detection with identical framing
            scale = 1.0
            if fw > 480:
                scale = 480.0 / float(fw)
                sw_s = max(64, int(round(fw * scale)))
                sh_s = max(64, int(round(fh * scale)))
                small = cv2.resize(frame, (sw_s, sh_s), interpolation=cv2.INTER_AREA)
            else:
                small = frame
            gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
            gh, gw = gray.shape[:2]
            min_face = max(24, int(round(min(gw, gh) * 0.06)))
            faces = cascade.detectMultiScale(gray, 1.18, 4, minSize=(min_face, min_face))
            if len(faces):
                inv_scale = 1.0 / scale
                best_face = None
                best_act = -1.0
                for (fx, fy, fbw, fbh) in faces:
                    area_score = (fbw * fbh) / float(gw * gh + 1)
                    motion_score = 0.0
                    if prev_small is not None and prev_small.shape == gray.shape:
                        my1 = fy + int(fbh * 0.55)
                        my2 = min(gh, fy + fbh)
                        mx1 = max(0, fx + int(fbw * 0.15))
                        mx2 = min(gw, fx + int(fbw * 0.85))
                        if my2 > my1 and mx2 > mx1:
                            diff = cv2.absdiff(gray[my1:my2, mx1:mx2], prev_small[my1:my2, mx1:mx2])
                            motion_score = float(np.mean(diff)) / 40.0
                    act = motion_score + area_score * 3.0
                    if act > best_act:
                        best_act = act
                        best_face = (fx, fy, fbw, fbh)
                cx = float(best_face[0] + best_face[2] / 2.0) * inv_scale
                xs.append(cx)
                raw_shots.append((t - float(start), cx))

                if len(faces) >= 2:
                    ordered = sorted(faces, key=lambda f: f[0] + f[2] / 2.0)
                    lx = float(ordered[0][0] + ordered[0][2] / 2.0) * inv_scale
                    rx = float(ordered[-1][0] + ordered[-1][2] / 2.0) * inv_scale
                    crop_w = fh * 9.0 / 16.0
                    if (rx - lx) > crop_w * 0.72:
                        multi_hits += 1
                        lefts.append(lx)
                        rights.append(rx)
            prev_small = gray
            t += step

        if xs:
            info["avg_x"] = sum(xs) / len(xs)
        if multi_hits >= 2 and lefts and rights:
            info["multi_face"] = True
            info["pair_x"] = (sum(lefts) / len(lefts), sum(rights) / len(rights))
        # Consolidate active-speaker positions into clean camera cuts (hold >= 2.0s)
        if raw_shots:
            fw = info["frame_size"][0] or 1920
            shots = [(0.0, raw_shots[0][1])]
            for st_t, sx in raw_shots[1:]:
                last_t, last_x = shots[-1]
                if abs(sx - last_x) > fw * 0.14 and (st_t - last_t) >= 2.0:
                    shots.append((round(st_t, 2), round(sx, 1)))
            info["shots"] = shots[:10]
    except Exception:
        pass
    finally:
        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass

    with _CACHE_LOCK:
        _FACE_CACHE[cache_key] = dict(info)
        while len(_FACE_CACHE) > _FACE_CACHE_MAX:
            _FACE_CACHE.popitem(last=False)
    return info


def detect_face_x(inp, start, end):
    return analyze_faces(inp, start, end).get("avg_x")


def _detect_hw_h264_encoder(ff):
    """Detect and self-test the fastest working H.264 hardware encoder (cached per process)."""
    with _CACHE_LOCK:
        if _HW_ENC_CACHE["checked"]:
            return _HW_ENC_CACHE["name"], _HW_ENC_CACHE["label"]
    candidates = []
    if sys.platform == "darwin":
        candidates.append(("h264_videotoolbox", "Apple VideoToolbox GPU"))
    else:
        candidates.extend([
            ("h264_nvenc", "NVIDIA NVENC GPU"),
            ("h264_qsv", "Intel QuickSync GPU"),
            ("h264_amf", "AMD AMF GPU"),
        ])
    chosen = ("libx264", "CPU libx264 (superfast)")
    try:
        r_enc = subprocess.run(
            [ff, "-hide_banner", "-encoders"],
            capture_output=True, text=True, timeout=6, creationflags=_NO_WINDOW,
        )
        avail_txt = r_enc.stdout or ""
        for enc_name, enc_label in candidates:
            if enc_name not in avail_txt:
                continue
            # Self-test 1 tiny black frame so missing GPU drivers never break real exports
            test_cmd = [
                ff, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
                "-f", "lavfi", "-i", "color=c=black:s=128x128:d=0.05:r=25",
                "-c:v", enc_name, "-pix_fmt", "yuv420p", "-f", "null", "-",
            ]
            try:
                rt = subprocess.run(
                    test_cmd, capture_output=True, timeout=5, creationflags=_NO_WINDOW,
                )
                if rt.returncode == 0:
                    chosen = (enc_name, enc_label)
                    break
            except Exception:
                continue
    except Exception:
        pass
    with _CACHE_LOCK:
        _HW_ENC_CACHE["checked"] = True
        _HW_ENC_CACHE["name"] = chosen[0]
        _HW_ENC_CACHE["label"] = chosen[1]
    return chosen


def _video_encoder_args(enc_name, ff_threads=0):
    """Return fast, high-quality H.264 encoder flags matching clippingai.org output specs."""
    th = str(max(0, int(ff_threads or 0)))
    if enc_name == "h264_nvenc":
        return ["-c:v", "h264_nvenc", "-preset", "p2", "-tune", "hq", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-pix_fmt", "yuv420p"]
    if enc_name == "h264_qsv":
        return ["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "23", "-pix_fmt", "nv12"]
    if enc_name == "h264_amf":
        return ["-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "22", "-qp_p", "23", "-pix_fmt", "yuv420p"]
    if enc_name == "h264_videotoolbox":
        return ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"]
    return [
        "-c:v", "libx264", "-preset", "superfast", "-crf", "21",
        "-tune", "fastdecode", "-pix_fmt", "yuv420p", "-threads", th,
    ]


# --------------------------------------------------------------------------- #
# FFmpeg Filtergraph Builders
# --------------------------------------------------------------------------- #
def build_fit_blur_filter(ass_basename=None, target_w=1080, target_h=1920, in_label="0:v", out_label="vout"):
    """Build a fast FFmpeg filter_complex chain fitting the full frame over a blurred backdrop.

    Downscales the backdrop directly to 1/6 resolution (36x fewer pixels) and applies
    boxblur (3x faster than gblur) with visually identical soft framing.
    """
    bw = max(64, (target_w // 6) & ~1)
    bh = max(64, (target_h // 6) & ~1)
    safe_ass = ass_basename.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'") if ass_basename else None
    tail = f",ass='{safe_ass}',format=yuv420p" if safe_ass else ""
    return (
        f"[{in_label}]split=2[bg][fg];"
        f"[bg]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
        f"crop={bw}:{bh},"
        "boxblur=luma_radius=8:luma_power=2:chroma_radius=4:chroma_power=2,"
        "eq=brightness=-0.08:saturation=0.92,"
        f"scale={target_w}:{target_h}:flags=fast_bilinear,setsar=1[bg_out];"
        f"[fg]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=bicubic,"
        "setsar=1[fg_out];"
        f"[bg_out][fg_out]overlay=(W-w)/2:(H-h)/2:shortest=1{tail}[{out_label}]"
    )


def _crop_x_expr(center_px, crop_w_expr, offset=0.0):
    """Build clamped FFmpeg crop X expression incorporating user drag offset (-1..+1)."""
    off = max(-1.0, min(1.0, float(offset or 0.0)))
    if center_px is not None:
        base = f"{center_px:.1f}-({crop_w_expr})/2"
        if abs(off) > 0.005:
            base = f"({base})+({off:.3f})*(iw-({crop_w_expr}))/2"
        return f"clip({base},0,iw-({crop_w_expr}))"
    if abs(off) > 0.005:
        return f"clip((iw-({crop_w_expr}))/2+({off:.3f})*(iw-({crop_w_expr}))/2,0,iw-({crop_w_expr}))"
    return f"(iw-({crop_w_expr}))/2"


def _step_x_expr(shots, crop_w_expr, offset=0.0):
    if not shots or len(shots) == 1:
        cx = shots[0][1] if shots else None
        return _crop_x_expr(cx, crop_w_expr, offset)
    expr = _crop_x_expr(shots[-1][1], crop_w_expr, offset)
    for idx in range(len(shots) - 2, -1, -1):
        cut_t = shots[idx + 1][0]
        cur_expr = _crop_x_expr(shots[idx][1], crop_w_expr, offset)
        expr = f"if(lt(t,{cut_t:.2f}),{cur_expr},{expr})"
    return expr


def _build_reframe_chain(in_label, out_label, mode, target_w, target_h, src_size,
                         face_info=None, crop_offset=0.0, cam_corner="bottom-right"):
    sw, sh = src_size if src_size else (0, 0)
    target_ar = target_w / float(target_h)
    src_ar = (sw / float(sh)) if (sw > 0 and sh > 0) else 0.0
    already_match = src_ar > 0 and abs(src_ar - target_ar) <= 0.025
    fi = face_info or {}

    if mode == "original":
        return f"[{in_label}]scale={target_w}:{target_h}:flags=bicubic,setsar=1[{out_label}]"

    if mode == "fit+blur":
        if already_match:
            return f"[{in_label}]scale={target_w}:{target_h}:flags=bicubic,setsar=1[{out_label}]"
        return build_fit_blur_filter(None, target_w, target_h, in_label=in_label, out_label=out_label)

    if mode == "split-screen":
        pair = fi.get("pair_x")
        if target_h >= target_w:
            half_h = (target_h // 2) & ~1
            half_ar = target_w / float(half_h)
            cw = f"min(iw,ih*{half_ar:.5f})"
            if pair:
                lx, rx = pair[0], pair[1]
                x1 = _crop_x_expr(lx, cw, crop_offset * 0.5)
                x2 = _crop_x_expr(rx, cw, crop_offset * 0.5)
            else:
                x1 = f"clip(iw*0.26-({cw})/2,0,iw-({cw}))"
                x2 = f"clip(iw*0.74-({cw})/2,0,iw-({cw}))"
            return (
                f"[{in_label}]split=2[sp_t][sp_b];"
                f"[sp_t]crop=w='{cw}':h=ih:x='{x1}':y=0,scale={target_w}:{half_h}:flags=bicubic,setsar=1[sp_t2];"
                f"[sp_b]crop=w='{cw}':h=ih:x='{x2}':y=0,scale={target_w}:{target_h - half_h}:flags=bicubic,setsar=1[sp_b2];"
                f"[sp_t2][sp_b2]vstack=inputs=2[{out_label}]"
            )
        else:
            half_w = (target_w // 2) & ~1
            return (
                f"[{in_label}]scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=bicubic,"
                f"crop={target_w}:{target_h},setsar=1[{out_label}]"
            )

    if mode == "screen-cam":
        corner = str(cam_corner or "bottom-right").lower()
        cx = "iw*0.66" if "right" in corner else "0"
        cy = "ih*0.60" if "bottom" in corner else "0"
        if target_h >= target_w:
            top_h = int(round(target_h * 0.62)) & ~1
            bot_h = target_h - top_h
            bw = max(64, (target_w // 6) & ~1)
            bh = max(64, (top_h // 6) & ~1)
            return (
                f"[{in_label}]split=3[sc_bg][sc_fg][sc_cam];"
                f"[sc_bg]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
                f"crop={bw}:{bh},boxblur=luma_radius=7:luma_power=2:chroma_radius=3:chroma_power=2,"
                f"eq=brightness=-0.10,scale={target_w}:{top_h}:flags=fast_bilinear,setsar=1[sc_bg2];"
                f"[sc_fg]scale={target_w}:{top_h}:force_original_aspect_ratio=decrease:flags=bicubic,setsar=1[sc_fg2];"
                f"[sc_bg2][sc_fg2]overlay=(W-w)/2:(H-h)/2[sc_top];"
                f"[sc_cam]crop=w='iw*0.34':h='ih*0.40':x='{cx}':y='{cy}',"
                f"scale={target_w}:{bot_h}:force_original_aspect_ratio=increase:flags=bicubic,"
                f"crop={target_w}:{bot_h},setsar=1[sc_bot];"
                f"[sc_top][sc_bot]vstack=inputs=2[{out_label}]"
            )
        else:
            return build_fit_blur_filter(None, target_w, target_h, in_label=in_label, out_label=out_label)

    # Crop-to-fill modes: active-speaker, smart-crop, center-crop
    if already_match and abs(float(crop_offset or 0.0)) < 0.005:
        return f"[{in_label}]scale={target_w}:{target_h}:flags=bicubic,setsar=1[{out_label}]"

    cw = f"min(iw,ih*{target_ar:.5f})"
    ch = f"min(ih,iw/{target_ar:.5f})"
    if mode == "active-speaker" and fi.get("shots"):
        x_expr = _step_x_expr(fi["shots"], cw, crop_offset)
    elif mode == "smart-crop" and fi.get("avg_x") is not None:
        x_expr = _crop_x_expr(fi["avg_x"], cw, crop_offset)
    else:
        x_expr = _crop_x_expr(None, cw, crop_offset)
    return (
        f"[{in_label}]crop=w='{cw}':h='{ch}':x='{x_expr}':y='(ih-({ch}))/2',"
        f"scale={target_w}:{target_h}:flags=bicubic,setsar=1[{out_label}]"
    )


def _logo_overlay_pos(position, margin=36):
    p = str(position or "top-right").lower()
    if p == "top-left":
        return f"{margin}:{margin}"
    if p == "bottom-left":
        return f"{margin}:H-h-{margin}"
    if p == "bottom-right":
        return f"W-w-{margin}:H-h-{margin}"
    return f"W-w-{margin}:{margin}"


# --------------------------------------------------------------------------- #
# Render & Export
# --------------------------------------------------------------------------- #
def render_clip(inp, start, end, out, vertical=True, smart_crop=True,
                ass_path=None, logf=print, reframe=None, src_size=None,
                settings=None, brand_kit=None, timeline=None, has_audio=True,
                cancel_event=None, src_fps=None, ff_threads=0,
                progress_cb=None, force_sw_encoder=False):
    """Render a single clip to H.264/AAC MP4 (GPU auto-accel, 30fps cap, atomic, cancelable)."""
    if cancel_event is not None and cancel_event.is_set():
        raise InterruptedError("Cancelled by user.")
    ff = get_ffmpeg()
    cfg = dict(DEFAULT_CLIP_SETTINGS)
    if settings:
        cfg.update(settings)
    mode = normalize_reframe(reframe if reframe is not None else cfg.get("reframe"),
                             vertical=vertical, smart_crop=smart_crop)
    aspect = cfg.get("aspect", "9:16")
    quality = cfg.get("quality", "1080p")
    crop_offset = float(cfg.get("crop_offset", 0.0) or 0.0)
    cam_corner = cfg.get("cam_corner", "bottom-right")
    punch_zoom = bool(cfg.get("punch_zoom", False))
    loudnorm = bool(cfg.get("loudnorm", True))

    kit = dict(DEFAULT_BRAND_KIT)
    if brand_kit:
        kit.update(brand_kit)
    logo_path = kit.get("logo_path") or ""
    use_logo = bool(logo_path and os.path.isfile(logo_path))

    if not src_size:
        _d, sw, sh = probe(inp)
        src_size = (sw, sh)
    sw, sh = src_size
    target_w, target_h = get_target_size(aspect, quality, src_size, mode)
    target_ar = target_w / float(target_h)
    already_match = sw > 0 and sh > 0 and abs((sw / float(sh)) - target_ar) <= 0.025

    face_info = {}
    effective_mode = mode
    if mode == "auto":
        if already_match:
            effective_mode = "center-crop"
            logf(f"      reframe: auto -> already {aspect}")
        else:
            face_info = analyze_faces(inp, start, end)
            if face_info.get("multi_face"):
                effective_mode = "split-screen" if aspect == "9:16" else "fit+blur"
                logf(f"      reframe: auto -> {effective_mode} (wide multi-speaker shot)")
            elif face_info.get("avg_x") is None:
                effective_mode = "fit+blur"
                logf("      reframe: auto -> fit+blur (no single face detected)")
            elif len(face_info.get("shots", [])) > 1:
                effective_mode = "active-speaker"
                logf(f"      reframe: auto -> active-speaker ({len(face_info['shots'])} camera cuts)")
            else:
                effective_mode = "smart-crop"
                logf(f"      reframe: auto -> face crop (x={face_info['avg_x']:.0f})")
    elif mode in ("active-speaker", "smart-crop", "split-screen") and not already_match:
        face_info = analyze_faces(inp, start, end)
        logf(f"      reframe: {mode} ({target_w}x{target_h})")
    elif mode == "fit+blur":
        if already_match:
            logf(f"      reframe: source already {aspect} (scaling cleanly)")
        else:
            logf(f"      reframe: fit+blur ({target_w}x{target_h})")
    else:
        logf(f"      reframe: {mode} ({target_w}x{target_h})")

    # Build timeline (single span vs multi-segment jump-cuts / hook teaser)
    if not timeline:
        timeline = [(float(start), float(end), 0.0, max(0.1, float(end) - float(start)), False)]
    multi_seg = len(timeline) > 1 or abs(timeline[0][0] - float(start)) > 0.05 or abs(timeline[0][1] - float(end)) > 0.05

    cwd = os.path.dirname(os.path.abspath(ass_path)) if ass_path else None
    ass_name = os.path.basename(ass_path) if ass_path else None

    min_src = max(0.0, min(seg[0] for seg in timeline))
    max_src = max(min_src + 0.2, max(seg[1] for seg in timeline))
    clip_span = max(0.2, max_src - min_src)
    # Use -t (relative duration) instead of -to before -i so remuxed Twitch HLS / partial
    # YouTube downloads with non-zero container start_time never produce 0 frames.
    cmd = [ff, "-nostdin", "-y", "-ss", f"{min_src:.3f}", "-t", f"{clip_span:.3f}", "-i", os.path.abspath(inp)]
    if use_logo:
        cmd += ["-i", os.path.abspath(logo_path)]

    fc_parts = []
    v_cur = "0:v"
    a_cur = "0:a?"

    if multi_seg:
        n = len(timeline)
        v_refs, a_refs = [], []
        for idx, (sa, sb, _da, _db, _it) in enumerate(timeline):
            rs = max(0.0, sa - min_src)
            re_ = max(rs + 0.05, sb - min_src)
            fc_parts.append(f"[0:v]trim=start={rs:.3f}:end={re_:.3f},setpts=PTS-STARTPTS[cv{idx}]")
            v_refs.append(f"[cv{idx}]")
            if has_audio:
                fc_parts.append(f"[0:a]atrim=start={rs:.3f}:end={re_:.3f},asetpts=PTS-STARTPTS[ca{idx}]")
                a_refs.append(f"[ca{idx}]")
        if has_audio:
            interleaved = "".join(v_refs[k] + a_refs[k] for k in range(n))
            fc_parts.append(f"{interleaved}concat=n={n}:v=1:a=1[v_cat][a_cat]")
            v_cur, a_cur = "v_cat", "[a_cat]"
        else:
            fc_parts.append(f"{''.join(v_refs)}concat=n={n}:v=1:a=0[v_cat]")
            v_cur = "v_cat"

    # Cap high-frame-rate inputs (>34 fps, e.g. 60fps Twitch/YouTube VODs) to 30 fps BEFORE
    # reframe/blur/captions (matches clippingai.org 30fps spec and runs ~2x faster).
    fps_val = float(src_fps or 0.0)
    if fps_val <= 0.0:
        try:
            fps_val = float(probe_fps(inp) or 30.0)
        except Exception:
            fps_val = 30.0
    if fps_val > 34.0:
        fc_parts.append(f"[{v_cur}]fps=30[v_fps]")
        v_cur = "v_fps"

    # Reframe stage
    fc_parts.append(_build_reframe_chain(
        v_cur, "v_ref", effective_mode, target_w, target_h, src_size,
        face_info=face_info, crop_offset=crop_offset, cam_corner=cam_corner,
    ))
    v_cur = "v_ref"

    # Optional subtle smart punch-in zoom (alternates 1.00x / 1.07x every 4s)
    if punch_zoom:
        fc_parts.append(
            f"[{v_cur}]scale=w='trunc({target_w}*(1+0.07*gt(mod(t,8),4))/2)*2':"
            f"h='trunc({target_h}*(1+0.07*gt(mod(t,8),4))/2)*2':eval=frame:flags=fast_bilinear,"
            f"crop={target_w}:{target_h}:(iw-{target_w})/2:(ih-{target_h})/2,setsar=1[v_zm]"
        )
        v_cur = "v_zm"

    # Optional Brand Kit logo overlay
    if use_logo:
        lw = max(32, int(round(target_w * float(kit.get("logo_size_pct", 14)) / 100.0)) & ~1)
        alpha = max(0.1, min(1.0, float(kit.get("logo_opacity", 0.9))))
        pos = _logo_overlay_pos(kit.get("logo_position", "top-right"),
                                margin=max(18, int(round(target_w * 0.033))))
        fc_parts.append(f"[1:v]scale={lw}:-1:flags=bicubic,format=rgba,colorchannelmixer=aa={alpha:.2f}[lg]")
        fc_parts.append(f"[{v_cur}][lg]overlay={pos}[v_lg]")
        v_cur = "v_lg"

    # Burned-in ASS captions + pixel format (single pass at the end)
    safe_ass = ass_name.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'") if ass_name else None
    ass_part = f",ass='{safe_ass}'" if safe_ass else ""
    fc_parts.append(f"[{v_cur}]setsar=1{ass_part},format=yuv420p[vout]")

    # Fast short-form loudness leveling (5-8x faster than single-core 192kHz loudnorm)
    if has_audio and loudnorm:
        src_a = "a_cat" if multi_seg else "0:a"
        fc_parts.append(f"[{src_a}]dynaudnorm=f=200:g=15:p=0.89:m=6:s=5,alimiter=limit=0.90[aout]")
        a_cur = "[aout]"

    if ff_threads and int(ff_threads) > 0:
        cmd += ["-filter_threads", str(max(1, int(ff_threads)))]
    cmd += ["-filter_complex", ";".join(fc_parts), "-map", "[vout]"]
    if has_audio:
        cmd += ["-map", a_cur]
    else:
        cmd += ["-an"]

    abs_out = os.path.abspath(out)
    out_dir_abs = os.path.dirname(abs_out)
    os.makedirs(out_dir_abs, exist_ok=True)
    # Keep atomic temp filename short so Windows 260-char MAX_PATH is never exceeded
    part_out = os.path.join(out_dir_abs, f".cf_{os.getpid()}_{threading.get_ident() & 0xffff:x}.mp4")

    if force_sw_encoder:
        enc_name, enc_label = "libx264", "CPU libx264 (superfast)"
    else:
        enc_name, enc_label = _detect_hw_h264_encoder(ff)
    logf(f"      encoder: {enc_label}" + (" | 30fps cap" if fps_val > 34.0 else ""))

    cmd += _video_encoder_args(enc_name, ff_threads=ff_threads)
    if has_audio:
        cmd += ["-c:a", "aac", "-b:a", "128k", "-ar", "48000"]
    cmd += ["-movflags", "+faststart"]
    if progress_cb is not None:
        cmd += ["-progress", "pipe:1", "-nostats"]
    cmd += [part_out]

    total_out_s = max(0.2, float(timeline[-1][3]) if timeline else clip_span)
    last_pct = [-1]

    def _on_prog_line(line):
        if not line:
            return
        if line.startswith("out_time_us="):
            try:
                us = int(line.split("=", 1)[1])
                pct = max(0, min(99, int((us / 1_000_000.0) / total_out_s * 100.0)))
                if pct != last_pct[0]:
                    last_pct[0] = pct
                    progress_cb(pct)
            except Exception:
                pass
        elif line.startswith("out_time_ms="):
            try:
                us = int(line.split("=", 1)[1])
                pct = max(0, min(99, int((us / 1_000_000.0) / total_out_s * 100.0)))
                if pct != last_pct[0]:
                    last_pct[0] = pct
                    progress_cb(pct)
            except Exception:
                pass

    _RENDER_TLS.last_error = ""
    try:
        rc, _sout, serr = _run_subprocess_cancelable(
            cmd, cancel_event=cancel_event, timeout=1800, cwd=cwd,
            stdout_line_cb=_on_prog_line if progress_cb is not None else None,
        )
        if rc != 0:
            try:
                if os.path.isfile(part_out):
                    os.remove(part_out)
            except OSError:
                pass
            serr_txt = serr or ""
            # Auto-fallback from GPU hardware encoder to fast CPU libx264 on driver/stream issues
            if enc_name != "libx264":
                logf(f"      {enc_label} failed - retrying with CPU libx264 (superfast)...")
                return render_clip(
                    inp, start, end, out, vertical=vertical, smart_crop=smart_crop,
                    ass_path=ass_path, logf=logf, reframe=reframe, src_size=src_size,
                    settings=settings, brand_kit=brand_kit, timeline=timeline,
                    has_audio=has_audio, cancel_event=cancel_event, src_fps=fps_val,
                    ff_threads=ff_threads, progress_cb=progress_cb, force_sw_encoder=True,
                )
            # Retry once without audio if input lacked an audio stream
            if has_audio and ("matches no streams" in serr_txt or "Invalid file index" in serr_txt):
                return render_clip(
                    inp, start, end, out, vertical=vertical, smart_crop=smart_crop,
                    ass_path=ass_path, logf=logf, reframe=reframe, src_size=src_size,
                    settings=settings, brand_kit=brand_kit, timeline=timeline,
                    has_audio=False, cancel_event=cancel_event, src_fps=fps_val,
                    ff_threads=ff_threads, progress_cb=progress_cb, force_sw_encoder=force_sw_encoder,
                )
            # Retry once without audio leveling filter if it choked on unusual stream/short slice
            low_err = serr_txt.lower()
            if has_audio and loudnorm and any(k in low_err for k in ("loudnorm", "dynaudnorm", "alimiter", "error configuring filters")):
                logf("      audio leveling filter failed on stream - retrying with direct AAC audio...")
                retry_cfg = dict(cfg)
                retry_cfg["loudnorm"] = False
                return render_clip(
                    inp, start, end, out, vertical=vertical, smart_crop=smart_crop,
                    ass_path=ass_path, logf=logf, reframe=reframe, src_size=src_size,
                    settings=retry_cfg, brand_kit=brand_kit, timeline=timeline,
                    has_audio=True, cancel_event=cancel_event, src_fps=fps_val,
                    ff_threads=ff_threads, progress_cb=progress_cb, force_sw_encoder=force_sw_encoder,
                )
            tail_lines = [ln.strip() for ln in serr_txt.splitlines() if ln.strip()][-4:]
            _RENDER_TLS.last_error = " | ".join(tail_lines)[-360:]
            logf("ffmpeg failed:\n" + serr_txt[-1500:])
            return False
        if not os.path.isfile(part_out) or os.path.getsize(part_out) == 0:
            _RENDER_TLS.last_error = "FFmpeg produced an empty video file (check clip start/end timestamps)."
            logf("ffmpeg finished without producing an output video file.")
            return False
        os.replace(part_out, abs_out)
        return True
    except BaseException:
        try:
            if os.path.isfile(part_out):
                os.remove(part_out)
        except OSError:
            pass
        raise


def export_clip_bundle(video_path, clip, outdir, settings=None, brand_kit=None,
                       wav_path=None, wav_offset=0.0, src_size=None, src_dur=None, fps=None,
                       logf=print, cancel_event=None, ff_threads=0, progress_cb=None):
    """Export MP4 + optional .srt, .fcpxml, and .txt social post caption for one clip."""
    os.makedirs(outdir, exist_ok=True)
    cfg = dict(DEFAULT_CLIP_SETTINGS)
    if clip.get("settings"):
        cfg.update(clip["settings"])
    if settings:
        cfg.update(settings)
    kit = load_brand_kit()
    if brand_kit:
        kit.update(brand_kit)

    if not src_size or src_dur is None:
        d, w, h = probe(video_path)
        src_size = src_size or (w, h)
        src_dur = d if src_dur is None else src_dur
    fps = fps or probe_fps(video_path)

    start = max(0.0, float(clip["start"]))
    if src_dur and src_dur > 0.4:
        start = min(start, max(0.0, float(src_dur) - 0.35))
        end = min(float(src_dur), max(start + 0.3, float(clip["end"])))
    else:
        end = max(start + 0.3, float(clip["end"]))
    words = clip.get("words") or []

    timeline = build_edit_timeline(
        start, end, words=words, wav_path=wav_path,
        remove_silences=bool(cfg.get("remove_silences", False)),
        silence_min_s=float(cfg.get("silence_min_s", 0.65) or 0.65),
        remove_fillers=bool(cfg.get("remove_fillers", False)),
        hook_teaser=bool(cfg.get("hook_teaser", False)),
        wav_offset=wav_offset,
    )
    remapped = remap_words_to_timeline(words, timeline)

    stem = sanitize_filename(os.path.splitext(os.path.basename(video_path))[0], "video")[:28].rstrip("_- ") or "video"
    slug = sanitize_filename(clip.get("title") or clip.get("id") or "clip", "clip")[:22].rstrip("_- ") or "clip"
    rank = int(clip.get("rank", 1) or 1)
    out_dur = int(round(timeline[-1][3])) if timeline else int(round(end - start))
    base = f"{stem}_clip{rank:02d}_{int(start)}s_{out_dur}s_{slug}"
    # Guard against Windows 260-char MAX_PATH on deeply nested folders or long link titles
    abs_dir = os.path.abspath(outdir)
    max_base = max(16, 225 - len(abs_dir) - 12)
    if len(base) > max_base:
        base = f"clip{rank:02d}_{int(start)}s_{out_dur}s_{slug}"[:max_base].rstrip("_- ")
    mp4_path = os.path.join(outdir, base + ".mp4")

    mode = normalize_reframe(cfg.get("reframe", "fit+blur"))
    target_w, target_h = get_target_size(cfg.get("aspect", "9:16"), cfg.get("quality", "1080p"), src_size, mode)

    tmpdir = tempfile.mkdtemp(prefix="clipforge_exp_")
    files = {}
    try:
        ass_path = None
        cap_style = str(cfg.get("caption_style", "bold")).lower()
        if cap_style != "off" and remapped:
            ass_path = os.path.join(tmpdir, "captions.ass")
            build_ass(
                remapped, 0.0, timeline[-1][3], ass_path,
                style=cap_style, brand_kit=kit,
                play_res=(target_w, target_h),
                font_size=cfg.get("font_size", 78),
                margin_v=cfg.get("margin_v", 300),
                words_per_chunk=cfg.get("words_per_chunk", 3),
                uppercase=cfg.get("uppercase", True),
                already_remapped=True,
            )

        ok = render_clip(
            video_path, start, end, mp4_path,
            ass_path=ass_path, logf=logf, reframe=mode,
            src_size=src_size, settings=cfg, brand_kit=kit,
            timeline=timeline, cancel_event=cancel_event,
            src_fps=fps, ff_threads=ff_threads, progress_cb=progress_cb,
        )
        if not ok:
            detail = getattr(_RENDER_TLS, "last_error", "") or ""
            suffix = f" ({detail})" if detail else ""
            raise RuntimeError(f"Failed rendering {os.path.basename(mp4_path)}{suffix}")
        files["mp4"] = mp4_path

        if cfg.get("export_srt", True) and remapped:
            srt_path = os.path.join(outdir, base + ".srt")
            build_srt(remapped, srt_path, words_per_chunk=max(4, int(cfg.get("words_per_chunk", 4))))
            files["srt"] = srt_path

        if cfg.get("export_xml", False):
            xml_path = os.path.join(outdir, base + ".fcpxml")
            build_fcpxml(video_path, clip.get("title") or base, timeline, xml_path,
                         src_size=src_size, src_dur=src_dur, fps=fps,
                         hook_text=clip.get("hook", ""))
            files["xml"] = xml_path

        if cfg.get("export_caption_txt", True):
            txt_path = os.path.join(outdir, base + "_post.txt")
            post = clip.get("social_caption") or _make_social_caption(
                clip.get("title", base), clip.get("hook", ""), clip.get("text", "")
            )
            with open(txt_path, "w", encoding="utf-8") as f:
                f.write(post + "\n")
            files["caption_txt"] = txt_path
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    return {"files": files, "duration": round(timeline[-1][3], 2), "segments": len(timeline)}


# --------------------------------------------------------------------------- #
# Full Analysis Project Builder (for Studio UI & CLI)
# --------------------------------------------------------------------------- #
def analyze_video(video_path, model="base", clips=6, min_len=15, max_len=60,
                  language="auto", topic_prompt="", range_start=None, range_end=None,
                  use_vad=True, logf=print, progress_cb=None, cancel_event=None,
                  default_settings=None, work_dir=None):
    """Analyze a video file and return a full Studio project dict (keeps wav for silence removal)."""
    if not os.path.isfile(video_path):
        raise FileNotFoundError(f"Video not found: {video_path}")
    dur, w, h = probe(video_path)
    fps = probe_fps(video_path)
    rs = max(0.0, float(range_start)) if (range_start not in (None, "")) else 0.0
    re_ = min(dur, float(range_end)) if (range_end not in (None, "") and float(range_end) > 0) else dur
    if re_ <= rs:
        rs, re_ = 0.0, dur
    span = max(0.1, re_ - rs)
    logf(f"Input: {video_path} ({fmt_mmss(dur)}, {w}x{h}, {fps:.2f} fps)")
    if rs > 0 or re_ < dur - 0.5:
        logf(f"Analyzing selected range: {fmt_mmss(rs)} -> {fmt_mmss(re_)} ({fmt_mmss(span)})")

    if span < min_len:
        logf("Range shorter than min clip length - exporting full range as one clip.")
        clips = 1
        min_len = max(2.0, span * 0.85)

    work_dir = work_dir or tempfile.mkdtemp(prefix="clipforge_proj_")
    os.makedirs(work_dir, exist_ok=True)
    wav_path = os.path.join(work_dir, "audio16k.wav")

    if progress_cb:
        progress_cb(5, "Extracting 16 kHz mono audio...")
    logf("Extracting 16 kHz mono audio...")
    extract_audio_wav(video_path, wav_path,
                      range_start=rs if rs > 0 else None,
                      range_end=re_ if re_ < dur - 0.5 else None,
                      cancel_event=cancel_event)
    data, sr = read_wav_mono(wav_path)

    if cancel_event is not None and cancel_event.is_set():
        raise InterruptedError("Cancelled by user.")

    segs = []
    meta = {"language": language or "auto", "language_probability": 0.0}
    used_whisper = True
    try:
        segs, meta = transcribe(
            data, sr, model, logf=logf, use_vad=use_vad,
            cancel_event=cancel_event, language=language,
            time_offset=rs, progress_cb=progress_cb,
        )
    except InterruptedError:
        raise
    except Exception as e:
        logf(f"Whisper unavailable ({e}) - falling back to speech-energy scoring, no captions.")
        used_whisper = False

    if not segs:
        logf("No speech detected - cutting by speech energy instead.")
        used_whisper = False
        segs = fallback_segments(data, sr, time_offset=rs)

    if progress_cb:
        progress_cb(90, "Curating connected viral storyline...")
    logf("Curating connected viral storyline in chronological order (hook, narrative chain, payoff, energy)...")
    cands = score_windows(
        segs, data, sr,
        min(min_len, max(2.0, span)),
        max(min_len + 15, max_len),
        topic_prompt=topic_prompt,
        time_offset=rs,
        max_results=max(1, min(15, int(clips or 6))),
    )
    for c in cands:
        c["start"] = round(max(rs, min(re_ - 0.5, float(c["start"]))), 3)
        c["end"] = round(min(re_, max(c["start"] + 0.5, float(c["end"]))), 3)
    if not cands:
        end_fb = min(re_, rs + max_len)
        fb_title = os.path.splitext(os.path.basename(video_path))[0][:60]
        fb_text = " ".join(s["text"] for s in segs).strip()
        fb_niches = [lbl for _, lbl, _, _ in detect_clip_niches(fb_text, topic_prompt, fb_title)[:2]]
        cands = [{
            "id": "clip_1",
            "rank": 1,
            "start": round(rs, 3),
            "end": round(end_fb, 3),
            "score": 60,
            "archetype": "Full Moment",
            "story_part": "Highlight",
            "story_role": "Standalone Highlight",
            "story_threads": [],
            "story_link": "Complete standalone viral moment.",
            "title": fb_title,
            "hook": "Full video segment",
            "reason": "Default segment (video shorter than target window).",
            "text": fb_text,
            "niches": fb_niches,
            "caption_platform": "all",
            "caption_tone": "viral",
            "caption_variant": 0,
            "social_caption": generate_social_caption(
                fb_title, "", fb_text, topic_prompt=topic_prompt,
                platform="all", tone="viral", variant=0,
            ),
        }]

    base_cfg = dict(DEFAULT_CLIP_SETTINGS)
    if default_settings:
        base_cfg.update(default_settings)
    if not used_whisper:
        base_cfg["caption_style"] = "off"

    thumbs_dir = os.path.join(work_dir, "thumbs")
    os.makedirs(thumbs_dir, exist_ok=True)
    for c in cands:
        c["words"] = collect_clip_words(segs, c["start"], c["end"])
        c["settings"] = dict(base_cfg)
        c["thumb_path"] = ""

    def _gen_thumb(c):
        if cancel_event is not None and cancel_event.is_set():
            return
        mid_t = c["start"] + min(2.0, (c["end"] - c["start"]) * 0.25)
        tjpg = os.path.join(thumbs_dir, f"{c['id']}.jpg")
        if extract_thumbnail(video_path, mid_t, tjpg, width=420, cancel_event=cancel_event):
            c["thumb_path"] = tjpg

    if len(cands) > 1:
        if progress_cb:
            progress_cb(94, f"Generating {len(cands)} clip previews...")
        with ThreadPoolExecutor(max_workers=min(4, len(cands))) as pool:
            list(pool.map(_gen_thumb, cands))
    elif cands:
        _gen_thumb(cands[0])

    if progress_cb:
        progress_cb(100, f"Found {len(cands)} ranked clip(s).")
    logf(f"Found {len(cands)} ranked clip(s).")

    return {
        "video_path": os.path.abspath(video_path),
        "video_name": os.path.basename(video_path),
        "duration": round(dur, 3),
        "width": w,
        "height": h,
        "fps": round(fps, 3),
        "language": meta.get("language", "?"),
        "language_probability": round(float(meta.get("language_probability", 0.0)), 3),
        "model": model,
        "topic_prompt": topic_prompt or "",
        "used_whisper": used_whisper,
        "work_dir": work_dir,
        "wav_path": wav_path,
        "range_start": round(rs, 3),
        "range_end": round(re_, 3),
        "segments": [
            {
                "start": round(s["start"], 3),
                "end": round(s["end"], 3),
                "text": s["text"],
                "words": [{"start": round(ws, 3), "end": round(we, 3), "word": wt} for ws, we, wt in s.get("words", [])],
            }
            for s in segs
        ],
        "clips": cands,
    }


def run_pipeline(inp, outdir, model="base", clips=3, min_len=15, max_len=45,
                 captions=True, vertical=True, smart_crop=True, logf=print,
                 use_vad=True, cancel_event=None, reframe=None,
                 aspect="9:16", caption_style="bold", language="auto",
                 topic_prompt="", range_start=None, range_end=None,
                 remove_silences=False, remove_fillers=False,
                 punch_zoom=False, hook_teaser=False, loudnorm=True,
                 quality="1080p", export_srt=True, export_xml=False,
                 export_caption_txt=True, cam_corner="bottom-right",
                 crop_offset=0.0, cookies_from_browser=None):
    """End-to-end headless CLI pipeline (backward-compatible signature)."""
    os.makedirs(outdir, exist_ok=True)
    mode = normalize_reframe(reframe, vertical=vertical, smart_crop=smart_crop)
    cap_st = "off" if not captions else str(caption_style or "bold").lower()
    cfg = dict(DEFAULT_CLIP_SETTINGS)
    cfg.update({
        "aspect": aspect,
        "reframe": mode,
        "crop_offset": float(crop_offset or 0.0),
        "cam_corner": cam_corner,
        "caption_style": cap_st,
        "remove_silences": bool(remove_silences),
        "remove_fillers": bool(remove_fillers),
        "punch_zoom": bool(punch_zoom),
        "hook_teaser": bool(hook_teaser),
        "loudnorm": bool(loudnorm),
        "quality": quality,
        "export_srt": bool(export_srt),
        "export_xml": bool(export_xml),
        "export_caption_txt": bool(export_caption_txt),
    })

    work_dir = tempfile.mkdtemp(prefix="clipforge_cli_")
    try:
        video_src = inp
        if not os.path.isfile(str(inp or "")) and is_video_url(inp):
            yt_dir = os.path.join(work_dir, "youtube")
            logf(f"[0/4] Importing video link: {inp}")
            video_src, _yt_title = download_youtube_url(
                inp, yt_dir, logf=logf, cancel_event=cancel_event,
                quality=quality, cookies_from_browser=cookies_from_browser,
            )
        proj = analyze_video(
            video_src, model=model, clips=clips, min_len=min_len, max_len=max_len,
            language=language, topic_prompt=topic_prompt,
            range_start=range_start, range_end=range_end,
            use_vad=use_vad, logf=logf, cancel_event=cancel_event,
            default_settings=cfg, work_dir=work_dir,
        )
        ordered = sorted(proj["clips"], key=lambda c: c["start"])
        made = []
        kit = load_brand_kit()
        for i, c in enumerate(ordered, 1):
            if cancel_event is not None and cancel_event.is_set():
                raise InterruptedError("Cancelled by user.")
            logf(f"[3/4] Rendering clip {i}/{len(ordered)}  {c['start']:.1f}s -> {c['end']:.1f}s  "
                 f"(score {c['score']}/100)  \"{c['title']}\"")
            res = export_clip_bundle(
                video_src, c, outdir, settings=cfg, brand_kit=kit,
                wav_path=proj["wav_path"],
                wav_offset=proj.get("range_start", 0.0),
                src_size=(proj["width"], proj["height"]),
                src_dur=proj["duration"],
                fps=proj["fps"],
                logf=logf,
                cancel_event=cancel_event,
            )
            mp4 = res["files"].get("mp4")
            if mp4:
                made.append(mp4)
                extras = [k.upper() for k in res["files"] if k != "mp4"]
                extra_s = f" (+ {', '.join(extras)})" if extras else ""
                logf(f"      saved {mp4}{extra_s}")
        logf(f"[4/4] Done. {len(made)} clip(s) in {outdir}")
        return made
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
