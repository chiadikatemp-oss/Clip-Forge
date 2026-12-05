import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  ShieldAlert,
  ShieldCheck,
  Flag,
  VolumeX,
  Scissors,
  Eye,
  Music2,
  Sparkles,
  Download,
  MonitorDown,
  Clock,
  Ban,
  FileVideo,
  Link2,
} from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, CtaBand } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "TikTok community guidelines checker — scans files and links, blocks violations",
  description:
    "Scan an uploaded video or a YouTube/TikTok link against TikTok's Community Guidelines: swearing, harassment, hate, threats, sexual content, regulated goods, health claims, copyright cues, ad and AI disclosure. Clips that break the rules are blocked from rendering, with one-click bleeping and cutting.",
  alternates: { canonical: "/tiktok-community-guidelines-checker" },
};

const CHECKS: { icon: any; title: string; body: string; tag: string }[] = [
  {
    icon: Flag,
    title: "Community guidelines keywords",
    body: "Swearing, slurs, harassment, threats, sexual content, drugs/alcohol/weapons, medical promises, misinformation topics and gambling — matched word by word in the transcript and the post title.",
    tag: "community",
  },
  {
    icon: VolumeX,
    title: "One-click bleeping",
    body: "Instead of cutting the best line, mute the flagged words and drop a 1 kHz tone over them — in the preview and in every MP4, SRT, ASS and ffmpeg export.",
    tag: "fix",
  },
  {
    icon: Ban,
    title: "Violations are blocked, not just flagged",
    body: "A clip containing slurs, hate, threats or sexual content — or two high-risk violations — cannot be rendered. The player locks, the Export buttons disable, and the reason is shown on the clip card.",
    tag: "enforced",
  },
  {
    icon: Link2,
    title: "Scan a link before you upload",
    body: "Paste a YouTube, TikTok or Vimeo URL: the public oEmbed metadata (title, author) is checked against the same rule engine and mapped to the official policies, so you know what you are about to work with.",
    tag: "links",
  },
  {
    icon: Scissors,
    title: "Cut the sentence",
    body: "For hard-removal categories (slurs, threats) the checker offers to trim the clip before the offending line so the rest survives.",
    tag: "fix",
  },
  {
    icon: Music2,
    title: "Copyright cues",
    body: "Flags named commercial tracks and off-platform promo in the caption — the two things that most often get a clip muted, claimed or down-ranked.",
    tag: "copyright",
  },
  {
    icon: Sparkles,
    title: "AI label & paid-partnership prompts",
    body: "If the clip mentions AI media or a sponsor, the checker reminds you to switch on TikTok's AI-generated label or the brand-content toggle before posting.",
    tag: "disclosure",
  },
  {
    icon: Eye,
    title: "Safe zone & caption readability",
    body: "Renders TikTok's caption block, sound row and right-hand action rail over your 9:16 frame, so burned-in captions never disappear under the platform chrome.",
    tag: "reach",
  },
  {
    icon: Clock,
    title: "Length and loop checks",
    body: "Under ~7 s there is no payoff for the loop, over ~90 s completion collapses. The checker points at the range TikTok rewards instead.",
    tag: "reach",
  },
  {
    icon: ShieldCheck,
    title: "Post kit",
    body: "Generates a ready caption with hook, body, hashtags and the exact disclosure line for the clip you selected. Copy and paste into TikTok.",
    tag: "post",
  },
];

