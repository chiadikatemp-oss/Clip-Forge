# ClipForge — free AI clipper (Windows)

Turns long videos into scored, vertical, captioned short clips — locally,
no API keys, no subscriptions, no limits. Choose a local file or paste a public
video link. Everything is open source:
[Whisper](https://github.com/SYSTRAN/faster-whisper) for speech, ffmpeg for cutting.

## What it does

1. Transcribes the audio with local Whisper (word timestamps; model downloads once, free).
2. Scores every sentence-aligned window for "virality": hook keywords, numbers/prices,
   questions, speech energy/density, and a sweet-spot length bonus (~30 s).
3. Picks the top N non-overlapping clips and cuts them frame-accurately.
4. Reframes to 9:16 (1080x1920) with optional face-aware crop.
5. Burns bold word-group captions (TikTok style) into each clip.
6. Exports H.264 + AAC MP4s ready to post.

Before step 1, a mandatory Community Guidelines safety gate checks the **complete
source**, not just the selected highlight. A failed or incomplete check prevents
clipping and creates no output folder.

Falls back gracefully: if Whisper can't run but a readable subtitle track exists,
it uses those subtitles for moderation and scores clips by speech energy instead
(still cuts + reframes, just without captions). Without speech recognition or
subtitles, the safety check fails closed and clipping is blocked.

## Community Guidelines safety gate

- **Links:** validates the URL before downloading, rejects lookalike/private or
  non-video links, and scans decoded link text for policy violations.
- **Videos:** scans the file name, title, description, tags/categories, available
  subtitles, and the **full audio transcript** with local Whisper.
- **Enforcement:** any violation or uncertain policy match blocks clipping in
  both the GUI and CLI. No clip is rendered and no output directory is created.
- **Warning:** the GUI shows a bright yellow/red modal with the matched policy
  category, source, evidence, and a button to open
  [TikTok's Community Guidelines](https://support.tiktok.com/community-guidelines).
  The CLI prints the same findings and exits with status `3`.
- **Supported links:** TikTok (including `vm.tiktok.com` / `vt.tiktok.com` share
  links), YouTube, Instagram, Facebook, X, Twitch, and Vimeo. Downloads are
  temporary and deleted after processing.
- **Privacy:** link downloads, transcription, and moderation run on your machine;
  content is not sent to a moderation service.
- **Rights:** only download and clip content you own or have permission to use;
  each platform's terms still apply.

This is a conservative, rule-based preflight — **not TikTok's official moderation
system**. TikTok does not provide a public API that certifies arbitrary videos.
The checker does not analyze visual frames or on-screen text, can produce false
positives/negatives, and a passed check is not a guarantee that TikTok will accept
a clip. Review the official guidelines and the visuals yourself before posting.
Policy rules live in `moderation.py` and should be reviewed as TikTok updates them.

## Usage

Install dependencies: `python -m pip install -r requirements.txt`

GUI: `python clipforge.py` — pick a video or paste a link, choose settings, then
click **Check guidelines & clip**.

CLI: `python clipforge.py --input video.mp4 --output clips --model base --clips 3`

CLI links work too:
`python clipforge.py --input "https://vm.tiktok.com/ZM12345/" --output clips`

Options: `--model tiny|base|small|medium`, `--min-len/--max-len` seconds,
`--no-captions`, `--no-vertical`, `--no-smart-crop`.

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

## Tests

Run the offline moderation and pipeline regression tests with:

`python -m unittest discover -s tests -v`
