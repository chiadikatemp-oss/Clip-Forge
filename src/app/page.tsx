import Link from "next/link";
import { ArrowRight, Lock, Palette, ServerOff, ArrowUpRight, Play, MonitorDown } from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { HeroDock } from "@/components/HeroDock";
import { HeroUploader } from "@/components/uploader/DropZone";
import { Audiences, BriefSection, Compare, Faq, FeatureGrid, FinalCta, HowItWorks, Reveal } from "@/components/Sections";

export default function Home() {
  return (
    <>
      <SiteNav />
      <main>
        {/* ---------------------------------------------------------------- hero */}
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-gradient-to-b from-[#eceae3] to-transparent" />
          <div className="pointer-events-none absolute right-[-10%] top-[-12%] h-[420px] w-[420px] rounded-full bg-[#c9f24d]/25 blur-[90px]" />
          <div className="pointer-events-none absolute left-[-8%] top-[8%] h-[320px] w-[320px] rounded-full bg-[#4b4ef0]/10 blur-[90px]" />

          <div className="relative mx-auto max-w-[1240px] px-5 pb-14 pt-10 lg:pt-16">
            <div className="grid items-start gap-10 lg:grid-cols-[1.02fr_0.98fr]">
              <div>
                <Reveal>
                  <div className="mb-5 inline-flex items-center gap-2 rounded-full border hairline bg-white/70 px-3 py-1.5 text-[11.5px] font-medium backdrop-blur">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#c9f24d] text-[#10120a]">
                      <Lock size={9} />
                    </span>
                    Zero upload wait · Local files stay on your device
                  </div>
                </Reveal>
                <Reveal delay={60}>
                  <h1 className="display-hero text-[#0e0f13]" style={{ fontSize: "clamp(40px, 6.2vw, 74px)" }}>
                    Turn long videos into{" "}
                    <span className="relative inline-block">
                      <span className="relative z-10 font-serif-i">viral shorts</span>
                      <span className="absolute inset-x-0 bottom-[0.08em] z-0 h-[0.24em] bg-[#c9f24d]" />
                    </span>
                  </h1>
                </Reveal>
                <Reveal delay={120}>
                  <p className="mt-5 max-w-[530px] text-[16px] leading-relaxed text-[#54565e]">
                    ClipForge finds your strongest moments, reframes to 9:16 with active-speaker tracking, and writes
                    word-by-word captions — so one video becomes a week of shorts.
                  </p>
                </Reveal>
                <Reveal delay={180}>
                  <div className="mt-7 max-w-[480px]">
                    <HeroUploader />
                  </div>
                </Reveal>
                <Reveal delay={240}>
                  <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                    {[
                      { icon: ServerOff, label: "0 bytes uploaded" },
                      { icon: Palette, label: "No watermark" },
                      { icon: Play, label: "Starts instantly" },
                    ].map((f) => (
                      <span key={f.label} className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#6d6f78]">
                        <f.icon size={13} className="text-[#0e0f13]" />
                        {f.label}
                      </span>
                    ))}
                  </div>
                </Reveal>
              </div>

              <Reveal delay={140}>
                <div className="relative">
                  <div className="absolute -inset-4 rounded-[34px] bg-white/40 blur-2xl" />
                  <div className="relative">
                    <HeroDock />
                  </div>
                  <Link
                    href="/examples"
                    className="mt-4 flex items-center justify-between rounded-2xl border hairline bg-white px-4 py-3 text-[12.5px] transition hover:-translate-y-0.5 hover:shadow-lg"
                  >
                    <span className="font-medium text-[#3b3d45]">
                      Exports 1080p MP4 for Shorts, Reels &amp; TikTok · .srt &amp; XML included
                    </span>
                    <ArrowUpRight size={15} className="shrink-0" />
                  </Link>
                </div>
              </Reveal>
            </div>

            {/* stat strip */}
            <Reveal delay={200}>
              <div className="mt-12 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border hairline bg-black/8 sm:grid-cols-4">
                {[
                  { big: "15", small: "ranked clips per long video" },
                  { big: "0 bytes", small: "of your video uploaded" },
                  { big: "1080p", small: "MP4, no watermark" },
                  { big: "3 / month", small: "free videos up to 60 min" },
                ].map((s) => (
                  <div key={s.big} className="bg-[#fbfaf7] px-5 py-5">
                    <div className="font-display text-[22px] font-extrabold tracking-tight">{s.big}</div>
                    <div className="mt-0.5 text-[12px] text-[#7b7d85]">{s.small}</div>
                  </div>
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        <section className="mx-auto max-w-[1240px] px-5 pt-4">
          <Link
            href="/download"
            className="group flex flex-col items-start justify-between gap-4 rounded-2xl border hairline bg-white px-5 py-4 transition hover:-translate-y-0.5 hover:shadow-[0_24px_60px_-40px_rgba(14,15,19,.45)] sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0e0f13] text-[#c9f24d]">
                <MonitorDown size={18} />
              </span>
              <div>
                <div className="text-[14.5px] font-bold tracking-tight">
                  Want it as a normal Windows app? <span className="text-[#7b7d85] font-medium">Download ClipForge.exe</span>
                </div>
                <div className="mt-0.5 text-[12.5px] text-[#6d6f78]">
                  Installer or portable build · works offline · nothing uploaded · unsigned (SmartScreen → More info → Run anyway)
                </div>
                <div className="mt-1 text-[12px] text-[#6d6f78]">
                  Now with the{" "}
                  <Link href="/tiktok-community-guidelines-checker" className="font-semibold underline decoration-2 underline-offset-2">
                    TikTok community-guidelines checker
                  </Link>{" "}
                  built in.
                </div>
              </div>
            </div>
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#c9f24d] px-3.5 py-2 text-[12.5px] font-semibold text-[#10120a] transition group-hover:gap-2.5">
              Get the .exe <ArrowRight size={14} />
            </span>
          </Link>
        </section>

        <HowItWorks />
        <BriefSection />
        <FeatureGrid />
        <Compare />
        <Audiences />
        <Faq />
        <FinalCta />
      </main>
      <SiteFooter />
    </>
  );
}
