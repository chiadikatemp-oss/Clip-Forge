import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "Pricing — free, no watermark, no paywall",
  description:
    "ClipForge is free: unlimited clips, 1080p exports, all six caption styles, the TikTok guidelines checker, offline rendering, no account and no watermark. There is nothing to buy.",
  alternates: { canonical: "/pricing" },
};

const INCLUDED = [
  "Unlimited source videos and clips",
  "Any file length your machine can open",
  "All 6 caption styles + safe zones",
  "Active-speaker reframe, split screen, fit + blur",
  "Jump cuts, 3s hook teaser, punch-in zoom",
  "1080p MP4 + .srt / .ass / FCPXML / EDL",
  "TikTok community-guidelines checker",
  "Batch export as a single zip",
  "Desktop .exe with native save dialogs",
  "No account, no watermark, no upload",
];

const HONEST: [string, string][] = [
  [
    "Why is it free?",
    "Rendering happens on your device, so there are no GPUs to rent and no storage to bill. There is no backend to pay for, which is why there is no paywall.",
  ],
  [
    "What is the catch?",
    "None hidden: ClipForge is open source. Exports carry no watermark, clips never expire, and nothing you make is uploaded or metered.",
  ],
  [
    "Can I use clips commercially?",
    "Yes. Clips you make from footage you own or are permitted to use are yours, with no watermark and no attribution required.",
  ],
  [
    "Do I need an account?",
    "No. Settings live in your browser or in the desktop app's local storage, and you can clear them any time from the Help menu.",
  ],
  [
    "How is it funded?",
    "It is a self-hosted tool: clone the repo, build the .exe yourself, or use the published Windows build. No subscription, no ads.",
  ],
  [
    "What about the old Pro tier?",
    "It is gone. Batch export, link analysis and the TikTok checker are now in the free build for everyone.",
  ],
];

export default function PricingPage() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="Pricing"
          title={
            <>
              Free. No card, no <span className="font-serif-i">paywall</span>, no watermark.
            </>
          }
          copy="The expensive part of an AI clipper — decoding and rendering video — happens on your own machine, so there is nothing to meter. Every feature is unlocked for everyone."
          cta={{ href: "/studio", label: "Open the studio" }}
          secondary={{ href: "/download", label: "Download the .exe" }}
        />

        <section className="mx-auto max-w-[1000px] px-5 pb-10">
          <div className="overflow-hidden rounded-3xl border border-[#0e0f13] bg-[#0e0f13] text-white">
            <div className="relative p-7">
              <div className="pointer-events-none absolute -right-16 -top-16 h-52 w-52 rounded-full bg-[#c9f24d]/20 blur-3xl" />
              <div className="relative flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="eyebrow text-[#c9f24d]">Everything included</div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-display text-[46px] font-extrabold leading-none tracking-tight">$0</span>
                    <span className="text-[13px] text-white/50">forever</span>
                  </div>
                  <p className="mt-2 max-w-[420px] text-[13px] leading-relaxed text-white/55">
                    No plan switcher, no upgrade button, no limits enforced by a server. Just the app.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Link href="/studio" className="btn btn-lime">
                    Start clipping <ArrowRight size={15} />
                  </Link>
                  <Link href="/download" className="btn btn-ghost">
                    Get the .exe
                  </Link>
                </div>
              </div>
              <ul className="relative mt-6 grid gap-2 sm:grid-cols-2">
                {INCLUDED.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-[13px] text-white/85">
                    <Check size={13} className="mt-0.5 shrink-0 text-[#c9f24d]" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-[1000px] px-5 pb-10">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {HONEST.map(([q, a]) => (
              <div key={q} className="rounded-2xl border hairline bg-white p-5">
                <div className="text-[13.5px] font-semibold">{q}</div>
                <p className="mt-1.5 text-[12.8px] leading-relaxed text-[#5c5e66]">{a}</p>
              </div>
            ))}
          </div>
        </section>

        <Prose>
          <h2>What you give up by staying local</h2>
          <p>
            Nothing is uploaded, so there is no cloud render farm: a 45-second clip renders roughly in real time on your
            CPU, and a four-hour VOD is best analysed in ranges. That trade — your hardware for your privacy — is what
            keeps the price at zero.
          </p>
          <h3>Do the maths on one project</h3>
          <p>
            Upload-first clippers charge per minute of source video. A two-hour interview is ~120 metered minutes every
            time you re-run it with a new brief. Here you can re-rank ten times and export ten versions for the same
            price: nothing.
          </p>
        </Prose>

        <CtaBand />
        <RelatedLinks
          links={[
            { href: "/examples", label: "See real clip output" },
            { href: "/#compare", label: "ClipForge vs upload-first tools" },
            { href: "/tiktok-community-guidelines-checker", label: "TikTok guidelines checker" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
