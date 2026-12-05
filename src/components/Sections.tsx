"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  Captions,
  Crop,
  Film,
  Gauge,
  Layers,
  Lock,
  Mic,
  MonitorUp,
  Palette,
  Scissors,
  ShieldCheck,
  Sparkles,
  Timer,
  Wand2,
  Zap,
  Check,
  X,
} from "lucide-react";

export function Reveal({ children, delay = 0, className = "" }: { children: React.ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            setTimeout(() => el.classList.add("in"), delay);
            io.disconnect();
          }
        });
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [delay]);
  return (
    <div ref={ref} className={`reveal ${className}`}>
      {children}
    </div>
  );
}

export function SectionHead({
  eyebrow,
  title,
  copy,
  center = false,
  dark = false,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  copy?: React.ReactNode;
  center?: boolean;
  dark?: boolean;
}) {
  return (
    <div className={`${center ? "mx-auto max-w-[720px] text-center" : "max-w-[680px]"} mb-10`}>
      {eyebrow && (
        <div className={`eyebrow mb-3 ${dark ? "text-[#c9f24d]" : "text-[#4b4ef0]"}`}>{eyebrow}</div>
      )}
      <h2
        className={`display-hero ${dark ? "text-white" : "text-[#0e0f13]"}`}
        style={{ fontSize: "clamp(30px, 4.2vw, 46px)" }}
      >
        {title}
      </h2>
      {copy && (
        <p className={`mt-4 text-[15.5px] leading-relaxed ${dark ? "text-white/60" : "text-[#5c5e66]"}`}>{copy}</p>
      )}
    </div>
  );
}

const STEPS = [
  {
    n: "01",
    icon: MonitorUp,
    title: "Drop your long video",
    body: "MP4, MOV, WebM or MKV, up to 60 minutes free (Pro: 4 hours). It opens instantly — nothing uploads. Optionally tell the AI what to look for: “pricing advice”, “funny moments”, “the hiring story”.",
  },
  {
    n: "02",
    icon: Wand2,
    title: "AI finds the moments",
    body: "Every word is transcribed with exact timing and audio energy is measured. An AI editor reads the whole conversation and picks self-contained moments with a hook, energy and a payoff — scored, titled and cut on sentence boundaries.",
  },
  {
    n: "03",
    icon: Captions,
    title: "Polish and export",
    body: "Auto-reframed to vertical, captioned word by word. Adjust the cut to any word, fix captions, pick a style, then export a 1080p MP4 rendered right on your device. No watermark.",
  },
];

