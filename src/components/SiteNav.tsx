"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Menu, X, ChevronDown, Sparkles, MonitorDown } from "lucide-react";
import { Logo } from "./Logo";
import { useStudio } from "@/lib/store";

const LINKS = [
  {
    label: "Product",
    items: [
      { href: "/#how", label: "How it works", desc: "Three steps, two minutes" },
      { href: "/#features", label: "Features", desc: "Reframe, captions, brand kit" },
      { href: "/#compare", label: "Why local", desc: "ClipForge vs upload-first" },
      { href: "/examples", label: "Examples", desc: "Real clip output" },
    ],
  },
  {
    label: "Use cases",
    items: [
      { href: "/podcast-clip-maker", label: "Podcasters", desc: "One episode, a week of shorts" },
      { href: "/youtube-to-shorts", label: "YouTubers & streamers", desc: "Long VOD to vertical" },
      { href: "/ai-clipping-for-clippers", label: "Clippers", desc: "Volume campaigns" },
    ],
  },
  { label: "Pricing", href: "/pricing" },
  { label: "TikTok check", href: "/tiktok-community-guidelines-checker" },
  { label: "Download", href: "/download" },
  { label: "Support", href: "/support" },
];

export function SiteNav({ variant = "light" }: { variant?: "light" | "dark" }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const { plan } = useStudio();
  const dark = variant === "dark";

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`sticky top-0 z-50 transition-all ${
        dark
          ? "bg-[#0e0f13]/85 text-white backdrop-blur-xl"
          : scrolled
            ? "bg-[#f7f6f2]/85 backdrop-blur-xl border-b hairline"
            : "bg-transparent"
      }`}
    >
      <div className="mx-auto flex h-[68px] max-w-[1240px] items-center gap-7 px-5">
        <Link href="/" className="shrink-0" aria-label="ClipForge home">
          <Logo dark={dark} size={19} />
        </Link>

        <nav className="hidden items-center gap-1 lg:flex">
          {LINKS.map((l) =>
            l.items ? (
              <div
                key={l.label}
                className="relative"
                onMouseEnter={() => setMenu(l.label)}
                onMouseLeave={() => setMenu(null)}
              >
                <button
                  className={`flex items-center gap-1 rounded-full px-3 py-2 text-[13.5px] font-medium transition ${
                    dark ? "text-white/80 hover:text-white" : "text-[#3b3d45] hover:text-[#0e0f13]"
                  }`}
                  onClick={() => setMenu(menu === l.label ? null : l.label)}
                  aria-expanded={menu === l.label}
                >
                  {l.label}
                  <ChevronDown size={13} className={`transition ${menu === l.label ? "rotate-180" : ""}`} />
                </button>
                {menu === l.label && (
                  <div className="absolute left-0 top-full w-[320px] pt-2">
                    <div className="anim-swap overflow-hidden rounded-2xl border border-black/10 bg-white p-2 shadow-[0_24px_60px_-20px_rgba(14,15,19,0.35)]">
                      {l.items.map((it) => (
                        <Link
                          key={it.href}
                          href={it.href}
                          className="block rounded-xl px-3 py-2.5 hover:bg-[#f4f3ee]"
                          onClick={() => setMenu(null)}
                        >
                          <div className="text-[13.5px] font-semibold text-[#0e0f13]">{it.label}</div>
                          <div className="text-[12px] text-[#71737c]">{it.desc}</div>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <Link
                key={l.href}
                href={l.href!}
                className={`rounded-full px-3 py-2 text-[13.5px] font-medium transition ${
                  dark ? "text-white/80 hover:text-white" : "text-[#3b3d45] hover:text-[#0e0f13]"
                }`}
              >
                {l.label}
              </Link>
            ),
          )}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <Link
            href="/studio"
            className={`hidden text-[13.5px] font-medium sm:block ${dark ? "text-white/70 hover:text-white" : "text-[#5a5c64] hover:text-[#0e0f13]"}`}
          >
            Open studio
          </Link>
          <Link
            href="/download"
            className={`hidden items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition sm:flex ${
              dark
                ? "border-white/20 text-white/80 hover:border-white/40 hover:text-white"
                : "border-black/15 text-[#3b3d45] hover:border-black/35 hover:text-[#0e0f13]"
            }`}
            title="Download the Windows app"
          >
            <MonitorDown size={13} /> .exe
          </Link>
          <Link href="/studio" className={`btn ${dark ? "btn-lime" : "btn-primary"} btn-sm`}>
            <Sparkles size={14} />
            Clip a video
          </Link>
          {plan === "pro" && (
            <span className="hidden rounded-full border border-[#c9f24d]/40 bg-[#c9f24d]/15 px-2 py-1 text-[10px] font-bold tracking-wider text-[#5d7a0a] md:block">
              PRO
            </span>
          )}
          <button
            className={`btn btn-icon lg:hidden ${dark ? "text-white" : "text-[#0e0f13]"}`}
            onClick={() => setOpen(!open)}
            aria-label="Menu"
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {open && (
        <div className={`lg:hidden ${dark ? "bg-[#0e0f13]" : "bg-[#f7f6f2]"} border-t hairline`}>
          <div className="mx-auto max-w-[1240px] px-5 py-4">
            {LINKS.map((l) =>
              l.items ? (
                <div key={l.label} className="py-2">
                  <div className="eyebrow text-[#8a8c94]">{l.label}</div>
                  {l.items.map((it) => (
                    <Link key={it.href} href={it.href} className="block py-1.5 text-[14px]" onClick={() => setOpen(false)}>
                      {it.label}
                    </Link>
                  ))}
                </div>
              ) : (
                <Link key={l.href} href={l.href!} className="block py-2 text-[14px] font-medium" onClick={() => setOpen(false)}>
                  {l.label}
                </Link>
              ),
            )}
            <Link href="/studio" className="btn btn-primary mt-3 w-full" onClick={() => setOpen(false)}>
              Clip a video — free
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
