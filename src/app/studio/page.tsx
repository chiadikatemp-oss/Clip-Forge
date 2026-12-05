"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  Cloud,
  Download,
  FileCode2,
  FileText,
  Film,
  HelpCircle,
  Loader2,
  MessageSquare,
  MonitorPlay,
  Plus,
  Scissors,
  Sparkles,
  Upload,
  Wand2,
  X,
  Check,
  List,
  SlidersHorizontal,
  Info,
  Clock,
  ShieldCheck,
  ShieldAlert,
  VolumeX,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { Player } from "@/components/studio/Player";
import { ClipList } from "@/components/studio/ClipList";
import { Inspector } from "@/components/studio/Inspector";
import { Timeline } from "@/components/studio/Timeline";
import { ExportPanel, type ExportJob } from "@/components/studio/ExportPanel";
import { PolicyPanel } from "@/components/studio/PolicyPanel";
import { derivePolicy, evaluate, scanLink, type LinkScan, type Verdict } from "@/lib/tiktok-official";
import { POLICY_RULES, buildPostKit } from "@/lib/tiktok";
import { useAnalysis } from "@/lib/useAnalysis";
import { useStudio, DEFAULT_SETTINGS, type StudioSettings } from "@/lib/store";
import { takePending } from "@/lib/pending";
import type { Clip, TranscriptWord } from "@/lib/types";

import type { StageLayout } from "@/lib/stage";
import { DEMO } from "@/lib/demo";
import { sentences, scoreClips, toSrt } from "@/lib/transcript";
import { buildTimeline, toOutput } from "@/lib/timeline";
import { decodeAudio, sliceAudio } from "@/lib/audio";
import { warmFFmpeg } from "@/lib/export";
import { zip } from "@/lib/zip";
import { buildAss, buildEDL, buildFCPXML, download, renderWithCanvas, renderWithFFmpeg } from "@/lib/export";
import { fmtBytes, fmtDuration, fmtTime, slug } from "@/lib/format";
import {
  desktop,
  fileFromPath,
  isDesktop,
  pathForFile,
  pickVideoFile,
  saveExport,
  saveText,
  subscribeMenu,
} from "@/lib/desktop";
import type { DecodedAudio } from "@/lib/audio";

type Src = {
  file: File | null;
  url: string;
  video: HTMLVideoElement | null;
  demo: boolean;
  name: string;
  size: number;
  duration: number;
  width: number;
  height: number;
};

/** Re-time a clip-relative ASS file onto the exported (jump-cut) timeline. */
function shiftAss(ass: string, clip: Clip, tl: { segments: { outStart: number; outEnd: number; srcStart: number; srcEnd: number }[] }) {
  const toSec = (s: string) => {
    const [h, m, rest] = s.trim().split(":");
    return +h * 3600 + +m * 60 + parseFloat(rest);
  };
  const fmt = (t: number) => {
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = t % 60;
    return `${h}:${String(m).padStart(2, "0")}:${sec.toFixed(2).padStart(5, "0")}`;
  };
  const out: string[] = [];
  for (const line of ass.split("\n")) {
    if (!line.startsWith("Dialogue:")) {
      out.push(line);
      continue;
    }
    const m = line.match(/^Dialogue:\s*(\d+),([^,]+),([^,]+),(.*)$/);
    if (!m) {
      out.push(line);
      continue;
    }
    const a = toSec(m[2]) + clip.start;
    const b = toSec(m[3]) + clip.start;
    // map both ends into output time; skip chunks that were cut away entirely
    let oa: number | null = null;
    let ob: number | null = null;
    for (const s of tl.segments) {
      if (a >= s.srcStart - 0.05 && a <= s.srcEnd + 0.05) oa = s.outStart + Math.max(0, a - s.srcStart);
      if (b >= s.srcStart - 0.05 && b <= s.srcEnd + 0.05) ob = s.outStart + Math.min(s.srcEnd - s.srcStart, b - s.srcStart);
    }
    if (oa == null || ob == null || ob <= oa) continue;
    out.push(`Dialogue: ${m[1]},${fmt(oa)},${fmt(ob)},${m[4]}`);
  }
  return out.join("\n");
}

function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1) || null;
    if (u.searchParams.get("v")) return u.searchParams.get("v");
    const m = u.pathname.match(/\/(shorts|embed|live)\/([\w-]{6,})/);
    return m ? m[2] : null;
  } catch {
    return null;
  }
}

type YtMeta = { title: string; author?: string; thumb?: string; id?: string | null; url?: string };

/** oEmbed only: no video bytes are downloaded, the page title/author are public metadata. */
async function fetchYoutubeMeta(url: string): Promise<YtMeta> {
  const id = youtubeId(url);
  if (!id) throw new Error("That doesn't look like a YouTube link");
  const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${id}`,
  )}`;
  const res = await fetch(endpoint, { mode: "cors" });
  if (!res.ok) throw new Error("That video is private, age-restricted or unavailable");
  const j = await res.json();
  return {
    id,
    title: j.title as string,
    author: j.author_name as string,
    thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    url,
  };
}

function seekVideo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    try {
      if (Math.abs(video.currentTime - t) < 0.02) return resolve();
      const done = () => {
        video.removeEventListener("seeked", done);
        resolve();
      };
      video.addEventListener("seeked", done);
      video.currentTime = t;
      setTimeout(() => {
        video.removeEventListener("seeked", done);
        resolve();
      }, 1200);
    } catch {
      resolve();
    }
  });
}

async function prepVideo(video: HTMLVideoElement, t: number) {
  try {
    video.muted = true;
    video.pause();
    if (video.readyState < 2) {
      video.preload = "auto";
      video.load();
    }
    await seekVideo(video, t);
  } catch {}
}

const STAGES: { id: string; label: string }[] = [
  { id: "probe", label: "Opening locally" },
  { id: "audio", label: "Reading audio" },
  { id: "transcribe", label: "Transcribing" },
  { id: "score", label: "Scoring moments" },
];

