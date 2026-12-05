import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { Prose } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "Privacy — your footage never leaves your device",
  description: "How ClipForge handles your video, audio and usage data: locally by default, with nothing uploaded and no account.",
};

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <Prose>
          <h2>Privacy</h2>
          <p>Last updated: December 2026</p>
          <p>
            ClipForge is designed so that the most sensitive artifact in the process — your video — never reaches a
            server.
          </p>
          <h3>Your video and audio</h3>
          <p>
            Files you open are read by your browser, on your machine. Audio extraction, transcription, clip scoring,
            compositing and encoding all run locally. We do not operate an upload endpoint for media, and there is no
            account that could be associated with a file.
          </p>
          <h3>What is stored on your device</h3>
          <ul>
            <li>Editor preferences (caption style, aspect ratio, brand colour) in localStorage.</li>
            <li>Usage counters for plan limits, also in localStorage.</li>
            <li>Rendered exports, held in memory until you close the tab.</li>
          </ul>
          <h3>Analytics</h3>
          <p>
            This build ships without third-party analytics or advertising scripts. Server logs may record the page you
            requested and an approximate region, as with any web server.
          </p>
          <h3>Your choices</h3>
          <p>
            You can clear all locally stored data by clearing site data for this domain. No deletion request is needed
            because no media or transcript is stored remotely.
          </p>
        </Prose>
      </main>
      <SiteFooter />
    </>
  );
}
