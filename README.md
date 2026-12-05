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
`/youtube-to-shorts` · `/ai-clipping-for-clippers` · `/download` · `/tiktok-community-guidelines-checker` · `/pricing` ·
`/about` · `/opus-clip-alternative` ·
`/how-to-turn-long-videos-into-shorts` · `/support` · `/legal/privacy` · `/legal/terms`

## TikTok checker

Two layers, both local:

1. **Official policy inventory** (`src/lib/tiktok-official.ts`) — the 14 categories of TikTok's
   Community Guidelines plus the branded-content and AI-label rules, each with its own detectors and
   a link to the exact policy page.
2. **Clip engine** (`src/lib/tiktok.ts`) — keywords in the transcript, the post title and the clip
   settings, copyright cues, ad/AI disclosure prompts, and reach checks.

Every ranked clip is scored 0–100 and mapped to the policy it touches. Findings offer fixes:

- **Bleep** — the flagged word is muted and replaced with a 1 kHz tone, in the preview (`Player.tsx`)
  and in both export engines (`renderWithCanvas`, `renderWithFFmpeg`).
- **Cut** — trims the clip before the offending sentence, keeping at least 4 s.
- **Post kit** — caption with censored body, hashtags and the disclosure line.

**Blocking.** A clip with slurs, hate, threats, harassment or sexual content — or two high-risk
violations — is *blocked*: the player locks, the Export buttons disable, the clip card turns red, and
batch exports skip it with a toast. Nothing that TikTok removes can be rendered.

**Links.** The panel scans a YouTube / TikTok / Vimeo URL through the platform's public oEmbed
metadata and runs the same rules over the title and author. No video bytes are pulled; the note in
the panel says so and asks you to attach the file for the full transcript check.

Open it from the studio top bar (“TikTok check”); the marketing page lives at
`/tiktok-community-guidelines-checker`.

## How clip titles and captions get their words

1. `pipeline.ts::transcribe` runs the bundled Whisper tiny model over the 16 kHz mono PCM in 30 s
   windows with a 2 s overlap (`speech.ts`), producing word-level timings.
2. `sentences()` + `scoreClips()` build clips from those words and derive a title, a hook line and a
   reason. If a source has no recognised speech, titles fall back to a deterministic set of moment
   names ("The moment it clicks", "The part everyone replays") and the hook becomes a timecode, so a
   clip is never called “— — —”.
3. "Post caption" copies hook + body + hashtags + the right disclosure line (`buildPostKit`), with
   the body swapped for a real sentence when no words exist.
4. Captions refuse to burn placeholders: with no recognised words the MP4 ships without burned text
   and the `.srt` says so, rather than printing dashes over the video.
5. Whisper output that is only sound markers ("(music)", "[BLANK_AUDIO]", "♪") is treated as no
   speech, and the studio falls back to energy scoring with a clear note — verified against the
   bundled sample, which contains music rather than dialogue.

## Speed & stability notes

- The studio computes the verdict once per clip/settings change and shares it (`blockedIds`) with the
  list, the player, the panel and the export guard — no per-render re-scan.
- Clips longer than 15 minutes (or files >90 MB) are analysed from sampled audio slices instead of a
  full PCM decode, so the UI stays responsive on long uploads.
- Thumbnail grabs are serialised and cancelled on a new project.
- ffmpeg.wasm loads and warms itself on idle, so the first export does not stall at 0%.
- Batch exports reuse one entry per clip, cancel stale runs, and package MP4s + `.srt`/`.ass` into a
  single zip (own STORE-only zip writer, no dependency).

## Trying it without footage

Open `/studio` — it loads a **sample interview** (`public/samples/sample-interview.mp4`, a small
synthetic 16:9 clip with an audio track) so the full pipeline can be exercised on a real file:
decode → audio energy → sentence windows → scored clips → word-level cut edits → 9:16 render →
MP4 export. Switch to the demo episode from the top bar to get the scripted transcript version.

## Honest limits

- **Speech recognition.** Uploads are transcribed **on the device** with Whisper tiny
  (quantised ONNX, bundled under `public/models`, onnxruntime-web under `public/ort`): real words,
  real word timings, no network. Sources over 40 minutes or 400 MB skip the model to stay fast and
  fall back to an energy transcript — titles, captions and the TikTok check still work, but literal
  words are not available for those.
- **TikTok keyword scan.** Word-level checks need the transcript, so with the energy-only pass the
  checker still catches titles, filenames, music cues, disclosure and reach issues, but it cannot
  see individual swear words inside a real upload's audio.
- **Export speed.** Rendering happens on your CPU, so a 45-second 1080p clip takes roughly real
  time. The `ffmpeg.wasm` engine is a one-time ~31 MB download and is slower still.
- **No paywall.** There is no paid tier, no checkout and no plan switcher: every feature is
  available to everyone, and the price page says so.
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
