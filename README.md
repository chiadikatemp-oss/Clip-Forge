# ClipForge — local AI clipping workspace

Turn long videos into ranked, captioned short clips. ClipForge runs a private
web workspace on your computer: upload a video or paste a supported public link,
review AI-selected moments, edit on word boundaries, choose a layout, and export
MP4/SRT/FCPXML or a ZIP. The browser interface follows the local-first workflow
popularized by Clipping AI; the analysis, safety checks, and rendering are
implemented in this repository.

No API keys or subscriptions. Local videos are not uploaded to a cloud service.
The first transcription run downloads an open-source Whisper model; linked videos
are downloaded to your machine for checking and editing.

## Workspace features

- **Import:** drag/drop MP4, MOV, WebM, MKV, AVI, or M4V; optional SRT/VTT; public
  TikTok, YouTube, Instagram, Facebook, X, Twitch, and Vimeo video links; or try
  the bundled 22-second public-domain speech sample.
- **Analysis:** automatic language detection or a chosen language, word-timed
  transcription, audio-energy scoring, an optional editing brief, and an optional
  analysis range. The safety check always covers the complete source.
- **Highlights:** up to 15 non-overlapping picks with 0–100 scores, titles, and
  reasons; rerank for a different set; search, duplicate, delete, or create a clip
  manually from two transcript words.
- **Editing:** click a word to seek, double-click to correct or hide it, or use
  **Set start / Set end** for clean boundaries.
- **Layouts:** 9:16, 1:1, and 16:9; active-speaker tracking, two-speaker split,
  screen + cam, center crop, or fit + blur; draggable horizontal framing.
- **Captions:** Bold, Box, Glow, Karaoke, Clean, Pop, or Off; editable word times;
  safe-zone overlay; local Brand Kit colors, font, name, and logo.
- **Pacing:** remove long silences and filler words, add a subtle punch-in, or
  prepend a three-second hook teaser. Captions, SRT, and FCPXML follow the cuts.
- **Export:** H.264/AAC MP4 at 720p or 1080p with optional −14 LUFS normalization,
  SRT, FCPXML editing timeline, suggested post text, or a ZIP of selected clips.
- **Library:** projects, transcripts, settings, and exports persist locally.

## Run it

```bash
python -m pip install -r requirements.txt
python clipforge.py
```

`clipforge.py` opens the workspace in your default browser. You can also run it
directly or choose a port:

```bash
python webapp.py --port 8000
python webapp.py --host 0.0.0.0 --port 8000 --no-browser
```

The default bind address is `127.0.0.1`. Only expose it to your network if you
understand that the local API has no user accounts. State-changing browser
requests are checked for same-origin access.

### Data location

- Linux/macOS: `~/.clipforge/`
- Windows: `%USERPROFILE%\.clipforge\`

Projects live in `projects/<id>/`, exports in that project's `exports/` folder,
and Brand Kit/settings in `brand.json` and `settings.json`. Set
`CLIPFORGE_DATA_DIR` to use another folder. The source file is retained so you can
reopen and re-export without downloading it again. Deleting a project removes its
source, transcript, and exports.

## Mandatory Community Guidelines safety gate

Every source is checked before a clip can be rendered:

1. Validate a link before any download; reject private, malformed, profile,
   playlist, lookalike, and non-video URLs.
2. Scan file name, title, description, tags/categories, link text, and available
   subtitles.
3. Transcribe and scan the **complete audio**, not only selected highlights.
4. Scan a differing subtitle track as well.
5. Require a passed result before preview, MP4 export, SRT/FCPXML, or post-text
   generation. Editable transcript words and clip titles are checked again at
   export time so edits cannot bypass the gate.

Definite violations, review findings, missing transcripts, and moderation failures
all block clipping. The browser shows a bright yellow/red warning with the policy
category, source, and evidence. The CLI prints the same findings and exits with
status `3`. If Whisper is unavailable, a supplied timed SRT/VTT can provide the
moderation transcript and editable word timestamps; without speech recognition
or readable subtitles, the check fails closed.

This is a conservative local rule set, **not TikTok's official moderation
system**. TikTok does not offer a public API that certifies arbitrary videos. The
checker does not inspect visual frames or text shown only on screen, and it can
produce false positives or negatives. A pass is not a guarantee of acceptance.
Review the [TikTok Community Guidelines](https://support.tiktok.com/community-guidelines)
and the visuals yourself before posting. Only clip content you own or have
permission to repurpose.

## CLI

The original one-shot pipeline remains available:

```bash
python clipforge.py --input video.mp4 --output clips --model base --clips 3
python clipforge.py --input "https://vm.tiktok.com/ZM12345/" --output clips
```

Options: `--model tiny|base|small|medium`, `--language auto|en|es|...`,
`--min-len/--max-len` seconds, `--no-captions`, `--no-vertical`,
`--no-smart-crop`.

## Build ClipForge.exe

**On Windows:** install Python 3.11, then double-click `build_windows.bat` or run
`python build_windows.py`. The result is `dist\ClipForge.exe`; Flask, templates,
static assets, ffmpeg, OpenCV, faster-whisper, and yt-dlp are bundled.

**With GitHub Actions:** push to a repository containing
`.github/workflows/build-exe.yml`. The workflow runs the tests, builds the exe, and
uploads a `ClipForge-exe` artifact from the Actions run.

The executable is unsigned. Windows SmartScreen may show an unknown-publisher
warning on first launch; this is normal for a self-built free tool.

## Tests

```bash
python -m unittest discover -s tests -v
```

The suite covers fail-closed moderation, link handling, subtitle fallback, the
browser API, Brand Kit/settings, caption/timeline generation, FCPXML, and a real
synthetic FFmpeg preview render. The render smoke test skips if FFmpeg cannot
create its local fixture.

## Notes

- Captions default to Arial Black and fall back gracefully when it is unavailable.
  libass provides Unicode/RTL shaping; install a font that covers your language
  for best results.
- Active-speaker mode uses OpenCV's bundled Haar cascade and falls back to center
  crop when no face is found. It is not a semantic speaker detector.
- Linked-video availability and platform terms can change; a failed download
  blocks clipping rather than skipping the safety check.
- License of the application code: MIT. Bundled dependencies and binaries retain
  their own licenses. The bundled sample uses public-domain U.S. government
  speech; provenance is in `static/SAMPLE-LICENSE.txt`.
