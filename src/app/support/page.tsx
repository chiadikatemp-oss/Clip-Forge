import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { PageHero, RelatedLinks } from "@/components/PageParts";
import { SupportFaq } from "@/components/SupportFaq";

export const metadata: Metadata = {
  title: "Help & support — fixes for common clipping issues",
  description:
    "Quick fixes for ClipForge: video won't open, export is slow, audio is out of sync, captions look wrong, or the browser runs out of memory.",
  alternates: { canonical: "/support" },
};

export default function Page() {
  return (
    <>
      <SiteNav />
      <main>
        <PageHero
          eyebrow="Support"
          title={<>Something not behaving? <span className="font-serif-i">Start here.</span></>}
          copy="ClipForge runs entirely in your browser, so almost every issue is a browser, codec or memory problem — and most have a one-minute fix."
        />
        <SupportFaq />
        <RelatedLinks
          links={[
            { href: "/#faq", label: "Product FAQ" },
            { href: "/about", label: "How it's built" },
            { href: "/studio", label: "Back to the studio" },
          ]}
        />
      </main>
      <SiteFooter />
    </>
  );
}
