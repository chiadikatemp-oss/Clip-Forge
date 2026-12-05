"use client";

import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { DEMO } from "@/lib/demo";
import { PhoneClip } from "./PhoneClip";
import type { CaptionStyle } from "@/lib/types";

const STYLES: CaptionStyle[] = ["bold", "box", "karaoke", "glow", "pop"];

const CLIPS = [
  { start: 32.4, end: 45.2, score: 94, title: "We moved rendering to your laptop" },
  { start: 5.6, end: 19.6, score: 91, title: "Zero users to forty thousand" },
  { start: 72.0, end: 84.2, score: 88, title: "We deleted the database" },
  { start: 96.6, end: 110.6, score: 86, title: "Trust compounds faster than growth" },
  { start: 110.8, end: 121.6, score: 83, title: "Charge before you build" },
  { start: 0.4, end: 9.6, score: 79, title: "Zero dollars on ads" },
];

export function HeroDock() {
  const [playing, setPlaying] = useState(true);
  const [i, setI] = useState(0);
  const [style, setStyle] = useState<CaptionStyle>("bold");
  const [pct, setPct] = useState(24);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setI((v) => (v + 1) % CLIPS.length), 7000);
    return () => clearInterval(id);
  }, [playing]);

  useEffect(() => {
    const id = setInterval(() => setPct((p) => (p > 96 ? 12 : p + Math.random() * 6)), 900);
    return () => clearInterval(id);
  }, []);

  const active = CLIPS[i];

  return (
    <div className="relative overflow-hidden rounded-[26px] border border-white/10 bg-[#0b0c11] p-4 shadow-[0_60px_120px_-60px_rgba(0,0,0,0.9)]">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.07]" />
      <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-[#4b4ef0]/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-[#c9f24d]/15 blur-3xl" />

      <div className="relative flex items-center justify-between">
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#c9f24d] opacity-70" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#c9f24d]" />
          </span>
          <span className="text-[10.5px] font-semibold tracking-wide text-white/80">LOCAL · NOTHING UPLOADED</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setPlaying((p) => !p)}
            className="btn btn-icon border border-white/10 bg-white/[0.06] text-white hover:bg-white/[0.12]"
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button
            onClick={() => setI((v) => (v + 1) % CLIPS.length)}
            className="btn btn-icon border border-white/10 bg-white/[0.06] text-white hover:bg-white/[0.12]"
            aria-label="Next clip"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <div className="relative mt-3.5 flex items-center justify-center gap-2.5">
        <PhoneClip
          key={CLIPS[(i - 1 + CLIPS.length) % CLIPS.length].start}
          {...CLIPS[(i - 1 + CLIPS.length) % CLIPS.length]}
          style={style}
          height={208}
          playing={playing}
          chrome={false}
          className="opacity-45 blur-[0.6px] translate-y-2 scale-[0.94] hidden sm:block"
        />
        <PhoneClip
          key={active.start}
          start={active.start}
          end={active.end}
          style={style}
          height={286}
          playing={playing}
          chrome
          label={active.title}
        />
        <PhoneClip
          key={CLIPS[(i + 1) % CLIPS.length].start + 999}
          {...CLIPS[(i + 1) % CLIPS.length]}
          style={style}
          height={208}
          playing={playing}
          chrome={false}
          className="opacity-45 blur-[0.6px] translate-y-2 scale-[0.94] hidden sm:block"
        />
      </div>

      <div className="relative mt-3.5 flex items-center gap-2">
        <div className="flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
          <div className="flex items-center justify-between text-[10px] text-white/45">
            <span>Scanning 2:08 interview &amp; tracking speakers…</span>
            <span className="tabular-nums">{Math.round(pct)}%</span>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-[#c9f24d] to-[#a8d92e] transition-all duration-700" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="rounded-xl bg-[#c9f24d] px-3 py-2 text-center">
          <div className="font-display text-[17px] font-extrabold leading-none text-[#10120a]">{active.score}</div>
          <div className="text-[8.5px] font-bold tracking-wide text-[#3f5209]">SCORE</div>
        </div>
      </div>

      <div className="relative mt-2.5 flex items-center justify-between">
        <div className="flex items-center gap-1">
          {STYLES.map((s) => (
            <button
              key={s}
              onClick={() => setStyle(s)}
              className={`rounded-full px-2 py-[3px] text-[10px] font-semibold capitalize transition ${
                style === s ? "bg-white text-[#0e0f13]" : "text-white/45 hover:text-white/80"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <Link href="/examples" className="flex items-center gap-0.5 text-[10.5px] font-semibold text-white/60 hover:text-white">
          All 6 clips <ArrowUpRight size={11} />
        </Link>
      </div>

      <div className="relative mt-2.5 flex items-center gap-1.5 overflow-hidden">
        {CLIPS.map((c, k) => (
          <button
            key={c.start}
            onClick={() => setI(k)}
            className={`group relative h-1 flex-1 overflow-hidden rounded-full bg-white/12 transition ${
              k === i ? "" : "hover:bg-white/25"
            }`}
            aria-label={c.title}
          >
            {k === i && <span className="absolute inset-0 rounded-full bg-[#c9f24d]" />}
          </button>
        ))}
      </div>
      <div className="relative mt-2 truncate text-[11px] text-white/50">
        <span className="text-white/80">{active.title}</span> · {Math.round(active.end - active.start)}s · {DEMO.speakers.join(" & ")}
      </div>
    </div>
  );
}
