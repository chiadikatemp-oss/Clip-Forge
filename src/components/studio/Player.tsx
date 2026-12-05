"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Volume2, VolumeX, Maximize2, Sparkles, Scan } from "lucide-react";
import type { Clip, TranscriptWord } from "@/lib/types";
import { OUT_SIZE, drawStage, DEFAULT_LAYOUT, type StageLayout } from "@/lib/stage";
import { paintDemoFrame } from "@/lib/demo";
import { fmtTime, clamp } from "@/lib/format";
import { buildTimeline, toSource, toOutput, type Timeline } from "@/lib/timeline";

type Props = {
  clip: Clip;
  layout: StageLayout;
  video: HTMLVideoElement | null;
  demo: boolean;
  decoded?: AudioBuffer | null;
  onTime?: (t: number) => void;
  onSeekWord?: (t: number) => void;
  seekSignal?: { t: number; n: number } | null;
  /** external playback (used while exporting real footage) */
  playing?: boolean;
  words: TranscriptWord[];
  brief?: string;
  /** output-time ranges where the audio is bleeped (TikTok checker) */
  bleeps?: { outStart: number; outEnd: number }[];
  /** flash the "explicit language removed" card during a bleep */
  bleepCard?: boolean;
  /** do not start playback or audio (blocked by the TikTok check) */
  locked?: boolean;
};

