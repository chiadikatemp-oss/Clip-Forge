"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { paintDemoFrame } from "@/lib/demo";
import { ChevronDown, Plus, Search, ShieldAlert, Sparkles, Wand2, X, Ghost } from "lucide-react";
import type { Clip, TranscriptWord } from "@/lib/types";
import { fmtTime } from "@/lib/format";

type Props = {
  clips: Clip[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  brief: string;
  onBrief: (b: string) => void;
  onReRank: () => void;
  words: TranscriptWord[];
  onAddManual: (start: number, end: number) => void;
  duration: number;
  scoring?: boolean;
  /** frame grabber for real footage; the demo paints its own thumbnails */
  thumbFor?: (clip: Clip) => string | null;
  demo?: boolean;
  /** clips TikTok removes — shown, but they cannot be selected or rendered */
  blocked?: Set<string>;
  blockedReason?: Record<string, string>;
};


function DemoThumb({ start, end }: { start: number; end: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = 60;
    c.height = 88;
    const ctx = c.getContext("2d")!;
    paintDemoFrame(ctx, c.width, c.height, (start + end) / 2, { labels: false });
  }, [start, end]);
  return <canvas ref={ref} className="h-full w-full object-cover" />;
}

const DEMO_SCORE_HINTS = 0;

function scoreTone(s: number) {
  if (s >= 88) return { bg: "#c9f24d", fg: "#10120a" };
  if (s >= 76) return { bg: "#dff0b0", fg: "#3c4d09" };
  return { bg: "#eceae2", fg: "#5c5e66" };
}

