import Link from "next/link";
import { ArrowRight, Lock, Zap, Check } from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { Reveal, SectionHead } from "@/components/Sections";

export function PageHero({
  eyebrow,
  title,
  copy,
  cta,
  secondary,
}: {
  eyebrow: string;
  title: React.ReactNode;
  copy?: React.ReactNode;
  cta?: { href: string; label: string };
  secondary?: { href: string; label: string };
}) {
  return (
    <section className="relative overflow-hidden">
      <div className="pointer-events-none absolute right-[-6%] top-[-20%] h-[360px] w-[360px] rounded-full bg-[#c9f24d]/25 blur-[90px]" />
      <div className="pointer-events-none absolute left-[-8%] top-[10%] h-[300px] w-[300px] rounded-full bg-[#4b4ef0]/10 blur-[90px]" />
      <div className="relative mx-auto max-w-[900px] px-5 pb-10 pt-14 text-center">
        <div className="eyebrow mb-4 text-[#4b4ef0]">{eyebrow}</div>
        <h1 className="display-hero text-[#0e0f13]" style={{ fontSize: "clamp(34px, 5.4vw, 58px)" }}>
          {title}
        </h1>
        {copy && <p className="mx-auto mt-5 max-w-[620px] text-[16px] leading-relaxed text-[#54565e]">{copy}</p>}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
          <Link href={cta?.href || "/studio"} className="btn btn-primary">
            {cta?.label || "Clip a video free"} <ArrowRight size={15} />
          </Link>
          {secondary && (
            <Link href={secondary.href} className="btn btn-outline">
              {secondary.label}
            </Link>
          )}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12px] text-[#7b7d85]">
          <span className="inline-flex items-center gap-1"><Lock size={12} /> Nothing uploaded</span>
          <span className="inline-flex items-center gap-1"><Check size={12} /> No watermark</span>
          <span className="inline-flex items-center gap-1"><Zap size={12} /> No sign-up</span>
        </div>
      </div>
    </section>
  );
}

export function Prose({ children }: { children: React.ReactNode }) {
  return (
    <section className="mx-auto max-w-[760px] px-5 py-8">
      <div className="prose-copy">{children}</div>
    </section>
  );
}

export function CtaBand({ title = "Ready to try it on your own footage?" }: { title?: string }) {
  return (
    <section className="mx-auto max-w-[1240px] px-5 py-6">
      <Reveal>
        <div className="relative overflow-hidden rounded-3xl bg-[#0e0f13] px-6 py-12 text-center text-white">
          <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.07]" />
          <div className="pointer-events-none absolute left-1/2 top-0 h-[240px] w-[420px] -translate-x-1/2 rounded-full bg-[#c9f24d]/25 blur-[80px]" />
          <div className="relative">
            <h2 className="display-hero mx-auto max-w-[560px]" style={{ fontSize: "clamp(26px, 3.6vw, 40px)" }}>
              {title}
            </h2>
            <p className="mx-auto mt-3 max-w-[460px] text-[14px] text-white/60">
              Drop a long video, get ranked vertical clips with captions in about two minutes. Free, no watermark, no
              account.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <Link href="/studio" className="btn btn-lime">
                Open the studio <ArrowRight size={15} />
              </Link>
              <Link href="/examples" className="btn btn-ghost">
                See examples
              </Link>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

export function RelatedLinks({ links }: { links: { href: string; label: string }[] }) {
  return (
    <section className="mx-auto max-w-[1000px] px-5 py-10">
      <div className="eyebrow mb-3 text-[#8a8c94]">Keep reading</div>
      <div className="grid gap-2 sm:grid-cols-3">
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="group rounded-xl border hairline bg-white px-4 py-3 text-[13px] font-medium transition hover:-translate-y-0.5 hover:shadow-md"
          >
            {l.label}
            <ArrowRight size={13} className="ml-1 inline transition group-hover:translate-x-0.5" />
          </Link>
        ))}
      </div>
    </section>
  );
}

export function FeatureRows({ rows }: { rows: { title: string; body: string; bullets?: string[] }[] }) {
  return (
    <section className="mx-auto max-w-[900px] px-5 py-8">
      <div className="grid gap-3 sm:grid-cols-2">
        {rows.map((r, i) => (
          <Reveal key={r.title} delay={i * 60}>
            <div className="h-full rounded-2xl border hairline bg-white p-5">
              <h3 className="text-[15px] font-bold tracking-tight">{r.title}</h3>
              <p className="mt-1.5 text-[13.3px] leading-relaxed text-[#5c5e66]">{r.body}</p>
              {r.bullets && (
                <ul className="mt-3 space-y-1">
                  {r.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-1.5 text-[12.6px] text-[#3b3d45]">
                      <Check size={12} className="mt-0.5 shrink-0 text-[#6f9c0a]" />
                      {b}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

export { SectionHead };