export function Player({
  clip,
  layout,
  video,
  demo,
  decoded,
  onTime,
  onSeekWord,
  words,
  brief,
  seekSignal,
  playing: externalPlaying,
  bleeps = [],
  bleepCard = true,
  locked = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const acRef = useRef<AudioContext | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef(0);
  const lastRef = useRef(0);
  const [playing, setPlayingInternal] = useState(false);
  const setPlaying = (v: boolean) => setPlayingInternal(v);
  const [t, setT] = useState(0);
  const [muted, setMuted] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);

  const size = OUT_SIZE[layout.aspect];
  const tl: Timeline = useMemo(
    () => buildTimeline(clip, { fillerCut: layout.fillerCut, hookTeaser: layout.hookTeaser }),
    [clip, layout.fillerCut, layout.hookTeaser],
  );
  const dur = Math.max(0.3, tl.duration);
  const isPlain = tl.plain;

  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const srcAt = useCallback(
    (outTime: number) => (isPlain ? clip.start + outTime : toSource(tl, outTime)),
    [isPlain, tl, clip.start],
  );

  const bufRef = useRef<HTMLCanvasElement | null>(null);
  const paint = useCallback(
    (time: number) => {
      // `time` is OUTPUT time (0..duration of the exported clip)
      const src = srcAt(time);
      const c = canvasRef.current;
      if (!c) return;
      const ctx = c.getContext("2d")!;
      if (demo) {
        if (!bufRef.current) {
          const b = document.createElement("canvas");
          b.width = 854;
          b.height = 480;
          bufRef.current = b;
        }
        const buf = bufRef.current;
        const bctx = buf.getContext("2d")!;
        paintDemoFrame(bctx, buf.width, buf.height, src, { labels: false });
        drawStage(ctx, buf, time, clip, layout, c.width / size.w, src);
      } else if (video) {
        drawStage(ctx, video, time, clip, layout, c.width / size.w, src);
      } else {
        drawStage(ctx, null, time, clip, layout, c.width / size.w, src);
      }
    },
    [clip, layout, video, demo, size.w, srcAt],
  );

  // size the canvas to its CSS box (DPR aware) and repaint on resize
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const parent = c.parentElement!;
    const ro = new ResizeObserver(() => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const box = parent.getBoundingClientRect();
      const ratio = size.w / size.h;
      const w = Math.min(box.width, box.height * ratio);
      c.style.width = `${w}px`;
      c.style.height = `${w / ratio}px`;
      c.width = Math.round(w * dpr);
      c.height = Math.round((w / ratio) * dpr);
      paint(tRef.current);
    });
    ro.observe(parent);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, paint]);

  useEffect(() => {
    paint(t);
  }, [t, paint]);

  useEffect(() => {
    setPlaying(false);
    setT(0);
    tRef.current = 0;
    stopAudio();
    try {
      video?.pause();
      if (video) video.currentTime = clip.start;
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id, clip.start, clip.end]);

  useEffect(
    () => () => {
      stopAudio();
      video?.pause();
    },
    [],
  );

  function stopAudio() {
    try {
      srcRef.current?.stop();
    } catch {}
    srcRef.current = null;
    if (video) video.muted = true;
  }

  /** schedule the decoded audio for every segment from `at` (output seconds) */
  function startAudio(at: number) {
    if (muted || locked) return;
    if (!decoded && video) {
      // no decoded PCM (very large file): use the element's own audio track
      video.muted = false;
      return;
    }
    const segments = tl.segments.filter((s) => s.outEnd > at + 0.01);
    if (decoded) {
      try {
        const ac = acRef.current || new AudioContext();
        acRef.current = ac;
        if (ac.state === "suspended") ac.resume();
        const now = ac.currentTime + 0.06;
        segments.forEach((s) => {
          const g = ac.createGain();
          g.gain.value = 1.15;
          g.connect(ac.destination);
          const node = ac.createBufferSource();
          node.buffer = decoded;
          const offsetInSeg = Math.max(0, at - s.outStart);
          const srcStart = s.srcStart + offsetInSeg;
          const dur = s.srcEnd - srcStart;
          if (dur <= 0.02) return;
          // flagged words: duck this span and drop a tone on top of it
          const spans = bleeps
            .map((b) => ({
              a: Math.max(0, b.outStart - s.outStart),
              b: Math.min(s.outEnd - s.outStart, b.outEnd - s.outStart),
            }))
            .filter((b) => b.b - b.a > 0.02);
          if (spans.length) {
            const duck = ac.createGain();
            duck.gain.value = 1;
            for (const sp of spans) {
              duck.gain.setValueAtTime(0.02, now + (s.outStart - at) + sp.a);
              duck.gain.setValueAtTime(0.02, now + (s.outStart - at) + sp.b);
              duck.gain.setValueAtTime(1, now + (s.outStart - at) + sp.b + 0.01);
            }
            node.connect(duck).connect(g);
          } else {
            node.connect(g);
          }
          try {
            node.start(now + (s.outStart - at), srcStart, dur);
            srcRef.current = node;
          } catch {}
          for (const sp of spans) {
            const osc = ac.createOscillator();
            const og = ac.createGain();
            osc.type = "square";
            osc.frequency.value = 1000;
            og.gain.value = 0.1;
            osc.connect(og).connect(ac.destination);
            try {
              osc.start(now + (s.outStart - at) + sp.a);
              osc.stop(now + (s.outStart - at) + sp.b + 0.01);
            } catch {}
          }
        });
        return;
      } catch {}
    }
  }

  const loop = useCallback(
    (now: number) => {
      const dt = (now - lastRef.current) / 1000;
      lastRef.current = now;
      let nt = tRef.current + dt;
      // for real footage the muted <video> element is the clock and the
      // decoded audio buffer is scheduled against the same timeline
      if (!demo && video && !video.paused && video.readyState >= 2) {
        const seg = tl.segments.find((s) => now && true && nt >= s.outStart && nt < s.outEnd) || tl.segments[0];
        void seg;
        if (!isPlain) {
          const cur = tl.segments.find((sg) => nt >= sg.outStart && nt < sg.outEnd);
          if (cur && Math.abs(video.currentTime - (cur.srcStart + (nt - cur.outStart))) > 0.3) {
            video.currentTime = cur.srcStart + (nt - cur.outStart);
          }
        } else {
          nt = Math.max(nt, video.currentTime - clip.start);
        }
      }
      if (nt >= dur) {
        nt = dur;
        setPlaying(false);
        stopAudio();
        if (video) video.pause();
      }
      tRef.current = nt;
      setT(nt);
      onTime?.(nt);
      paint(nt);
      if (nt < dur) rafRef.current = requestAnimationFrame(loop);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dur, paint, onTime, demo, video, tl, isPlain, clip.start],
  );

  useEffect(() => {
    if (!externalPlaying) return;
    setPlayingInternal(true);
    lastRef.current = performance.now();
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(loop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalPlaying]);

  const toggle = () => {
    if (locked) return;
    if (playing) {
      setPlaying(false);
      cancelAnimationFrame(rafRef.current);
      stopAudio();
      video?.pause();
    } else {
      const at = t >= dur - 0.05 ? 0 : t;
      setT(at);
      tRef.current = at;
      setPlaying(true);
      lastRef.current = performance.now();
      startAudio(at);
      if (video) {
        try {
          video.muted = !!decoded;
          video.currentTime = srcAt(at);
          video.play().catch(() => {});
        } catch {}
      }
      rafRef.current = requestAnimationFrame(loop);
    }
  };

  const seek = (outTime: number) => {
    const nt = clamp(outTime, 0, dur);
    setT(nt);
    tRef.current = nt;
    onTime?.(nt);
    const s = srcAt(nt);
    if (video && Math.abs(video.currentTime - s) > 0.04) {
      try {
        video.currentTime = s;
      } catch {}
    }
    paint(nt);
    if (playing) {
      stopAudio();
      startAudio(nt);
      lastRef.current = performance.now();
    }
  };

  useEffect(() => {
    if (!seekSignal) return;
    const o = toOutput(tl, seekSignal.t);
    seek(o == null ? clamp(seekSignal.t - clip.start, 0, dur) : o);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seekSignal?.n]);

  const scrubbing = useRef(false);
  const progress = dur > 0 ? t / dur : 0;

  const activeWords = useMemo(
    () => words.filter((w) => w.start >= clip.start - 0.1 && w.end <= clip.end + 0.1),
    [words, clip.start, clip.end],
  );

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-2xl bg-[#08090d] p-3">
        <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.05]" />
        <div className="relative flex h-full items-center justify-center">
          <canvas ref={canvasRef} className="max-h-full rounded-xl shadow-[0_24px_60px_-20px_rgba(0,0,0,.8)]" />
          <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-white/10" />
        </div>

        <div className="absolute left-4 top-4 flex flex-wrap items-center gap-1.5">
          <Badge>{layout.aspect}</Badge>
          <Badge>{layout.reframe === "auto" ? "active speaker" : layout.reframe}</Badge>
          <Badge>1080p</Badge>
          <Badge tone="lime">
            <Sparkles size={9} /> score {clip.score}
          </Badge>
        </div>

        {bleepCard && bleeps.some((b) => t >= b.outStart - 0.02 && t <= b.outEnd + 0.02) && (
          <div className="pointer-events-none absolute bottom-16 left-1/2 z-10 -translate-x-1/2 rounded-md bg-black/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#ffd166]">
            explicit language removed
          </div>
        )}

        <div className="absolute right-4 top-4 flex items-center gap-1.5">
          <button
            onClick={() => setShowTranscript((s) => !s)}
            className={`btn btn-icon border border-white/10 text-white/80 hover:bg-white/10 ${showTranscript ? "bg-white/15" : "bg-black/40"}`}
            title="Transcript"
          >
            <Scan size={14} />
          </button>
          <button
            className="btn btn-icon border border-white/10 bg-black/40 text-white/80 hover:bg-white/10"
            onClick={() => {
              const p = document.querySelector("[data-player-box]") as HTMLElement;
              p?.requestFullscreen?.();
            }}
            title="Fullscreen"
          >
            <Maximize2 size={14} />
          </button>
        </div>

        {showTranscript && (
          <div className="absolute inset-x-3 bottom-14 max-h-[38%] overflow-y-auto rounded-xl border border-white/10 bg-[#0b0c11]/95 p-3 text-[12px] leading-relaxed text-white/70 backdrop-blur dark-scroll">
            {activeWords.map((w, i) => (
              <button
                key={i}
                onClick={() => {
                  seek(toOutput(tl, w.start) ?? 0);
                  onSeekWord?.(w.start);
                }}
                className={`mr-1 rounded px-1 py-0.5 transition hover:bg-white/10 ${
                  t >= w.start && t <= w.end ? "bg-[#c9f24d] text-[#10120a]" : t > w.end ? "text-white/85" : ""
                }`}
              >
                {w.text}
              </button>
            ))}
            {!activeWords.length && <div>No words in this range.</div>}
          </div>
        )}
      </div>

      {/* transport */}
      <div className="rounded-2xl border border-white/10 bg-[#11131a] p-3">
        <div
          className="group relative h-8 cursor-pointer select-none"
          onPointerDown={(e) => {
            scrubbing.current = true;
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            seek(clamp((e.clientX - r.left) / r.width, 0, 1) * dur);
          }}
          onPointerMove={(e) => {
            if (!scrubbing.current) return;
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            seek(clamp((e.clientX - r.left) / r.width, 0, 1) * dur);
          }}
          onPointerUp={() => (scrubbing.current = false)}
        >
          <div className="absolute inset-x-0 top-3.5 h-1.5 rounded-full bg-white/10" />
          <div
            className="absolute left-0 top-3.5 h-1.5 rounded-full bg-[#c9f24d]"
            style={{ width: `${clamp(progress, 0, 1) * 100}%` }}
          />
          {/* word ticks */}
          {activeWords.map((w, i) => (
            <span
              key={i}
              className="absolute top-5 h-1 w-px bg-white/25"
              style={{ left: `${clamp(((toOutput(tl, w.start) ?? 0) / dur) * 100, 0, 100)}%` }}
            />
          ))}
          <div
            className="absolute top-1.5 h-5 w-2 -translate-x-1/2 rounded-sm bg-white shadow"
            style={{ left: `${clamp(progress, 0, 1) * 100}%` }}
          />
        </div>
        <div className="mt-1 flex items-center gap-2">
          <button data-play onClick={toggle} className="btn h-8 w-8 rounded-full bg-[#c9f24d] p-0 text-[#10120a]" aria-label="Play">
            {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          </button>
          <button onClick={() => seek(0)} className="btn btn-icon text-white/60 hover:bg-white/10" title="Back to start">
            <RotateCcw size={13} />
          </button>
          <button onClick={() => setMuted((m) => !m)} className="btn btn-icon text-white/60 hover:bg-white/10" title="Mute">
            {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>
          <span className="ml-1 font-mono text-[11.5px] tabular-nums text-white/70">
            {fmtTime(t, { ms: true })} <span className="text-white/30">/</span> {fmtTime(dur, { ms: true })}
          </span>
          <span className="ml-auto rounded-full border border-white/10 px-2 py-0.5 text-[10.5px] text-white/50">
            {fmtTime(dur)} clip · {activeWords.length} words
          </span>
        </div>
        {brief ? (
          <div className="mt-2 rounded-lg border border-[#4b4ef0]/30 bg-[#4b4ef0]/10 px-2.5 py-1.5 text-[11px] text-[#b9baff]">
            Brief honoured: {brief}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Badge({ children, tone }: { children: React.ReactNode; tone?: "lime" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[6.5px] font-semibold uppercase tracking-wide backdrop-blur ${
        tone === "lime" ? "bg-[#c9f24d] text-[#10120a]" : "bg-black/45 text-white/80"
      }`}
      style={{ fontSize: 9 }}
    >
      {children}
    </span>
  );
}

export { DEFAULT_LAYOUT };
