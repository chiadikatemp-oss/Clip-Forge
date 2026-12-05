"use client";

import { useEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import type { Clip, TranscriptWord } from "@/lib/types";
import { fmtTime } from "@/lib/format";

const LABELS = ["Hook", "Setup", "Story", "Turn", "Payoff"];

export function Timeline({
  duration,
  clips,
  words,
  selectedId,
  onSelect,
  onRange,
  range,
  energy,
  currentTime = 0,
}: {
  duration: number;
  clips: Clip[];
  words: TranscriptWord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRange?: (r: [number, number]) => void;
  range: [number, number];
  energy?: number[];
  currentTime?: number;
}) {
  const [zoom, setZoom] = useState(1);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ x: number; from: number } | null>(null);
  const w = Math.max(60, Math.min(100, 100 * zoom));

  // simplified waveform from words density
  const bars = 220;
  const dens = new Array(bars).fill(0).map((_, i) => {
    const t0 = (i / bars) * duration;
    const t1 = ((i + 1) / bars) * duration;
    const inWords = words.filter((x) => x.start < t1 && x.end > t0).length;
    const base = Math.min(1, inWords / 3);
    return 0.15 + base * 0.75 + (energy ? Math.min(0.25, energy[Math.floor((i / bars) * energy.length)] || 0) : Math.sin(i * 1.7) * 0.08);
  });

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white/40">
          Timeline
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setZoom((z) => Math.max(1, z - 0.5))} className="btn btn-icon text-white/50 hover:bg-white/10">
            <ZoomOut size={13} />
          </button>
          <button onClick={() => setZoom((z) => Math.min(6, z + 0.5))} className="btn btn-icon text-white/50 hover:bg-white/10">
            <ZoomIn size={13} />
          </button>
          <button onClick={() => setZoom(1)} className="btn btn-icon text-white/50 hover:bg-white/10" title="Fit">
            <Maximize2 size={13} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden dark-scroll" ref={wrapRef}>
        <div style={{ width: `${w}%`, minWidth: "100%" }} className="relative flex h-full min-h-[104px] flex-col justify-end">
          {/* ruler */}
          <div className="relative h-4 border-b border-white/8">
            {Array.from({ length: Math.max(4, Math.round(duration / 15)) }).map((_, i, arr) => {
              const t = (i / arr.length) * duration;
              return (
                <span
                  key={i}
                  className="absolute top-0 font-mono text-[9px] text-white/30"
                  style={{ left: `${(t / duration) * 100}%` }}
                >
                  {fmtTime(t)}
                </span>
              );
            })}
          </div>

          {/* waveform */}
          <div className="relative flex h-9 items-center gap-px border-b border-white/8">
            {dens.map((v, i) => (
              <span
                key={i}
                className="flex-1 rounded-full bg-white/20"
                style={{ height: `${Math.max(6, v * 100)}%` }}
              />
            ))}
            {/* clip windows */}
            {clips.filter((c) => !c.skip).map((c) => (
              <button
                key={c.id}
                onClick={() => onSelect(c.id)}
                className={`absolute inset-y-0 rounded ring-1 transition ${
                  selectedId === c.id
                    ? "bg-[#c9f24d]/30 ring-[#c9f24d]"
                    : "bg-[#4b4ef0]/25 ring-[#4b4ef0]/50 hover:bg-[#4b4ef0]/35"
                }`}
                style={{ left: `${(c.start / duration) * 100}%`, width: `${((c.end - c.start) / duration) * 100}%` }}
                title={c.title}
              />
            ))}
            {/* analysis range handles */}
            {onRange && (
              <div
                className="absolute inset-y-0 cursor-grab border-x-2 border-white/50 bg-white/[0.03]"
                style={{ left: `${(range[0] / duration) * 100}%`, width: `${((range[1] - range[0]) / duration) * 100}%` }}
                onPointerDown={(e) => {
                  const rect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                  setDrag({ x: e.clientX, from: range[0] });
                  (e.target as HTMLElement).setPointerCapture(e.pointerId);
                  void rect;
                }}
                onPointerMove={(e) => {
                  if (!drag) return;
                  const rect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                  const dt = ((e.clientX - drag.x) / rect.width) * duration;
                  const span = range[1] - range[0];
                  const a = Math.max(0, Math.min(duration - span, drag.from + dt));
                  onRange([+a.toFixed(2), +(a + span).toFixed(2)]);
                }}
                onPointerUp={() => setDrag(null)}
              >
                <span className="absolute left-0.5 top-0.5 rounded bg-white/80 px-1 text-[8px] font-bold text-black">IN</span>
                <span className="absolute right-0.5 top-0.5 rounded bg-white/80 px-1 text-[8px] font-bold text-black">OUT</span>
              </div>
            )}
          </div>

          {duration > 0 && (
            <span
              className="pointer-events-none absolute -bottom-1 top-0 z-20 w-px bg-[#ff6a4d]"
              style={{ left: `${Math.min(100, Math.max(0, (currentTime / duration) * 100))}%` }}
            >
              <span className="absolute -left-1 -top-0.5 h-2 w-2 rounded-full bg-[#ff6a4d]" />
            </span>
          )}
          {/* clips lane */}
          <div className="relative mt-1 h-12">
            {clips
              .filter((c) => !c.skip)
              .sort((a, b) => a.start - b.start)
              .map((c, i) => (
                <button
                  key={c.id}
                  onClick={() => onSelect(c.id)}
                  className={`group absolute top-0 h-11 overflow-hidden rounded-lg border px-1.5 text-left transition ${
                    selectedId === c.id
                      ? "border-[#c9f24d] bg-[#c9f24d]/15"
                      : "border-white/12 bg-white/[0.05] hover:border-white/30"
                  }`}
                  style={{
                    left: `${(c.start / duration) * 100}%`,
                    width: `${Math.max(4, ((c.end - c.start) / duration) * 100)}%`,
                  }}
                >
                  <div className="mt-1 flex items-center gap-1">
                    <span className="rounded bg-[#c9f24d] px-1 text-[8px] font-bold text-[#10120a]">{c.score}</span>
                    <span className="truncate text-[9.5px] font-semibold text-white/85">{c.title}</span>
                  </div>
                  <div className="mt-0.5 flex gap-0.5 overflow-hidden">
                    {LABELS.slice(0, Math.min(5, Math.ceil((c.end - c.start) / 10))).map((l) => (
                      <span key={l} className="rounded-sm bg-white/10 px-1 py-px text-[7px] text-white/50">
                        {l}
                      </span>
                    ))}
                  </div>
                  <div className="absolute inset-x-0.5 bottom-0.5 flex gap-px opacity-40">
                    {Array.from({ length: Math.max(3, Math.round((c.end - c.start) / 3)) }).map((_, k) => (
                      <span key={k} className="h-1 flex-1 rounded-full bg-white/40" />
                    ))}
                  </div>
                </button>
              ))}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3 text-[9.5px] text-white/35">
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded bg-[#4b4ef0]" /> candidate</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded bg-[#c9f24d]" /> selected</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded border border-white/50" /> analysis range</span>
        <span className="ml-auto">{words.length} words · {clips.filter((c) => !c.skip).length} clips</span>
      </div>
    </div>
  );
}

export function useEnergySample() {
  const [_, set] = useState(0);
  useEffect(() => void set(1), []);
  return null;
}
