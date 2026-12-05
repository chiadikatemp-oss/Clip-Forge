import type { Metadata } from "next";
import { Check, X } from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "ClipForge vs OpusClip — local rendering, no watermark",
  description:
    "A fair comparison of ClipForge and OpusClip: where upload-first clipping wins, where local rendering wins, and what the free plans actually include.",
  alternates: { canonical: "/opus-clip-alternative" },
};

const ROWS: [string, string, string][] = [
  ["Where your video goes", "Stays on your device", "Uploaded to cloud storage"],
  ["Time before AI starts", "Instant — file opens locally", "Upload time (GBs for 4K)"],
  ["Free plan watermark", "None", "Watermark on free tier"],
  ["Free capacity", "3 videos/mo, 60 min each", "Limited free minutes"],
  ["Cost per extra clip", "$0 on device", "Metered by minutes"],
  ["Captions", "6 styles, word-level, burned locally", "Auto captions + templates"],
  ["Reframing", "Active speaker, split, fit+blur", "Auto reframe, speaker tracking"],
  ["Timeline handoff", "Premiere / Resolve XML, EDL, .srt", "XML export on paid plans"],
  ["Needs an account", "No", "Yes"],
  ["Runs on a phone", "Short videos", "Yes (server-side)"],
];

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="Comparison"
          title={<>ClipForge vs <span className="font-serif-i">OpusClip</span></>}
          copy="Both tools find moments in long videos and turn them vertical. The difference is where the work happens — and what that does to privacy, wait times and price."
          cta={{ href: "/studio", label: "Try ClipForge free" }}
          secondary={{ href: "/pricing", label: "See pricing" }}
        />
        <section className="mx-auto max-w-[1000px] px-5 py-6">
          <div className="overflow-hidden rounded-2xl border hairline bg-white">
            <div className="grid grid-cols-[1.2fr_1fr_1fr] border-b hairline bg-[#fbfaf7] text-[12px] font-semibold">
              <div className="p-3 text-[#8a8c94]"> </div>
              <div className="border-l hairline p-3">ClipForge</div>
              <div className="border-l hairline p-3 text-[#8a8c94]">OpusClip</div>
            </div>
            {ROWS.map(([a, b, c], i) => (
              <div key={a} className={`grid grid-cols-[1.2fr_1fr_1fr] text-[13px] ${i % 2 ? "bg-[#fcfbf8]" : ""}`}>
                <div className="p-3 font-medium text-[#3b3d45]">{a}</div>
                <div className="flex items-start gap-1.5 border-l hairline p-3">
                  <Check size={13} className="mt-0.5 shrink-0 text-[#6f9c0a]" />
                  {b}
                </div>
                <div className="flex items-start gap-1.5 border-l hairline p-3 text-[#5c5e66]">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#c9c7bf]" />
                  {c}
                </div>
              </div>
            ))}
          </div>
        </section>
        <Prose>
          <h2>Where OpusClip is genuinely better</h2>
          <p>
            Upload-first tools are unbeatable on convenience in two cases: you want to clip on a phone, or you want a
            whole team working from the same cloud project without installing anything. Their b-roll libraries, templates
            and scheduling integrations are also more mature than a local tool can be today.
          </p>
          <h2>Where ClipForge wins</h2>
          <p>
            If you work with unreleased interviews, client footage under NDA or four-hour VODs, not uploading is a
            feature you can feel immediately: the file opens instantly, you can re-rank ten times without re-uploading,
            and there is no storage to expire. The free plan carries no watermark and no account.
          </p>
          <h3>Try both on the same file</h3>
          <p>
            Run both tools on the same ten-minute segment and compare the clips they pick, then compare the second export
            after a small brief change. That is usually where local processing shows its advantage.
          </p>
        </Prose>
        <CtaBand title="Compare it on your own footage, in two minutes." />
        <RelatedLinks
          links={[
            { href: "/#compare", label: "Full local vs upload table" },
            { href: "/pricing", label: "Pricing" },
            { href: "/about", label: "How it's built" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