export default function StudioPage() {
  const [settings, setSettingsState] = useState<StudioSettings>(DEFAULT_SETTINGS);
  const setSettings = (p: Partial<StudioSettings>) => setSettingsState((s) => ({ ...s, ...p }));

  const [src, setSrc] = useState<Src | null>(null);
  const [projectId, setProjectId] = useState(0);
  const [words, setWords] = useState<TranscriptWord[]>([]);
  const [clips, setClips] = useState<Clip[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [brief, setBrief] = useState("");
  const [appliedBrief, setAppliedBrief] = useState("");
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [decoded, setDecoded] = useState<DecodedAudio | null>(null);
  const [engine, setEngine] = useState("");
  const [jobs, setJobs] = useState<ExportJob[]>([]);
  const [showExport, setShowExport] = useState(false);
  const [showPolicy, setShowPolicy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [seek, setSeek] = useState<{ t: number; n: number } | null>(null);
  const [drawer, setDrawer] = useState<"clips" | "edit" | null>(null);
  const [yt, setYt] = useState<{
    title: string;
    author?: string;
    thumb?: string;
    id?: string | null;
    url?: string;
  } | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showYt, setShowYt] = useState(false);
  const [busyYt, setBusyYt] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [native, setNative] = useState<{ version: string; exportsDir: string } | null>(null);

  const analysis = useAnalysis();
  const thumbCache = useRef<Map<string, string>>(new Map());
  const [, setThumbTick] = useState(0);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const startedRef = useRef(false);

  const busy = ["probe", "audio", "transcribe", "score"].includes(analysis.stage);
  const selected = clips.find((c) => c.id === selectedId) || clips[0] || null;

  /* ---------------------------------------------- TikTok pre-flight verdict */
  const policy = useMemo(
    () => derivePolicy(settings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.aspect, settings.captionStyle, settings.safeZones, settings.logoUrl],
  );
  const verdict: Verdict = useMemo(() => evaluate(clips, policy), [clips, policy]);
  const blockedIds = verdict.blocked;
  const [linkScan, setLinkScan] = useState<LinkScan | null>(null);
  const batchRef = useRef(0);
  const jobsRef = useRef<ExportJob[]>([]);
  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);
  const abortRef = useRef(false);

  /* ---------------------------------------------------- thumbnails */
  const thumbQueue = useRef(0);
  const grabThumbs = useCallback(
    async (list: Clip[], video: HTMLVideoElement | null) => {
      if (!video) return;
      // one batch at a time: seeking while the analyst is still working makes
      // the preview stutter, and a thrown seek used to abort the whole loop
      const run = ++thumbQueue.current;
      for (const c of list.slice(0, 12)) {
        if (run !== thumbQueue.current) return;
        if (thumbCache.current.has(c.id)) continue;
        try {
          await seekVideo(video, Math.min(Math.max(0, (video.duration || 0) - 0.1), c.start + 0.4));
          if (!video.videoWidth) continue;
          const cv = document.createElement("canvas");
          cv.width = 120;
          cv.height = 176;
          const ctx = cv.getContext("2d")!;
          const sw = video.videoWidth;
          const sh = video.videoHeight;
          const cropW = Math.min(sw, sh * (9 / 16));
          ctx.drawImage(video, Math.max(0, (sw - cropW) / 2), 0, cropW, sh, 0, 0, cv.width, cv.height);
          thumbCache.current.set(c.id, cv.toDataURL("image/jpeg", 0.6));
          setThumbTick((t) => t + 1);
        } catch {}
      }
    },
    [],
  );

  // warm the ffmpeg engine in the background: first export starts instantly
  useEffect(() => {
    const t = setTimeout(() => warmFFmpeg(), 4000);
    return () => clearTimeout(t);
  }, []);

  /* ---------------------------------------------------- boot from landing */
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    try {
      const url = new URL(window.location.href);
    } catch {}
    let demoFlag = false;
    let sampleFlag = false;
    try {
      const sp = new URL(window.location.href).searchParams;
      demoFlag = sp.get("demo") === "1";
      sampleFlag = sp.get("sample") === "1";
    } catch {}
    const p = takePending();
    const remembered = (() => {
      try {
        return JSON.parse(localStorage.getItem("clipforge.remember") || "null");
      } catch {
        return null;
      }
    })();
    if (!p && remembered?.key) {
      import("@/lib/filecache").then(async ({ getFile }) => {
        const f = await getFile(remembered.key);
        if (f) startFile(f, "");
        else if (!localStorage.getItem("clipforge.lastSource")) startDemo("");
      });
      return;
    }
    if (sampleFlag) {
      startSample(p?.brief || "");
      return;
    }
    if (demoFlag) {
      if (p?.brief) setBrief(p.brief);
      startDemo(p?.brief || "");
      return;
    }
    if (p?.youtube) {
      lookupYoutube(p.youtube, p.brief || "");
      return;
    }
    if (p?.file) startFile(p.file, p.brief || "");
    else if (p?.demo) startDemo(p.brief || "");
    else if (localStorage.getItem("clipforge.lastYoutube") && !localStorage.getItem("clipforge.lastSource")) {
      return; // the YouTube panel is shown instead
    } else if (!localStorage.getItem("clipforge.lastSource")) startDemo("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const d = desktop();
    if (!d) return;
    d.info()
      .then((i) => setNative({ version: i.version, exportsDir: i.exportsDir }))
      .catch(() => {});
    const offs = [
      subscribeMenu("open-file", async () => {
        const picked = await pickVideoFile();
        if (!picked) return;
        const f = await fileFromPath(picked.path);
        if (f) startFile(f, brief);
      }),
      subscribeMenu("open-sample", () => startSample(brief)),
      subscribeMenu("open-demo", () => startDemo(brief)),
      subscribeMenu("clear-data", async () => {
        const { clearLocalData } = await import("@/lib/desktop");
        await clearLocalData();
        notify("Local data cleared — reloading");
        setTimeout(() => window.location.reload(), 800);
      }),
    ];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem("clipforge.lastYoutube");
    if (!raw) return;
    try {
      const meta = JSON.parse(raw);
      if (!meta?.title) return;
      setYt(meta);
      setShowYt(true);
      analysis.reset();
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("clipforge.settings");
    if (saved) {
      try {
        setSettingsState((s) => ({ ...s, ...JSON.parse(saved), logoUrl: null }));
      } catch {}
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const { logoUrl, ...rest } = settings;
    void logoUrl;
    localStorage.setItem("clipforge.settings", JSON.stringify(rest));
  }, [settings, hydrated]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        (document.querySelector("[data-play]") as HTMLButtonElement)?.click();
      } else if (e.key.toLowerCase() === "e") {
        const c = clips.find((x) => x.id === selectedId) || clips[0];
        if (c) exportClips([c]);
      } else if (e.key === "ArrowRight" && selected) {
        updateClip(selected.id, { end: Math.min(src?.duration || 1e9, selected.end + 1) });
      } else if (e.key === "ArrowLeft" && selected) {
        updateClip(selected.id, { start: Math.max(0, selected.start - 1) });
      } else if (/^[1-7]$/.test(e.key)) {
        const styles = ["bold", "box", "glow", "karaoke", "clean", "pop", "off"] as const;
        setSettings({ captionStyle: styles[+e.key - 1] });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips, selectedId, selected, src?.duration]);

  const notify = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 2600);
  };

  /* ---------------------------------------------------- source handling */
  const clearSource = useCallback(() => {
    setSrc((s) => {
      if (s?.url) URL.revokeObjectURL(s.url);
      return s;
    });
  }, []);

  async function startFile(file: File, briefText = "") {
    clearSource();
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.src = url;
    v.playsInline = true;
    v.muted = true;
    v.preload = "auto";
    await new Promise<void>((res) => {
      v.onloadedmetadata = () => res();
      v.onerror = () => res();
    });
    const next: Src = {
      file,
      url,
      video: v,
      demo: false,
      name: file.name,
      size: file.size,
      duration: v.duration || 0,
      width: v.videoWidth || 1920,
      height: v.videoHeight || 1080,
    };
    setSrc(next);
    setRange([0, next.duration || 0]);
    setWords([]);
    setClips([]);
    setSettings({ bleeps: [] });
    setJobs([]);
    setSelectedId(null);
    setDecoded(null);
    localStorage.setItem("clipforge.lastSource", "upload");
    const dur = next.duration || 0;
    const bigFile = file.size > 90 * 1024 * 1024 || dur > 900;
    if (bigFile) {
      // decode 6 minutes from the head, or 4 evenly spaced slices, instead of
      // unpacking an hour of PCM into memory: the UI stays responsive
      const slices: [number, number][] =
        dur > 3600 ? [[0, 150], [dur / 3, dur / 3 + 150], [(dur * 2) / 3, (dur * 2) / 3 + 150]] : [[0, 360]];
      const parts: { at: number; buffer: AudioBuffer }[] = [];
      let peak = 0;
      let energy: number[] = [];
      for (const [a, b] of slices) {
        try {
          const blob = await sliceAudio(file, a, Math.min(dur, b));
          const d = await decodeAudio(blob, `slice:${file.name}:${Math.round(a)}`);
          parts.push({ at: a, buffer: d.buffer });
          peak = Math.max(peak, d.peak);
          energy = energy.concat(d.energy);
        } catch {}
      }
      if (parts.length) {
        const first = parts[0].buffer;
        setDecoded({
          buffer: first,
          duration: dur,
          energy,
          silences: [],
          peak,
          rms: 0.1,
        });
        notify(`Large file (${Math.round(dur / 60)} min): sampled audio for speed, export still uses the full file`);
      }
    }
    try {
      const out = await analysis.analyse({
        demo: false,
        file,
        brief: briefText,
        clipLength: settings.clipLength,
        language: "auto",
      });
      if (!out) return;
      adopt(out);
      if (out.engine === "estimate" && !out.transcript.some((w) => /[a-zA-Z]/.test(w.text))) {
        notify("No speech detected in this file — clips are cut on audio energy");
      }
      if (!out.clips.length) {
        // no sentences (silence, music, very short file): hand back the whole take
        const dur = out.duration || next.duration || 30;
        const fallback: Clip = {
          id: "c-full",
          start: 0,
          end: Math.min(dur, Math.max(6, settings.clipLength)),
          score: 55,
          title: "The full take",
          reason: "Not enough speech for automatic ranking — the whole recording, ready to trim",
          text: "—",
          words: out.transcript.filter((w) => w.end <= Math.min(dur, Math.max(6, settings.clipLength))),
          hook: "Full recording",
          speakers: ["Speaker 1"],
        };
        setClips([fallback]);
        setSelectedId(fallback.id);
        notify("No speech to rank — added the full take so you can still trim and export");
      }
      if (briefText) setBrief(briefText);
      grabThumbs(out.clips, v);
    } catch (e: any) {
      notify(e?.message || "Could not read that file");
    }
  }

  async function lookupYoutube(url: string, briefText = "") {
    setBusyYt(true);
    try {
      const meta = await fetchYoutubeMeta(url);
      const payload = { ...meta, url };
      setYt(payload);
      setShowYt(true);
      localStorage.setItem("clipforge.lastYoutube", JSON.stringify(payload));
      localStorage.setItem("clipforge.lastSource", "youtube");
      if (briefText) setBrief(briefText);
      analysis.reset();
    } catch (e: any) {
      notify(e?.message || "Could not read that link");
    } finally {
      setBusyYt(false);
    }
  }

  async function startSample(briefText = "") {
    try {
      const res = await fetch("/samples/sample-interview.mp4");
      const blob = await res.blob();
      const file = new File([blob], "sample-interview.mp4", { type: "video/mp4" });
      await startFile(file, briefText);
    } catch (e: any) {
      // offline / first load: fall back to generating the same episode on-device
      notify("Sample download unavailable — using the on-device episode");
      startDemo(briefText);
    }
  }

  async function startDemo(briefText = "") {
    clearSource();
    const v = document.createElement("video");
    v.muted = true;
    setSrc({
      file: null,
      url: "",
      video: null,
      demo: true,
      name: "nextcloud-10yr-interview.mp4",
      size: 412_000_000,
      duration: DEMO.duration,
      width: 1920,
      height: 1080,
    });
    setRange([0, DEMO.duration]);
    setWords([]);
    setClips([]);
    setSettings({ bleeps: [] });
    setJobs([]);
    setSelectedId(null);
    localStorage.setItem("clipforge.lastSource", "demo");
    try {
      const { getDemoAudio } = await import("@/lib/pipeline");
      setDecoded(await getDemoAudio());
    } catch {}
    const out = await analysis.analyse({ demo: true, brief: briefText, clipLength: settings.clipLength });
    if (!out) return;
    adopt(out);
    if (briefText) setBrief(briefText);
    void v;
  }

  function adopt(out: {
    transcript: TranscriptWord[];
    clips: Clip[];
    decoded?: DecodedAudio;
    engine: string;
  }) {
    setWords(out.transcript);
    setClips(out.clips.map((c, i) => ({ ...c, picked: i + 1 })));
    setSelectedId(out.clips[0]?.id || null);
    setProjectId((p) => p + 1);
    setEngine(out.engine);
    if (out.decoded) setDecoded(out.decoded);
  }

  async function analyseRange() {
    if (!src) return;
    if (range[1] - range[0] < 6) return notify("Pick at least 6 seconds to analyse");
    const briefText = brief;
    setJobs([]);
    if (src.demo) {
      const out = await analysis.analyse({ demo: true, brief: briefText, clipLength: settings.clipLength, range });
      if (out) adopt(out);
    } else if (src.file) {
      const out = await analysis.analyse({
        demo: false,
        file: src.file,
        brief: briefText,
        clipLength: settings.clipLength,
        range,
        language: "auto",
      });
      if (out) adopt(out);
    }
  }

  /* ---------------------------------------------------- re-rank */
  function reRank() {
    if (!words.length) return;
    const ss = sentences(words);
    const pool = ss.filter((s) => s.end > range[0] && s.start < range[1]);
    const next = scoreClips(pool, {
      targetLen: settings.clipLength,
      minLen: Math.min(15, Math.max(4, settings.clipLength * 0.5)),
      maxLen: settings.clipLength,
      brief,
      energyAt: decoded ? (t) => decoded.energy[Math.floor(t / 0.05)] || 0 : undefined,
    });
    setClips(next.map((c, i) => ({ ...c, picked: i + 1 })));
    setSelectedId(next[0]?.id || null);
    setAppliedBrief(brief);
    notify(brief ? "Re-ranked with your brief" : "Re-ranked all moments");
  }

  function addManual(start: number, end: number) {
    const inside = words.filter((w) => w.start >= start - 0.2 && w.start <= end + 0.2);
    if (!inside.length) return notify("No words in that range");
    const a = Math.max(0, inside[0].start - 0.15);
    const b = inside[inside.length - 1].end + 0.2;
    const text = inside.map((w) => w.text).join(" ");
    const id = `manual-${Date.now()}`;
    const clip: Clip = {
      id,
      start: a,
      end: b,
      score: 80,
      title: text.split(" ").slice(0, 7).join(" "),
      reason: "created from transcript search",
      text,
      words: inside,
      hook: text.split(" ").slice(0, 8).join(" "),
      speakers: [...new Set(inside.map((w) => w.speaker))],
      picked: clips.length + 1,
    };
    setClips((c) => [clip, ...c]);
    setSelectedId(id);
    notify("Clip added from transcript");
  }

  function deleteClip(id: string) {
    setClips((c) => c.filter((x) => x.id !== id));
    if (selectedId === id) setSelectedId(clips.find((c) => c.id !== id)?.id || null);
  }

  function updateClip(id: string, patch: Partial<Clip>) {
    setClips((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }

  /* ---------------------------------------------------- export */
  /** source-time spans of muted words for one clip, mapped onto the output timeline */
  function bleepsFor(clip: Clip) {
    if (!settings.bleep || !settings.bleeps.length) return [];
    const hit = settings.bleeps.filter((b) => b.end > clip.start && b.start < clip.end);
    if (!hit.length) return [];
    const tl = buildTimeline(clip, { fillerCut: settings.fillerCut, hookTeaser: settings.hookTeaser });
    const out: { outStart: number; outEnd: number }[] = [];
    for (const b of hit) {
      const a = toOutput(tl, Math.max(b.start, clip.start));
      const z = toOutput(tl, Math.min(b.end, clip.end));
      if (a != null && z != null && z > a) out.push({ outStart: a, outEnd: z });
    }
    return out;
  }

  /** preview-time bleeps (output seconds) for the player overlay */
  const previewBleeps = useMemo(
    () => (selected ? bleepsFor(selected) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, settings.bleep, settings.bleeps, settings.fillerCut, settings.hookTeaser],
  );

  function bleepSpansFor(clip: Clip, f: { hits: string[]; at?: number }) {
    const hits = f.hits.map((h) => h.toLowerCase().replace(/[^a-z0-9']/g, ""));
    const spans = clip.words
      .filter((w) => {
        const t = w.text.toLowerCase().replace(/[^a-z0-9']/g, "");
        return !!t && hits.some((h) => h && (t === h || (h.includes("") && t.startsWith(h) && h.length > 2)));
      })
      .map((w) => ({ start: w.start, end: w.end + 0.02 }));
    if (spans.length) return spans;
    const w = clip.words.find((x) => f.at != null && Math.abs(x.start - f.at) < 0.06);
    return w ? [{ start: w.start, end: w.end + 0.02 }] : [];
  }

  function addBleeps(clipId: string, spans: { start: number; end: number }[]) {
    if (!spans.length) return;
    setSettings({ bleeps: [...settings.bleeps, ...spans].sort((a, b) => a.start - b.start) });
    void clipId;
  }

  async function exportClips(which: Clip[]) {
    if (!which.length) return notify("Nothing to export");
    const blocked = which.filter((c) => blockedIds.has(c.id));
    if (blocked.length) {
      if (blocked.length === which.length) {
        const why = verdict.reasons[blocked[0].id] || "a guideline violation";
        notify(`Blocked by the TikTok check — ${why}. Bleep or cut it first.`);
        setShowPolicy(true);
        return;
      }
      // keep the batch but drop what TikTok removes; the user sees the reason
      notify(`${blocked.length} clip${blocked.length === 1 ? "" : "s"} skipped — blocked by the TikTok check`);
      which = which.filter((c) => !blockedIds.has(c.id));
    }
    const batch = ++batchRef.current;
    setShowExport(true);
    void warmFFmpeg();
    const { drawStage, OUT_SIZE } = await import("@/lib/stage");
    const { paintDemoFrame } = await import("@/lib/demo");
    const logo = await loadLogo(settings.logoUrl);
    const layout: StageLayout = {
      aspect: settings.aspect,
      reframe: settings.reframe,
      captionStyle: settings.captionStyle,
      brandColor: settings.brandColor,
      logo,
      safeZones: false,
      hookTeaser: settings.hookTeaser,
      punchIn: settings.punchIn,
    };
    const out = OUT_SIZE[settings.aspect];
    const buf = document.createElement("canvas");
    buf.width = 960;
    buf.height = 540;
    const bctx = buf.getContext("2d")!;
    const video = src?.video || null;

    for (const clip of which) {
      if (batch !== batchRef.current) return; // a newer export replaced this one
      const id = `job-${clip.id}`;
      // re-exporting a clip updates its row instead of stacking duplicates
      setJobs((j) => [
        { id, clipId: clip.id, title: clip.title, status: "rendering", pct: 2, note: "Preparing frames…" },
        ...j.filter((x) => x.id !== id),
      ]);
      const patch = (p: Partial<ExportJob>) =>
        setJobs((j) => j.map((x) => (x.id === id ? { ...x, ...p } : x)));
      const { toSource } = await import("@/lib/timeline");
      const tl = buildTimeline(clip, { fillerCut: settings.fillerCut, hookTeaser: settings.hookTeaser });

      try {
        if (settings.engine === "precise" && src?.file) {
          const ass =
            settings.captionStyle === "off"
              ? null
              : buildAss({
                  words: clip.words,
                  start: clip.start,
                  end: clip.end,
                  style: settings.captionStyle,
                  brandColor: settings.brandColor,
                  aspect: settings.aspect,
                });
          // ASS times are relative to the trimmed clip, so shift them to output time
          const shifted = ass ? shiftAss(ass, clip, tl) : null;
          const r = await renderWithFFmpeg({
            file: src.file,
            clipStart: clip.start,
            clipEnd: clip.end,
            segments: tl.segments,
            aspect: settings.aspect,
            captionAss: shifted,
            loudAudio: settings.loudAudio,
            bleeps: bleepsFor(clip),
            onProgress: (p) => patch({ pct: Math.max(4, p.pct), note: p.note || "Encoding…" }),
          });
          patch({ engine: "ffmpeg" });
          await persist(r.blob, clip.title, r.ext);
          finishJob(patch, r, clip.title);
        } else if (video) {
          patch({ pct: 4, note: "Playing the source behind the recorder…" });
          await prepVideo(video, tl.segments[0].srcStart);
          try {
            video.muted = true;
            setPlaying(true);
            await video.play();
          } catch {}
          const r = await renderWithCanvas({
            draw: (ctx, t, w) => {
              const sTime = toSource(tl, t);
              if (Math.abs(video.currentTime - sTime) > 0.45) {
                try {
                  video.currentTime = sTime;
                } catch {}
              }
              drawStage(ctx, video, t, clip, layout, w / out.w, sTime);
            },
            audioBuffer: decoded?.buffer || null,
            elementAudio: decoded ? null : video,
            bleeps: bleepsFor(clip),
            timeline: tl,
            clipStart: 0,
            clipEnd: tl.duration,
            aspect: settings.aspect,
            onProgress: (p) => patch({ pct: 4 + p.pct * 0.92, note: "Recording audio + video…" }),
          });
          try {
            video.pause();
          } catch {}
          setPlaying(false);
          await persist(r.blob, clip.title, r.ext);
          finishJob(patch, r, clip.title);
        } else if (src?.demo) {
          const r = await renderWithCanvas({
            draw: (ctx, t, w) => {
              const sTime = toSource(tl, t);
              paintDemoFrame(bctx, buf.width, buf.height, sTime, { labels: false });
              drawStage(ctx, buf, t, clip, layout, w / out.w, sTime);
            },
            audioBuffer: decoded?.buffer || null,
            timeline: tl,
            clipStart: 0,
            clipEnd: tl.duration,
            aspect: settings.aspect,
            bleeps: bleepsFor(clip),
            onProgress: (p) => patch({ pct: 4 + p.pct * 0.92, note: "Rendering demo frames + audio…" }),
          });
          finishJob(patch, r);
        } else {
          patch({ status: "error", error: "No source loaded" });
        }
      } catch (e: any) {
        patch({ status: "error", error: e?.message || "Render failed" });
      }
    }
    if (batch !== batchRef.current) return;
    await finishBatch(which, batch);
  }

  /** after a batch: one zip with every MP4 + caption/timeline sidecars */
  async function finishBatch(which: Clip[], batch: number) {
    const ids = which.map((c) => `job-${c.id}`);
    // the last job flips to "done" in a state update we have not seen yet
    await new Promise((r) => setTimeout(r, 150));
    const done = jobsRef.current.filter((j) => ids.includes(j.id) && j.status === "done" && j.blob);
    if (done.length < 2 || batch !== batchRef.current) return;
    const entries: { name: string; data: Uint8Array | Blob | string }[] = [];
    for (const j of done) {
      const clip = clips.find((c) => c.id === j.clipId);
      entries.push({ name: `${slug(j.title)}.${j.ext || "mp4"}`, data: j.blob! });
      if (clip) {
        entries.push({ name: "captions/" + slug(j.title) + ".srt", data: toSrt(clip.words, clip.start) });
        if (settings.captionStyle !== "off") {
          entries.push({
            name: "captions/" + slug(j.title) + ".ass",
            data: buildAss({
              words: clip.words,
              start: clip.start,
              end: clip.end,
              style: settings.captionStyle,
              brandColor: settings.brandColor,
              aspect: settings.aspect,
            }),
          });
        }
      }
    }
    entries.push({
      name: "README.txt",
      data: `ClipForge batch export\n${done.length} clips · ${settings.aspect} · ${
        settings.captionStyle === "off" ? "no captions" : settings.captionStyle + " captions"
      }\nPassed the TikTok pre-flight check (no blocked content in this batch).\n`,
    });
    try {
      const blob = await zip(entries);
      const res = await saveExport(blob, `clipforge-batch-${done.length}-clips.zip`);
      notify(
        res.usedDesktop
          ? `Batch saved to ${res.path || "Downloads/ClipForge"}`
          : "Batch downloaded as a zip",
      );
    } catch (e: any) {
      notify(e?.message || "Could not build the batch zip");
    }
  }

  async function persist(blob: Blob, title: string, ext: string) {
    const name = `${slug(title)}.${ext}`;
    const res = await saveExport(blob, name);
    if (res.usedDesktop) notify(res.path ? `Saved to ${res.path}` : "Saved to Downloads/ClipForge");
    return res;
  }

  function finishJob(
    patch: (p: Partial<ExportJob>) => void,
    r: { blob: Blob; ext: string; ms: number; mime: string },
    title?: string,
  ) {
    const url = URL.createObjectURL(r.blob);
    patch({
      status: "done",
      pct: 100,
      blob: r.blob,
      url,
      size: r.blob.size,
      ms: r.ms,
      ext: r.ext,
      engine: "canvas",
      note: "",
    });
    if (title) void persist(r.blob, title, r.ext);
  }

  async function loadLogo(url: string | null): Promise<HTMLImageElement | null> {
    if (!url) return null;
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = url;
    });
  }

  async function exportAss() {
    const c = selected;
    if (!c) return;
    const ass = buildAss({
      words: c.words,
      start: c.start,
      end: c.end,
      style: settings.captionStyle,
      brandColor: settings.brandColor,
      aspect: settings.aspect,
    });
    await saveText(ass, `${slug(c.title)}.ass`);
    await saveText(toSrt(c.words, c.start), `${slug(c.title)}.srt`);
    notify("Captions exported (.srt + .ass)");
  }

  async function exportEdl() {
    const live = clips.filter((c) => !c.skip);
    await saveText(buildEDL(live, src?.name || "source.mp4"), `clipforge-${live.length}-clips.edl`);
    notify("EDL timeline exported");
  }

  async function exportXml() {
    const live = clips.filter((c) => !c.skip);
    const xml = buildFCPXML({
      name: src?.name || "ClipForge sequence",
      sourceName: src?.name || "source.mp4",
      width: src?.width || 1920,
      height: src?.height || 1080,
      duration: src?.duration || DEMO.duration,
      clips: live,
    });
    await saveText(xml, "clipforge-sequence.xml");
    notify("FCPXML timeline exported");
  }

  function copyCaption() {
    if (!selected) return;
    const cp = verdict.report.clips.find((c) => c.clip.id === selected.id);
    const kit = buildPostKit(selected, cp?.findings || []);
    const text = `${kit.caption}${kit.disclosure ? `\n\n${kit.disclosure}` : ""}`;
    navigator.clipboard?.writeText(text).then(
      () => notify("Post caption copied — title, body and hashtags"),
      () => notify("Couldn't access the clipboard"),
    );
  }

  /* ---------------------------------------------------- render */
  const layout: StageLayout = useMemo(
    () => ({
      aspect: settings.aspect,
      reframe: settings.reframe,
      captionStyle: settings.captionStyle,
      brandColor: settings.brandColor,
      logo: null,
      safeZones: settings.safeZones,
      hookTeaser: settings.hookTeaser,
      punchIn: settings.punchIn,
    }),
    [settings],
  );

  useEffect(() => {
    if (!settings.logoUrl) return;
    loadLogo(settings.logoUrl).then(() => setSettingsState((s) => ({ ...s })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.logoUrl]);

  const layoutWithLogo = useMemo<StageLayout>(() => ({ ...layout }), [layout]);
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    loadLogo(settings.logoUrl).then(setLogoImg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.logoUrl]);
  layoutWithLogo.logo = logoImg;

  const liveClips = clips.filter((c) => !c.skip);
  const srcInfo = {
    name: src?.name || "Loading the demo episode…",
    size: src?.size || 0,
    duration: src?.duration || DEMO.duration,
    width: src?.width || 1920,
    height: src?.height || 1080,
    demo: src?.demo ?? true,
  };

  if (showYt && yt) {
    return (
      <YoutubeWorkspace
        yt={yt}
        url={yt.url || ""}
        busy={busyYt}
        onClose={() => {
          setShowYt(false);
          if (!src) startDemo(brief);
        }}
        onAttach={() => {
          setShowYt(false);
          setYt(null);
          localStorage.removeItem("clipforge.lastYoutube");
          fileInput.current?.click();
        }}
        onDemo={() => {
          setShowYt(false);
          setYt(null);
          localStorage.removeItem("clipforge.lastYoutube");
          startDemo(brief);
        }}
      />
    );
  }


  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0e0f13] text-white">
      <input
        ref={fileInput}
        type="file"
        accept="video/*,.mkv,.mov,.mp4,.webm"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) startFile(f, brief);
        }}
      />

      {/* ---------------------------------------------------------- top bar */}
      <StudioDrop
        onFile={(f) => startFile(f, brief)}
        onPath={async (p) => {
          const f = await fileFromPath(p);
          if (f) startFile(f, brief);
        }}
      />
      <header className="flex h-[54px] shrink-0 items-center gap-3 border-b border-white/8 bg-[#111319] px-3">
        <Link href="/" className="flex items-center gap-2" aria-label="Home">
          <Logo dark size={16} />
        </Link>
        <span className="hidden h-4 w-px bg-white/15 sm:block" />
        <div className="hidden items-center gap-1.5 sm:flex">
          <button
            onClick={() => fileInput.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1.5 text-[11.5px] text-white/70 hover:bg-white/10"
          >
            <Plus size={13} /> New project
          </button>
          <button
            onClick={() => startDemo(brief)}
            className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1.5 text-[11.5px] text-white/70 hover:bg-white/10"
            title="Load the built-in demo episode"
          >
            <Sparkles size={13} /> Demo
          </button>
          <button
            onClick={() => startSample(brief)}
            className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1.5 text-[11.5px] text-white/70 hover:bg-white/10"
            title="Load the sample video file"
          >
            <Film size={13} /> Sample
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 truncate">
            <span className="truncate text-[12.5px] font-medium text-white/90">{srcInfo.name}</span>
            <span className="shrink-0 rounded bg-white/8 px-1.5 py-0.5 text-[9px] font-semibold text-white/50">
              {srcInfo.demo ? "DEMO" : fmtBytes(srcInfo.size)}
            </span>
            {srcInfo.demo && (
              <span className="hidden shrink-0 items-center gap-1 rounded bg-[#c9f24d]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#c9f24d] sm:flex">
                LOCAL
              </span>
            )}
          </div>
          <div className="truncate text-[10px] text-white/35">
            {fmtDuration(srcInfo.duration)} · {srcInfo.width}×{srcInfo.height} · {words.length} words
            {engine === "whisper" && " · transcribed on device"}
            {engine === "estimate" && " · no words (energy transcript) — titles & captions still generated"}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setDrawer("clips")}
            className="btn btn-icon text-white/50 hover:bg-white/10 xl:hidden"
            title="Ranked clips"
          >
            <List size={16} />
          </button>
          <button
            onClick={() => setDrawer("edit")}
            className="btn btn-icon text-white/50 hover:bg-white/10 lg:hidden"
            title="Clip settings"
          >
            <SlidersHorizontal size={16} />
          </button>
          <button
            onClick={() => setShowPolicy(true)}
            className="btn flex items-center gap-1.5 rounded-lg border border-[#fe2c55]/35 bg-[#fe2c55]/10 px-2 py-1.5 text-[11.5px] font-semibold text-[#ff7f9b] hover:bg-[#fe2c55]/20"
            title="TikTok community guidelines checker"
          >
            <ShieldCheck size={14} /> <span className="hidden sm:inline">TikTok check</span>
            {blockedIds.size > 0 && (
              <span className="rounded bg-[#ff6a4d] px-1 text-[9px] font-bold text-white">{blockedIds.size}</span>
            )}
          </button>
          <button
            onClick={() => setShowHelp(true)}
            className="btn btn-icon text-white/50 hover:bg-white/10"
            title="Shortcuts & help"
          >
            <HelpCircle size={16} />
          </button>
          <div className="relative">
            <span className="hidden items-center gap-1 rounded-lg border border-[#3ee6b0]/30 bg-[#3ee6b0]/10 px-2 py-1.5 text-[10.5px] font-semibold text-[#67f0c4] sm:flex">
              <Check size={11} /> Free · everything unlocked
            </span>
          </div>
          <button onClick={() => setShowExport(true)} className="btn btn-lime btn-sm">
            <Film size={13} /> Export
          </button>
        </div>
      </header>

      {busy && <AnalysisBar analysis={analysis} src={srcInfo} />}

      {/* ---------------------------------------------------------- body */}
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[276px] shrink-0 border-r border-white/8 bg-[#111319] xl:block">
          <ClipList
            clips={clips}
            selectedId={selectedId}
            onSelect={setSelectedId}
            brief={brief}
            onBrief={setBrief}
            onReRank={reRank}
            words={words}
            onAddManual={addManual}
            duration={srcInfo.duration}
            scoring={busy}
            thumbFor={(c) => thumbCache.current.get(c.id) || null}
            demo={srcInfo.demo}
            blocked={blockedIds}
            blockedReason={verdict.reasons}
          />
        </aside>

        <main className="flex min-w-0 flex-1 flex-col bg-[#0b0c11]">
          <div className="relative min-h-0 flex-1 p-2 lg:p-3" data-player-box>
            {selected && blockedIds.has(selected.id) && (
              <div className="absolute inset-2 z-20 flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#ff6a4d]/40 bg-[#0b0c11]/92 p-6 text-center backdrop-blur-sm lg:inset-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#ff6a4d]/15 text-[#ff8b74]">
                  <ShieldAlert size={20} />
                </span>
                <div className="text-[13.5px] font-semibold text-white">Clipping blocked for this clip</div>
                <p className="max-w-[420px] text-[11.5px] leading-relaxed text-white/55">
                  {verdict.reasons[selected.id] || "It breaks a TikTok guideline that leads to removal"}. Rendering is
                  disabled until you bleep the words or cut the sentence — the rest of the project keeps working.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    onClick={() => {
                      const cp = verdict.report.clips.find((c) => c.clip.id === selected.id);
                      const spans = (cp?.findings || [])
                        .filter((f) => f.where === "words" && f.fix?.kind === "bleep")
                        .flatMap((f) => bleepSpansFor(selected, f));
                      if (!spans.length) return notify("No auto-fix for this one — cut it instead");
                      addBleeps(selected.id, spans);
                      notify("Bleeped — re-export to hear it");
                    }}
                    className="btn rounded-lg bg-[#c9f24d] px-3 py-1.5 text-[11.5px] font-semibold text-[#10120a] hover:bg-[#d6fa6a]"
                  >
                    <VolumeX size={12} /> Bleep the words
                  </button>
                  <button
                    onClick={() => setShowPolicy(true)}
                    className="btn rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11.5px] text-white/80 hover:bg-white/12"
                  >
                    Why?
                  </button>
                </div>
              </div>
            )}
            {selected ? (
              <Player
                key={`${selected.id}-${projectId}`}
                clip={selected}
                layout={layoutWithLogo}
                video={src.video}
                demo={srcInfo.demo}
                decoded={decoded?.buffer || null}
                words={words}
                brief={appliedBrief}
                seekSignal={seek}
                playing={playing}
                bleeps={settings.bleep ? previewBleeps : []}
                bleepCard={settings.bleepCard}
                locked={blockedIds.has(selected.id)}
                onTime={(out) => setPlayhead((selected?.start || 0) + out)}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                {busy ? (
                  <>
                    <Loader2 size={22} className="animate-spin text-[#c9f24d]" />
                    <div className="text-[13px] text-white/60">{analysis.note}</div>
                  </>
                ) : (
                  <>
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/5">
                      <Upload size={20} className="text-[#c9f24d]" />
                    </div>
                    <div className="text-[13.5px] font-medium">Drop a video to find clips</div>
                    <button onClick={() => fileInput.current?.click()} className="btn btn-lime btn-sm">
                      <Plus size={13} /> Choose a file
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-white/8 bg-[#111319] px-3 pt-1.5">
            <div className="text-[9.5px] text-white/35">
              Analysis range {fmtTime(range[0])}–{fmtTime(range[1])} · drag the handles to clip only part of the source
            </div>
            <button
              onClick={analyseRange}
              disabled={busy}
              className="btn rounded-md border border-white/12 bg-white/[0.05] px-2 py-1 text-[10.5px] font-semibold text-white/70 hover:bg-white/10"
            >
              Analyse range only
            </button>
          </div>
          <div className="h-[132px] shrink-0 border-t border-white/8 bg-[#111319] px-3 pb-2 pt-1.5">
            <Timeline
              duration={srcInfo.duration}
              clips={clips}
              words={words}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onRange={(r) => setRange(r)}
              range={range}
              energy={decoded?.energy}
              currentTime={playhead}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-white/8 bg-[#111319] px-3 py-2">
            <button
              onClick={() => exportClips(selected ? [selected] : liveClips.slice(0, 1))}
              disabled={!!selected && blockedIds.has(selected.id)}
              title={selected && blockedIds.has(selected.id) ? "Blocked by the TikTok check" : "Export this clip"}
              className="btn rounded-lg bg-[#c9f24d] px-3 py-1.5 text-[11.5px] font-semibold text-[#10120a] hover:bg-[#d6fa6a] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/35"
            >
              {selected && blockedIds.has(selected.id) ? <ShieldAlert size={13} /> : <Download size={13} />} Export clip
            </button>
            <button
              onClick={() => exportClips(liveClips)}
              className="btn rounded-lg border border-white/12 bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-white/75 hover:bg-white/10"
            >
              <MonitorPlay size={13} /> Export all
              {blockedIds.size > 0 && (
                <span className="ml-1 rounded bg-[#ff6a4d]/20 px-1 text-[8.5px] font-bold uppercase text-[#ff8b74]">
                  {blockedIds.size} blocked
                </span>
              )}
            </button>
            <span className="mx-1 h-4 w-px bg-white/10" />
            <button onClick={exportAss} className="btn rounded-lg px-2.5 py-1.5 text-[11.5px] text-white/55 hover:bg-white/10">
              <FileText size={13} /> .srt + .ass
            </button>
            <button onClick={exportXml} className="btn rounded-lg px-2.5 py-1.5 text-[11.5px] text-white/55 hover:bg-white/10">
              <FileCode2 size={13} /> Premiere XML
            </button>
            <button onClick={exportEdl} className="btn rounded-lg px-2.5 py-1.5 text-[11.5px] text-white/55 hover:bg-white/10">
              <Scissors size={13} /> EDL
            </button>
            <button onClick={copyCaption} className="btn rounded-lg px-2.5 py-1.5 text-[11.5px] text-white/55 hover:bg-white/10">
              <MessageSquare size={13} /> Post caption
            </button>
            {settings.engine === "precise" && (
              <span className="hidden rounded-md border border-[#4b4ef0]/40 bg-[#4b4ef0]/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#b9baff] md:inline">
                ffmpeg · frame-accurate
              </span>
            )}
            <div className="ml-auto flex items-center gap-2 text-[10px] text-white/35">
              <Cloud size={11} /> {busy ? "analysing…" : "all local"}
              {selected && <span className="rounded bg-white/8 px-1.5 py-0.5">{fmtTime(selected.end - selected.start)} · {selected.words.length} words</span>}
            </div>
          </div>
        </main>

        <aside className="hidden w-[292px] shrink-0 border-l border-white/8 bg-[#111319] lg:flex lg:flex-col">
          {selected ? (
            <Inspector
              clip={selected}
              settings={settings}
              setSettings={setSettings}
              updateClip={updateClip}
              onDelete={() => deleteClip(selected.id)}
              wordsCount={selected.words.length}
              onSeek={(t) => setSeek({ t, n: Date.now() })}
            />
          ) : (
            <div className="p-4 text-[12px] text-white/40">Select a clip to edit it.</div>
          )}
        </aside>
      </div>

      {showExport && (
        <div className="fixed inset-0 z-50 flex">
          <div className="flex-1 bg-black/50" onClick={() => setShowExport(false)} />
          <div className="h-full w-full max-w-[380px] border-l border-white/10 shadow-2xl">
            <ExportPanel
              native={native}
              jobs={jobs}
              onClose={() => setShowExport(false)}
              onRetry={(j) => {
                const c = clips.find((x) => x.id === j.clipId);
                if (c) exportClips([c]);
              }}

            />
          </div>
        </div>
      )}

      {drawer && (
        <div className="fixed inset-0 z-40 flex xl:hidden" onClick={() => setDrawer(null)}>
          <div className="flex-1 bg-black/60" />
          <div
            className="h-full w-[300px] max-w-[86vw] border-l border-white/10 bg-[#111319]"
            onClick={(e) => e.stopPropagation()}
          >
            {drawer === "clips" ? (
              <ClipList
                clips={clips}
                selectedId={selectedId}
                onSelect={(id) => {
                  setSelectedId(id);
                  setDrawer(null);
                }}
                brief={brief}
                onBrief={setBrief}
                onReRank={() => {
                  reRank();
                  setDrawer(null);
                }}
                words={words}
                onAddManual={(a, b) => {
                  addManual(a, b);
                  setDrawer(null);
                }}
                duration={srcInfo.duration}
                scoring={busy}
                thumbFor={(c) => thumbCache.current.get(c.id) || null}
                demo={srcInfo.demo}
                blocked={blockedIds}
                blockedReason={verdict.reasons}
              />
            ) : selected ? (
              <Inspector
                clip={selected}
                settings={settings}
                setSettings={setSettings}
                updateClip={updateClip}
                onDelete={() => deleteClip(selected.id)}
                wordsCount={selected.words.length}
                onSeek={(t) => setSeek({ t, n: Date.now() })}
              />
            ) : null}
          </div>
        </div>
      )}

      {showPolicy && (
        <PolicyPanel
          clips={clips}
          settings={settings}
          selected={selected}
          verdict={verdict}
          linkScan={linkScan}
          onScanLink={async (url) => {
            setLinkScan({ url, kind: "unknown", ok: false, findings: [], level: "clear", blocked: false, policies: [], note: "Checking the link…" });
            const res = await scanLink(url);
            setLinkScan(res);
            return res;
          }}
          onClose={() => setShowPolicy(false)}
          onSelect={(id) => {
            setSelectedId(id);
            setShowPolicy(false);
          }}
          onBleep={addBleeps}
          onBleepAll={(spans) => setSettings({ bleeps: spans })}
          onTrim={(id, start, end) => updateClip(id, { start, end })}
          onOpenSettings={() => {
            setDrawer("edit");
            setShowPolicy(false);
            notify("Safe zone → Captions tab · captions → Captions tab");
          }}
          notify={notify}
        />
      )}
      {showHelp && <HelpSheet onClose={() => setShowHelp(false)} onDemo={() => { setShowHelp(false); startDemo(); }} onUpload={() => { setShowHelp(false); fileInput.current?.click(); }} />}

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-[60] -translate-x-1/2 anim-swap rounded-full border border-white/15 bg-[#1a1c24] px-4 py-2 text-[12px] text-white shadow-2xl">
          <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#c9f24d] text-[#10120a]">
            <Check size={10} />
          </span>
          {toast}
        </div>
      )}

      {/* mobile clip strip */}
      <div className="border-t border-white/8 bg-[#111319] px-2 py-2 xl:hidden">
        <div className="flex gap-1.5 overflow-x-auto dark-scroll">
          {clips.filter((c) => !c.skip).map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedId(c.id)}
              className={`shrink-0 rounded-lg border px-2 py-1.5 text-left ${
                selectedId === c.id ? "border-[#c9f24d] bg-[#c9f24d]/10" : "border-white/10 bg-white/[0.03]"
              }`}
            >
              <div className="flex items-center gap-1">
                <span className="rounded bg-[#c9f24d] px-1 text-[9px] font-bold text-[#10120a]">{c.score}</span>
                <span className="max-w-[140px] truncate text-[10.5px] text-white/80">{c.title}</span>
              </div>
            </button>
          ))}
        </div>
      </div>

    </div>
  );
}

function AnalysisBar({ analysis, src }: { analysis: any; src: { demo: boolean } }) {
  const idx = STAGES.findIndex((s) => s.id === analysis.stage);
  return (
    <div className="shrink-0 border-b border-white/8 bg-[#0e1015] px-3 py-2">
      <div className="flex items-center gap-3">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#c9f24d]">
          <Sparkles size={12} className="animate-pulse" /> {analysis.note || "Working locally…"}
        </span>
        <div className="relative h-1 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-[#a8d92e] to-[#c9f24d] transition-all" style={{ width: `${analysis.pct}%` }} />
        </div>
        <span className="font-mono text-[10px] text-white/40">{Math.round(analysis.pct)}%</span>
      </div>
      <div className="mt-1.5 flex items-center gap-3">
        {STAGES.map((s, i) => (
          <span
            key={s.id}
            className={`flex items-center gap-1 text-[9.5px] ${
              i < idx ? "text-[#c9f24d]" : i === idx ? "text-white" : "text-white/25"
            }`}
          >
            {i < idx ? <Check size={9} /> : <span className={`h-1 w-1 rounded-full ${i === idx ? "bg-white" : "bg-white/25"}`} />}
            {s.label}
          </span>
        ))}
        <span className="ml-auto hidden text-[9.5px] text-white/25 sm:block">
          0 bytes uploaded · {src.demo ? "demo audio generated on device" : "video stays in this tab"}
        </span>
      </div>
    </div>
  );
}

function HelpSheet({ onClose, onDemo, onUpload }: { onClose: () => void; onDemo: () => void; onUpload: () => void }) {
  const keys = [
    ["Space", "Play / pause the current clip"],
    ["← / →", "Nudge the cut by one second"],
    ["E", "Export the selected clip"],
    ["F", "Fullscreen the preview"],
    ["1–6", "Switch caption style"],
  ];
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-[540px] anim-swap rounded-2xl border border-white/10 bg-[#14161d] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <div className="text-[15px] font-semibold">Studio guide</div>
            <div className="text-[11.5px] text-white/40">Everything here runs in this tab. No uploads, no accounts.</div>
          </div>
          <button onClick={onClose} className="btn btn-icon text-white/50 hover:bg-white/10">
            <X size={16} />
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-white/35">Get started</div>
            <button onClick={onUpload} className="btn mt-2 w-full rounded-lg bg-white/8 py-2 text-[11.5px] hover:bg-white/14">
              <Upload size={12} /> Drop your own video
            </button>
            <button onClick={onDemo} className="btn mt-1.5 w-full rounded-lg bg-white/8 py-2 text-[11.5px] hover:bg-white/14">
              <Sparkles size={12} /> Load the demo episode
            </button>
          </div>
          <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-white/35">Left panel</div>
            <p className="mt-1.5 text-[10.5px] leading-relaxed text-white/50">
              Ranked clips with score, title and the reason each works. Search the transcript to build a clip manually.
            </p>
            <div className="mt-1.5 flex items-center gap-1 text-[10px] text-white/40">
              <Info size={10} /> Drag the white range handles to analyse a part only.
            </div>
          </div>
        </div>
        <div className="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3">
          <div className="text-[11px] font-bold uppercase tracking-wider text-white/35">Shortcuts</div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {keys.map(([k, v]) => (
              <div key={k} className="flex items-center gap-1.5 text-[10.5px] text-white/55">
                <kbd className="rounded border border-white/15 bg-black/40 px-1 py-0.5 font-mono text-[9.5px] text-white/70">{k}</kbd>
                {v}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-1.5 rounded-xl border border-[#c9f24d]/25 bg-[#c9f24d]/8 p-2.5 text-[10.5px] text-[#c9f24d]">
          <Check size={12} /> Everything is unlocked: unlimited clips, 1080p exports, no watermark, no account, no
          paywall. Files never leave this device.
        </div>
      </div>
    </div>
  );
}

function StudioDrop({
  onFile,
  onPath,
}: {
  onFile: (f: File) => void;
  onPath: (p: string) => void;
}) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const overH = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      const p = pathForFile(f);
      if (p && isDesktop()) onPath(p);
      else onFile(f);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", overH);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", overH);
      window.removeEventListener("drop", drop);
    };
  }, [onFile, onPath]);

  if (!over) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-[#0e0f13]/85 backdrop-blur-sm">
      <div className="rounded-3xl border-2 border-dashed border-[#c9f24d] px-16 py-14 text-center">
        <Upload size={30} className="mx-auto text-[#c9f24d]" />
        <div className="mt-3 font-display text-[22px] font-extrabold text-white">Drop the video to open it</div>
        <div className="mt-1 text-[12px] text-white/50">Stays on this machine · MP4, MOV, MKV, WebM</div>
      </div>
    </div>
  );
}

function YoutubeWorkspace({
  yt,
  url,
  busy,
  onClose,
  onAttach,
  onDemo,
}: {
  yt: { title: string; author?: string; thumb?: string; id?: string | null; url?: string };
  url: string;
  busy?: boolean;
  onClose: () => void;
  onAttach: () => void;
  onDemo: () => void;
}) {
  const [scan, setScan] = useState<LinkScan | null>(null);
  useEffect(() => {
    let live = true;
    if (!url) return;
    scanLink(url).then((r) => live && setScan(r));
    return () => {
      live = false;
    };
  }, [url]);
  const tone = !scan
    ? "border-white/10 bg-white/[0.03] text-white/50"
    : scan.blocked
      ? "border-[#ff6a4d]/40 bg-[#ff6a4d]/10 text-[#ffb9ab]"
      : scan.level === "review"
        ? "border-[#ffd166]/35 bg-[#ffd166]/10 text-[#ffe0a3]"
        : "border-[#3ee6b0]/30 bg-[#3ee6b0]/10 text-[#8ff5d3]";
  return (
    <div className="min-h-screen bg-[#0e0f13] text-white">
      <header className="flex h-[54px] items-center gap-3 border-b border-white/8 bg-[#111319] px-4">
        <Link href="/" className="flex items-center gap-2">
          <Logo dark size={16} />
        </Link>
        <span className="rounded bg-white/8 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-white/60">YOUTUBE</span>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={onClose} className="btn rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1.5 text-[11.5px] text-white/70 hover:bg-white/10">
            Close
          </button>
        </div>
      </header>
      <div className="mx-auto grid max-w-[980px] gap-6 px-5 py-10 md:grid-cols-[320px_1fr]">
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
          {yt.id ? (
            <iframe
              className="aspect-video w-full"
              src={`https://www.youtube-nocookie.com/embed/${yt.id}`}
              title={yt.title}
              allow="accelerometer; clipboard-write; encrypted-media; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <div className="aspect-video w-full bg-white/5" />
          )}
          <div className="p-3">
            <div className="text-[12.5px] font-semibold leading-snug">{yt.title}</div>
            <div className="mt-0.5 text-[11px] text-white/40">{yt.author}</div>
          </div>
        </div>
        <div>
          <div className="eyebrow mb-2 text-[#c9f24d]">Link analysis</div>
          <h1 className="font-display text-[26px] font-extrabold leading-tight tracking-tight">
            {busy ? "Reading the video metadata…" : "To render clips, attach the file"}
          </h1>
          <p className="mt-3 text-[13.5px] leading-relaxed text-white/60">
            ClipForge read the public metadata for this link. Because every render happens on your machine, the export
            needs a file — grab your own recording from YouTube Studio (or your original upload) and attach it here.
            Nothing is downloaded from YouTube on your behalf.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button onClick={onAttach} className="btn btn-lime btn-sm">
              <Upload size={13} /> Attach the file
            </button>
            <button onClick={onDemo} className="btn rounded-lg border border-white/12 bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-white/75 hover:bg-white/10">
              <Sparkles size={13} /> Try the demo episode instead
            </button>
          </div>
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            {[
              ["1", "Open YouTube Studio", "Content → the video → ⋮ → Download"],
              ["2", "Drop it into ClipForge", "The file opens instantly, nothing uploads"],
              ["3", "Get ranked clips", "Scores, titles, reasons, word-level cuts"],
              ["4", "Export vertical MP4", "1080×1920 with burned-in captions"],
            ].map(([n, t, d]) => (
              <div key={n} className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
                <div className="flex items-center gap-1.5">
                  <span className="flex h-4 w-4 items-center justify-center rounded bg-[#c9f24d] text-[9px] font-bold text-[#10120a]">
                    {n}
                  </span>
                  <span className="text-[11.5px] font-semibold">{t}</span>
                </div>
                <div className="mt-1 text-[10.5px] text-white/40">{d}</div>
              </div>
            ))}
          </div>
          <div className={`mt-5 rounded-xl border p-3 text-[11px] leading-relaxed ${tone}`}>
            <div className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck size={12} />
              {!scan
                ? "Checking this link against TikTok's guidelines…"
                : scan.blocked
                  ? "Guideline risk found in this link's metadata"
                  : scan.level === "review"
                    ? "Worth a look before you publish"
                    : "No guideline flags in the link metadata"}
            </div>
            {scan?.findings.length ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {scan.findings.map((f) => (
                  <span key={f.id} className="rounded bg-black/25 px-1.5 py-0.5 text-[10px]">
                    {tiktokRuleName(f.rule)}: {f.hits.join(", ")}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="mt-1 text-[10.5px] opacity-70">
              {scan?.error || scan?.note || "The full check runs word by word once the file is attached."}
            </div>
          </div>

          <div className="mt-2 rounded-xl border border-white/8 bg-white/[0.03] p-3 text-[10.5px] leading-relaxed text-white/40">
            Only clip videos you own or have permission to repurpose. Link analysis uses the public oEmbed endpoint; no
            video bytes are fetched.
          </div>
        </div>
      </div>
    </div>
  );
}

function tiktokRuleName(rule: string) {
  return POLICY_RULES[rule as keyof typeof POLICY_RULES]?.name || rule;
}

function BootScreen() {
  return (
    <div className="relative flex h-screen items-center justify-center bg-[#0e0f13] text-white">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-[0.06]" />
      <div className="relative text-center">
        <Loader2 size={26} className="mx-auto animate-spin text-[#c9f24d]" />
        <div className="mt-4 font-display text-[16px] font-extrabold">Loading the demo episode</div>
        <div className="mt-1 text-[12px] text-white/40">Generating audio on your device…</div>
      </div>
    </div>
  );
}
