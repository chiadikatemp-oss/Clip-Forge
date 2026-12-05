"use client";

import { useEffect, useRef, useState } from "react";
import {
  Captions,
  Crop,
  Gauge,
  Image as ImageIcon,
  Scissors,
  Sparkles,
  Timer,
  Trash2,
  Upload,
  Check,
  Palette,
  Wand2,
} from "lucide-react";
import type { Aspect, CaptionStyle, Clip, ReframeMode } from "@/lib/types";
import { ASPECTS, CAPTION_STYLES, REFRAME_MODES } from "@/lib/types";
import type { StudioSettings } from "@/lib/store";
import { fmtTime, clamp } from "@/lib/format";

type Tab = "clip" | "captions" | "reframe" | "pacing" | "brand";

const TABS: { id: Tab; icon: any; label: string }[] = [
  { id: "clip", icon: Sparkles, label: "Clip" },
  { id: "captions", icon: Captions, label: "Captions" },
  { id: "reframe", icon: Crop, label: "Reframe" },
  { id: "pacing", icon: Timer, label: "Pacing" },
  { id: "brand", icon: Palette, label: "Brand" },
];

const SWATCHES = ["#c9f24d", "#ff6a4d", "#4b4ef0", "#3ee6c4", "#ff8ad8", "#ffffff", "#ffd166", "#0e0f13"];

