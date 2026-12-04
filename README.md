# ClipForge — free AI clipper (Windows)

Turns any long video into scored, vertical, captioned short clips — fully offline,
no API keys, no subscriptions, no limits. Everything is open source:
[Whisper](https://github.com/SYSTRAN/faster-whisper) for speech, ffmpeg for cutting.

## What it does

1. Transcribes the audio with local Whisper (word timestamps; model downloads once, free).
2. Scores every sentence-aligned window for "virality": hook keywords, numbers/prices,
   questions, speech energy/density, and a sweet-spot length bonus (~30 s).
3. Picks the top N non-overlapping clips and cuts them frame-accurately.
4. Reframes to 9:16 (1080x1920) with **Fit + blur** (full frame over a softly blurred,
   dimmed backdrop), **Auto** (face crop for solo shots, automatic Fit + blur for wide
   multi-speaker or no-face shots), face-aware crop, center crop, or original framing.
5. Burns bold word-group captions (TikTok style) into each clip.
6. Exports H.264 + AAC MP4s ready to post.

Falls back gracefully: if Whisper can't run, it scores clips by speech energy instead
(still cuts + reframes, just without captions).

## Usage

GUI: `python clipforge.py` — pick video, settings, Start clipping.
CLI: `python clipforge.py --input video.mp4 --output clips --model base --clips 3`

Options: `--model tiny|base|small|medium`, `--min-len/--max-len` seconds,
`--reframe fit+blur|auto|smart-crop|center-crop|original` (default: `fit+blur`),
`--no-captions`, `--no-vad`, `--no-vertical`, `--no-smart-crop`.

First run with a model downloads it from Hugging Face (tiny ~75 MB, base ~145 MB);
afterwards it runs fully offline.

## Build ClipForge.exe (free, two ways)

**A. On any Windows PC:** install Python 3.9+ (check "Add to PATH"), then
double-click `build_windows.bat` (or run `python build_windows.py`).
Result: `dist\ClipForge.exe` — a single self-contained file (ffmpeg bundled inside).

**B. No Windows needed:** push this folder to a free GitHub repo and let GitHub
compile it: the included `.github/workflows/build-exe.yml` builds on every push and
publishes `ClipForge-exe` as a downloadable artifact (Actions tab → latest run →
Artifacts).

The exe is unsigned, so Windows SmartScreen shows a "unknown publisher" warning on
first run: click *More info → Run anyway*. That's normal for any free self-built tool.

## Notes

- Captions use the font "Arial Black" (present on Windows; falls back gracefully elsewhere).
- Face-aware crop uses OpenCV's bundled Haar cascade; center crop if no face found.
- License of this script: MIT. Bundled binaries (ffmpeg via imageio-ffmpeg, Whisper
  models) are free/open-licensed and carry their own terms.