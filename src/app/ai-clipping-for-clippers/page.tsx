import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand, FeatureRows } from "@/components/PageParts";
import { SceneStrip } from "@/components/SceneStrip";

export const metadata: Metadata = {
  title: "AI clipping for clippers — volume without a rendering bill",
  description:
    "Clip campaign videos at volume: ranked moments, word-level caption edits, batch export and XML handoff. Rendering happens on your machine, so per-clip cost stays at zero.",
  alternates: { canonical: "/ai-clipping-for-clippers" },
};

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="For clippers"
          title={<>Volume work, <span className="font-serif-i">zero</span> per-clip cost</>}
          copy="When you post 20 clips a day, per-minute pricing eats the margin. ClipForge renders locally, so the hundredth export costs the same as the first: nothing."
          cta={{ href: "/studio", label: "Start a campaign" }}
          secondary={{ href: "/download", label: "Get the .exe" }}
        />
        <SceneStrip start={96.6} end={110.6} caption="Trust compounds faster than growth." />
        <FeatureRows
          rows={[
            {
              title: "Batch, then refine",
              body: "Rank up to 15 moments per source video, keep the ones worth posting, and export the whole set. With Pro, every clip renders in one run.",
              bullets: ["One source, many clips", "Clip-level titles and cuts", "Reusable caption presets"],
            },
            {
              title: "Consistent brand look",
              body: "Save a caption style, brand colour and logo once. Every export from that point carries the same look without redoing the setup per clip.",
            },
            {
              title: "Faster review cycles",
              body: "Because the source file opens instantly, you can test different target lengths and briefs without re-uploading gigabytes. Re-rank takes seconds.",
            },
            {
              title: "A handoff editors accept",
              body: "Export the MP4s and a Premiere/DaVinci XML timeline with exact in/out points, plus .srt captions — so a human can finish the last 5% quickly.",
            },
          ]}
        />
        <Prose>
          <h2>What “volume” actually requires</h2>
          <p>
            High-volume clipping is a factory line: ingest, rank, cut, caption, render, publish. The bottlenecks are
            uploads and renders, both of which move to your own hardware when the tool runs locally.
          </p>
          <ul>
            <li><strong>Ingest</strong> — files open from disk, no waiting on an upload bar.</li>
            <li><strong>Rank</strong> — scores, titles and one-line reasons so triage takes seconds.</li>
            <li><strong>Cut</strong> — word-boundary snapping means you never fix a clipped syllable.</li>
            <li><strong>Caption</strong> — six styles, safe zones, brand colour, all burned in locally.</li>
            <li><strong>Publish</strong> — suggested caption with hashtags copied to the clipboard.</li>
          </ul>
          <h2>Keep the client happy</h2>
          <p>
            Your client's footage never leaves your machine, which is an easy thing to promise in a contract. Nothing is
            stored on a vendor's servers, nothing expires, and there is no monthly minute pool to run out mid-campaign.
          </p>
        </Prose>
        <CtaBand title="Set up a campaign in one sitting." />
        <RelatedLinks
          links={[
            { href: "/examples", label: "See six clips" },
            { href: "/youtube-to-shorts", label: "YouTube to Shorts" },
            { href: "/opus-clip-alternative", label: "vs OpusClip" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
