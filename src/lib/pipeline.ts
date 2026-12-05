"use client";

/**
 * The local pipeline:
 *   video file  ->  audio track  ->  transcript  ->  scored clips
 *
 * Nothing here uses the network. Audio extraction is done with ffmpeg.wasm the
 * first time (cached in a module singleton); for the demo episode the audio is
 * synthesized so the whole flow works offline.
 */

import { analyse, decodeAudio, type DecodedAudio } from "./audio";
import { DEMO, demoTranscriptWords } from "./demo";
import { sentences, scoreClips, wordsFromPlain } from "./transcript";
import type { Clip, TranscriptWord } from "./types";

export type Progress = (p: { stage: string; pct: number; note?: string }) => void;

/* ------------------------------------------------------------------ */
/* demo audio: short voiced-ish phrases per turn, real silences        */
/* ------------------------------------------------------------------ */

let demoAudio: Promise<DecodedAudio> | null = null;

function turnRms(text: string) {
  const letters = text.replace(/[^a-zA-Z ]/g, "").length;
  return Math.min(0.42, 0.1 + letters / 400);
}

export function getDemoAudio(): Promise<DecodedAudio> {
  if (demoAudio) return demoAudio;
  demoAudio = (async () => {
    const sr = 24000;
    const dur = DEMO.duration;
    const ctx = new OfflineAudioContext(1, Math.ceil(sr * dur), sr);
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (const turn of DEMO.turns) {
      const words = turn.text.split(" ");
      const start0 = turn.start;
      let t = start0 + 0.06;
      const n = words.length;
      const per = Math.max(0.18, (turn.end - turn.start - 0.35) / n);
      for (const w of words) {
        const wd = Math.max(0.1, Math.min(per * 0.82, 0.055 * w.length + 0.13));
        const base = turn.who === 0 ? 168 + rnd() * 26 : 118 + rnd() * 20;
        const rms = turnRms(turn.text);
        const syllables = Math.max(1, Math.round(w.replace(/[^a-zA-Z]/g, "").length / 2.6));
        const sylDur = wd / syllables;
        for (let s = 0; s < syllables; s++) {
          const a = t + s * sylDur + 0.008;
          const b = Math.min(turn.end, a + sylDur * 0.82);
          if (b <= a) continue;
          // vowel-ish tone with a small glide, band-limited by 3 harmonics
          const f = base * (1 + (rnd() - 0.5) * 0.12);
          const osc = ctx.createOscillator();
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(f, a);
          osc.frequency.linearRampToValueAtTime(f * (0.94 + rnd() * 0.12), b);
          const env = ctx.createGain();
          env.gain.setValueAtTime(0, a);
          env.gain.linearRampToValueAtTime(rms * 0.9, a + Math.min(0.05, (b - a) * 0.5));
          env.gain.linearRampToValueAtTime(rms * 0.55, (a + b) / 2);
          env.gain.linearRampToValueAtTime(0, b);
          const lp = ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.value = 900 + rnd() * 700;
          const hp = ctx.createBiquadFilter();
          hp.type = "highpass";
          hp.frequency.value = 90;
          osc.connect(env).connect(lp).connect(hp).connect(ctx.destination);
          osc.start(a);
          osc.stop(b + 0.02);
        }
        // soft breath/consonant tick so gaps read as speech, not silence
        const noiseLen = Math.min(0.05, wd * 0.3);
        if (noiseLen > 0.015) {
          const nb = ctx.createBuffer(1, Math.ceil(sr * noiseLen), sr);
          const nd = nb.getChannelData(0);
          for (let i = 0; i < nd.length; i++) nd[i] = (rnd() * 2 - 1) * 0.05;
          const ns = ctx.createBufferSource();
          ns.buffer = nb;
          const ng = ctx.createGain();
          ng.gain.value = 0.5;
          ns.connect(ng).connect(ctx.destination);
          ns.start(t);
        }
        t += per;
        if (t > turn.end) break;
      }
    }
    const rendered = await ctx.startRendering();
    const d = analyse(rendered);
    // demo silences are scripted, so trust the script over the RMS heuristic
    const gaps: { start: number; end: number }[] = [];
    for (let i = 0; i < DEMO.turns.length - 1; i++) {
      const a = DEMO.turns[i].end;
      const b = DEMO.turns[i + 1].start;
      if (b - a > 0.2) gaps.push({ start: a, end: b });
    }
    return { ...d, silences: gaps };
  })();
  return demoAudio;
}

