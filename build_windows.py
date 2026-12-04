"""One-command Windows exe builder for ClipForge Studio.

Run on any Windows PC with Python 3.9+ installed:
    python build_windows.py
Output: dist\\ClipForge.exe
"""
import hashlib
import os
import subprocess
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
PY = sys.executable
STUDIO_ARG = f"studio{os.pathsep}studio"

# QuickJS-NG standalone JS runtime (~1.8 MB, MIT) required by yt-dlp EJS
# to solve YouTube's player JS challenges without requiring Deno/Node.
QJS_URL = (
    "https://github.com/quickjs-ng/quickjs/releases/download/"
    "v0.18.0/qjs-windows-x86_64.exe"
)
QJS_SHA256 = "ff03398d74ea6e6bd3a8e58058f7003225abcac229d7d57775b7aaae812a49c7"


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def ensure_quickjs():
    """Download and verify pinned QuickJS-NG Windows binary into build/bin/qjs.exe."""
    if sys.platform != "win32":
        return None
    bin_dir = os.path.join(HERE, "build", "bin")
    os.makedirs(bin_dir, exist_ok=True)
    dst = os.path.join(bin_dir, "qjs.exe")
    if os.path.isfile(dst) and _sha256_file(dst) == QJS_SHA256:
        print(f"Using cached QuickJS-NG runtime: {dst}", flush=True)
        return dst
    tmp = dst + ".part"
    print(f"Fetching QuickJS-NG runtime for YouTube support: {QJS_URL}", flush=True)
    req = urllib.request.Request(QJS_URL, headers={"User-Agent": "ClipForge-Builder/2.0"})
    with urllib.request.urlopen(req, timeout=60) as resp, open(tmp, "wb") as out:
        while True:
            buf = resp.read(256 * 1024)
            if not buf:
                break
            out.write(buf)
    digest = _sha256_file(tmp)
    if digest != QJS_SHA256:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise RuntimeError(
            f"QuickJS SHA-256 mismatch: expected {QJS_SHA256}, got {digest}"
        )
    os.replace(tmp, dst)
    print(f"Verified QuickJS-NG ({os.path.getsize(dst)} bytes): {dst}", flush=True)
    return dst


subprocess.check_call([PY, "-m", "pip", "install", "-U", "-r", "requirements.txt", "pyinstaller"])

qjs_path = None
try:
    qjs_path = ensure_quickjs()
except Exception as exc:
    print(f"WARNING: Could not bundle QuickJS-NG ({exc}). Continuing without bundled JS runtime.", flush=True)

cmd = [
    PY, "-m", "PyInstaller",
    "--noconfirm", "--clean", "--onefile", "--console",
    "--name", "ClipForge",
    "--add-data", STUDIO_ARG,
    "--hidden-import", "clipforge_engine",
    "--hidden-import", "clipforge_animator",
    "--hidden-import", "clipforge_server",
    # Neural voiceover TTS (optional free online voices; falls back to Windows SAPI offline)
    "--hidden-import", "edge_tts",
    "--collect-submodules", "edge_tts",
    "--collect-data", "edge_tts",
    "--hidden-import", "aiohttp",
    "--collect-submodules", "aiohttp",
    "--collect-binaries", "aiohttp",
    # Full yt-dlp + EJS + crypto/networking stack for reliable YouTube imports
    "--hidden-import", "yt_dlp",
    "--collect-submodules", "yt_dlp",
    "--collect-data", "yt_dlp",
    "--hidden-import", "yt_dlp_ejs",
    "--collect-submodules", "yt_dlp_ejs",
    "--collect-data", "yt_dlp_ejs",
    "--collect-submodules", "Cryptodome",
    "--collect-binaries", "Cryptodome",
    "--collect-data", "certifi",
    # Media & Whisper stack
    "--collect-binaries", "ctranslate2",
    "--collect-binaries", "onnxruntime",
    "--hidden-import", "onnxruntime",
    "--collect-submodules", "onnxruntime.capi",
    "--collect-binaries", "tokenizers",
    "--collect-binaries", "imageio_ffmpeg",
    "--collect-data", "imageio_ffmpeg",
    "--collect-data", "faster_whisper",
    "--collect-data", "cv2",
    "--collect-binaries", "av",
    "--collect-submodules", "av",
    "--hidden-import", "tkinter",
    "--hidden-import", "tkinter.filedialog",
    "--hidden-import", "tkinter.messagebox",
    "--hidden-import", "tkinter.ttk",
]
if qjs_path and os.path.isfile(qjs_path):
    cmd.extend(["--add-binary", f"{qjs_path}{os.pathsep}bin"])
cmd.append("clipforge.py")

subprocess.check_call(cmd)
print("\nBuilt: " + os.path.abspath(os.path.join("dist", "ClipForge.exe")))
