"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Download,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  Loader2,
  Lock,
  MessageSquare,
  Sparkles,
  Zap,
  X,
} from "lucide-react";
import type { Clip } from "@/lib/types";
import { fmtBytes, fmtTime } from "@/lib/format";
import { download } from "@/lib/export";

export type ExportJob = {
  id: string;
  clipId: string;
  title: string;
  status: "queued" | "rendering" | "done" | "error";
  pct: number;
  note?: string;
  engine?: "canvas" | "ffmpeg";
  blob?: Blob;
  url?: string;
  size?: number;
  ms?: number;
  ext?: string;
  error?: string;
};

export function ExportPanel({
  jobs,
  onClose,
  onRetry,
  pro,
  onUpgrade,
  native,
}: {
  jobs: ExportJob[];
  onClose: () => void;
  onRetry: (j: ExportJob) => void;
  pro: boolean;
  onUpgrade: () => void;
  native?: { version: string; exportsDir: string } | null;
}) {
  const active = jobs.filter((j) => j.status === "rendering" || j.status === "queued");
  const done = jobs.filter((j) => j.status === "done");
  const featured = jobs.find((j) => j.url);

  return (
    <div className="flex h-full flex-col bg-[#0b0c11] text-white">
      <div className="flex items-center justify-between border-b border-white/8 px-4 py-3">
        <div>
          <div className="text-[13px] font-semibold">Export</div>
          <div className="text-[10.5px] text-white/40">
            Rendered on this device · {done.length} of {jobs.length} ready
          </div>
        </div>
        <button onClick={onClose} className="btn btn-icon text-white/50 hover:bg-white/10">
          <X size={16} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 dark-scroll">
        {featured && (
          <div className="mb-4 overflow-hidden rounded-xl border border-white/10 bg-black">
            <video src={featured.url} controls className="max-h-[240px] w-full bg-black object-contain" />
            <div className="flex items-center justify-between px-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-[11.5px] font-semibold">{featured.title}</div>
                <div className="text-[10px] text-white/40">
                  {featured.ext?.toUpperCase()} · {fmtBytes(featured.size || 0)} · {((featured.ms || 0) / 1000).toFixed(1)}s render
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {native && featured.blob && (
                  <button
                    onClick={async () => {
                      const { saveExport, revealInFolder } = await import("@/lib/desktop");
                      const res = await saveExport(featured.blob!, `${featured.title.replace(/[^\w]+/g, "-").toLowerCase()}.${featured.ext}`);
                      if (res.path) await revealInFolder(res.path);
                    }}
                    className="btn btn-icon border border-white/12 bg-white/[0.05] text-white/70 hover:bg-white/10"
                    title="Show in folder"
                  >
                    <FolderOpen size={13} />
                  </button>
                )}
                <button
                  onClick={() =>
                    featured.blob &&
                    download(featured.blob, `${featured.title.replace(/[^\w]+/g, "-").toLowerCase()}.${featured.ext}`)
                  }
                  className="btn btn-lime btn-sm"
                >
                  <Download size={13} /> Save
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-2">
          {jobs.map((j) => (
            <div key={j.id} className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                    j.status === "done"
                      ? "bg-[#c9f24d] text-[#10120a]"
                      : j.status === "error"
                        ? "bg-[#ff6a4d]/20 text-[#ff6a4d]"
                        : "bg-white/10 text-white/60"
                  }`}
                >
                  {j.status === "done" ? (
                    <Check size={13} />
                  ) : j.status === "error" ? (
                    <X size={13} />
                  ) : (
                    <Loader2 size={13} className="animate-spin" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[11.5px] font-medium">{j.title}</div>
                  <div className="text-[9.5px] text-white/40">
                    {j.status === "done"
                      ? `${j.ext?.toUpperCase()} · ${fmtBytes(j.size || 0)} · ${j.engine === "ffmpeg" ? "frame-accurate H.264" : "on-device recorder"}`
                      : j.status === "error"
                        ? j.error
                        : j.note || "Preparing…"}
                  </div>
                </div>
                {j.status === "done" && (
                  <button
                    onClick={() => j.blob && download(j.blob, `${j.title.replace(/[^\w]+/g, "-").toLowerCase()}.${j.ext}`)}
                    className="btn btn-icon text-white/60 hover:bg-white/10"
                  >
                    <Download size={14} />
                  </button>
                )}
                {j.status === "error" && (
                  <button onClick={() => onRetry(j)} className="rounded-md bg-white/10 px-2 py-1 text-[10px] font-semibold">
                    Retry
                  </button>
                )}
              </div>
              {(j.status === "rendering" || j.status === "queued") && (
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-[#c9f24d] transition-all" style={{ width: `${j.pct}%` }} />
                </div>
              )}
            </div>
          ))}
          {!jobs.length && (
            <div className="rounded-xl border border-dashed border-white/12 p-6 text-center text-[11.5px] text-white/40">
              Nothing exported yet. Pick a clip and press Export.
            </div>
          )}
        </div>

        {!pro && (
          <div className="mt-4 rounded-xl border border-[#4b4ef0]/30 bg-gradient-to-br from-[#4b4ef0]/20 to-transparent p-3">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold">
              <Sparkles size={13} className="text-[#c9f24d]" /> Pro removes every limit
            </div>
            <p className="mt-1 text-[10.5px] leading-relaxed text-white/50">
              50 hours of video a month, 4-hour files, batch export of all 15 clips, 4K output and Premiere XML with
              linked media.
            </p>
            <button onClick={onUpgrade} className="btn btn-lime btn-sm mt-2 w-full">
              Upgrade to Pro — $9.90 <ArrowRight size={12} />
            </button>
          </div>
        )}
      </div>

      <div className="border-t border-white/8 p-3">
        {native ? (
          <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-[#c9f24d]/25 bg-[#c9f24d]/10 px-2 py-1.5 text-[10px] text-[#d7f68b]">
            <FolderOpen size={11} className="shrink-0" />
            <span className="truncate">Saves to {native.exportsDir}</span>
          </div>
        ) : (
          <div className="mb-2 flex items-center gap-1.5 text-[10px] text-white/35">
            <Lock size={11} /> Files never leave this tab. Close the tab and they are gone.
          </div>
        )}
        <div className="grid grid-cols-3 gap-1.5">
          <Mini icon={FileText} label=".srt" />
          <Mini icon={FileCode2} label="XML" />
          <Mini icon={MessageSquare} label="Caption" />
        </div>
      </div>
    </div>
  );
}

function Mini({ icon: Icon, label }: { icon: any; label: string }) {
  return (
    <div className="flex items-center justify-center gap-1 rounded-lg border border-white/8 bg-white/[0.03] py-1.5 text-[10px] text-white/50">
      <Icon size={11} /> {label}
    </div>
  );
}

export function ExportButton({
  onExport,
  count,
  busy,
  pro,
}: {
  onExport: () => void;
  count: number;
  busy?: boolean;
  pro: boolean;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <button
        onClick={onExport}
        disabled={busy || !count}
        className="btn btn-lime btn-sm"
        title={pro ? "Export all clips" : "Free plan exports one clip at a time"}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Film size={13} />}
        Export {count > 1 ? `(${count})` : ""}
      </button>
      <span className="hidden items-center gap-1 rounded-pill text-[10px] text-white/30 md:flex">
        <Zap size={10} /> 1080p · no watermark
      </span>
    </div>
  );
}

export function useExportClock() {
  const ref = useRef(0);
  useEffect(() => {
    ref.current = Date.now();
  }, []);
  return ref;
}
