"use client";

/**
 * Two export paths, both local:
 *
 * 1. MediaRecorder over a canvas + WebAudio graph (works in every modern
 *    browser, no downloads). Good enough for review and posting.
 * 2. ffmpeg.wasm (loaded on demand, ~31 MB) for frame-accurate H.264,
 *    burned-in ASS captions with shipped fonts and loudness levelling.
 */

import type { Aspect, CaptionStyle } from "./types";
import { OUT_SIZE, type StageLayout } from "./stage";
import { CAPTION_STYLES } from "./types";

export type RenderJob = {
  blob: Blob;
  mime: string;
  ext: string;
  ms: number;
};

export type RenderProgress = (p: { stage: string; pct: number; note?: string }) => void;

/* ------------------------------------------------------------------ */
/* FFmpeg (lazy, single instance)                                      */
/* ------------------------------------------------------------------ */

let ffmpegSingleton: any = null;
let ffmpegLoading: Promise<any> | null = null;
let ffmpegLogs: string[] = [];
let ffmpegWarmed = false;

export async function loadFFmpeg(onNote?: (s: string) => void): Promise<any> {
  if (ffmpegSingleton) return ffmpegSingleton;
  if (ffmpegLoading) return ffmpegLoading;
  ffmpegLoading = (async () => {
    onNote?.("Loading ffmpeg engine (~31 MB, cached after first use)…");
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const ff = new FFmpeg();
    ff.on("log", ({ message }: any) => {
      ffmpegLogs.push(message);
      if (ffmpegLogs.length > 400) ffmpegLogs.shift();
    });
    const coreBase = "/ffmpeg";
    await ff.load({
      coreURL: `${coreBase}/ffmpeg-core.js`,
      wasmURL: `${coreBase}/ffmpeg-core.wasm`,
    });
    // fonts so ASS/libass can render our captions
    try {
      await ff.createDir("/fonts");
    } catch {}
    const fonts = [
      "Anton-Regular.ttf",
      "ArchivoBlack-Regular.ttf",
      "BebasNeue-Regular.ttf",
      "Poppins-ExtraBold.ttf",
      "PlayfairDisplay.ttf",
    ];
    for (const f of fonts) {
      try {
        const res = await fetch(`/fonts/${f}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        await ff.writeFile(`/fonts/${f}`, buf);
      } catch {}
    }
    ffmpegSingleton = ff;
    if (!ffmpegWarmed) {
      ffmpegWarmed = true;
      try {
        // first exec pays a one-off module init; do it now so the first export
        // does not sit at "0%" for several seconds
        await ff.exec(["-version"]);
      } catch {}
    }
    return ff;
  })();
  try {
    return await ffmpegLoading;
  } catch (e) {
    ffmpegLoading = null;
    throw e;
  }
}

/** start loading the engine in the background (idle callback, never throws) */
export function warmFFmpeg() {
  if (ffmpegSingleton || ffmpegLoading) return;
  const start = () => {
    loadFFmpeg().catch(() => {});
  };
  const ric = (globalThis as any).requestIdleCallback as ((cb: () => void, o?: any) => void) | undefined;
  if (ric) ric(start, { timeout: 4000 });
  else setTimeout(start, 1200);
}

export function ffmpegTail(n = 20) {
  return ffmpegLogs.slice(-n).join("\n");
}

/* ------------------------------------------------------------------ */
/* ASS subtitles                                                       */
/* ------------------------------------------------------------------ */

export function assTime(t: number) {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

function assColor(hex: string, alpha = 0) {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = Math.round(alpha * 255);
  return `&H${a.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}${g
    .toString(16)
    .padStart(2, "0")}${r.toString(16).padStart(2, "0")}`.toUpperCase();
}

export type AssInput = {
  words: { start: number; end: number; text: string }[];
  start: number;
  end: number;
  style: CaptionStyle;
  brandColor: string;
  aspect: Aspect;
};

export function buildAss({ words, start, end, style, brandColor, aspect }: AssInput) {
  const meta = CAPTION_STYLES.find((s) => s.id === style) || CAPTION_STYLES[0];
  const size = OUT_SIZE[aspect];
  const styleName = meta.font.replace(/\s+/g, "");
  const is9 = aspect === "9:16";
  const fontSize = Math.round(is9 ? 104 : aspect === "1:1" ? 74 : 62);
  const marginV = Math.round(is9 ? size.h * 0.2 : size.h * 0.14);

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${size.w}
PlayResY: ${size.h}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Base,${meta.font},${fontSize},${assColor("#FFFFFF")},${assColor(brandColor)},${assColor(
    "#07070B",
  )},${assColor("#000000", 0.5)},${meta.weight >= 700 ? -1 : 0},0,0,0,100,100,0,0,1,${
    meta.id === "clean" ? 0 : Math.round(fontSize * 0.11)
  },${meta.id === "clean" ? 0 : Math.round(fontSize * 0.05)},2,80,80,${marginV},1
Style: Box,${meta.font},${fontSize},${assColor(
    "#0E0F13",
  )},${assColor("#0E0F13")},${assColor(brandColor)},${assColor(brandColor, 0.92)},-1,0,0,0,100,100,0,0,3,${Math.round(
    fontSize * 0.2,
  )},0,2,60,60,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  // a transcript without words (energy fallback) would render "—" into the MP4
  const real = words.filter((w) => w.text.replace(/[^a-zA-Z0-9]/g, "").length > 0);
  if (!real.length) return header + "\n";
  const inClip = real.filter((w) => w.start >= start - 0.08 && w.start <= end + 0.2);
  const lines: string[] = [];
  const chunks: { start: number; end: number; words: typeof inClip }[] = [];
  let cur: typeof inClip = [];
  for (const w of inClip) {
    if (cur.length && (cur.length >= 3 || w.start - cur[cur.length - 1].end > 0.45)) {
      chunks.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) chunks.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });

  const styleRef = meta.id === "box" ? "Box" : "Base";
  chunks.forEach((ch, i) => {
    const a = Math.max(0, ch.start - start);
    let b = Math.max(a + 0.32, ch.end - start + 0.14);
    if (i + 1 < chunks.length) b = Math.min(b, chunks[i + 1].start - start);
    const clean = (t: string) => t.replace(/[{}]/g, "").trim();
    if (meta.id === "karaoke") {
      // \k makes libass sweep the colour word by word: brand -> white
      const parts = ch.words.map((w) => {
        const cs = Math.max(1, Math.round((w.end - w.start) * 100));
        return `{\\k${cs}}${clean(meta.uppercase ? w.text.toUpperCase() : w.text)} `;
      });
      lines.push(`Dialogue: 0,${assTime(a)},${assTime(b)},${styleRef},,0,0,0,,${parts.join("")}`);
    } else if (meta.id === "pop") {
      // pop: scale-in on the first frame of each word group
      const text = ch.words.map((w) => clean(meta.uppercase ? w.text.toUpperCase() : w.text)).join(" ");
      lines.push(`Dialogue: 0,${assTime(a)},${assTime(b)},${styleRef},,0,0,0,,{\fscx70\fscy70\t(0,140,\fscx100\fscy100)}${text}`);
    } else {
      const text = ch.words.map((w) => clean(meta.uppercase ? w.text.toUpperCase() : w.text)).join(" ");
      lines.push(`Dialogue: 0,${assTime(a)},${assTime(b)},${styleRef},,0,0,0,,{\fad(40,40)}${text}`);
    }
  });
  return header + lines.join("\n") + "\n";
}

/* ------------------------------------------------------------------ */
/* MediaRecorder path                                                  */
/* ------------------------------------------------------------------ */

export async function renderWithCanvas(opts: {
  draw: (ctx: CanvasRenderingContext2D, t: number, w: number, h: number) => void;
  audioBuffer?: AudioBuffer | null;
  /** when no decoded PCM is available, borrow the live element's audio track */
  elementAudio?: HTMLVideoElement | null;
  /** output-time segment map; when present, audio is scheduled segment by segment */
  timeline?: { segments: { outStart: number; outEnd: number; srcStart: number; srcEnd: number }[] };
  clipStart: number;
  clipEnd: number;
  aspect: Aspect;
  fps?: number;
  audioGain?: number;
  /** words to replace with a 1 kHz tone, in output time */
  bleeps?: { outStart: number; outEnd: number }[];
  onProgress?: RenderProgress;
  mimeCandidates?: string[];
}): Promise<RenderJob> {
  const { aspect, clipStart, clipEnd } = opts;
  const size = OUT_SIZE[aspect];
  const out = document.createElement("canvas");
  out.width = size.w;
  out.height = size.h;
  const ctx = out.getContext("2d", { alpha: false })!;
  ctx.fillStyle = "#05060a";
  ctx.fillRect(0, 0, out.width, out.height);

  const fps = opts.fps || 30;
  const dur = Math.max(0.4, clipEnd - clipStart);
  const stream = out.captureStream(fps);

  let audioSource: AudioBufferSourceNode | null = null;
  let ac: AudioContext | null = null;
  if (opts.audioBuffer) {
    try {
      ac = new AudioContext({ sampleRate: 48000 });
      const dest = ac.createMediaStreamDestination();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      const gain = ac.createGain();
      gain.gain.value = opts.audioGain ?? 1.35;
      gain.connect(comp).connect(dest);
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
      const startAt = ac.currentTime + 0.12;
      const segs = opts.timeline?.segments || [
        { outStart: 0, outEnd: dur, srcStart: clipStart, srcEnd: clipEnd },
      ];
      const bleeps = (opts.bleeps || []).filter((b) => b.outEnd > b.outStart);
      for (const s of segs) {
        const segDur = Math.min(s.srcEnd, clipEnd) - Math.max(s.srcStart, clipStart);
        if (segDur <= 0.02) continue;
        const src = ac.createBufferSource();
        src.buffer = opts.audioBuffer;
        src.connect(gain);
        // a bleep inside this segment ducks the speech and drops a tone on top
        const inSeg = bleeps
          .map((b) => ({
            a: Math.max(0, b.outStart - s.outStart),
            b: Math.min(segDur, b.outEnd - s.outStart),
          }))
          .filter((b) => b.b > b.a);
        if (inSeg.length) {
          const duck = ac.createGain();
          const pat = duck.gain;
          pat.setValueAtTime(0.02, startAt + s.outStart);
          for (const b of inSeg) {
            pat.setValueAtTime(0.02, Math.max(startAt + s.outStart, startAt + s.outStart + b.a));
            pat.setValueAtTime(0.02, startAt + s.outStart + b.b);
          }
          src.disconnect();
          src.connect(duck).connect(gain);
          for (const b of inSeg) {
            const osc = ac.createOscillator();
            const og = ac.createGain();
            osc.type = "square";
            osc.frequency.value = 1000;
            og.gain.value = 0.11;
            osc.connect(og).connect(gain);
            try {
              osc.start(startAt + s.outStart + b.a);
              osc.stop(startAt + s.outStart + b.b + 0.01);
            } catch {}
          }
        }
        try {
          src.start(startAt + s.outStart, s.srcStart, segDur);
          audioSource = src;
        } catch {}
      }
    } catch {}
  }

  if (!opts.audioBuffer && opts.elementAudio) {
    try {
      const el: any = opts.elementAudio;
      const streamIn = el.captureStream ? el.captureStream() : el.mozCaptureStream ? el.mozCaptureStream() : null;
      streamIn?.getAudioTracks?.().forEach((tr: MediaStreamTrack) => stream.addTrack(tr));
    } catch {}
  }

  const mimes = opts.mimeCandidates || [
    'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mime = mimes.find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "video/webm";
  const rec = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 9_000_000,
    audioBitsPerSecond: 160_000,
  });
  const parts: BlobPart[] = [];
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size) parts.push(e.data);
  };
  const done = new Promise<Blob>((resolve) => {
    rec.onstop = () => resolve(new Blob(parts, { type: mime }));
  });

  const started = performance.now();
  // paint the first frame before the recorder starts so there is no blank intro
  opts.draw(ctx, clipStart, out.width, out.height);
  rec.start(250);
  await new Promise<void>((resolve) => {
    const loop = () => {
      const elapsed = (performance.now() - started) / 1000;
      if (elapsed >= dur) return resolve();
      const t = clipStart + elapsed;
      opts.draw(ctx, t, out.width, out.height);
      opts.onProgress?.({ stage: "render", pct: Math.min(99, (elapsed / dur) * 100) });
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  rec.stop();
  try {
    audioSource?.stop();
  } catch {}
  const blob = await done;
  stream.getTracks().forEach((t) => t.stop());
  ac?.close().catch(() => {});
  const ext = mime.includes("mp4") ? "mp4" : "webm";
  return { blob, mime, ext, ms: performance.now() - started };
}

/* ------------------------------------------------------------------ */
/* ffmpeg path                                                         */
/* ------------------------------------------------------------------ */

export async function renderWithFFmpeg(opts: {
  file: File;
  clipStart: number;
  clipEnd: number;
  /** output-time mapping (jump cuts / hook teaser) */
  segments: { outStart: number; outEnd: number; srcStart: number; srcEnd: number }[];
  aspect: Aspect;
  captionAss?: string | null;
  loudAudio?: boolean;
  /** bleep spans in output time: speech is muted and a tone plays instead */
  bleeps?: { outStart: number; outEnd: number }[];
  crf?: number;
  onProgress?: RenderProgress;
}): Promise<RenderJob> {
  const t0 = performance.now();
  const ff = await loadFFmpeg((n) => opts.onProgress?.({ stage: "engine", pct: 3, note: n }));
  const { fetchFile } = await import("@ffmpeg/util");
  const inName = "source.mp4";

  opts.onProgress?.({ stage: "input", pct: 9, note: "Copying the file into the local engine…" });
  await ff.writeFile(inName, await fetchFile(opts.file));

  const size = OUT_SIZE[opts.aspect];
  const segs = opts.segments.length
    ? opts.segments
    : [{ outStart: 0, outEnd: opts.clipEnd - opts.clipStart, srcStart: opts.clipStart, srcEnd: opts.clipEnd }];

  const vf: string[] = [];
  if (opts.aspect === "9:16") {
    vf.push("crop='min(iw,ih*9/16)':ih", "scale=1080:1920:flags=lanczos");
  } else if (opts.aspect === "1:1") {
    vf.push("crop='min(iw,ih)':'min(iw,ih)'", "scale=1080:1080:flags=lanczos");
  } else {
    vf.push("scale=1920:1080:force_original_aspect_ratio=decrease", "pad=1920:1080:(ow-iw)/2:(oh-ih)/2");
  }
  if (opts.captionAss) {
    await ff.writeFile("captions.ass", opts.captionAss);
    vf.push("ass=captions.ass:fontsdir=/fonts");
  }
  vf.push("fps=30", "setsar=1");

  // multi-segment trim + concat (one trim per jump-cut span)
  const parts = segs
    .map((s, i) => {
      const a = s.srcStart.toFixed(3);
      const b = s.srcEnd.toFixed(3);
      return `[0:v]trim=start=${a}:end=${b},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=start=${a}:end=${b},asetpts=PTS-STARTPTS[a${i}]`;
    })
    .join(";");
  const concatIn = segs.map((_, i) => `[v${i}][a${i}]`).join("");
  const total = segs.reduce((acc, s) => acc + (s.srcEnd - s.srcStart), 0);

  const filter =
    segs.length > 1
      ? `${parts};${concatIn}concat=n=${segs.length}:v=1:a=1[vcat][acat];[vcat]${vf.join(",")}[vout]`
      : `[0:v]${vf.join(",")}[vout]`;
  const bleeps = (opts.bleeps || []).filter((b) => b.outEnd - b.outStart > 0.04);

  // audio graph: source -> [concat] -> loudness -> bleep gate -> tone mix
  const chain: string[] = [];
  const base = segs.length > 1 ? "[acat]" : "[0:a]";
  if (opts.loudAudio) {
    const out = bleeps.length ? "[aloud]" : "[aout]";
    chain.push(`${base}loudnorm=I=-14:TP=-1.5:LRA=11${out}`);
  } else if (bleeps.length) {
    chain.push(`${base}anull[aloud]`);
  }
  let audioMap = bleeps.length ? "[aout2]" : opts.loudAudio ? "[aout]" : segs.length > 1 ? "[acat]" : "0:a?";

  if (bleeps.length) {
    let prev = "[aloud]";
    bleeps.forEach((b, i) => {
      const tag = `[ag${i}]`;
      chain.push(
        `${prev}volume=volume=0:enable='between(t,${b.outStart.toFixed(3)},${b.outEnd.toFixed(3)})'${tag}`,
      );
      prev = tag;
    });
    bleeps.forEach((b, i) => {
      const len = (b.outEnd - b.outStart).toFixed(3);
      const delayMs = Math.round(b.outStart * 1000);
      chain.push(`sine=frequency=1000:sample_rate=48000:duration=${len}[at${i}]`);
      chain.push(`[at${i}]adelay=${delayMs}|${delayMs}[ad${i}]`);
    });
    const tones = bleeps.map((_, i) => `[ad${i}]`).join("");
    chain.push(`${prev}${tones}amix=inputs=${bleeps.length + 1}:duration=first:dropout_transition=0,volume=1.6[aout2]`);
  }

  const filterGraph = filter + (chain.length ? `;${chain.join(";")}` : "");

  const args = ["-i", inName, "-filter_complex", filterGraph];
  args.push("-map", "[vout]");
  args.push("-map", audioMap);
  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    String(opts.crf ?? 24),
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-t",
    total.toFixed(3),
    "-movflags",
    "+faststart",
    "out.mp4",
  );

  opts.onProgress?.({ stage: "render", pct: 18, note: "Encoding H.264 with burned-in captions…" });
  try {
    await ff.exec(args);
  } catch (err) {
    if (!bleeps.length) throw err;
    // the tone graph can fail on a silent source: re-run with the bleeps dropped
    opts.onProgress?.({ stage: "render", pct: 20, note: "Retrying without the bleep track…" });
    const plainArgs = args
      .slice(0, args.indexOf("-filter_complex") + 1)
      .concat([
        filter +
          (opts.loudAudio
            ? `;${segs.length > 1 ? "[acat]" : "[0:a]"}loudnorm=I=-14:TP=-1.5:LRA=11[aout]`
            : ""),
        "-map",
        "[vout]",
        "-map",
        opts.loudAudio ? "[aout]" : segs.length > 1 ? "[acat]" : "0:a?",
      ])
      .concat(args.slice(args.indexOf("-c:v")));
    await ff.exec(plainArgs);
  }
  const data = await ff.readFile("out.mp4");
  const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
  try {
    await ff.deleteFile(inName);
  } catch {}
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: "video/mp4" });
  opts.onProgress?.({ stage: "render", pct: 100 });
  void size;
  return { blob, mime: "video/mp4", ext: "mp4", ms: performance.now() - t0 };
}

/* ------------------------------------------------------------------ */
/* downloads                                                           */
/* ------------------------------------------------------------------ */

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ------------------------------------------------------------------ */
/* Premiere / Resolve FCPXML                                           */
/* ------------------------------------------------------------------ */

export function buildFCPXML(opts: {
  name: string;
  sourceName: string;
  fps?: number;
  width: number;
  height: number;
  duration: number;
  clips: { start: number; end: number; title: string }[];
}) {
  const fps = opts.fps || 30;
  const sec = (t: number) => `${Math.round(t * fps)}/${fps}s`;
  const items = opts.clips
    .map(
      (c) => `      <clipitem id="clipitem-${Math.round(c.start * 100)}">
        <name>${escapeXml(c.title)}</name>
        <duration>${sec(c.end - c.start)}</duration>
        <start>0</start>
        <end>${sec(c.end - c.start)}</end>
        <in>${sec(c.start)}</in>
        <out>${sec(c.end)}</out>
        <file id="file-1">
          <name>${escapeXml(opts.sourceName)}</name>
          <pathurl>file://localhost/${encodeURI(opts.sourceName)}</pathurl>
          <duration>${sec(opts.duration)}</duration>
          <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
          <media>
            <video><samplecharacteristics><width>${opts.width}</width><height>${opts.height}</height></samplecharacteristics></video>
          </media>
        </file>
      </clipitem>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="5">
  <sequence id="sequence-1">
    <name>${escapeXml(opts.name)}</name>
    <duration>${sec(opts.clips.reduce((a, c) => a + (c.end - c.start), 0))}</duration>
    <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
    <media>
      <video>
        <format><samplecharacteristics><width>${opts.width}</width><height>${opts.height}</height></samplecharacteristics></format>
        <track>
${items}
        </track>
      </video>
    </media>
  </sequence>
</xmeml>
`;
}

export function buildEDL(clips: { start: number; end: number; title: string }[], source: string) {
  const tc = (t: number) => {
    const f = Math.round(t * 30);
    const ff = f % 30;
    const s = Math.floor(f / 30) % 60;
    const m = Math.floor(f / 1800) % 60;
    const h = Math.floor(f / 108000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(
      ff,
    ).padStart(2, "0")}`;
  };
  let n = 1;
  const lines = [`TITLE: ${source}`, "FCM: NON-DROP FRAME", ""];
  let rec = 0;
  for (const c of clips) {
    lines.push(
      `${String(n).padStart(3, "0")}  AX       V     C        ${tc(c.start)} ${tc(c.end)} ${tc(rec)} ${tc(
        rec + (c.end - c.start),
      )}`,
      `* FROM CLIP NAME: ${c.title}`,
      "",
    );
    rec += c.end - c.start;
    n++;
  }
  return lines.join("\n");
}

function escapeXml(s: string) {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!));
}

export function buildPostCaption(clip: { title: string; text: string; speakers?: string[]; hook?: string }) {
  const tags = ["#shorts", "#reels", "#podcast", "#startup", "#founder", "#storytime"];
  const body = (clip.hook || clip.title).replace(/[.?!]+$/, "");
  return `${body}\n\n${clip.text.replace(/\s+/g, " ").slice(0, 180)}…\n\n${tags.join(" ")}`;
}
