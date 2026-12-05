# ClipForge

**Free AI clipping that runs on your own machine.** Drop in a long video — podcast, interview,
livestream, webinar — and get scored, vertical, captioned clips ready for TikTok, Reels and
Shorts. No upload, no watermark, no account.

This repository contains two things:

| Path | What it is |
| --- | --- |
| `/` (Next.js app) | The ClipForge web app: marketing site + full clipping studio that renders locally in the browser. |
| `clipforge.py` | The original offline desktop clipper (Python + faster-whisper + ffmpeg), kept for batch jobs on a workstation. |

## Run the web app

```bash
npm install
npm run dev      # http://localhost:3000
```

Requirements: Node 18+ and a recent Chrome, Edge, Firefox or Safari.

### What works end to end, locally

- **Open a file** — MP4/MOV/MKV/WebM via the browser's own decoder. Nothing is uploaded; there is
  no upload endpoint in the app.
- **Transcript** — the demo episode ships with scripted word timings; real files get an
  energy-aligned transcript pass (see *Honest limits*).
- **Scoring** — every sentence-aligned window is scored for hook strength, numbers and specifics,
  questions, vocal energy, filler density, speaker count and sweet-spot length, then de-duplicated
  with non-max suppression. Each clip gets a 0–100 score, a title and a one-line reason.
- **Editing** — move cuts to any word, search the whole transcript to build a clip by hand, ignore
  or delete clips, re-rank with an editing brief.
- **Reframing** — 9:16 / 1:1 / 16:9, active-speaker crop, two-speaker split screen, Screen + Cam,
  centre crop, fit-with-blur, smart punch-in zoom, safe-zone guides.
- **Captions** — six styles (Bold, Box, Glow, Karaoke, Clean, Pop) plus Off, word-by-word in the
  preview and burned into exports with shipped OFL fonts.
- **Pacing** — jump-cut filler words and long silences (video *and* audio), 3-second hook teaser,
  loudness levelling.
- **Export** — `.mp4`/`.webm` via canvas + WebAudio + MediaRecorder, or frame-accurate H.264 through
  an on-demand `ffmpeg.wasm` core with libass captions; plus `.srt`, `.ass`, Premiere/DaVinci
  FCPXML, EDL and a suggested post caption.

### Built-in demo episode

The studio boots with a self-contained demo: a ~2-minute two-person interview whose audio is
synthesised with an `OfflineAudioContext` (real speech-like energy, real silences) and whose video is
painted frame by frame on a canvas. That is what powers the animated phone previews on the landing
page, the examples page and the studio itself — no media files are downloaded at runtime.

## Pages

`/` landing · `/studio` clipping studio · `/examples` · `/pricing` · `/podcast-clip-maker` ·
`/youtube-to-shorts` · `/ai-clipping-for-clippers` · `/download` · `/tiktok-community-guidelines-checker` · `/about` ·
`/opus-clip-alternative` ·
`/how-to-turn-long-videos-into-shorts` · `/support` · `/legal/privacy` · `/legal/terms`

## TikTok checker

Every clip is scored 0–100 for posting risk by a local rule engine
(`src/lib/tiktok.ts`): profanity and slurs, harassment, threats, sexual content, drugs/alcohol/
weapons, health and money promises, misinformation topics, gambling, copyright cues (named tracks,
off-platform promo), AI-label and paid-partnership prompts, plus reach checks (clip length, captions
off, safe zones off, ALL-CAPS titles, re-uploaded watermarks). Findings quote the rule they come
from and offer a fix:

- **Bleep** — the flagged word is muted and replaced with a 1 kHz tone, wired into the preview
  (`Player.tsx`) and into both export engines (`renderWithCanvas`, `renderWithFFmpeg`).
- **Cut** — trims the clip before the offending sentence, keeping at least 4 s.
- **Post kit** — caption with censored body, hashtags and the right disclosure line.

Open it from the studio top bar (“TikTok check”), and see the marketing page at
`/tiktok-community-guidelines-checker` (linked from the nav, footer and landing page). It is a
heuristic pre-flight, not TikTok's classifier — the UI says so, and links to the current Community
Guidelines.