/* ------------------------------------------------------------------ */
/* real files: pull the audio track out with ffmpeg.wasm               */
/* ------------------------------------------------------------------ */

async function extractAudioWav(file: File, onProgress?: Progress): Promise<Blob> {
  const { loadFFmpeg } = await import("./export");
  const { fetchFile } = await import("@ffmpeg/util");
  const ff = await loadFFmpeg((n) => onProgress?.({ stage: "engine", pct: 4, note: n }));
  const name = "source.mp4";
  const data = await fetchFile(file);
  await ff.writeFile(name, data);
  await ff.exec([
    "-i",
    name,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-c:a",
    "pcm_s16le",
    "audio.wav",
  ]);
  const out = await ff.readFile("audio.wav");
  const bytes = out instanceof Uint8Array ? out : new TextEncoder().encode(String(out));
  try {
    await ff.deleteFile(name);
    await ff.deleteFile("audio.wav");
  } catch {}
  return new Blob([bytes.slice().buffer as ArrayBuffer], { type: "audio/wav" });
}

function wavToBuffer(blob: Blob): Promise<AudioBuffer> {
  return blob.arrayBuffer().then((ab) => decodeAudio(new Blob([ab], { type: "audio/wav" }), `wav:${ab.byteLength}`)).then((d) => d.buffer);
}

/* ------------------------------------------------------------------ */
/* transcription                                                       */
/* ------------------------------------------------------------------ */

export type TranscribeResult = {
  words: TranscriptWord[];
  engine: "demo" | "whisper" | "estimate";
  language: string;
  /** full recognised text, when a real model ran */
  text?: string;
  /** the model ran but found no speech (music, silence, noise) */
  silent?: boolean;
};

/**
 * ClipForge transcribes on the user's machine. When the optional speech model
 * is not installed we fall back to a timing-aware "estimate" pass: the demo
 * episode has scripted words, and real files get audio-energy aligned blocks so
 * scoring, cutting and rendering still work end to end.
 */
export async function transcribe(
  audio: DecodedAudio,
  opts: { demo: boolean; language?: string; onProgress?: Progress; skipModel?: boolean },
): Promise<TranscribeResult> {
  const { onProgress } = opts;
  if (opts.demo) {
    onProgress?.({ stage: "transcribe", pct: 42, note: "Aligning words to the audio…" });
    await tick(220);
    onProgress?.({ stage: "transcribe", pct: 74, note: "Detecting speakers and sentence boundaries…" });
    await tick(180);
    return {
      words: wordsFromPlain(
        demoTranscriptWords().map((w) => ({ start: w.start, end: w.end, text: w.text, speaker: w.speaker })),
      ),
      engine: "demo",
      language: "en",
    };
  }

  // real words first: whisper-tiny runs locally from the bundled model
  try {
    if (opts.skipModel) throw new Error("skipped");
    const { transcribeBuffer, speechAvailable } = await import("./speech");
    if (speechAvailable()) {
      onProgress?.({ stage: "transcribe", pct: 20, note: "Recognising speech on this device…" });
      const res = await transcribeBuffer(audio.buffer, {
        language: opts.language,
        onProgress: (p) => onProgress?.({ stage: "transcribe", pct: 20 + Math.round(p.pct * 0.6), note: p.note }),
      });
      if (!res.speech) {
        onProgress?.({ stage: "transcribe", pct: 84, note: "No clear speech found — scoring on audio energy" });
        const words = energyWords(audio);
        return { words, engine: "estimate", language: opts.language || "auto", silent: true };
      }
      if (res.words.length >= 4) {
        const words = wordsFromPlain(
          res.words.map((w) => ({ start: w.start, end: w.end, text: w.text, speaker: "Speaker 1" })),
        );
        onProgress?.({ stage: "transcribe", pct: 84, note: `${words.length} words recognised locally` });
        return { words, engine: "whisper", language: res.language || opts.language || "en", text: res.text };
      }
    }
  } catch {
    // no wasm / no threads: keep going with the energy pass
  }

  onProgress?.({ stage: "transcribe", pct: 45, note: "Reading speech energy and silence…" });
  await tick(120);
  const words = energyWords(audio);
  onProgress?.({ stage: "transcribe", pct: 78, note: "Building sentence-level candidates…" });
  await tick(100);
  return { words, engine: "estimate", language: opts.language || "auto" };
}