const RULES: [string, string, string][] = [
  ["Swearing", "Allowed but down-ranked", "Bleep it — the moment survives, the reach doesn't tank"],
  ["Slurs / hate speech", "Removed", "Blocked: cut the sentence, no bleep will save the post"],
  ["Harassment, threats", "Removed", "Blocked: rephrase or trim before the line"],
  ["Sexual content", "18+ or removed", "Blocked: exclude it from public clips entirely"],
  ["Dugs, alcohol, weapons", "Limited distribution", "Keep it, expect reduced reach, no promotion"],
  ["Health / money promises", "Labelled or removed", "Add a source, drop the guarantee"],
  ["Third-party music", "Muted or claimed", "Use the Commercial Music library or your own audio"],
  ["Sponsored clip", "Needs disclosure", "Turn on brand content + the #ad hashtag"],
];

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="New · TikTok pre-flight"
          title={
            <>
              Will TikTok <span className="font-serif-i">take this clip down?</span>
            </>
          }
          copy="Scan a local upload — or paste a YouTube, TikTok or Vimeo link — against TikTok's Community Guidelines. Each clip is scored, mapped to the official policy behind it, and blocked from rendering when TikTok would remove it. Bleep, cut, then post."
          cta={{ href: "/studio", label: "Check my clips free" }}
          secondary={{ href: "/download", label: "Get the Windows app" }}
        />

        <section className="mx-auto max-w-[1100px] px-5 py-4">
          <div className="grid gap-3 md:grid-cols-3">
            {[
              { icon: ShieldAlert, k: "14", v: "official policies", d: "Every Community Guidelines category, plus branded content and the AI label — mapped, not guessed." },
              { icon: FileVideo, k: "2", v: "input types", d: "Local uploads are read word by word; links are checked through their public metadata." },
              { icon: Ban, k: "0", v: "violations rendered", d: "Clips TikTok would remove are blocked from export until you bleep or cut them." },
            ].map((s) => (
              <div key={s.v} className="rounded-2xl border hairline bg-white p-5">
                <s.icon size={16} className="text-[#4b4ef0]" />
                <div className="mt-3 display-hero text-[26px]" style={{ fontSize: 26 }}>
                  {s.k} <span className="text-[13px] font-semibold uppercase tracking-wider text-[#8a8c94]">{s.v}</span>
                </div>
                <p className="mt-1.5 text-[12.8px] leading-relaxed text-[#5c5e66]">{s.d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-[1100px] px-5 py-10">
          <div className="eyebrow mb-3 text-[#4b4ef0]">What it checks</div>
          <div className="grid gap-3 sm:grid-cols-2">
            {CHECKS.map((c) => (
              <div key={c.title} className="rounded-2xl border hairline bg-white p-5">
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#0e0f13] text-[#c9f24d]">
                    <c.icon size={16} />
                  </span>
                  <span className="rounded-full bg-[#f1f0ea] px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-[#6d6f78]">
                    {c.tag}
                  </span>
                </div>
                <h3 className="mt-3 text-[14.5px] font-bold tracking-tight">{c.title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[#5c5e66]">{c.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-[1000px] px-5 pb-8">
          <div className="overflow-hidden rounded-2xl border hairline bg-white">
            <div className="border-b hairline bg-[#fbfaf7] px-4 py-3">
              <div className="text-[13px] font-bold">What actually gets clips removed, and what ClipForge does</div>
              <div className="text-[11.5px] text-[#7b7d85]">
                Each row is a real Community Guidelines outcome; blocked rows stop the export entirely.
              </div>
            </div>
            {RULES.map(([what, verdict, fix], i) => (
              <div key={what} className={`grid gap-2 px-4 py-3 text-[12.6px] sm:grid-cols-[0.9fr_1fr_1.4fr] ${i % 2 ? "bg-[#fcfbf8]" : ""}`}>
                <div className="font-semibold text-[#2b2d34]">{what}</div>
                <div className="text-[#b04a34]">{verdict}</div>
                <div className="flex items-start gap-1.5 text-[#5c5e66]">
                  <Check size={12} className="mt-0.5 shrink-0 text-[#6f9c0a]" />
                  {fix}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-[#8a8c94]">
            Local detectors mapped to TikTok's published policies: not legal advice, and not TikTok's own classifier.
            Link scanning can only read public metadata, so attach the file for the full transcript check. Rules vary by
            market and change regularly —
            always read the current{" "}
            <a
              className="underline decoration-2 underline-offset-2"
              href="https://www.tiktok.com/community-guidelines/en/"
              target="_blank"
              rel="noreferrer"
            >
              TikTok Community Guidelines
            </a>
            . ClipForge is not affiliated with TikTok.
          </p>
        </section>

        <section className="mx-auto max-w-[1100px] px-5 pb-6">
          <div className="grid gap-4 rounded-2xl border hairline bg-white p-6 lg:grid-cols-[1.3fr_0.7fr]">
            <div>
              <div className="eyebrow mb-3 text-[#4b4ef0]">How to use it</div>
              <ol className="space-y-3">
                {[
                  ["Open the studio and load a video", "Ranked clips appear with a score, title and reason."],
                  ["Press “TikTok check” in the top bar", "Every clip is scored 0–100 and mapped to the official Community Guidelines category it touches. Blocked clips show a red badge."],
                  ["Fix or bleep", "Bleep all flagged words, cut a sentence, or turn on safe zones and captions. Rendering unlocks the moment the violation is gone."],
                  ["Scan a link too", "Paste a YouTube, TikTok or Vimeo URL to check the metadata before you commit to the file."],
                  ["Copy the post kit", "Hook + body + hashtags + the disclosure line for the clip you are publishing."],
                ].map(([t, d], i) => (
                  <li key={t} className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0e0f13] text-[11px] font-bold text-[#c9f24d]">
                      {i + 1}
                    </span>
                    <div>
                      <div className="text-[13px] font-semibold">{t}</div>
                      <div className="text-[12.5px] leading-relaxed text-[#5c5e66]">{d}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="rounded-xl border hairline bg-[#fbfaf7] p-4">
              <div className="flex items-center gap-1.5 text-[12.5px] font-bold">
                <MonitorDown size={14} /> Same checker in the .exe
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#5c5e66]">
                The Windows build ships the identical rule engine, blocks the same clips, and writes bleeped exports
                straight to Downloads/ClipForge.
              </p>
              <Link href="/download" className="btn btn-primary btn-sm mt-3 w-full justify-center">
                <Download size={13} /> Download the app
              </Link>
              <Link href="/studio" className="btn btn-outline btn-sm mt-2 w-full justify-center">
                Use it in the browser <ArrowRight size={13} />
              </Link>
            </div>
          </div>
        </section>

        <CtaBand title="Post the good version the first time." />
      </main>
      <SiteFooter />
    </>
  );
}
