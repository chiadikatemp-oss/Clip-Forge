import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "Pricing — free forever, Pro for volume",
  description:
    "ClipForge is free: 3 source videos a month up to 60 minutes, no watermark, unlimited exports. Pro is $9.90/month for 50 hours, 4-hour files, batch export and 4K.",
  alternates: { canonical: "/pricing" },
};

const FREE = [
  "3 source videos / month",
  "Videos up to 60 minutes",
  "Up to 15 ranked clips per video",
  "Unlimited exports, no watermark",
  "1080p MP4 + .srt captions",
  "All 6 caption styles",
  "Active-speaker reframe",
  "Transcript search",
];

const PRO = [
  "50 hours of video / month",
  "Files up to 4 hours",
  "Batch export every clip",
  "4K (2160×3840) output",
  "Brand kit: logo, fonts, colours",
  "Premiere / Resolve XML with linked media",
  "YouTube link analysis",
  "Priority support",
];

export default function PricingPage() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="Pricing"
          title={<>Free to clip. Pay only when you need <span className="font-serif-i">volume</span>.</>}
          copy="The expensive part of an AI clipper — decoding and rendering video — happens on your own machine. That is why the free plan can be generous and watermark-free."
        />

        <section className="mx-auto max-w-[1000px] px-5 pb-16">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border hairline bg-white p-6">
              <div className="eyebrow text-[#8a8c94]">Free</div>
              <div className="mt-2 flex items-baseline gap-1">
                <span className="font-display text-[40px] font-extrabold tracking-tight">$0</span>
                <span className="text-[13px] text-[#7b7d85]">/ month</span>
              </div>
              <p className="mt-1 text-[13px] text-[#5c5e66]">No account, no card, no watermark.</p>
              <Link href="/studio" className="btn btn-primary mt-5 w-full">
                Start clipping <ArrowRight size={15} />
              </Link>
              <ul className="mt-5 space-y-2">
                {FREE.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-[13px] text-[#3b3d45]">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#c9f24d]" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-[#0e0f13] bg-[#0e0f13] p-6 text-white">
              <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-[#c9f24d]/20 blur-2xl" />
              <div className="flex items-center justify-between">
                <div className="eyebrow text-[#c9f24d]">Pro</div>
                <span className="rounded-full bg-[#c9f24d] px-2 py-0.5 text-[10px] font-bold text-[#10120a]">MOST POPULAR</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1">
                <span className="font-display text-[40px] font-extrabold tracking-tight">$9.90</span>
                <span className="text-[13px] text-white/50">/ month</span>
              </div>
              <p className="mt-1 text-[13px] text-white/55">Still local, still no watermark. Cancel anytime.</p>
              <Link href="/studio?plan=pro" className="btn btn-lime mt-5 w-full">
                Go Pro <ArrowRight size={15} />
              </Link>
              <ul className="mt-5 space-y-2">
                {PRO.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-[13px] text-white/80">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#c9f24d]" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-8 overflow-hidden rounded-2xl border hairline bg-white">
            <div className="grid grid-cols-[1.4fr_1fr_1fr] border-b hairline bg-[#fbfaf7] text-[12px] font-semibold">
              <div className="p-3 text-[#8a8c94]"> </div>
              <div className="border-l hairline p-3">Free</div>
              <div className="border-l hairline p-3">Pro</div>
            </div>
            {[
              ["Source videos", "3 / month", "50 hours"],
              ["Max file length", "60 minutes", "4 hours"],
              ["Clips per video", "15", "15"],
              ["Watermark", "None", "None"],
              ["Max resolution", "1080p", "4K"],
              ["Batch export", "—", "All clips"],
              ["XML with linked media", "—", "Included"],
              ["Brand kit", "Built-in styles", "Logo + fonts + colours"],
            ].map(([a, b, c], i) => (
              <div key={a} className={`grid grid-cols-[1.4fr_1fr_1fr] text-[13px] ${i % 2 ? "bg-[#fcfbf8]" : ""}`}>
                <div className="p-3 font-medium text-[#3b3d45]">{a}</div>
                <div className="border-l hairline p-3 text-[#5c5e66]">{b}</div>
                <div className="border-l hairline p-3 font-medium">{c}</div>
              </div>
            ))}
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            {[
              ["Why is it free?", "Rendering on your device means we do not rent GPUs, so the free plan costs us almost nothing to serve."],
              ["Can I use clips commercially?", "Yes. Clips you make from footage you own or are permitted to use are yours, with no watermark and no attribution required."],
              ["What happens on cancellation?", "Your exports stay yours. Pro features simply stop being available; nothing is deleted and nothing expires."],
            ].map(([q, a]) => (
              <div key={q} className="rounded-2xl border hairline bg-white p-5">
                <div className="text-[13.5px] font-semibold">{q}</div>
                <p className="mt-1.5 text-[12.8px] leading-relaxed text-[#5c5e66]">{a}</p>
              </div>
            ))}
          </div>
        </section>

        <CtaBand />
        <RelatedLinks
          links={[
            { href: "/examples", label: "See real clip output" },
            { href: "/#compare", label: "ClipForge vs upload-first tools" },
            { href: "/support", label: "Billing & support" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
