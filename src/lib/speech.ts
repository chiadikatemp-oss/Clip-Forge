"use client";

/**
 * Local speech recognition.
 *
 * Whisper tiny (quantised ONNX, ~39 MB) + onnxruntime-web run inside the page —
 * or inside the desktop app — with no network calls at all: the model ships in
 * /public/models and the wasm binaries in /public/ort. That is what turns an
 * upload into real words, so clip titles, post captions, captions and the
 * TikTok keyword scan all have text to work with.
 *
 * Everything degrades gracefully: if a browser cannot run the model, the caller
 * falls back to the energy-based transcript it used before.
 */

export type SpeechWord = { start: number; end: number; text: string };

export type SpeechResult = {
  words: SpeechWord[];
  text: string;
  language?: string;
  /** seconds */
  ms: number;
  chunks: number;
  /** false when whisper only heard music/noise (no captions should be burned) */
  speech: boolean;
};

export type SpeechProgress = (p: { pct: number; note: string }) => void;

type Asr = (audio: Float32Array, opts?: Record<string, unknown>) => Promise<any>;

let pipelinePromise: Promise<Asr> | null = null;
let failed: string | null = null;

const MODEL_PATH = "/models/";
const SAMPLE_RATE = 16000;
/** whisper's receptive field: 30 s windows, 2 s overlap so words are not cut */
const WINDOW = 30;
const OVERLAP = 2;

export function speechAvailable() {
  return typeof window !== "undefined" && typeof SharedArrayBuffer !== "undefined" && !failed;
}

export function speechStatus() {
  return failed ? { ok: false, error: failed } : { ok: true };
}

async function loadPipeline(onProgress?: SpeechProgress) {
  if (failed) throw new Error(failed);
  if (pipelinePromise) return pipelinePromise;
  pipelinePromise = (async () => {
    onProgress?.({ pct: 4, note: "Loading the speech model (39 MB, bundled — no download)…" });
    // dynamic: the editor imports this lazily so the marketing pages stay light
    const mod: any = await import("@huggingface/transformers");
    const { pipeline, env } = mod;
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = MODEL_PATH;
    env.useBrowserCache = true;
    if (env.backends?.onnx?.wasm) {
      // all wasm files are vendored under /ort so the app works offline
      env.backends.onnx.wasm.wasmPaths = "/ort/";
      env.backends.onnx.wasm.proxy = false;
      try {
        env.backends.onnx.wasm.numThreads = Math.min(4, Math.max(1, navigator.hardwareConcurrency || 2));
      } catch {}
    }
    onProgress?.({ pct: 7, note: "Starting the on-device engine…" });
    const asr = await pipeline("automatic-speech-recognition", "Xenova/whisper-tiny", {
      dtype: "q8",
      progress_callback: (p: any) => {
        if (p?.status === "progress" && p?.progress) {
          onProgress?.({
            pct: 4 + Math.round(p.progress * 0.06),
            note: `Loading model ${p.file || ""} ${Math.round(p.progress)}%`.trim(),
          });
        }
      },
    });
    return asr as Asr;
  })();
  try {
    return await pipelinePromise;
  } catch (e: any) {
    // do not keep retrying a broken engine, but allow a reload after a fix
    failed = e?.message || "The on-device speech model could not start";
    pipelinePromise = null;
    throw e;
  }
}

/** Mono 16 kHz PCM from an AudioBuffer, mixed down. */
export function toMono16k(buffer: AudioBuffer): Float32Array {
  const channels = Math.min(2, buffer.numberOfChannels);
  const src = new Float32Array(buffer.length);
  for (let c = 0; c < channels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) src[i] += d[i] / channels;
  }
  const srcRate = buffer.sampleRate;
  if (srcRate === SAMPLE_RATE) return src;
  const ratio = srcRate / SAMPLE_RATE;
  const out = new Float32Array(Math.floor(src.length / ratio));
  for (let i = 0; i < out.length; i++) {
    // linear interpolation is plenty for speech at 16 kHz
    const pos = i * ratio;
    const a = Math.floor(pos);
    const b = Math.min(src.length - 1, a + 1);
    const f = pos - a;
    out[i] = src[a] * (1 - f) + src[b] * f;
  }
  return out;
}

