import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, Prose, RelatedLinks, CtaBand, FeatureRows } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "About ClipForge — how a local AI clipper is built",
  description:
    "ClipForge runs transcription scoring and video rendering in your browser: canvas compositing, WebAudio, MediaRecorder and an on-demand ffmpeg.wasm core for frame-accurate exports.",
  alternates: { canonical: "/about" },
};

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="How it's built"
          title={<>The video stays where it <span className="font-serif-i">already is</span></>}
          copy="ClipForge is a web app with a server that never sees your footage. Everything heavy — decoding, compositing, encoding — runs in the tab you have open."
          cta={{ href: "/studio", label: "Try it" }}
          secondary={{ href: "/support", label: "Support" }}
        />
        <FeatureRows
          rows={[
            {
              title: "1 · Read locally",
              body: "Your file is opened with the browser's own media stack. Metadata (duration, resolution) comes straight from the file; no byte is sent anywhere.",
            },
            {
              title: "2 · Audio only",
              body: "A mono 16 kHz track is extracted for timing and energy. In this build that extraction also happens locally; only the maths leaves the loop.",
            },
            {
              title: "3 · Score, don't guess",
              body: "Every sentence-aligned window is scored for hook keywords, numbers, questions, vocal energy, filler density and sweet-spot length, then de-duplicated with non-max suppression.",
            },
            {
              title: "4 · Composite on canvas",
              body: "The preview and the export share one painter: crop tracking, split screen, blur-fill, punch-in zoom, logo, safe zones and word-level captions are all drawn by the same code path.",
            },
            {
              title: "5 · Encode on device",
              body: "Exports use a canvas capture stream mixed with WebAudio and recorded to H.264/MP4 where the browser supports it. An on-demand ffmpeg.wasm core is available for frame-accurate jobs with burned-in ASS captions.",
            },
            {
              title: "6 · Nothing to leak",
              body: "There is no upload endpoint, no storage bucket and no account. Close the tab and the footage, transcript and renders are gone.",
            },
          ]}
        />
        <Prose>
          <h2>The honest limits</h2>
          <p>
            Local-first tools trade a little speed for a lot of privacy. Rendering a 45-second 1080p clip on a laptop
            takes roughly real-time; ffmpeg.wasm is slower still and is only loaded when you ask for an export that
            needs it. Very old browsers without MediaRecorder or WebAudio fall back to a lower-fidelity path.
          </p>
          <h3>What is open</h3>
          <ul>
            <li>The scoring heuristic, transcript utilities and caption renderer live in readable TypeScript in this repo.</li>
            <li>Caption fonts are shipped locally under the SIL Open Font License (Anton, Archivo Black, Bebas Neue, Poppins, Playfair Display, Inter).</li>
            <li>The older desktop build of ClipForge (Python + Whisper + ffmpeg) is still in the repository root.</li>
          </ul>
          <h2>Why the product exists</h2>
          <p>
            Clipping tools got expensive because rendering video on someone else's GPU is expensive. ClipForge flips the
            default: use the hardware the creator already owns, and make the free plan genuinely useful — no watermark, no
            expiry, no minute pool.
          </p>
        </Prose>
        <CtaBand />
        <RelatedLinks
          links={[
            { href: "/pricing", label: "Pricing" },
            { href: "/opus-clip-alternative", label: "vs OpusClip" },
            { href: "/support", label: "Help & support" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
