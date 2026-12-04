# ClipForge Studio — free offline AI clipper (Windows)

Turns any long video into ranked, reframed, word-captioned short clips — **100% locally**,
no upload wait, no watermark, no accounts, no API keys, no subscriptions, no limits.
Powered by [faster-whisper](https://github.com/SYSTRAN/faster-whisper), OpenCV, and FFmpeg.

## Features

- **Modern Desktop Studio UI**: Double-click `ClipForge.exe` to open the built-in dark
  local studio (auto-opens in Microsoft Edge / Chrome app-window mode or your default
  browser) with zero-copy native file opening and instant byte-range video scrubbing.
- **Interactive Demo Mode**: Click **Explore demo studio** to try every reframe mode,
  caption style, word editor, safe-zone overlay, and Brand Kit control before loading a video.
- **AI Highlight Scoring (0–100)**: Up to 15 ranked, non-overlapping clips with generated
  title, hook line, editorial "why it works" reason, topic focus prompt boost, intro/sponsor
  skipping, word-boundary snapping, and suggested social post caption + hashtags.
- **Full-Transcript Search & Manual Clips**: Search across the entire recording, click any
  line to seek, or create extra clips manually from any time range.
- **Word-by-Word Interactive Editor**: Click any word to seek, snap clip start/end (`I`/`O`),
  double-click to fix typos inline, or skip words from the final cut.
- **Auto Reframe & Aspect Ratios (`9:16`, `1:1`, `16:9`)**:
  - **Fit + blur** (default) — full uncropped frame over a smooth, softly dimmed Gaussian blurred backdrop
  - **Auto (smart)** — active-speaker cuts for solo/alternating speech, 2-speaker split on wide two-shots, Fit + blur when no face is found
  - **Active speaker** — face + lower-face motion tracking with clean camera cuts (no drift)
  - **2-speaker split** — stacked top-and-bottom dual-speaker framing
  - **Screen + cam** — content top (with blurred backdrop) + zoomed webcam corner below
  - **Face crop**, **Center crop**, and **Original**
  - **Drag right on the preview** to fine-tune horizontal focus per clip
- **6 Animated Caption Styles + Off**: `Bold`, `Box`, `Glow`, `Karaoke`, `Clean`, `Pop`, or `Off`,
  with font size, vertical position, words-per-line, uppercase toggle, and TikTok/Reels/Shorts **safe-zone guides**.
- **Tight Pacing & Hooks**:
  - Remove dead-air silences (jump-cuts quiet pauses from video & audio)
  - Jump-cut filler words (`um`, `uh`, `er`, `ah`, `hmm`)
  - Smart punch-in zoom (subtle alternating 1.07× zoom beats)
  - 3-second climax hook teaser (cold open)
  - Broadcast loudness leveling (`-14 LUFS` EBU R128)
- **Brand Kit (saved locally)**: Upload a PNG/JPG logo (corner, width %, opacity), choose font
  and primary / highlight / box colors.
- **Pro Exports (`1080p` / `720p`)**: H.264 + AAC MP4 (`+faststart`), `.srt` subtitles,
  Premiere Pro / DaVinci Resolve **`.fcpxml` v1.9** timeline linked to the local source file,
  and ready-to-post `.txt` caption with hashtags.
- **17+ Languages + Time Range**: Auto-detect or specify spoken language; optionally analyze
  only a `mm:ss` sub-range of a long recording.
- **Optional Public URL Import**: Paste a public YouTube link (via bundled `yt-dlp`) for
  videos you own or have permission to repurpose.

## Usage

**Studio UI (recommended):**
```bat
ClipForge.exe
:: or from source:
python clipforge.py
```

**Headless server mode:**
```bat
python clipforge.py --studio --host 0.0.0.0 --port 8080 --no-browser
```

**CLI batch mode:**
```bat
ClipForge.exe --input video.mp4 --output clips --reframe fit+blur --caption-style karaoke --xml
```

Key CLI options:
- `--model tiny|base|small|medium` · `--language auto|en|es|...` · `--topic "pricing, funny"`
- `--clips 1..15` · `--min-len 15` · `--max-len 60` · `--range-start S` · `--range-end S`
- `--aspect 9:16|1:1|16:9` · `--quality 1080p|720p`
- `--reframe fit+blur|auto|active-speaker|split-screen|screen-cam|smart-crop|center-crop|original`
- `--crop-offset -1.0..1.0` · `--cam-corner bottom-right|bottom-left|top-right|top-left`
- `--caption-style bold|box|glow|karaoke|clean|pop|off`
- `--remove-silences` · `--remove-fillers` · `--punch-zoom` · `--hook-teaser` · `--no-loudnorm`
- `--xml` (export `.fcpxml`) · `--no-srt` · `--no-caption-txt` · `--no-vad`

First run with a Whisper model downloads it from Hugging Face (`tiny` ~75 MB, `base` ~145 MB);
afterwards it runs completely offline.

## Build `ClipForge.exe` (free, two ways)

**A. On any Windows PC:** install Python 3.9+ (tick *"Add python.exe to PATH"*), then
double-click `build_windows.bat` (or run `python build_windows.py`).
Output: `dist\ClipForge.exe` — a single self-contained executable with FFmpeg and the Studio UI bundled inside.

**B. GitHub Actions:** pushes automatically trigger `.github/workflows/build-exe.yml` on
`windows-latest` and publish `ClipForge-exe` under **Actions → latest run → Artifacts**.

The `.exe` is unsigned, so Windows SmartScreen may show an "unknown publisher" warning on
first run: click *More info → Run anyway*.