const clean = (s: string) =>
  s
    .replace(/\[.*?\]/g, " ")
    .replace(/\(.*?\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Transcribe 16 kHz mono PCM. Whisper is fed 30 s windows with a 2 s overlap;
 * each window returns chunk-level timestamps that are offset back to the file.
 */
export async function transcribePcm(
  pcm: Float32Array,
  opts: { onProgress?: SpeechProgress; language?: string; offset?: number } = {},
): Promise<SpeechResult> {
  const t0 = performance.now();
  const asr = await loadPipeline(opts.onProgress);
  const total = pcm.length / SAMPLE_RATE;
  const offset = opts.offset || 0;
  const windows: { start: number; data: Float32Array }[] = [];
  const step = WINDOW - OVERLAP;
  for (let s = 0; s < total; s += step) {
    const from = Math.floor(s * SAMPLE_RATE);
    const to = Math.min(pcm.length, Math.floor((s + WINDOW) * SAMPLE_RATE));
    if (to - from < SAMPLE_RATE * 0.5) break;
    windows.push({ start: s + offset, data: pcm.slice(from, to) });
    if (s + WINDOW >= total) break;
  }

  const words: SpeechWord[] = [];
  let text = "";
  let language = opts.language || "en";
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    opts.onProgress?.({
      pct: 10 + Math.round(((i + 0.15) / Math.max(1, windows.length)) * 80),
      note: `Transcribing locally — ${Math.floor(w.start)}s of ${Math.round(total)}s`,
    });
    try {
      const out: any = await asr(w.data, {
        language: opts.language && opts.language !== "auto" ? opts.language : undefined,
        task: "transcribe",
        chunk_length_s: WINDOW,
        stride_length_s: OVERLAP,
        return_timestamps: "word",
        // keep it deterministic: a transcript that changes between runs is worse than one with a typo
        do_sample: false,
      });
      const chunks: any[] = out?.chunks || [];
      if (out?.text) text += (text ? " " : "") + clean(out.text);
      if (Array.isArray(out?.chunks) && out.chunks[0]?.language) language = out.chunks[0].language;
      for (const c of chunks) {
        const stamp = c.timestamp || c.timestamps || [];
        const a = Array.isArray(stamp) ? stamp[0] : undefined;
        const b = Array.isArray(stamp) ? stamp[1] : undefined;
        const t = clean(String(c.text || ""));
        if (!t) continue;
        const start = typeof a === "number" ? w.start + a : w.start;
        const end = typeof b === "number" ? w.start + b : start + Math.max(0.24, t.length * 0.06);
        // a chunk can hold several words: spread them across the stamp
        const parts = t.split(/\s+/).filter(Boolean);
        const span = Math.max(0.05, end - start);
        const per = span / parts.length;
        parts.forEach((p, k) => {
          words.push({
            start: +(start + k * per).toFixed(2),
            end: +(start + (k + 1) * per - 0.01).toFixed(2),
            text: p,
          });
        });
      }
    } catch (e) {
      // one bad window should not lose the whole transcript
      continue;
    }
  }

  opts.onProgress?.({ pct: 94, note: "Cleaning up the transcript…" });
  words.sort((a, b) => a.start - b.start);
  // windows overlap: drop duplicated words that start before the previous end
  const dedup: SpeechWord[] = [];
  for (const w of words) {
    const last = dedup[dedup.length - 1];
    if (last && w.start < last.end - 0.25 && last.text.toLowerCase() === w.text.toLowerCase()) continue;
    if (last && w.start < last.start) continue;
    dedup.push(w);
  }
  // whisper emits sound markers like "(music)", "[BLANK_AUDIO]", "♪" — those are not words
  const realWords = dedup.filter(
    (w) => !/^[\[(*♪]/.test(w.text) && w.text.replace(/[^a-zA-Z0-9']/g, "").length > 0,
  );
  const speech = realWords.length >= 2;
  return {
    words: speech ? realWords : [],
    text: speech ? text.replace(/\s*[\[(*♪].*?[\])*♪]\s*/g, " ").trim() : "",
    language,
    ms: performance.now() - t0,
    chunks: windows.length,
    speech,
  };
}

/** Transcribe an AudioBuffer (any sample rate) directly. */
export function transcribeBuffer(buffer: AudioBuffer, opts: { onProgress?: SpeechProgress; language?: string } = {}) {
  return transcribePcm(toMono16k(buffer), opts);
}