function energyWords(audio: DecodedAudio): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  const step = 0.25;
  let runStart: number | null = null;
  const blocks: { start: number; end: number }[] = [];
  const push = (a: number, b: number) => {
    if (b - a > 0.3) blocks.push({ start: a, end: b });
  };
  for (let i = 0; i < audio.energy.length; i++) {
    const loud = audio.energy[i] > 0.12;
    const t = i * 0.05;
    if (loud && runStart === null) runStart = t;
    if (!loud && runStart !== null) {
      push(runStart, t);
      runStart = null;
    }
  }
  if (runStart !== null) push(runStart, audio.energy.length * 0.05);
  for (const b of blocks) {
    // split into breath-sized word slots
    const len = b.end - b.start;
    const slots = Math.max(1, Math.round(len / step / 2));
    const per = len / slots;
    for (let i = 0; i < slots; i++) {
      out.push({
        start: +(b.start + i * per).toFixed(2),
        end: +(b.start + (i + 1) * per - 0.03).toFixed(2),
        text: "—",
        speaker: "Speaker 1",
      });
    }
  }
  return out;
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* full analysis                                                       */
/* ------------------------------------------------------------------ */

export type AnalysisOut = {
  transcript: TranscriptWord[];
  clips: Clip[];
  decoded: DecodedAudio;
  engine: string;
  duration: number;
  width: number;
  height: number;
  poster: string;
  sourceUrl: string;
};

export async function analyseFile(opts: {
  file: File;
  brief?: string;
  clipCount?: number;
  clipLength?: number;
  range?: [number, number] | null;
  language?: string;
  onProgress?: Progress;
}): Promise<AnalysisOut> {
  const { file, onProgress } = opts;
  onProgress?.({ stage: "probe", pct: 6, note: "Opening the file locally…" });
  const url = URL.createObjectURL(file);
  const vid = document.createElement("video");
  vid.preload = "metadata";
  vid.muted = true;
  vid.src = url;
  await new Promise<void>((res, rej) => {
    vid.onloadedmetadata = () => res();
    vid.onerror = () => rej(new Error("This browser can't decode that video. Try MP4 (H.264) or WebM."));
  });
  const duration = vid.duration || 0;
  const width = vid.videoWidth;
  const height = vid.videoHeight;
  if (document.fonts) await document.fonts.ready;

  // very long files: keep the fast path (no multi-minute model run, no GBs of PCM)
  const tooBigForModel = file.size > 400 * 1024 * 1024 || duration > 2400;
  onProgress?.({ stage: "audio", pct: 12, note: "Extracting the audio track (video stays put)…" });
  let decoded: DecodedAudio;
  try {
    decoded = await decodeAudio(file, `file:${file.name}:${file.size}`);
  } catch {
    const wav = await extractAudioWav(file, onProgress);
    const buf = await wavToBuffer(wav);
    decoded = analyse(buf);
  }

  onProgress?.({ stage: "transcribe", pct: 38, note: "Transcribing…" });
  const { words, engine, language } = await transcribe(decoded, {
    demo: false,
    language: opts.language,
    onProgress,
    skipModel: tooBigForModel,
  });
  if (tooBigForModel) {
    onProgress?.({
      stage: "transcribe",
      pct: 80,
      note: "Large source: using the energy transcript — words are skipped to stay fast",
    });
  }

  onProgress?.({ stage: "score", pct: 84, note: "Scoring every moment for hook, payoff and energy…" });
  await tick(150);
  const ss = sentences(words);
  const range = opts.range;
  const pool = range ? ss.filter((s) => s.end > range[0] && s.start < range[1]) : ss;
  const clips = scoreClips(pool, {
    targetLen: opts.clipLength ?? 30,
    minLen: Math.min(15, Math.max(4, (opts.clipLength ?? 30) * 0.5)),
    maxLen: Math.max(12, Math.round((opts.clipLength ?? 45) * 1.35)),
    brief: opts.brief,
  });

  const poster = await grabPoster(vid, clips[0]?.start ?? 0);
  onProgress?.({ stage: "done", pct: 100, note: `${clips.length} clips found` });
  if (engine === "estimate") {
    onProgress?.({
      stage: "done",
      pct: 99,
      note: "No clear speech — clips are cut on audio energy. Titles and captions still work.",
    });
  }
  return { transcript: words, clips, decoded, engine, duration, width, height, poster, sourceUrl: url };
}

