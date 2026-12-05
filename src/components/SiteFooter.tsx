import Link from "next/link";
import { Logo } from "./Logo";

const COLS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/studio", label: "Open studio" },
      { href: "/download", label: "Download the .exe" },
      { href: "/tiktok-community-guidelines-checker", label: "TikTok guidelines checker" },
      { href: "/examples", label: "Examples" },
      { href: "/pricing", label: "Pricing" },
      { href: "/#features", label: "Features" },
      { href: "/#compare", label: "Why local" },
    ],
  },
  {
    title: "Use cases",
    links: [
      { href: "/podcast-clip-maker", label: "Podcast clip maker" },
      { href: "/youtube-to-shorts", label: "YouTube to Shorts" },
      { href: "/ai-clipping-for-clippers", label: "For clippers" },
      { href: "/how-to-turn-long-videos-into-shorts", label: "Clip guide" },
    ],
  },
  {
    title: "Compare",
    links: [
      { href: "/opus-clip-alternative", label: "vs OpusClip" },
      { href: "/about", label: "How it's built" },
    ],
  },
  {
    title: "Support",
    links: [
      { href: "/support", label: "Help & support" },
      { href: "/#faq", label: "FAQ" },
      { href: "/about", label: "About us" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t hairline bg-[#f2f1eb]">
      <div className="mx-auto max-w-[1240px] px-5 py-14">
        <div className="grid gap-10 md:grid-cols-[1.4fr_repeat(4,1fr)]">
          <div>
            <Logo size={18} />
            <p className="mt-4 max-w-[260px] text-[12.5px] leading-relaxed text-[#6d6f78]">
              Free AI clipping that runs on your own machine. Turn one long video into a week of vertical shorts — no
              upload, no watermark, no limits worth worrying about.
            </p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {["Runs locally", "No watermark", "Open source"].map((t) => (
                <span key={t} className="rounded-full border hairline bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#6d6f78]">
                  {t}
                </span>
              ))}
            </div>
          </div>
          {COLS.map((c) => (
            <div key={c.title}>
              <div className="eyebrow mb-3 text-[#8a8c94]">{c.title}</div>
              <ul className="space-y-2">
                {c.links.map((l) => (
                  <li key={l.href + l.label}>
                    <Link href={l.href} className="text-[12.8px] text-[#4c4e56] transition hover:text-[#0e0f13]">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t hairline pt-6 text-[11.5px] text-[#8a8c94] sm:flex-row sm:items-center">
          <div>© {new Date().getFullYear()} ClipForge. Clip videos you own or have permission to repurpose.</div>
          <div className="flex items-center gap-4">
            <Link href="/legal/privacy" className="hover:text-[#0e0f13]">Privacy</Link>
            <Link href="/legal/terms" className="hover:text-[#0e0f13]">Terms</Link>
            <span className="text-[#b3b1a9]">v1.0</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
