import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "How to turn long videos into Shorts — the complete guide",
  description:
    "A practical guide to clipping long videos into Shorts and Reels: what makes a clip work, how long it should be, how to caption it, and a repeatable weekly workflow.",
  alternates: { canonical: "/how-to-turn-long-videos-into-shorts" },
};

const CHAPTERS = [
  { id: "what-makes", label: "What makes a clip work" },
  { id: "length", label: "Choosing a length" },
  { id: "captions", label: "Captions that hold attention" },
  { id: "workflow", label: "The weekly workflow" },
  { id: "mistakes", label: "Five common mistakes" },
];

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="Guide"
          title={<>How to turn long videos into <span className="font-serif-i">Shorts</span></>}
          copy="The rules a good short-form editor follows, written down — plus a workflow that takes an episode to a week of posts without a rendering bill."
          cta={{ href: "/studio", label: "Clip something now" }}
        />

        <div className="mx-auto max-w-[900px] px-5 pb-6">
          <div className="flex flex-wrap gap-1.5 rounded-2xl border hairline bg-white p-3">
            {CHAPTERS.map((c) => (
              <a
                key={c.id}
                href={`#${c.id}`}
                className="rounded-full border hairline bg-[#fbfaf7] px-3 py-1.5 text-[12px] font-medium text-[#3b3d45] transition hover:border-black/25"
              >
                {c.label}
              </a>
            ))}
          </div>
        </div>

        <Prose>
          <h2 id="what-makes">What makes a clip work</h2>
          <p>
            A short succeeds or fails in the first second. The opening line has to give a stranger a reason to stay: a
            bold claim, a surprising number, a question they already have, or visible tension. Anything that sounds like
            the middle of a conversation — “so yeah, like I was saying” — loses the scroll.
          </p>
          <p>Beyond the hook, three things separate a clip from a fragment:</p>
          <ul>
            <li><strong>A payoff.</strong> The clip ends on the punchline, the reveal or the conclusion, not on a setup whose resolution lives outside the cut.</li>
            <li><strong>Self-containment.</strong> If the answer needs a question, include the question. If a story needs one line of context, include exactly one line.</li>
            <li><strong>Specificity.</strong> Numbers, prices, names and timeframes beat general advice. “It saved us eleven thousand a month” travels; “it saved us money” does not.</li>
          </ul>

          <h2 id="length">Choosing a length</h2>
          <p>
            Most strong talking-head clips land between 20 and 45 seconds. Under 15 seconds is usually a one-liner that
            needs a second take; over a minute needs a story with a real turn to justify it. As a default, target 30
            seconds and only go longer when the clip has an arc.
          </p>
          <p>
            Length also affects where the platform sends the clip: very short clips loop well, while 40–60 second clips
            accumulate more watch time for a story. Test both on one episode rather than deciding in advance.
          </p>

          <h2 id="captions">Captions that hold attention</h2>
          <p>
            Word-by-word captions are not decoration; they are the reason people watch with sound off. Two rules keep
            them from becoming noise:
          </p>
          <ul>
            <li>Show two to four words at a time, never a full sentence.</li>
            <li>Keep one colour for the spoken word and one for everything else — brand colours belong on the spoken word, not on the background.</li>
          </ul>
          <p>
            Keep captions inside the platform safe zone: the bottom fifth of a 9:16 frame is covered by the description,
            the audio row and the platform chrome, and the top is covered by the account chip.
          </p>

          <h2 id="workflow">The weekly workflow</h2>
          <ol className="list-decimal pl-5 text-[15.5px] leading-relaxed text-[#3f4149]">
            <li className="mb-2"><strong>Record once, clip many.</strong> One 40-minute conversation usually contains six to ten postable moments.</li>
            <li className="mb-2"><strong>Rank, don't scrub.</strong> Let the tool score every moment; read titles and reasons, not timelines.</li>
            <li className="mb-2"><strong>Fix two things per clip.</strong> Nudge the cut to an earlier word if the hook is buried, and pick the caption style that fits the episode.</li>
            <li className="mb-2"><strong>Export a batch.</strong> Vertical MP4s with AAC audio, captions burned in, plus .srt if you repurpose on LinkedIn.</li>
            <li className="mb-2"><strong>Post with a caption, not a description.</strong> The first line should echo the hook, then 3–5 hashtags.</li>
            <li><strong>Keep what works.</strong> Reuse winning caption styles and lengths for the next episode instead of restarting from zero.</li>
          </ol>

          <h2 id="mistakes">Five common mistakes</h2>
          <ul>
            <li><strong>Starting on the lead-up.</strong> Cut into the claim; the setup can follow.</li>
            <li><strong>Cutting mid-syllable.</strong> Snap every cut to a word boundary with a breath of padding.</li>
            <li><strong>Leaving dead air.</strong> A 1.2-second pause feels like an eternity on a phone.</li>
            <li><strong>Centering a wide two-shot.</strong> Both faces lose; stack the speakers or track the active one.</li>
            <li><strong>Exporting silent.</strong> Level quiet podcast audio to short-form loudness before you post.</li>
          </ul>

          <p className="mt-8">
            ClipForge implements all of the above on your own machine.{" "}
            <Link href="/studio">Try it on a video →</Link>
          </p>
        </Prose>

        <div className="mx-auto max-w-[900px] px-5 pb-4">
          <Link href="/studio" className="btn btn-primary">
            Open the studio <ArrowRight size={15} />
          </Link>
        </div>

        <CtaBand />
        <RelatedLinks
          links={[
            { href: "/podcast-clip-maker", label: "Podcast clip maker" },
            { href: "/youtube-to-shorts", label: "YouTube to Shorts" },
            { href: "/examples", label: "See examples" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
