import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand, FeatureRows } from "@/components/PageParts";
import { SceneStrip } from "@/components/SceneStrip";

export const metadata: Metadata = {
  title: "Podcast clip maker — turn every episode into a week of shorts",
  description:
    "Upload a podcast episode once and get ranked, captioned 9:16 clips with active-speaker reframe. Two-speaker split screen, filler-word jump cuts and loudness levelling — locally, free.",
  alternates: { canonical: "/podcast-clip-maker" },
};

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="For podcasters"
          title={<>Every episode, a week of <span className="font-serif-i">shorts</span></>}
          copy="Your podcast is already a content library. ClipForge reads the whole conversation, finds the moments that stand alone, and cuts them to vertical with both speakers framed properly."
          cta={{ href: "/studio", label: "Clip an episode free" }}
          secondary={{ href: "/examples", label: "See the output" }}
        />
        <SceneStrip start={32.4} end={45.2} caption="No GPU farm needed — the laptop you record on already is one." />
        <FeatureRows
          rows={[
            {
              title: "Two-speaker split screen",
              body: "A wide two-shot in 9:16 usually ruins both faces. ClipForge stacks presenter and guest top-and-bottom automatically and keeps each crop on whoever is talking.",
              bullets: ["Clean cuts between speakers", "Manual nudge per shot", "Fit + blur fallback"],
            },
            {
              title: "Quiet podcast audio, levelled",
              body: "Podcasts are mixed for headphones, not for a phone speaker in a noisy room. Exports can be levelled to short-form loudness (−14 LUFS, −1.5 dBTP) with AAC audio.",
            },
            {
              title: "Filler and dead air, gone",
              body: "One toggle jump-cuts “um”, “like” and long pauses from video and audio together, so a 4-minute answer becomes a 40-second clip that still sounds natural.",
            },
            {
              title: "Chapters become clips",
              body: "Search the full transcript for “pricing”, “hiring” or a listener question and turn the exact words into a clip, even if the AI ranked that moment lower.",
            },
          ]}
        />
        <Prose>
          <h2>What makes a good podcast clip</h2>
          <p>
            A podcast clip should feel self-contained: a stranger scrolling should understand it without the episode.
            That means the question is included when the answer needs it, the intro is dropped, and the clip ends on the
            payoff rather than trailing off.
          </p>
          <ul>
            <li>Open on the claim, not the lead-up.</li>
            <li>Include just enough setup — usually one sentence from the host.</li>
            <li>End on the punchline, number or conclusion.</li>
            <li>Keep it 20–45 seconds unless the story earns longer.</li>
          </ul>
          <h2>Why local rendering matters for interviews</h2>
          <p>
            Unreleased interviews are some of the most sensitive files creators handle. ClipForge never uploads the
            video: the file is decoded in your browser, only a compressed audio track is analysed, and the render happens
            on your machine. There is no server copy to leak, no storage to expire and no upload wait before the AI
            starts.
          </p>
          <h3>Works with the way you record</h3>
          <ul>
            <li>Riverside, SquadCast and Zencastr local recordings (MP4)</li>
            <li>Zoom and Meet captures where speakers are in a shared frame</li>
            <li>Camera files in MOV, MKV or WebM</li>
          </ul>
        </Prose>
        <CtaBand title="Clip this week's episode in the next ten minutes." />
        <RelatedLinks
          links={[
            { href: "/youtube-to-shorts", label: "YouTube to Shorts" },
            { href: "/ai-clipping-for-clippers", label: "Clipper workflows" },
            { href: "/how-to-turn-long-videos-into-shorts", label: "The full guide" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