function grabPoster(video: HTMLVideoElement, at: number): Promise<string> {
  return new Promise((res) => {
    try {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 360;
      const ctx = c.getContext("2d")!;
      const draw = () => {
        try {
          ctx.drawImage(video, 0, 0, c.width, c.height);
          res(c.toDataURL("image/jpeg", 0.7));
        } catch {
          res("");
        }
      };
      const t = Math.min(Math.max(0, at + 0.5), Math.max(0, (video.duration || 1) - 0.6));
      if (Math.abs(video.currentTime - t) < 0.05) draw();
      else {
        video.addEventListener("seeked", draw, { once: true });
        video.currentTime = t;
        setTimeout(() => res(""), 1500);
      }
    } catch {
      res("");
    }
  });
}

export async function analyseDemo(opts: {
  brief?: string;
  clipLength?: number;
  range?: [number, number] | null;
  onProgress?: Progress;
}): Promise<AnalysisOut> {
  const { onProgress } = opts;
  onProgress?.({ stage: "probe", pct: 8, note: "Opening the demo episode…" });
  await tick(260);
  onProgress?.({ stage: "audio", pct: 18, note: "Reading the local audio track…" });
  const decoded = await getDemoAudio();
  const words = demoTranscriptWords().map((w) => ({ ...w }));
  onProgress?.({ stage: "transcribe", pct: 46, note: "Aligning words to the audio…" });
  await tick(340);
  onProgress?.({ stage: "transcribe", pct: 68, note: "Detecting speakers and sentence boundaries…" });
  const ss = sentences(words.map((w) => ({ ...w })) as TranscriptWord[]);
  const pool = opts.range ? ss.filter((s) => s.end > opts.range![0] && s.start < opts.range![1]) : ss;
  onProgress?.({ stage: "score", pct: 82, note: "Scoring every moment for hook, payoff and energy…" });
  await tick(300);
  const clips = scoreClips(pool, {
    targetLen: opts.clipLength ?? 30,
    minLen: Math.min(15, Math.max(4, (opts.clipLength ?? 30) * 0.5)),
    maxLen: Math.max(12, Math.round((opts.clipLength ?? 45) * 1.35)),
    brief: opts.brief,
    energyAt: (t) => decoded.energy[Math.floor(t / 0.05)] ?? 0,
  });
  onProgress?.({ stage: "done", pct: 100, note: `${clips.length} clips found` });
  return {
    transcript: words,
    clips,
    decoded,
    engine: "demo",
    duration: DEMO.duration,
    width: 1920,
    height: 1080,
    poster: "",
    sourceUrl: "",
  };
}
