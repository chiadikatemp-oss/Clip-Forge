"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DEMO, paintDemoFrame, demoClipWords } from "@/lib/demo";
import { CAPTION_STYLES, type CaptionStyle } from "@/lib/types";

type Props = {
  start: number;
  end: number;
  style?: CaptionStyle;
  brand?: string;
  label?: string;
  height?: number;
  playing?: boolean;
  loopStart?: number;
  className?: string;
  chrome?: boolean;
};

/** A phone-shaped preview of a clip, painted locally on a canvas. */
export function PhoneClip({
  start,
  end,
  style = "bold",
  brand = "#c9f24d",
  label,
  height = 420,
  playing = true,
  className = "",
  chrome = true,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [t, setT] = useState(start);
  const words = useMemo(() => demoClipWords(start, end), [start, end]);
  const meta = CAPTION_STYLES.find((s) => s.id === style) || CAPTION_STYLES[0];
  const width = height * (9 / 16);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const startedAt = performance.now();
    const span = Math.max(1, end - start);
    const tick = (now: number) => {
      const el = ((now - startedAt) / 1000) % span;
      setT(start + el);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, start, end]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    c.width = 360;
    c.height = 640;
    const ctx = c.getContext("2d")!;
    paintDemoFrame(ctx, c.width, c.height, t, { labels: !chrome });
  }, [t, chrome]);

  const active = words.filter((w) => w.start <= t + 0.12).slice(-3);
  const capitalise = (s: string) => (meta.uppercase ? s.toUpperCase() : s);

  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-[22px] bg-[#05060a] phone-shadow ${className}`}
      style={{ width, height }}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full object-cover" />

      {chrome && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/55 to-transparent" />
          <div className="absolute left-2.5 top-2 flex items-center gap-1 rounded-md bg-black/45 px-1.5 py-0.5 text-[8px] font-semibold text-white/85 backdrop-blur">
            <span className="h-1 w-1 rounded-full bg-[#c9f24d]" /> 1080p
          </div>
          <div className="absolute right-2.5 top-2 rounded-md bg-black/45 px-1.5 py-0.5 text-[8px] font-semibold tabular-nums text-white/85 backdrop-blur">
            {Math.round(end - start)}s
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/65 to-transparent" />
          <div className="absolute inset-x-2.5 bottom-2 flex items-end justify-between">
            <div className="text-[8px] font-semibold text-white/70">@clipforge</div>
            <div className="text-[8px] text-white/50">Original audio</div>
          </div>
        </>
      )}

      <div
        className="absolute inset-x-0 px-3 text-center"
        style={{ bottom: height * 0.19 }}
      >
        <div
          style={{
            ...meta.stage,
            fontSize: height * 0.052,
            lineHeight: 1.15,
            letterSpacing: meta.stage.letterSpacing,
          }}
          className="inline-block"
        >
          {active.length === 0 ? (
            <span style={{ opacity: 0.5 }}>{label || "…"}</span>
          ) : (
            active.map((w, i) => {
              const spoken = t >= w.start;
              const current = i === active.length - 1;
              return (
                <span
                  key={`${w.text}-${i}`}
                  style={{
                    marginRight: "0.26em",
                    background: meta.box ? (current ? brand : "rgba(14,15,19,.72)") : undefined,
                    padding: meta.box ? "0.04em 0.22em" : undefined,
                    borderRadius: meta.box ? "0.18em" : undefined,
                    color: meta.box
                      ? current
                        ? "#0e0f13"
                        : "#fff"
                      : current
                        ? brand
                        : spoken
                          ? meta.color
                          : "rgba(255,255,255,.6)",
                    display: "inline-block",
                  }}
                >
                  {capitalise(w.text)}
                </span>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function PhoneShell({
  children,
  height,
  className = "",
}: {
  children: React.ReactNode;
  height: number;
  className?: string;
}) {
  return (
    <div
      className={`relative rounded-[26px] border border-white/10 bg-[#16181e] p-[5px] shadow-[0_40px_80px_-30px_rgba(9,10,14,.7)] ${className}`}
      style={{ height: height + 10 }}
    >
      {children}
    </div>
  );
}

/** "Scanning…" style progress strip used in the hero dock. */
export function ScanTicker({ progress, label }: { progress: number; label: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[11px] text-white/75">
      <span className="anim-float inline-block h-1.5 w-1.5 rounded-full bg-[#c9f24d]" />
      <span className="max-w-[220px] truncate">{label}</span>
      <div className="h-1 w-16 overflow-hidden rounded-full bg-white/15">
        <div className="h-full rounded-full bg-[#c9f24d] transition-all duration-500" style={{ width: `${progress}%` }} />
      </div>
      <span className="tabular-nums text-white/50">{Math.round(progress)}%</span>
    </div>
  );
}

export { DEMO };
