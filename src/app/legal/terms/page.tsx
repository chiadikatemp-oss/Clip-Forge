import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { Prose } from "@/components/PageParts";

export const metadata: Metadata = {
  title: "Terms of use",
  description: "The terms for using ClipForge: your responsibilities for the footage you clip, ownership of exports, and the limits of the free plan.",
};

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <Prose>
          <h2>Terms of use</h2>
          <p>Last updated: December 2026</p>
          <h3>1. What ClipForge does</h3>
          <p>
            ClipForge is a local video clipping tool. It analyses media you provide, selects candidate moments and renders
            vertical clips with captions on your device.
          </p>
          <h3>2. Your content and permissions</h3>
          <p>
            You must own the footage you clip, or have permission to repurpose it. ClipForge does not download
            third-party videos on your behalf. Responsibility for rights, music, likeness and platform rules rests with
            you.
          </p>
          <h3>3. Ownership of exports</h3>
          <p>
            Clips you export are yours. No watermark is added and no attribution is required. Because renders happen
            locally, we cannot revoke or delete them.
          </p>
          <h3>4. Plans</h3>
          <p>
            The free plan covers three source videos per month up to 60 minutes each with unlimited exports. Pro adds
            higher limits and features. In this build, plan state is enforced locally on your device.
          </p>
          <h3>5. No warranty</h3>
          <p>
            The software is provided “as is”. Browser support for encoding varies; always review exports before
            publishing.
          </p>
        </Prose>
      </main>
      <SiteFooter />
    </>
  );
}
