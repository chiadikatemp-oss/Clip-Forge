"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileVideo, Link2, Sparkles, Upload, X, Play } from "lucide-react";
import { fmtBytes, fmtDuration } from "@/lib/format";
import { setPending } from "@/lib/pending";

export function HeroUploader({ onDemo }: { onDemo?: () => void }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [drag, setDrag] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [meta, setMeta] = useState<{ duration: number; w: number; h: number } | null>(null);
  const [brief, setBrief] = useState("");
  const [link, setLink] = useState("");
  const [mode, setMode] = useState<"file" | "link">("file");
  const [err, setErr] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);

  const accept = useCallback((f: File | null | undefined) => {
    if (!f) return;
    if (!/^video\//.test(f.type) && !/\.(mp4|mov|mkv|webm|m4v|avi)$/i.test(f.name)) {
      setErr("That doesn't look like a video. Try MP4, MOV, MKV or WebM.");
      return;
    }
    setErr(null);
    setFile(f);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      setMeta({ duration: v.duration, w: v.videoWidth, h: v.videoHeight });
      URL.revokeObjectURL(v.src);
    };
    v.src = URL.createObjectURL(f);
  }, []);

  const go = async () => {
    if (mode === "link" && link.trim()) {
      setPending({ youtube: link.trim(), brief });
    } else if (file) {
      if (remember) {
        try {
          const { putFile, fileKey } = await import("@/lib/filecache");
          await putFile(fileKey(file), file);
          localStorage.setItem("clipforge.remember", JSON.stringify({ key: fileKey(file), name: file.name }));
        } catch {}
      } else {
        localStorage.removeItem("clipforge.remember");
      }
      setPending({ file, brief });
    } else {
      setPending({ demo: true, brief });
    }
    router.push("/studio");
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        accept(e.dataTransfer.files?.[0]);
      }}
      className={`relative w-full rounded-2xl border bg-white p-2.5 shadow-[0_24px_60px_-30px_rgba(14,15,19,0.45)] transition ${
        drag ? "border-[#4b4ef0] ring-4 ring-[#4b4ef0]/15" : "border-black/10"
      }`}
    >
      <div className="flex items-center gap-1 rounded-xl bg-[#f4f3ee] p-1 text-[12px] font-semibold">
        <button
          onClick={() => setMode("file")}
          className={`flex-1 rounded-lg py-1.5 transition ${mode === "file" ? "bg-white shadow-sm text-[#0e0f13]" : "text-[#777981]"}`}
        >
          Upload file
        </button>
        <button
          onClick={() => setMode("link")}
          className={`flex-1 rounded-lg py-1.5 transition ${mode === "link" ? "bg-white shadow-sm text-[#0e0f13]" : "text-[#777981]"}`}
        >
          Paste a link
        </button>
      </div>

      {mode === "file" ? (
        file ? (
          <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-black/10 bg-[#fbfaf7] px-3 py-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0e0f13] text-[#c9f24d]">
              <FileVideo size={16} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold">{file.name}</div>
              <div className="text-[11px] text-[#7b7d85]">
                {fmtBytes(file.size)}
                {meta ? ` · ${fmtDuration(meta.duration)} · ${meta.w}×${meta.h}` : " · reading metadata…"}
                {" · stays on this device"}
              </div>
            </div>
            <button className="btn btn-icon text-[#8a8c94] hover:bg-black/5" onClick={() => { setFile(null); setMeta(null); }}>
              <X size={15} />
            </button>
          </div>
        ) : (
          <button
            onClick={() => inputRef.current?.click()}
            className="mt-2.5 w-full rounded-xl border border-dashed border-black/15 bg-[#fbfaf7] px-4 py-4 text-center transition hover:border-black/30 hover:bg-[#f7f6f1]"
          >
            <span className="mx-auto mb-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-[#0e0f13] text-white">
              <Upload size={14} />
            </span>
            <div className="text-[13.5px] font-semibold">Choose a video</div>
            <div className="mt-0.5 text-[11.5px] text-[#7b7d85]">or drop MP4, MOV, WebM · up to 60 min free</div>
          </button>
        )
      ) : (
        <div className="mt-2.5 rounded-xl border border-black/10 bg-[#fbfaf7] px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Link2 size={15} className="text-[#8a8c94]" />
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://youtube.com/watch?v=…"
              className="w-full bg-transparent text-[13px] outline-none placeholder:text-[#a6a8af]"
            />
          </div>
          <div className="mt-1 pl-6 text-[11px] text-[#8a8c94]">
            Clip videos you own or have permission to repurpose.
          </div>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="video/*,.mkv,.mov,.mp4,.webm"
        className="hidden"
        onChange={(e) => accept(e.target.files?.[0])}
      />

      {file && (
        <label className="mt-1.5 flex cursor-pointer items-center gap-2 rounded-lg px-1 text-[11.5px] text-[#5c5e66]">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember this video on this device (so a refresh doesn&apos;t lose it)
        </label>
      )}
      {(file || mode === "link") && (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-black/10 bg-[#fbfaf7] px-3 py-2">
          <Sparkles size={14} className="text-[#4b4ef0]" />
          <input
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="Tell the AI what to look for (optional): pricing advice, funny moments…"
            className="w-full bg-transparent text-[12.5px] outline-none placeholder:text-[#a6a8af]"
          />
        </div>
      )}

      {err && <div className="mt-2 rounded-lg bg-[#ff6a4d]/10 px-3 py-1.5 text-[11.5px] text-[#b53a20]">{err}</div>}

      <div className="mt-2.5 flex items-center gap-2">
        <button onClick={go} className="btn btn-primary flex-1">
          Find clips
          <Play size={13} fill="currentColor" />
        </button>
        <button
          onClick={() => {
            setPending({ demo: true, brief });
            router.push("/studio");
          }}
          className="btn btn-outline"
          title="Try it with the built-in demo episode"
        >
          Try demo
        </button>
      </div>
      <button
        onClick={() => router.push("/studio?sample=1")}
        className="mt-1.5 w-full text-center text-[11px] font-medium text-[#6d6f78] underline decoration-[#c9f24d] decoration-2 underline-offset-2 hover:text-[#0e0f13]"
      >
        No file handy? Run the pipeline on our sample interview →
      </button>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-[#7b7d85]">
        <span>✓ 1st 9:16 clip free</span>
        <span>✓ No watermark</span>
        <span>✓ No credit card</span>
      </div>
      {!file && mode === "file" && onDemo && (
        <button onClick={onDemo} className="sr-only">
          demo
        </button>
      )}
    </div>
  );
}
