"use client";

import { PhoneClip } from "./PhoneClip";
import type { CaptionStyle } from "@/lib/types";

export function SceneStrip({
  start,
  end,
  caption,
  style = "bold",
  brand = "#c9f24d",
}: {
  start: number;
  end: number;
  caption?: string;
  style?: CaptionStyle;
  brand?: string;
}) {
  return (
    <section className="mx-auto max-w-[1240px] px-5 py-8">
      <div className="relative overflow-hidden rounded-3xl bg-[#0e0f13] p-6">
        <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.06]" />
        <div className="pointer-events-none absolute -left-16 -top-16 h-64 w-64 rounded-full bg-[#4b4ef0]/25 blur-3xl" />
        <div className="relative flex flex-col items-center gap-5 md:flex-row md:justify-center">
          <PhoneClip start={start} end={end} style={style} brand={brand} height={260} chrome label={caption} />
          <div className="max-w-[360px] text-center md:text-left">
            <div className="eyebrow mb-2 text-[#c9f24d]">Live preview</div>
            <p className="font-display text-[20px] font-extrabold leading-tight tracking-tight text-white">
              {caption || "Captions land word by word — and can be moved to any word."}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-1.5 md:justify-start">
              {["9:16 · 1080×1920", "word-level captions", "speaker-aware crop", "no watermark"].map((t) => (
                <span key={t} className="chip chip-dark">{t}</span>
              ))}
            </div>
            <p className="mt-4 text-[12.5px] leading-relaxed text-white/50">
              Rendered on this device from the built-in demo episode. Nothing was uploaded to show you this.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