export function HowItWorks() {
  return (
    <section id="how" className="relative mx-auto max-w-[1240px] px-5 py-20">
      <Reveal>
        <SectionHead
          eyebrow="How ClipForge works"
          title={
            <>
              Three steps — about two minutes for a{" "}
              <span className="font-serif-i">13-minute interview</span>.
            </>
          }
          copy="Most of the work happens on your own computer, which is why it's free to use and instant to start."
        />
      </Reveal>
      <div className="grid gap-4 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <Reveal key={s.n} delay={i * 90}>
            <div className="group h-full rounded-2xl border hairline bg-white p-6 transition hover:-translate-y-0.5 hover:shadow-[0_24px_60px_-40px_rgba(14,15,19,.5)]">
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0e0f13] text-[#c9f24d]">
                  <s.icon size={18} />
                </span>
                <span className="font-display text-[26px] font-extrabold tracking-tight text-[#e6e4dc]">{s.n}</span>
              </div>
              <h3 className="mt-5 text-[17px] font-bold tracking-tight">{s.title}</h3>
              <p className="mt-2 text-[13.8px] leading-relaxed text-[#5c5e66]">{s.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

const BRIEF = [
  { icon: Zap, title: "Hook in the first line", body: "The clip opens on something a stranger stops for: a bold claim, a number, a question, tension. Never “so yeah, like I said”." },
  { icon: BadgeCheck, title: "A payoff at the end", body: "It ends on the punchline, the reveal or the conclusion — not on a setup that resolves after the cut." },
  { icon: Layers, title: "Stands on its own", body: "A viewer who never saw the full episode understands it. If an answer needs its question, the question is included." },
  { icon: Gauge, title: "Energy and specifics", body: "Stories with a turn, contrarian takes, concrete numbers and practical tips beat general talk." },
  { icon: Timer, title: "Nothing that wastes the scroll", body: "Intros, outros, sponsor reads, housekeeping and “don't forget to subscribe” are skipped." },
  { icon: Scissors, title: "Clean edges", body: "Cuts land on word boundaries with a breath of padding, so no clip starts or ends mid-syllable." },
];

export function BriefSection() {
  return (
    <section className="relative overflow-hidden bg-[#0e0f13] py-20 text-white">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.06]" />
      <div className="relative mx-auto max-w-[1240px] px-5">
        <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr]">
          <Reveal>
            <div className="lg:sticky lg:top-24">
              <div className="eyebrow mb-3 text-[#c9f24d]">The editing brief</div>
              <h2 className="display-hero" style={{ fontSize: "clamp(30px, 4vw, 44px)" }}>
                What makes a moment worth clipping
              </h2>
              <p className="mt-4 max-w-[420px] text-[15px] leading-relaxed text-white/60">
                The AI editor follows the same brief a good human short-form editor does. A clip that keeps a stranger
                watching has a hook, a payoff and nothing in between that needs the rest of the episode.
              </p>
              <Link href="/how-to-turn-long-videos-into-shorts" className="mt-6 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#c9f24d] hover:gap-2.5 transition-all">
                Read the full guide <ArrowRight size={14} />
              </Link>
            </div>
          </Reveal>
          <div className="grid gap-3 sm:grid-cols-2">
            {BRIEF.map((b, i) => (
              <Reveal key={b.title} delay={i * 60}>
                <div className="h-full rounded-2xl border border-white/10 bg-white/[0.04] p-5 transition hover:border-white/20 hover:bg-white/[0.07]">
                  <b.icon size={17} className="text-[#c9f24d]" />
                  <h3 className="mt-3.5 text-[14.5px] font-semibold">{b.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-white/55">{b.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

const FEATURES = [
  {
    icon: Sparkles,
    title: "AI highlight & energy detection",
    body: "Ranked clips with a 0–100 score, a post title and the reason each moment works — plus full-transcript search to create any clip manually.",
    tag: "free",
  },
  {
    icon: Crop,
    title: "Active-speaker reframe & split screen",
    body: "Tracks whoever is speaking in 9:16, stacks two speakers top-and-bottom on wide two-shots, and lets you adjust individual shots by dragging.",
    tag: "free",
  },
  {
    icon: Timer,
    title: "Tight pacing & 3s hook teaser",
    body: "One click removes dead-air silences, jump-cuts filler words from the video and audio, adds smart punch-in zoom, or opens with a 3-second climax hook.",
    tag: "free",
  },
  {
    icon: Captions,
    title: "Word-by-word captions & Brand Kit",
    body: "Six animated caption styles (Bold, Box, Glow, Karaoke, Clean, Pop, or Off) with safe-zone guides — plus your own logo, custom fonts and brand colours.",
    tag: "free",
  },
  {
    icon: Film,
    title: "Premiere / DaVinci XML & loud audio",
    body: "Automatically levels quiet podcast audio to short-form loudness, and exports FCPXML timelines linked straight to your local recording.",
    tag: "free",
  },
  {
    icon: ShieldCheck,
    title: "TikTok guidelines checker",
    body: "Every clip gets a 0–100 posting-risk score: swearing, harassment, regulated goods, health claims, copyright cues, AI labels and ad disclosure — with one-click bleeping and a ready-to-paste post kit.",
    tag: "new",
  },
  {
    icon: Lock,
    title: "Private by design",
    body: "The video never leaves your device; choose any range before analysing, and only compressed audio is transcribed then discarded.",
    tag: "free",
  },
];

export function FeatureGrid() {
  return (
    <section id="features" className="mx-auto max-w-[1240px] px-5 py-20">
      <Reveal>
        <SectionHead
          eyebrow="Features"
          title={
            <>
              An AI clipping tool that <span className="font-serif-i">respects your time</span>
            </>
          }
        />
      </Reveal>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f, i) => (
          <Reveal key={f.title} delay={(i % 3) * 70}>
            <div className="group relative h-full overflow-hidden rounded-2xl border hairline bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-[0_24px_60px_-40px_rgba(14,15,19,.45)]">
              <div className="mb-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border hairline bg-[#f7f6f2] text-[#0e0f13] transition group-hover:bg-[#c9f24d]">
                <f.icon size={16} />
              </div>
              <h3 className="text-[15px] font-bold tracking-tight">{f.title}</h3>
              <p className="mt-1.5 text-[13.3px] leading-relaxed text-[#5c5e66]">{f.body}</p>
              <span className="mt-4 inline-block rounded-full bg-[#f1f0ea] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#6d6f78]">
                {f.tag}
              </span>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

const ROWS: [string, string, string][] = [
  ["Wait before AI starts", "None — the file opens locally", "Upload time for the whole file (GBs for long 4K)"],
  ["Where your video goes", "Stays on your device", "Stored on the vendor's servers"],
  ["Watermark", "None, ever", "Often watermarked"],
  ["Limits", "None — unlimited videos and exports", "Usually a monthly pool of minutes"],
  ["Clip expiry", "Your MP4s are yours", "Projects often expire after days on free plans"],
  ["Cuts", "Snapped to word boundaries, editable per word", "Timeline trimming"],
];

export function Compare() {
  return (
    <section id="compare" className="mx-auto max-w-[1240px] px-5 py-20">
      <Reveal>
        <SectionHead
          eyebrow="The difference"
          title={
            <>
              ClipForge vs. <span className="font-serif-i">upload-first</span> AI clippers
            </>
          }
          copy="Most AI clip makers upload your whole file to their servers before anything happens. ClipForge works the other way around."
        />
      </Reveal>
      <Reveal>
        <div className="overflow-hidden rounded-2xl border hairline bg-white">
          <div className="grid grid-cols-[1.1fr_1fr_1fr] border-b hairline bg-[#fbfaf7] text-[12px] font-semibold">
            <div className="p-4 text-[#8a8c94]"> </div>
            <div className="flex items-center gap-1.5 border-l hairline p-4">
              <span className="flex h-4 w-4 items-center justify-center rounded bg-[#0e0f13] text-[#c9f24d]">
                <Check size={10} />
              </span>
              ClipForge
            </div>
            <div className="border-l hairline p-4 text-[#8a8c94]">Typical upload-first clipper</div>
          </div>
          {ROWS.map(([label, a, b], i) => (
            <div
              key={label}
              className={`grid grid-cols-[1.1fr_1fr_1fr] text-[13px] ${i % 2 ? "bg-[#fcfbf8]" : "bg-white"}`}
            >
              <div className="p-4 font-medium text-[#3b3d45]">{label}</div>
              <div className="flex items-start gap-1.5 border-l hairline p-4 text-[#0e0f13]">
                <Check size={13} className="mt-0.5 shrink-0 text-[#6f9c0a]" />
                <span>{a}</span>
              </div>
              <div className="flex items-start gap-1.5 border-l hairline p-4 text-[#8a8c94]">
                <X size={13} className="mt-0.5 shrink-0 text-[#c9c7bf]" />
                <span>{b}</span>
              </div>
            </div>
          ))}
        </div>
      </Reveal>
      <div className="mt-5 flex flex-wrap items-center gap-2 text-[12.5px] text-[#5c5e66]">
        Comparing a specific tool?
        <Link href="/opus-clip-alternative" className="font-semibold text-[#0e0f13] underline decoration-[#c9f24d] decoration-2 underline-offset-2">
          ClipForge vs OpusClip
        </Link>
        or
        <Link href="/about" className="font-semibold text-[#0e0f13] underline decoration-[#c9f24d] decoration-2 underline-offset-2">
          learn how ClipForge is built to run locally
        </Link>
        .
      </div>
    </section>
  );
}

const AUDIENCES = [
  { icon: Mic, title: "Podcasters", body: "Turn every episode into a week of Shorts and Reels without uploading gigabytes.", href: "/podcast-clip-maker", cta: "Podcast clip maker" },
  { icon: MonitorUp, title: "Streamers & YouTubers", body: "Find the best moments in a long VOD or paste a public YouTube link (up to 60 min free, 4 hours on Pro).", href: "/youtube-to-shorts", cta: "YouTube to Shorts" },
  { icon: Wand2, title: "Coaches & educators", body: "Pull the sharpest tips out of webinars, lessons and coaching calls.", href: "/studio", cta: "Try it free" },
  { icon: Layers, title: "Clippers", body: "Clip campaign videos at volume, with captions that hold attention.", href: "/ai-clipping-for-clippers", cta: "The clipper workflow" },
];

export function Audiences() {
  return (
    <section className="bg-[#efeee8] py-20">
      <div className="mx-auto max-w-[1240px] px-5">
        <Reveal>
          <SectionHead eyebrow="Who uses it" title="Who uses an AI clip maker" />
        </Reveal>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {AUDIENCES.map((a, i) => (
            <Reveal key={a.title} delay={i * 70}>
              <Link
                href={a.href}
                className="group flex h-full flex-col rounded-2xl border hairline bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-[0_24px_60px_-40px_rgba(14,15,19,.4)]"
              >
                <a.icon size={18} />
                <h3 className="mt-3.5 text-[15px] font-bold">{a.title}</h3>
                <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-[#5c5e66]">{a.body}</p>
                <span className="mt-4 inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#0e0f13] group-hover:gap-2 transition-all">
                  {a.cta} <ArrowRight size={13} />
                </span>
              </Link>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

const FAQ = [
  {
    q: "What is ClipForge?",
    a: "ClipForge is a free AI clip maker. You drop in a long video — a podcast, interview, livestream, webinar, lesson or vlog — and it finds the moments worth posting, cuts them on sentence boundaries, reframes them to vertical 9:16 and adds word-by-word captions, ready for TikTok, Instagram Reels and YouTube Shorts.",
  },
  {
    q: "Is ClipForge really free? Is there a watermark?",
    a: "Yes. It is free with no watermark and no account: unlimited source videos, unlimited clips and unlimited exports. There is nothing to buy. It can stay free because the heavy work — decoding and rendering video — happens on your own device instead of on rented GPUs.",
  },
  {
    q: "Is my video uploaded anywhere?",
    a: "No. Your video file never leaves your browser. ClipForge reads it locally, extracts a small compressed audio track, and transcribes only that audio. The audio is discarded after transcription and no transcript is kept. Rendering the final MP4 also happens on your device.",
  },
  {
    q: "How does the AI choose which clips to make?",
    a: "First every word is transcribed with its exact timing. Then ClipForge scores every sentence-aligned window for hook strength, numbers and specifics, questions, vocal energy and a sweet-spot length, skips intros, sponsor reads and small talk. Each clip gets a 0–100 score, a title and a one-line reason, and every cut lands on a word boundary.",
  },
  {
    q: "What kinds of videos work best?",
    a: "Anything where people talk: podcasts, interviews, livestreams, Twitch and YouTube streams, coaching calls, webinars, lectures, talking-head vlogs and sermons. ClipForge chooses moments from what is said, so music videos, silent footage or pure gameplay without commentary won't produce good clips.",
  },
  {
    q: "Can I edit the clips?",
    a: "Yes. You can move the start and end to any word, jump-cut filler words or silences out of the video and audio, add a 3-second hook teaser, add smart punch-in zoom, switch between six caption styles with safe-zone guides, add your logo, and choose 9:16, 1:1 or 16:9 with active-speaker reframe, 2-speaker split screen, Screen + Cam, center crop or fit-with-blur.",
  },
  {
    q: "Does auto-reframe follow the speaker?",
    a: "Auto-reframe tracks speaking motion locally in your browser, keeping the active speaker in frame with clean camera cuts instead of drifting. When two people share a wide shot in 9:16, it stacks both in split screen — and you can adjust individual shots, or switch to Fit + blur.",
  },
  {
    q: "Which languages are supported?",
    a: "Transcription supports the major spoken languages, including English, Spanish, Portuguese, French, German, Italian, Dutch, Polish, Turkish, Russian, Arabic, Hindi, Indonesian, Vietnamese, Japanese, Korean and Chinese. Language is detected automatically, or you can set it.",
  },
  {
    q: "What do I get when I export?",
    a: "A 1080×1920 (or 1080×1080 / 1920×1080) loudness-leveled H.264 MP4 with AAC audio and burned-in captions, plus optional .srt captions, a Premiere Pro / DaVinci Resolve XML timeline and a suggested post caption with hashtags.",
  },
  {
    q: "Can I paste a YouTube link?",
    a: "Yes. Paste a link to a public YouTube video and preview the best clips. Only clip videos you own or have permission to repurpose — for the actual export, attach the file from YouTube Studio so the render stays local.",
  },
  {
    q: "Does it work on a phone?",
    a: "It works best on a computer with a recent Chrome, Edge or Safari, because the video is processed on your device. Recent Android phones with Chrome work for shorter videos.",
  },
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="mx-auto max-w-[1240px] px-5 py-20">
      <div className="grid gap-10 lg:grid-cols-[0.7fr_1.3fr]">
        <Reveal>
          <div className="lg:sticky lg:top-24">
            <div className="eyebrow mb-3 text-[#4b4ef0]">Questions</div>
            <h2 className="display-hero" style={{ fontSize: "clamp(28px, 3.6vw, 40px)" }}>
              Answers before you ask
            </h2>
            <p className="mt-3 text-[13px] text-[#7b7d85]">
              By the ClipForge team · Published Nov 16, 2026 · Updated Dec 2, 2026
            </p>
            <Link href="/support" className="btn btn-outline btn-sm mt-5">
              Help &amp; support
            </Link>
          </div>
        </Reveal>
        <div className="divide-y divide-black/8 rounded-2xl border hairline bg-white">
          {FAQ.map((f, i) => (
            <div key={f.q}>
              <button
                onClick={() => setOpen(open === i ? null : i)}
                className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                aria-expanded={open === i}
              >
                <span className="text-[14.5px] font-semibold">{f.q}</span>
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border hairline transition ${
                    open === i ? "rotate-45 bg-[#0e0f13] text-white" : ""
                  }`}
                >
                  +
                </span>
              </button>
              {open === i && (
                <div className="anim-swap px-5 pb-5 text-[13.5px] leading-relaxed text-[#5c5e66]">{f.a}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function FinalCta() {
  return (
    <section className="relative overflow-hidden bg-[#0e0f13] py-24 text-white">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.07]" />
      <div
        className="pointer-events-none absolute left-1/2 top-0 h-[380px] w-[680px] -translate-x-1/2 rounded-full blur-[100px]"
        style={{ background: "radial-gradient(circle, rgba(201,242,77,.28), transparent 70%)" }}
      />
      <div className="relative mx-auto max-w-[760px] px-5 text-center">
        <Reveal>
          <div className="eyebrow mb-4 text-[#c9f24d]">Free · no watermark · no sign-up · no paywall</div>
          <h2 className="display-hero" style={{ fontSize: "clamp(32px, 5vw, 56px)" }}>
            Your next ten shorts are <span className="font-serif-i">already recorded</span>.
          </h2>
          <p className="mx-auto mt-5 max-w-[520px] text-[15px] leading-relaxed text-white/60">
            Drop a long video and watch it become a week of vertical clips. Everything is unlocked — batch export, the
            TikTok guidelines checker, the desktop app — and there is no plan to upgrade to.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/studio" className="btn btn-lime">
              Clip a video now <ArrowRight size={15} />
            </Link>
            <Link href="/pricing" className="btn btn-ghost">
              See pricing
            </Link>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12px] text-white/45">
            <span className="inline-flex items-center gap-1"><Lock size={12} /> 0 bytes uploaded</span>
            <span className="inline-flex items-center gap-1"><Palette size={12} /> No watermark</span>
            <span className="inline-flex items-center gap-1"><Zap size={12} /> Starts instantly</span>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
