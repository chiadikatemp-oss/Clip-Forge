"""One-command Windows exe builder for ClipForge.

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

subprocess.check_call([PY, "-m", "pip", "install", "-r", "requirements.txt", "pyinstaller"])
subprocess.check_call([PY, "-m", "PyInstaller", "--noconfirm", "--clean", "--onefile",
                       "--console", "--name", "ClipForge",
                       "--collect-binaries", "ctranslate2",
                       "--collect-binaries", "imageio_ffmpeg",
                       "--collect-data", "cv2",
                       "--collect-all", "faster_whisper",
                       "--collect-all", "yt_dlp",
                       "--collect-all", "flask",
                       "--collect-all", "werkzeug",
                       "--hidden-import", "webapp",
                       "--add-data", os.path.join(HERE, "templates") + ";templates",
                       "--add-data", os.path.join(HERE, "static") + ";static",
                       "clipforge.py"])
print("\nBuilt: " + os.path.abspath(os.path.join("dist", "ClipForge.exe")))
