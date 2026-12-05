import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand, FeatureRows } from "@/components/PageParts";
import { SceneStrip } from "@/components/SceneStrip";

export const metadata: Metadata = {
  title: "YouTube to Shorts — clip long videos into vertical shorts",
  description:
    "Turn a long YouTube video or Twitch VOD into 9:16 Shorts with word-by-word captions. Paste a link to find the moments, or attach your own file to render everything locally, free.",
  alternates: { canonical: "/youtube-to-shorts" },
};

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="YouTubers & streamers"
          title={<>Long VOD in, <span className="font-serif-i">Shorts</span> out</>}
          copy="Paste a public YouTube link to preview the best moments, then attach the file from YouTube Studio so the render stays on your machine. Twitch and Kick VODs work the same way."
          cta={{ href: "/studio", label: "Clip a video free" }}
          secondary={{ href: "/pricing", label: "Pro limits" }}
        />
        <SceneStrip start={72} end={84.2} caption="Month four. We deleted the production database." />
        <FeatureRows
          rows={[
            {
              title: "Paste a link, or use your own file",
              body: "A link gives you the ranked moments and captions in seconds. For a 1080p render, attach the exported file — no re-encode, no upload, no permission guesswork.",
            },
            {
              title: "Chat-heavy streams still work",
              body: "Scoring looks for spoken hooks, numbers and payoffs. Loud reaction peaks are weighted up; pure gameplay with no commentary will score low, by design.",
            },
            {
              title: "3-second hook teaser",
              body: "Shorts live or die in the first second. One toggle opens the clip on its climax, then rewinds into the setup so the payoff still lands.",
            },
            {
              title: "Everything a Short needs",
              body: "1080×1920 H.264 MP4 with AAC audio, burned-in captions, .srt file, plus a Premiere/Resolve XML timeline so you can finish in your editor.",
            },
          ]}
        />
        <Prose>
          <h2>From a 3-hour stream to six Shorts</h2>
          <p>
            Long streams are mostly downtime: waiting, reading chat, walking to the next objective. ClipForge scores every
            sentence-aligned window on hook strength, energy, specificity and length, then picks non-overlapping moments`
            so you do not get six versions of the same joke.
          </p>
          <h3>A workable weekly workflow</h3>
          <ul>
            <li>Export the Twitch or YouTube VOD as MP4 (or use the original recording).</li>
            <li>Drop it in, choose 20–35s target length, and let it rank the moments.</li>
            <li>Fix the two or three that matter: move the cut to an earlier word, switch the caption style.</li>
            <li>Export, add the generated post caption, schedule across Shorts, Reels and TikTok.</li>
          </ul>
          <h2>Rights and permissions</h2>
          <p>
            Only clip videos you own or have permission to repurpose. ClipForge does not download third-party videos on
            your behalf; a pasted link is used to locate moments, and the export should come from a file you control.
          </p>
        </Prose>
        <CtaBand title="Find the best minute of your last stream." />
        <RelatedLinks
          links={[
            { href: "/podcast-clip-maker", label: "Podcast clip maker" },
            { href: "/ai-clipping-for-clippers", label: "Clipper workflows" },
            { href: "/examples", label: "See clip examples" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
