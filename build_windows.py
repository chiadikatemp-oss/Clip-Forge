"""One-command Windows exe builder for ClipForge Studio.

Run on any Windows PC with Python 3.9+ installed:
    python build_windows.py
Output: dist\\ClipForge.exe
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
PY = sys.executable
STUDIO_ARG = f"studio{os.pathsep}studio"

subprocess.check_call([PY, "-m", "pip", "install", "-r", "requirements.txt", "pyinstaller"])
subprocess.check_call([
    PY, "-m", "PyInstaller",
    "--noconfirm", "--clean", "--onefile", "--console",
    "--name", "ClipForge",
    "--add-data", STUDIO_ARG,
    "--hidden-import", "clipforge_engine",
    "--hidden-import", "clipforge_server",
    "--hidden-import", "yt_dlp",
    "--collect-binaries", "ctranslate2",
    "--collect-binaries", "onnxruntime",
    "--hidden-import", "onnxruntime",
    "--collect-submodules", "onnxruntime.capi",
    "--collect-binaries", "tokenizers",
    "--collect-data", "certifi",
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
    "clipforge.py",
])
print("\nBuilt: " + os.path.abspath(os.path.join("dist", "ClipForge.exe")))