## Trying it without footage

Open `/studio` — it loads a **sample interview** (`public/samples/sample-interview.mp4`, a small
synthetic 16:9 clip with an audio track) so the full pipeline can be exercised on a real file:
decode → audio energy → sentence windows → scored clips → word-level cut edits → 9:16 render →
MP4 export. Switch to the demo episode from the top bar to get the scripted transcript version.

## Honest limits

- **Speech recognition.** Real files get an audio-energy transcript pass so scoring, cutting,
  captions timing and export all work, but the words themselves are not recognised in this build —
  the demo episode and scripted timings produce the full experience. A Whisper model can be dropped
  into `src/lib/pipeline.ts::transcribe` (the desktop `clipforge.py` already does this locally).
- **Export speed.** Rendering happens on your CPU, so a 45-second 1080p clip takes roughly real
  time. The `ffmpeg.wasm` engine is a one-time ~31 MB download and is slower still.
- **Plans.** Free/Pro state and limits are enforced locally on your device (clear site data to
  reset). There is no payment backend in this repository.
- **Legal.** Only clip videos you own or have permission to repurpose.

## Windows app (.exe)

The whole studio also ships as a normal desktop app: an Electron shell around a static export of
this same Next.js app, so it runs offline and still saves real files. Nothing is uploaded.

**Download** — the latest build lives on the releases page, and `/download` on the site explains
the steps: <https://github.com/chiadikatemp-oss/Clip-Forge/releases/latest>

- `ClipForge-Setup-1.0.0.exe` — NSIS installer, per-user, lets you pick the folder.
- `ClipForge-Portable-1.0.0.exe` — single file, no install, nothing written outside `%LOCALAPPDATA%`.
- `SHA256SUMS.txt` — checksums for both.

The build is **unsigned**, so the first run shows "Windows protected your PC": *More info* →
*Run anyway*. Exports are written to `Downloads/ClipForge`, and File → *Open exports folder*
reveals them.

### Build it yourself

```bash
npm ci
npm run dist:win          # next build + electron-builder → release/ClipForge-Setup-*.exe
```

`electron-builder` cannot cross-compile a trustworthy Windows binary from Linux/macOS (no
code signing, Wine round-trips), so the supported path is the GitHub Action
`.github/workflows/desktop.yml`: it builds on `windows-latest`, checks that `out/` contains the
studio page, `ffmpeg-core.wasm`, the fonts and the sample video, runs an artifact smoke test,
writes `SHA256SUMS.txt` and uploads `ClipForge-windows`. Pushing a `v*` tag also attaches the
installers to a GitHub Release.

Run the shell against the dev server while working on the UI:

```bash
npm run dev               # terminal 1 — http://localhost:3000
npm run desktop           # terminal 2 — Electron pointed at the dev server
# or both at once:
npm run desktop:dev
```

### How the shell works

`electron/main.js` registers a privileged `app://clipforge` protocol that serves `out/` with HTTP
byte-range support (so `<video>` seeking, WASM, workers and IndexedDB behave exactly as on the
web), keeps `contextIsolation` on and `nodeIntegration` off, and exposes a tiny preload bridge
(`window.clipforge`) for native save dialogs, "reveal in folder", the File/View menu and the
full-window drag-and-drop path. Navigation is locked to the app origin; external links open in
the system browser.

## Desktop clipper (optional)

```bash
pip install -r requirements.txt
python clipforge.py                       # GUI
python clipforge.py -i video.mp4 -o clips --model base --clips 3   # CLI
```

See `START_HERE.txt` for building `ClipForge.exe` on Windows (locally or with the included GitHub
Action).

## Fonts & licences

Caption and UI fonts are served from `public/fonts` under the SIL Open Font License 1.1:
Anton, Archivo Black, Bebas Neue, Poppins, Playfair Display and Inter (licence texts alongside the
files). `ffmpeg.wasm` is LGPL/GPL as configured upstream. The application code is MIT.
