"use client";

import { useState } from "react";
import { ChevronDown, ExternalLink, MessageCircle, Wrench, Cpu, Volume2, Captions, HardDrive } from "lucide-react";

const ISSUES = [
  {
    icon: HardDrive,
    q: "The video won't open",
    a: "Most often the codec is not one your browser decodes — HEVC/H.265 from iPhones, ProRes or DNxHD. Re-wrap with H.264 (HandBrake, or `ffmpeg -i in.mov -c:v libx264 -c:a aac out.mp4`) and it will open instantly. MKV usually works if the video inside is H.264.",
  },
  {
    icon: Cpu,
    q: "Analysis or export is slow",
    a: "Everything renders on your CPU, so a 45-second 1080p clip takes roughly real time on a laptop. Close other heavy tabs, use Chrome or Edge, and prefer 720p exports for review passes. Four-hour files need Pro and a machine with 16 GB of RAM.",
  },
  {
    icon: Volume2,
    q: "Audio is out of sync in a download",
    a: "Earliest MP4 recorder implementations drop the first audio frames. Re-export once — the recorder syncs to the audio clock after the first pass. If it persists, export as WebM (VP9/Opus), which timestamps audio more reliably in Firefox.",
  },
  {
    icon: Captions,
    q: "Captions look wrong",
    a: "Each style ships with a local font, so exports match the preview exactly. If text overflows, shorten the clip title or switch from Bold to Box — Box wraps at word boundaries. Safe-zone guides show where platform chrome will cover the frame.",
  },
  {
    icon: Wrench,
    q: "The tab crashed mid-render",
    a: "That is the browser reclaiming memory from the canvas buffers. Reload, pick a shorter clip, or drop the export resolution. Your project settings and plan survive reloads; the footage does not — reattach the file.",
  },
  {
    icon: MessageCircle,
    q: "I need a feature or hit a real bug",
    a: "Open an issue on the GitHub repository with browser, OS, file duration and resolution. Video failing to open is usually solved fastest by telling us the codec from `ffprobe` output.",
  },
];

export function SupportFaq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section className="mx-auto max-w-[900px] px-5 pb-14">
      <div className="divide-y divide-black/8 overflow-hidden rounded-2xl border hairline bg-white">
        {ISSUES.map((it, i) => (
          <div key={it.q}>
            <button
              onClick={() => setOpen(open === i ? null : i)}
              className="flex w-full items-center gap-3 px-5 py-4 text-left"
              aria-expanded={open === i}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#f4f3ee]">
                <it.icon size={15} />
              </span>
              <span className="flex-1 text-[14.5px] font-semibold">{it.q}</span>
              <ChevronDown size={16} className={`shrink-0 transition ${open === i ? "rotate-180" : ""}`} />
            </button>
            {open === i && <div className="anim-swap px-5 pb-5 pl-16 text-[13.5px] leading-relaxed text-[#5c5e66]">{it.a}</div>}
          </div>
        ))}
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <a
          href="https://github.com/chiadikatemp-oss/Clip-Forge/issues"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between rounded-2xl border hairline bg-white px-4 py-3 transition hover:-translate-y-0.5 hover:shadow-md"
        >
          <div>
            <div className="text-[13.5px] font-semibold">Report an issue</div>
            <div className="text-[12px] text-[#7b7d85]">GitHub · public tracker</div>
          </div>
          <ExternalLink size={15} />
        </a>
        <div className="rounded-2xl border border-[#c9f24d]/50 bg-[#c9f24d]/15 px-4 py-3">
          <div className="text-[13.5px] font-semibold">Desktop app</div>
          <div className="text-[12px] text-[#5c5e66]">Windows installer + portable build, fully offline, exports to Downloads/ClipForge.</div>
          <a href="/download" className="mt-1.5 inline-block text-[12.5px] font-semibold underline decoration-2 underline-offset-2">
            Download ClipForge.exe →
          </a>
        </div>
      </div>
    </section>
  );
}
