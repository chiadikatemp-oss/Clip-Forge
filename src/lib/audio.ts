/**
 * Tiny audio helpers: decode a media file once, keep it as an AudioBuffer,
 * measure loudness / silence, and level it for short-form.
 */

let ac: AudioContext | null = null;

export function audioCtx(): AudioContext {
  if (typeof window === "undefined") throw new Error("no window");
  if (!ac) {
    const Ctor: typeof AudioContext =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    ac = new Ctor({ sampleRate: 48000 });
  }
  if (ac.state === "suspended") ac.resume().catch(() => {});
  return ac;
}

export type DecodedAudio = {
  buffer: AudioBuffer;
  duration: number;
  /** RMS in 0.05s blocks, normalized 0..1 */
  energy: number[];
  /** quiet windows [start,end] expected to be dead air */
  silences: { start: number; end: number }[];
  peak: number;
  rms: number;
};

const cache = new Map<string, Promise<DecodedAudio>>();

export async function decodeAudio(file: File | Blob, key?: string): Promise<DecodedAudio> {
  const k = key || `${(file as File).name || "blob"}:${file.size}`;
  if (cache.has(k)) return cache.get(k)!;
  const job = (async () => {
    const ctx = audioCtx();
    const ab = await file.arrayBuffer();
    const buffer = await ctx.decodeAudioData(ab.slice(0));
    return analyse(buffer);
  })();
  cache.set(k, job);
  try {
    return await job;
  } catch (e) {
    cache.delete(k);
    throw e;
  }
}

export function analyse(buffer: AudioBuffer): DecodedAudio {
  const chs = Math.min(2, buffer.numberOfChannels);
  const data = new Float32Array(buffer.length);
  for (let c = 0; c < chs; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) data[i] += d[i] / chs;
  }
  const sr = buffer.sampleRate;
  const block = Math.floor(sr * 0.05);
  const energy: number[] = [];
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < data.length; i += block) {
    let s = 0;
    const end = Math.min(i + block, data.length);
    for (let j = i; j < end; j++) {
      const v = data[j];
      s += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(s / Math.max(1, end - i));
    sum += rms;
    energy.push(rms);
  }
  const rms = sum / Math.max(1, energy.length);
  const maxE = Math.max(...energy, 1e-6);
  const norm = energy.map((e) => e / maxE);

  // silence detection: blocks below 12% of the median loud level, min 0.32s
  const sorted = [...norm].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length * 0.6)] || 0.2;
  const thr = Math.max(0.035, median * 0.18);
  const silences: { start: number; end: number }[] = [];
  let runStart = -1;
  norm.forEach((v, i) => {
    const quiet = v < thr;
    if (quiet && runStart < 0) runStart = i;
    if (!quiet && runStart >= 0) {
      const a = runStart * 0.05;
      const b = i * 0.05;
      if (b - a >= 0.32) silences.push({ start: a, end: b });
      runStart = -1;
    }
  });
  if (runStart >= 0) {
    const a = runStart * 0.05;
    const b = norm.length * 0.05;
    if (b - a >= 0.32) silences.push({ start: a, end: b });
  }
  return { buffer, duration: buffer.duration, energy: norm, silences, peak, rms };
}

export function energyAt(d: DecodedAudio, t: number) {
  const i = Math.floor(t / 0.05);
  return d.energy[Math.max(0, Math.min(d.energy.length - 1, i))] ?? 0;
}

/**
 * Cut a time range out of a media file without decoding the whole thing: a
 * throwaway <video> seeks and a captureStream/MediaRecorder records the slice.
 * Used for long uploads so the analyser never holds an hour of PCM.
 */
export async function sliceAudio(file: File, start: number, end: number): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const el = document.createElement("video");
  el.src = url;
  el.muted = true;
  el.preload = "auto";
  try {
    await new Promise<void>((res, rej) => {
      el.onloadedmetadata = () => res();
      el.onerror = () => rej(new Error("undecodable"));
    });
    await new Promise<void>((res) => {
      const done = () => {
        el.removeEventListener("seeked", done);
        res();
      };
      el.addEventListener("seeked", done);
      el.currentTime = Math.max(0, start);
      setTimeout(done, 1200);
    });
    const stream = (el as any).captureStream?.() as MediaStream | undefined;
    if (!stream) throw new Error("no captureStream");
    const audioOnly = new MediaStream(stream.getAudioTracks());
    const rec = new MediaRecorder(audioOnly, { mimeType: MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "" });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise<void>((res) => (rec.onstop = () => res()));
    rec.start(200);
    await el.play().catch(() => {});
    await new Promise((r) => setTimeout(r, Math.min(20000, Math.max(500, (end - start) * 1000))));
    rec.stop();
    el.pause();
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
    return new Blob(chunks, { type: "audio/webm" });
  } finally {
    el.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}