export function ClipList({
  clips,
  selectedId,
  onSelect,
  brief,
  onBrief,
  onReRank,
  words,
  onAddManual,
  duration,
  scoring,
  thumbFor,
  demo,
  blocked,
  blockedReason,
}: Props) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"score" | "time">("score");
  const [showSearch, setShowSearch] = useState(false);

  const results = useMemo(() => {
    if (!q.trim()) return [];
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out: { start: number; end: number; text: string }[] = [];
    const win = 26;
    words.forEach((w, i) => {
      const idx = words.findIndex((x, k) => k >= i - 1 && k <= i + 2 && x.text.toLowerCase().includes(terms[0]));
      if (idx >= 0 && terms.every((t) => words.slice(Math.max(0, i - 2), i + 4).map((x) => x.text.toLowerCase()).join(" ").includes(t))) {
        const last = words[Math.min(words.length - 1, i + 6)];
        out.push({ start: Math.max(0, w.start - 0.4), end: Math.min(duration, last.end + win * 0), text: words.slice(i, i + 8).map((x) => x.text).join(" ") });
      }
    });
    // dedupe by window
    const seen = new Set<number>();
    return out.filter((r) => {
      const k = Math.round(r.start);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 4);
  }, [q, words, duration]);

  const ordered = useMemo(() => {
    const list = clips.filter((c) => !c.skip);
    return sort === "score" ? [...list].sort((a, b) => b.score - a.score) : [...list].sort((a, b) => a.start - b.start);
  }, [clips, sort]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-white/8 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[13px] font-semibold text-white">Ranked clips</h2>
            <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/70">
              {clips.length}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setShowSearch((s) => !s)}
              className={`btn btn-icon text-white/60 hover:bg-white/10 ${showSearch ? "bg-white/10 text-white" : ""}`}
              title="Search transcript"
            >
              <Search size={14} />
            </button>
            <div className="relative">
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as any)}
                className="appearance-none rounded-lg border border-white/10 bg-white/5 py-1 pl-2 pr-6 text-[11px] text-white/70 outline-none"
              >
                <option value="score" className="bg-[#1a1c24]">Score</option>
                <option value="time" className="bg-[#1a1c24]">Timeline</option>
              </select>
              <ChevronDown size={11} className="pointer-events-none absolute right-1.5 top-1.5 text-white/40" />
            </div>
          </div>
        </div>

        {showSearch && (
          <div className="mt-2.5 anim-swap">
            <div className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5">
              <Search size={13} className="text-white/35" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search every word — “hiring”, “pricing”, “funny”"
                className="w-full bg-transparent text-[11.5px] text-white outline-none placeholder:text-white/30"
              />
              {q && (
                <button onClick={() => setQ("")} className="text-white/40 hover:text-white">
                  <X size={12} />
                </button>
              )}
            </div>
            {q && (
              <div className="mt-1.5 space-y-1">
                {results.length ? (
                  results.map((r) => (
                    <button
                      key={r.start}
                      onClick={() => {
                        onAddManual(r.start, Math.min(duration, r.start + 28));
                        setQ("");
                      }}
                      className="flex w-full items-center gap-2 rounded-lg border border-white/8 bg-white/[0.03] px-2 py-1.5 text-left hover:bg-white/[0.07]"
                    >
                      <Plus size={12} className="shrink-0 text-[#c9f24d]" />
                      <span className="truncate text-[11px] text-white/70">“{r.text}”</span>
                      <span className="ml-auto shrink-0 font-mono text-[10px] text-white/35">{fmtTime(r.start)}</span>
                    </button>
                  ))
                ) : (
                  <div className="flex items-center gap-1.5 px-1 py-2 text-[11px] text-white/40">
                    <Ghost size={12} /> No match in the transcript.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 focus-within:border-[#4b4ef0]/60">
          <Sparkles size={13} className="shrink-0 text-[#c9f24d]" />
          <input
            value={brief}
            onChange={(e) => onBrief(e.target.value)}
            placeholder="Tell the AI what matters…"
            className="w-full bg-transparent text-[11.5px] text-white outline-none placeholder:text-white/30"
          />
          {brief && (
            <button onClick={() => onBrief("")} className="text-white/40 hover:text-white">
              <X size={12} />
            </button>
          )}
        </div>
        <button onClick={onReRank} className="btn mt-1.5 w-full rounded-lg bg-white/8 py-1.5 text-[11.5px] font-semibold text-white hover:bg-white/14">
          <Wand2 size={12} /> Re-rank with brief
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2 dark-scroll">
        {scoring &&
          [...Array(4)].map((_, i) => (
            <div key={i} className="animate-pulse rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="h-2 w-1/3 rounded bg-white/10" />
              <div className="mt-2 h-2 w-5/6 rounded bg-white/10" />
              <div className="mt-1.5 h-2 w-2/3 rounded bg-white/10" />
            </div>
          ))}
        {ordered.map((c, i) => {
          void DEMO_SCORE_HINTS;
          const active = c.id === selectedId;
          const tone = scoreTone(c.score);
          const isBlocked = !!blocked?.has(c.id);
          return (
            <button
              key={c.id}
              onClick={() => onSelect(c.id)}
              title={isBlocked ? `Blocked: ${blockedReason?.[c.id] || "TikTok guideline violation"}` : undefined}
              className={`group relative w-full overflow-hidden rounded-xl border p-2.5 text-left transition ${
                isBlocked
                  ? "border-[#ff6a4d]/35 bg-[#ff6a4d]/8 hover:border-[#ff6a4d]/55"
                  : active
                    ? "border-[#c9f24d]/60 bg-[#c9f24d]/10"
                    : "border-white/8 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]"
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="relative h-11 w-[30px] shrink-0 overflow-hidden rounded-md bg-white/10">
                  {(() => {
                    const src = thumbFor?.(c) || null;
                    if (src) {
                      // eslint-disable-next-line @next/next/no-img-element
                      return <img src={src} alt="" className="h-full w-full object-cover" />;
                    }
                    if (demo) {
                      return <DemoThumb start={c.start} end={c.end} />;
                    }
                    return <span className="absolute inset-0 grid place-items-center text-white/25">▮</span>;
                  })()}
                  <span
                    title={`${c.score}/100 — ${c.reason}`}
                    className="absolute bottom-0.5 left-0.5 rounded px-1 text-[9px] font-bold tabular-nums"
                    style={{ background: tone.bg, color: tone.fg }}
                  >
                    {c.score}
                  </span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-semibold text-white">{c.title}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-white/40">
                    <span className="font-mono">{fmtTime(c.start)}–{fmtTime(c.end)}</span>
                    <span>·</span>
                    <span>{Math.round(c.end - c.start)}s</span>
                    <span>·</span>
                    <span className="truncate">{c.speakers.join(" & ")}</span>
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-white/8 px-1 py-0.5 text-[9px] font-semibold text-white/50">
                  #{i + 1}
                </span>
              </div>
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-white/55">“{c.text.slice(0, 130)}…”</p>
              {isBlocked ? (
                <div className="mt-1.5 flex items-center gap-1 text-[10px] font-medium text-[#ff8b74]">
                  <ShieldAlert size={9} /> Blocked · {blockedReason?.[c.id] || "guideline violation"}
                </div>
              ) : (
                <div className="mt-1.5 flex items-center gap-1 text-[10px] text-[#c9f24d]/80">
                  <Sparkles size={9} /> {c.reason}
                </div>
              )}
            </button>
          );
        })}
        {!clips.length && !scoring && (
          <div className="p-4 text-center text-[12px] text-white/40">
            No clips yet. Drop a video or try the demo episode.
          </div>
        )}
      </div>
    </div>
  );
}
