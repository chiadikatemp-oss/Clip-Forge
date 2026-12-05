"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Clock, Sparkles, Play, Pause } from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PhoneClip } from "@/components/PhoneClip";
import { CAPTION_STYLES, type CaptionStyle } from "@/lib/types";
import { demoClipWords } from "@/lib/demo";
import { fmtTime } from "@/lib/format";
import { CtaBand } from "@/components/PageParts";

const CLIPS = [
  {
    start: 32.4,
    end: 45.2,
    score: 94,
    title: "Why ClipForge costs you nothing",
    reason: "concrete number + closes on a payoff",
    tag: "Podcast",
  },
  {
    start: 5.6,
    end: 19.6,
    score: 91,
    title: "Zero to forty thousand users, zero ad spend",
    reason: "opens on a pattern-interrupt",
    tag: "Interview",
  },
  {
    start: 72.0,
    end: 84.2,
    score: 88,
    title: "We deleted the production database",
    reason: "story with a turn + high energy",
    tag: "Founder story",
  },
  {
    start: 96.6,
    end: 110.6,
    score: 86,
    title: "Trust compounds faster than growth",
    reason: "contrarian take + payoff",
    tag: "Advice",
  },
  {
    start: 110.8,
    end: 121.6,
    score: 83,
    title: "Charge before you build",
    reason: "practical tip + self-contained",
    tag: "Advice",
  },
  {
    start: 84.4,
    end: 93.2,
    score: 81,
    title: "Eight of nine customers said thank you",
    reason: "specific numbers in a story",
    tag: "Founder story",
  },
];

export default function ExamplesPage() {
  const [style, setStyle] = useState<CaptionStyle>("bold");
  const [playing, setPlaying] = useState(true);
  const [featured, setFeatured] = useState(0);
  const c = CLIPS[featured];
  const words = demoClipWords(c.start, c.end);

  return (
    <>
      <SiteNav />
      <main>
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute right-[-6%] top-[-20%] h-[360px] w-[360px] rounded-full bg-[#c9f24d]/25 blur-[90px]" />
          <div className="relative mx-auto max-w-[1240px] px-5 pb-8 pt-12">
            <div className="max-w-[680px]">
              <div className="eyebrow mb-3 text-[#4b4ef0]">Examples</div>
              <h1 className="display-hero" style={{ fontSize: "clamp(32px, 5vw, 54px)" }}>
                Six clips from one <span className="font-serif-i">2-minute</span> episode
              </h1>
              <p className="mt-4 max-w-[560px] text-[15.5px] leading-relaxed text-[#54565e]">
                This is the built-in demo episode, clipped live in your browser by the same scoring engine the studio
                uses. Change the caption style and watch the render update — including the words that have not been said
                yet.
              </p>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-[1240px] px-5 pb-6">
          <div className="grid gap-6 rounded-3xl border hairline bg-white p-5 lg:grid-cols-[1.05fr_1fr]">
            <div className="flex items-center justify-center gap-3 rounded-2xl bg-[#0b0c11] p-4">
              {featured > 0 && (
                <PhoneClip
                  start={CLIPS[featured - 1].start}
                  end={CLIPS[featured - 1].end}
                  style={style}
                  height={190}
                  playing={playing}
                  chrome={false}
                  className="hidden opacity-40 sm:block"
                />
              )}
              <PhoneClip
                key={c.start + style}
                start={c.start}
                end={c.end}
                style={style}
                height={320}
                playing={playing}
                chrome
                label={c.title}
              />
              {featured < CLIPS.length - 1 && (
                <PhoneClip
                  start={CLIPS[featured + 1].start}
                  end={CLIPS[featured + 1].end}
                  style={style}
                  height={190}
                  playing={playing}
                  chrome={false}
                  className="hidden opacity-40 sm:block"
                />
              )}
            </div>

            <div className="flex flex-col justify-center">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#c9f24d] font-display text-[13px] font-extrabold text-[#10120a]">
                  {c.score}
                </span>
                <span className="rounded-full bg-[#f1f0ea] px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-[#6d6f78]">
                  {c.tag}
                </span>
                <span className="inline-flex items-center gap-1 text-[11.5px] text-[#8a8c94]">
                  <Clock size={11} /> {Math.round(c.end - c.start)}s
                </span>
              </div>
              <h2 className="mt-3 font-display text-[24px] font-extrabold tracking-tight">{c.title}</h2>
              <p className="mt-2 text-[13px] text-[#5c5e66]">
                <Sparkles size={12} className="mr-1 inline text-[#8a8c94]" />
                Why it works: {c.reason} · cut on word boundaries at {fmtTime(c.start, { ms: true })}–
                {fmtTime(c.end, { ms: true })}
              </p>
              <div className="mt-4 rounded-xl border hairline bg-[#fbfaf7] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a8c94]">Transcript</div>
                <p className="mt-1 max-h-20 overflow-y-auto text-[12.5px] leading-relaxed text-[#3b3d45] thin-scroll">
                  {words.map((w) => w.text).join(" ")}
                </p>
              </div>

              <div className="mt-4">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#8a8c94]">Caption style</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {CAPTION_STYLES.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setStyle(s.id)}
                      className={`rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
                        style === s.id
                          ? "border-[#0e0f13] bg-[#0e0f13] text-white"
                          : "border-black/10 bg-white text-[#5c5e66] hover:border-black/30"
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2">
                <button onClick={() => setPlaying((p) => !p)} className="btn btn-primary btn-sm">
                  {playing ? <Pause size={12} /> : <Play size={12} />} {playing ? "Pause" : "Play"}
                </button>
                <button
                  onClick={() => setFeatured((f) => (f + 1) % CLIPS.length)}
                  className="btn btn-outline btn-sm"
                >
                  Next clip <ArrowRight size={12} />
                </button>
                <Link href="/studio" className="ml-auto text-[12.5px] font-semibold underline decoration-[#c9f24d] decoration-2 underline-offset-2">
                  Make one from my video
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-[1240px] px-5 py-10">
          <div className="eyebrow mb-3 text-[#8a8c94]">All six clips</div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {CLIPS.map((clip, i) => (
              <button
                key={clip.start}
                onClick={() => setFeatured(i)}
                className={`group flex items-center gap-3 rounded-2xl border p-2.5 text-left transition ${
                  featured === i
                    ? "border-[#0e0f13] bg-white shadow-md"
                    : "border-black/10 bg-white hover:-translate-y-0.5 hover:shadow-md"
                }`}
              >
                <div className="relative h-[104px] w-[58px] shrink-0 overflow-hidden rounded-lg bg-[#0b0c11]">
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Play size={16} className="text-white/70" />
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-[#c9f24d] px-1 text-[10px] font-bold text-[#10120a]">{clip.score}</span>
                    <span className="text-[10px] uppercase tracking-wider text-[#8a8c94]">{clip.tag}</span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-[12.5px] font-semibold leading-snug">{clip.title}</div>
                  <div className="mt-0.5 text-[10.5px] text-[#8a8c94]">
                    {fmtTime(clip.start)}–{fmtTime(clip.end)} · {Math.round(clip.end - clip.start)}s
                  </div>
                </div>
              </button>
            ))}
          </div>
          <p className="mt-5 text-[12.5px] text-[#7b7d85]">
            Every clip above is rendered by the same local engine your browser is running right now: canvas compositor,
            word-level caption alignment, then an H.264 MP4 with AAC audio.
          </p>
        </section>

        <CtaBand title="Your next ten shorts are already recorded." />
      </main>
      <SiteFooter />
    </>
  );
}
