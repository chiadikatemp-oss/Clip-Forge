import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowRight,
  Check,
  Cpu,
  Download,
  FileVideo,
  HardDrive,
  Lock,
  MonitorPlay,
  ShieldAlert,
  Terminal,
  WifiOff,
  Bug,
} from "lucide-react";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { TARGETS, VERSION, downloadUrl, RELEASES_URL, ACTIONS_URL } from "@/lib/downloads";

export const metadata: Metadata = {
  title: "Download ClipForge for Windows",
  description:
    "Download the ClipForge desktop app for Windows. Free, no watermark, works fully offline — every video is decoded, clipped and rendered on your own machine.",
  alternates: { canonical: "/download" },
};


export default function DownloadPage() {
  const setup = TARGETS[0];
  const portable = TARGETS[1];
  const others = TARGETS.slice(2);

  return (
    <>
      <SiteNav />
      <main>
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute right-[-6%] top-[-24%] h-[380px] w-[380px] rounded-full bg-[#c9f24d]/25 blur-[90px]" />
          <div className="pointer-events-none absolute left-[-8%] top-[12%] h-[300px] w-[300px] rounded-full bg-[#4b4ef0]/10 blur-[90px]" />
          <div className="relative mx-auto max-w-[1100px] px-5 pb-10 pt-14">
            <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
              <div>
                <div className="mb-4 inline-flex items-center gap-2 rounded-full border hairline bg-white/70 px-3 py-1.5 text-[11.5px] font-medium backdrop-blur">
                  <MonitorPlay size={13} /> Desktop app · v{VERSION} · Windows 10/11
                </div>
                <h1 className="display-hero" style={{ fontSize: "clamp(34px, 5.2vw, 58px)" }}>
                  ClipForge for <span className="font-serif-i">Windows</span>
                </h1>
                <p className="mt-4 max-w-[520px] text-[16px] leading-relaxed text-[#54565e]">
                  The same studio you can use in a browser, packaged as a normal app. Double-click it, open a video,
                  export clips. No install of Python, ffmpeg or a model — and no internet needed once it is installed.
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-2.5">
                  <a href={downloadUrl(setup)} className="btn btn-primary" download>
                    <Download size={16} /> Download .exe · {setup.size}
                  </a>
                  <Link href="/studio" className="btn btn-outline">
                    Use it in the browser <ArrowRight size={15} />
                  </Link>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] text-[#7b7d85]">
                  <span className="inline-flex items-center gap-1"><Check size={12} /> Free, no watermark</span>
                  <span className="inline-flex items-center gap-1"><WifiOff size={12} /> Works offline</span>
                  <span className="inline-flex items-center gap-1"><Lock size={12} /> Nothing uploaded</span>
                </div>

                <div className="mt-6 rounded-xl border border-[#ffb020]/40 bg-[#fff6e6] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#7a5400]">
                  <span className="mr-1 inline-flex items-center gap-1 font-semibold"><ShieldAlert size={13} /> Unsigned build</span>
                  Windows SmartScreen will warn on first run. Click <em>More info → Run anyway</em>. That is normal
                  for a self-built free tool; the source and the build recipe are public.
                </div>
              </div>

              <div className="relative">
                <div className="rounded-[26px] border border-black/10 bg-[#0e0f13] p-3 shadow-[0_40px_90px_-40px_rgba(0,0,0,.7)]">
                  <div className="mb-2 flex items-center gap-1.5 px-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                    <span className="ml-2 text-[10px] text-white/40">ClipForge — local studio</span>
                    <span className="ml-auto rounded bg-[#c9f24d]/15 px-1.5 py-0.5 text-[8.5px] font-bold tracking-wide text-[#c9f24d]">
                      DESKTOP
                    </span>
                  </div>
                  <div className="grid grid-cols-[0.8fr_1.4fr_0.8fr] gap-1.5">
                    <div className="space-y-1.5">
                      {[94, 91, 88, 86].map((s, i) => (
                        <div key={s} className={`rounded-lg border p-1.5 ${i === 0 ? "border-[#c9f24d]/60 bg-[#c9f24d]/10" : "border-white/10 bg-white/[0.03]"}`}>
                          <div className="flex items-center gap-1">
                            <span className="rounded bg-[#c9f24d] px-1 text-[8px] font-bold text-[#10120a]">{s}</span>
                            <span className="h-1 flex-1 rounded bg-white/20" />
                          </div>
                          <div className="mt-1 h-1 w-4/5 rounded bg-white/10" />
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-center rounded-lg bg-[#08090d]">
                      <div className="relative aspect-[9/16] w-[86%] overflow-hidden rounded-md bg-gradient-to-b from-[#123c46] to-[#0b1f2a]">
                        <div className="absolute inset-x-2 top-8 h-16 rounded-full bg-[#08222b]" />
                        <div className="absolute inset-x-2 bottom-6 text-center font-caption text-[11px] leading-tight text-white">
                          ZERO TO <span className="text-[#c9f24d]">40K</span> USERS
                        </div>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-1.5">
                        <div className="h-1 w-2/3 rounded bg-white/20" />
                        <div className="mt-1 grid grid-cols-3 gap-1">
                          {["9:16", "1:1", "16:9"].map((a) => (
                            <span key={a} className="rounded bg-white/10 py-0.5 text-center text-[6.5px] text-white/60">{a}</span>
                          ))}
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-1.5">
                        <div className="text-[6.5px] uppercase tracking-wide text-white/30">Captions</div>
                        <div className="mt-1 font-caption text-[10px] text-white">Bold · Box · Glow</div>
                      </div>
                      <div className="rounded-lg bg-[#c9f24d] px-1.5 py-1 text-center text-[7.5px] font-bold text-[#10120a]">
                        EXPORT MP4
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[8.5px] text-white/45">
                    <span>3 clips · 1080p · no watermark</span>
                    <span className="flex items-center gap-1 text-[#c9f24d]"><HardDrive size={9} /> Downloads/ClipForge</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* what's inside */}
        <section className="mx-auto max-w-[1100px] px-5 py-10">
          <div className="grid gap-3 md:grid-cols-3">
            {[
              {
                icon: Cpu,
                title: "Batteries included",
                body: "Electron + the compiled studio, the caption fonts and the ffmpeg engine are all inside the installer. Nothing downloads on first run.",
              },
              {
                icon: FileVideo,
                title: "Drag any video onto it",
                body: "MP4, MOV, MKV, WebM. Files are opened from disk, so a 4 GB recording starts instantly instead of uploading.",
              },
              {
                icon: HardDrive,
                title: "Exports where you expect",
                body: "Finished MP4s land in Downloads/ClipForge, with .srt, .ass, FCPXML and EDL next to them. Open the folder from the File menu.",
              },
            ].map((f) => (
              <div key={f.title} className="rounded-2xl border hairline bg-white p-5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#0e0f13] text-[#c9f24d]">
                  <f.icon size={16} />
                </span>
                <h3 className="mt-3.5 text-[14.5px] font-bold">{f.title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[#5c5e66]">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* tiktok checker callout */}
        <section className="mx-auto max-w-[1100px] px-5 pb-8">
          <Link
            href="/tiktok-community-guidelines-checker"
            className="group flex flex-col items-start justify-between gap-3 rounded-2xl border-2 border-[#fe2c55]/25 bg-white px-5 py-4 transition hover:-translate-y-0.5 hover:shadow-[0_24px_60px_-40px_rgba(14,15,19,.45)] sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#fe2c55] text-white">
                <ShieldAlert size={18} />
              </span>
              <div>
                <div className="text-[14px] font-bold tracking-tight">
                  Built in: TikTok community-guidelines checker
                </div>
                <div className="mt-0.5 text-[12.5px] leading-relaxed text-[#6d6f78]">
                  Every clip scored for posting risk, swearing bleeped with one click, safe zones drawn over the
                  real TikTok chrome, and a ready-to-paste caption.
                </div>
              </div>
            </div>
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#0e0f13] px-3.5 py-2 text-[12px] font-semibold text-white">
              See how it works <ArrowRight size={13} />
            </span>
          </Link>
        </section>

        {/* install steps */}
        <section className="mx-auto max-w-[1100px] px-5 pb-8">
          <div className="rounded-2xl border hairline bg-white p-6">
            <div className="eyebrow mb-4 text-[#4b4ef0]">Install</div>
            <div className="grid gap-5 md:grid-cols-3">
              {[
                ["1", "Download the .exe", `Grab ClipForge-Setup-${VERSION}.exe above. It is about ${setup.size.replace("~", "")}.`],
                ["2", "Run it", "SmartScreen may say “unknown publisher”. Choose More info → Run anyway. The installer does not need admin rights."],
                ["3", "Open a video", "File → Open video (Ctrl+O), or drop a file onto the window. Pick clips, export."],
              ].map(([n, t, d]) => (
                <div key={n} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0e0f13] text-[11px] font-bold text-[#c9f24d]">
                    {n}
                  </span>
                  <div>
                    <div className="text-[13.5px] font-semibold">{t}</div>
                    <p className="mt-1 text-[12.6px] leading-relaxed text-[#5c5e66]">{d}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* other platforms + alternatives */}
        <section className="mx-auto max-w-[1100px] px-5 pb-14">
          <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="rounded-2xl border hairline bg-white p-5">
              <div className="eyebrow mb-3 text-[#8a8c94]">Other builds</div>
              <div className="space-y-2">
                {[portable, ...others].map((t) => (
                  <div key={t.id} className="flex items-center gap-3 rounded-xl border hairline bg-[#fbfaf7] px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold">{t.name}</div>
                      <div className="truncate text-[11.5px] text-[#7b7d85]">{t.note}</div>
                    </div>
                    <a
                      href={downloadUrl(t)}
                      className="btn btn-outline btn-sm shrink-0"
                      download
                    >
                      <Download size={12} /> {t.size}
                    </a>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[11.5px] leading-relaxed text-[#8a8c94]">
                macOS and Linux builds are produced by the same workflow on demand:{" "}
                <a className="underline decoration-[#c9f24d] decoration-2 underline-offset-2" href={ACTIONS_URL} target="_blank" rel="noreferrer">
                  run desktop.yml
                </a>
                . If a direct link 404s, the latest artefacts are on the{" "}
                <a className="underline decoration-[#c9f24d] decoration-2 underline-offset-2" href={RELEASES_URL} target="_blank" rel="noreferrer">
                  releases page
                </a>
                .
              </p>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-[#0e0f13] bg-[#0e0f13] p-5 text-white">
                <div className="flex items-center gap-2">
                  <Terminal size={14} className="text-[#c9f24d]" />
                  <span className="text-[13px] font-semibold">Prefer the command line?</span>
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-white/55">
                  The original Python clipper is still in the repo for batch jobs and servers.
                </p>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-black/45 p-2.5 text-[10.5px] leading-relaxed text-[#c9f24d]">
{`python clipforge.py -i talk.mp4 \\
  -o clips --model base --clips 3`}
                </pre>
                <Link href="/support" className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#c9f24d]">
                  CLI docs <ArrowRight size={11} />
                </Link>
              </div>
              <div className="rounded-2xl border hairline bg-white p-5">
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  <Bug size={14} /> Something wrong?
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-[#5c5e66]">
                  If the app shows “could not start”, reinstall. For a codec Windows cannot decode, re-wrap to H.264.
                </p>
                <Link href="/support" className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-semibold">
                  Troubleshooting <ArrowRight size={11} />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