export function Inspector({
  clip,
  settings,
  setSettings,
  updateClip,
  onDelete,
  wordsCount,
  onSeek,
}: {
  clip: Clip;
  settings: StudioSettings;
  setSettings: (p: Partial<StudioSettings>) => void;
  updateClip: (id: string, p: Partial<Clip>) => void;
  onDelete: () => void;
  wordsCount: number;
  onSeek: (t: number) => void;
}) {
  const [tab, setTab] = useState<Tab>("clip");
  const [title, setTitle] = useState(clip.title);
  const logoInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => setTitle(clip.title), [clip.id, clip.title]);

  const len = clip.end - clip.start;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-white/8 px-2 py-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex flex-1 flex-col items-center gap-1 rounded-lg py-1.5 text-[9.5px] font-semibold transition ${
              tab === t.id ? "bg-white/10 text-white" : "text-white/40 hover:text-white/70"
            }`}
          >
            <t.icon size={14} />
            {t.label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3 dark-scroll">
        {tab === "clip" && (
          <div className="space-y-3.5">
            <div>
              <Label>Post title</Label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => title.trim() && updateClip(clip.id, { title: title.trim() })}
                className="w-full rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-2 text-[12px] text-white outline-none focus:border-[#c9f24d]/50"
              />
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center justify-between">
                <Label className="mb-0">Hook strength</Label>
                <span className="font-mono text-[11px] text-[#c9f24d]">{clip.score}/100</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-[#a8d92e] to-[#c9f24d]" style={{ width: `${clip.score}%` }} />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-white/55">{clip.reason}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {["hook", "payoff", "self-contained", "energy"].map((t, i) => (
                  <span
                    key={t}
                    className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-semibold ${
                      i < 3 ? "bg-[#c9f24d]/15 text-[#c9f24d]" : "bg-white/8 text-white/45"
                    }`}
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <Label>Cut range — snapped to words</Label>
              <div className="grid grid-cols-2 gap-2">
                <Num
                  label="In"
                  value={clip.start}
                  step={0.05}
                  onChange={(v) => updateClip(clip.id, { start: clamp(v, 0, clip.end - 3) })}
                />
                <Num
                  label="Out"
                  value={clip.end}
                  step={0.05}
                  onChange={(v) => updateClip(clip.id, { end: Math.max(clip.start + 3, v) })}
                />
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                {[20, 30, 45, 60].map((d) => (
                  <button
                    key={d}
                    onClick={() => updateClip(clip.id, { end: clip.start + d })}
                    className={`rounded-md px-2 py-1 text-[10px] font-semibold ${
                      Math.abs(len - d) < 1 ? "bg-[#c9f24d] text-[#10120a]" : "bg-white/8 text-white/60 hover:bg-white/14"
                    }`}
                  >
                    {d}s
                  </button>
                ))}
                <span className="ml-auto font-mono text-[10.5px] text-white/40">{fmtTime(len)} · {wordsCount}w</span>
              </div>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <Label>Jump to word ({wordsCount} words)</Label>
              <div className="flex flex-wrap gap-1">
                {clip.words.slice(0, 26).map((w, i) => (
                  <button
                    key={i}
                    onClick={() => onSeek(w.start)}
                    className="rounded px-1 py-0.5 text-[10px] text-white/55 hover:bg-white/10 hover:text-white"
                  >
                    {w.text}
                  </button>
                ))}
                {clip.words.length > 26 && <span className="px-1 text-[10px] text-white/30">…</span>}
              </div>
            </div>
            <div className="flex gap-1.5">
              <button
                onClick={() => updateClip(clip.id, { start: 0, end: 0, skip: true })}
                className="btn flex-1 rounded-lg border border-white/10 bg-white/[0.04] py-1.5 text-[11px] text-white/60 hover:bg-white/10"
              >
                <Trash2 size={12} /> Ignore
              </button>
              <button
                className="btn flex-1 rounded-lg border border-white/10 bg-white/[0.04] py-1.5 text-[11px] text-white/60 hover:bg-white/10"
                onClick={() => {
                  navigator.clipboard?.writeText(clip.text).catch(() => {});
                }}
              >
                Copy transcript
              </button>
            </div>
            <button onClick={onDelete} className="text-[10.5px] text-white/25 hover:text-[#ff6a4d]">
              Delete clip from project
            </button>
          </div>
        )}

        {tab === "captions" && (
          <div className="space-y-3.5">
            <div>
              <Label>Style</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {CAPTION_STYLES.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setSettings({ captionStyle: s.id })}
                    className={`relative overflow-hidden rounded-lg border p-2 text-left transition ${
                      settings.captionStyle === s.id
                        ? "border-[#c9f24d] bg-[#c9f24d]/10"
                        : "border-white/10 bg-white/[0.03] hover:border-white/25"
                    }`}
                  >
                    <span
                      className="block truncate leading-tight"
                      style={{ ...s.stage, fontSize: 13, textShadow: s.id === "clean" ? "none" : s.stage.textShadow }}
                    >
                      {s.name}
                    </span>
                    <span className="mt-1 block text-[9px] text-white/35">{s.blurb}</span>
                    {settings.captionStyle === s.id && (
                      <Check size={11} className="absolute right-1.5 top-1.5 text-[#c9f24d]" />
                    )}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label>Brand colour</Label>
              <div className="flex flex-wrap gap-1.5">
                {SWATCHES.map((c) => (
                  <button
                    key={c}
                    onClick={() => setSettings({ brandColor: c })}
                    className={`h-6 w-6 rounded-full border-2 transition ${
                      settings.brandColor === c ? "border-white scale-110" : "border-transparent hover:scale-105"
                    }`}
                    style={{ background: c }}
                    aria-label={c}
                  />
                ))}
                <label className="relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-dashed border-white/30 text-[10px] text-white/50">
                  +
                  <input
                    type="color"
                    value={settings.brandColor}
                    onChange={(e) => setSettings({ brandColor: e.target.value })}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </label>
              </div>
            </div>
            <Toggle
              label="Safe-zone guides"
              hint="Show where TikTok & Reels chrome sits"
              checked={settings.safeZones}
              onChange={(v) => setSettings({ safeZones: v })}
            />
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <Label>Export engine</Label>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { id: "fast", t: "Instant MP4", d: "Records this canvas" },
                  { id: "precise", t: "Frame-accurate", d: "ffmpeg · libass · 31 MB" },
                ].map((e) => (
                  <button
                    key={e.id}
                    onClick={() => setSettings({ engine: e.id as "fast" | "precise" })}
                    className={`rounded-lg border px-2 py-1.5 text-left transition ${
                      settings.engine === e.id
                        ? "border-[#c9f24d]/60 bg-[#c9f24d]/10"
                        : "border-white/10 bg-white/[0.03] hover:border-white/25"
                    }`}
                  >
                    <div className="text-[11px] font-semibold text-white">{e.t}</div>
                    <div className="text-[9px] text-white/40">{e.d}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <Label className="mb-1">Burned into the MP4</Label>
              <p className="text-[11px] leading-relaxed text-white/50">
                Captions are rendered with libass from the shipped fonts, so exported files match the preview word for
                word. An .srt file is always included.
              </p>
            </div>
          </div>
        )}

        {tab === "reframe" && (
          <div className="space-y-3.5">
            <div>
              <Label>Aspect ratio</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {ASPECTS.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => setSettings({ aspect: a.id as Aspect })}
                    className={`rounded-lg border py-2 text-center transition ${
                      settings.aspect === a.id
                        ? "border-[#c9f24d] bg-[#c9f24d]/10 text-white"
                        : "border-white/10 bg-white/[0.03] text-white/50 hover:border-white/25"
                    }`}
                  >
                    <div className="mx-auto mb-1 rounded-sm border border-current opacity-60" style={{ width: a.w > a.h ? 20 : a.w === a.h ? 14 : 9, height: a.w > a.h ? 11 : a.w === a.h ? 14 : 16 }} />
                    <div className="text-[11px] font-bold">{a.name}</div>
                    <div className="text-[8.5px] opacity-60">{a.note.split(" · ")[0]}</div>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <Label>Framing</Label>
              <div className="space-y-1.5">
                {REFRAME_MODES.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setSettings({ reframe: m.id as ReframeMode })}
                    className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                      settings.reframe === m.id
                        ? "border-[#c9f24d]/60 bg-[#c9f24d]/10"
                        : "border-white/10 bg-white/[0.03] hover:border-white/25"
                    }`}
                  >
                    <Crop size={13} className={settings.reframe === m.id ? "text-[#c9f24d]" : "text-white/40"} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11.5px] font-semibold text-white">{m.name}</div>
                      <div className="text-[9.5px] text-white/40">{m.blurb}</div>
                    </div>
                    {settings.reframe === m.id && <Check size={12} className="text-[#c9f24d]" />}
                  </button>
                ))}
              </div>
            </div>
            <Toggle
              label="Smart punch-in zoom"
              hint="Subtle zoom pulses on stressed words"
              checked={settings.punchIn}
              onChange={(v) => setSettings({ punchIn: v })}
            />
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center gap-1.5">
                <Gauge size={12} className="text-[#c9f24d]" />
                <span className="text-[11px] font-semibold text-white">Speaker tracking</span>
              </div>
              <p className="mt-1 text-[10.5px] leading-relaxed text-white/50">
                Faces are detected per frame locally. Two people in a wide shot stack top-and-bottom automatically in
                9:16. Drag the preview to nudge the crop.
              </p>
            </div>
          </div>
        )}

        {tab === "pacing" && (
          <div className="space-y-3">
            <Toggle
              label="Remove dead air"
              hint="Jump-cut pauses from video and audio"
              checked={settings.fillerCut}
              onChange={(v) => setSettings({ fillerCut: v })}
            />
            <Toggle
              label="3s hook teaser"
              hint="Open on the climax, then rewind"
              checked={settings.hookTeaser}
              onChange={(v) => setSettings({ hookTeaser: v })}
            />
            <Toggle
              label="Punch-in zoom"
              hint="Smart zoom on stressed words"
              checked={settings.punchIn}
              onChange={(v) => setSettings({ punchIn: v })}
            />
            <Toggle
              label="Level loudness"
              hint="EBU R128 -14 LUFS for shorts"
              checked={settings.loudAudio}
              onChange={(v) => setSettings({ loudAudio: v })}
            />
            <Toggle
              label="Bleep flagged words"
              hint="TikTok check → Bleep: 1 kHz tone over swearing"
              checked={settings.bleep}
              onChange={(v) => setSettings({ bleep: v })}
            />
            {settings.bleep && (
              <Toggle
                label="“Explicit removed” card"
                hint="Shows on screen while the tone plays"
                checked={settings.bleepCard}
                onChange={(v) => setSettings({ bleepCard: v })}
              />
            )}
            {settings.bleeps.length > 0 && (
              <div className="rounded-xl border border-[#ffd166]/25 bg-[#ffd166]/8 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#ffd166]">
                    {settings.bleeps.length} bleeped word{settings.bleeps.length === 1 ? "" : "s"}
                  </span>
                  <button
                    onClick={() => setSettings({ bleeps: [] })}
                    className="text-[10px] text-white/45 underline-offset-2 hover:text-white hover:underline"
                  >
                    clear all
                  </button>
                </div>
                <div className="mt-1 text-[10px] text-white/45">
                  Muted in every export and in the preview. {clip.words.filter((w) => settings.bleeps.some((b) => b.start <= w.start && b.end >= w.end)).length} in this clip.
                </div>
              </div>
            )}
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <Label>Target clip length</Label>
              <input
                type="range"
                min={10}
                max={90}
                step={5}
                value={settings.clipLength}
                onChange={(e) => setSettings({ clipLength: +e.target.value })}
                className="w-full on-dark"
              />
              <div className="mt-1 flex justify-between text-[10px] text-white/40">
                <span>10s</span>
                <span className="font-semibold text-[#c9f24d]">{settings.clipLength}s sweet spot</span>
                <span>90s</span>
              </div>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5 text-[10.5px] leading-relaxed text-white/50">
              <div className="mb-1 flex items-center gap-1.5 text-white">
                <Scissors size={12} className="text-[#c9f24d]" />
                <span className="text-[11px] font-semibold">Cut preview</span>
              </div>
              {clip.words.length ? (
                <div className="flex flex-wrap gap-0.5">
                  {clip.words.map((w, i) => (
                    <span key={i} className={`rounded px-0.5 ${w.filler ? "bg-[#ff6a4d]/25 text-[#ffb3a3] line-through" : ""}`}>
                      {w.text}
                    </span>
                  ))}
                </div>
              ) : (
                "No words in this clip."
              )}
            </div>
          </div>
        )}

        {tab === "brand" && (
          <div className="space-y-3.5">
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <Label>Logo overlay</Label>
              <div className="mt-1 flex items-center gap-2">
                <button
                  onClick={() => logoInput.current?.click()}
                  className="btn flex-1 rounded-lg border border-dashed border-white/20 bg-white/[0.03] py-2 text-[11px] text-white/60 hover:border-white/40"
                >
                  <Upload size={12} /> {settings.logoUrl ? "Replace logo" : "Upload PNG / SVG"}
                </button>
                {settings.logoUrl && (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={settings.logoUrl} alt="logo" className="h-8 w-8 rounded bg-white/10 object-contain p-0.5" />
                    <button onClick={() => setSettings({ logoUrl: null })} className="btn btn-icon text-white/40 hover:text-white">
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
              </div>
              <input
                ref={logoInput}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setSettings({ logoUrl: URL.createObjectURL(f) });
                }}
              />
              <p className="mt-1.5 text-[10px] text-white/35">Drawn top-right on every exported frame.</p>
            </div>
            <div>
              <Label>Brand colour</Label>
              <div className="flex flex-wrap gap-1.5">
                {SWATCHES.map((c) => (
                  <button
                    key={c}
                    onClick={() => setSettings({ brandColor: c })}
                    className={`h-7 w-7 rounded-lg border-2 transition ${
                      settings.brandColor === c ? "border-white" : "border-transparent"
                    }`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center gap-1.5">
                <ImageIcon size={12} className="text-[#c9f24d]" />
                <span className="text-[11px] font-semibold text-white">Custom fonts</span>
                <span className="ml-auto rounded bg-white/10 px-1 py-0.5 text-[8.5px] font-bold uppercase tracking-wide text-white/50">
                  Pro
                </span>
              </div>
              <p className="mt-1 text-[10.5px] leading-relaxed text-white/45">
                Bold, Box, Glow, Karaoke, Clean and Pop ship with local font files so exports never fall back to system
                fonts.
              </p>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center gap-1.5">
                <Wand2 size={12} className="text-[#c9f24d]" />
                <span className="text-[11px] font-semibold text-white">Post caption</span>
              </div>
              <p className="mt-1 text-[10.5px] text-white/45">Generated with hashtags on export.</p>
              <div className="mt-1.5 rounded-lg bg-black/30 p-2 text-[10px] leading-relaxed text-white/55">
                {(clip.hook || clip.title).replace(/[.?!]+$/, "")} #shorts #reels #podcast #startup
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Label({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.12em] text-white/35 ${className}`}>{children}</div>;
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className="flex w-full items-center gap-2.5 rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-2 text-left transition hover:border-white/20"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[11.5px] font-semibold text-white">{label}</div>
        {hint && <div className="text-[9.5px] text-white/40">{hint}</div>}
      </div>
      <span className={`relative h-4 w-7 shrink-0 rounded-full transition ${checked ? "bg-[#c9f24d]" : "bg-white/15"}`}>
        <span
          className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${checked ? "left-3.5" : "left-0.5"}`}
        />
      </span>
    </button>
  );
}

function Num({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="text-[9px] font-semibold uppercase text-white/35">{label}</span>
      <input
        type="number"
        step={step}
        value={value.toFixed(2)}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
        className="mt-0.5 w-full rounded-md border border-white/10 bg-white/[0.05] px-1.5 py-1 font-mono text-[11px] text-white outline-none focus:border-[#c9f24d]/50"
      />
    </label>
  );
}
