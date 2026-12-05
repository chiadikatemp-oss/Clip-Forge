"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Aspect, CaptionStyle, Clip, ReframeMode, TranscriptWord } from "./types";
import { DEMO, demoTranscriptWords } from "./demo";

export type SourceKind = "upload" | "demo" | "youtube";

export type SourceMeta = {
  kind: SourceKind;
  name: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  url?: string;
  poster?: string;
  youtube?: string;
};

export type Project = {
  id: string;
  createdAt: number;
  source: SourceMeta;
  transcript: TranscriptWord[];
  clips: Clip[];
  language: string;
  brief: string;
  ranged: boolean;
  range: [number, number];
};

export type StudioSettings = {
  aspect: Aspect;
  captionStyle: CaptionStyle;
  reframe: ReframeMode;
  brandColor: string;
  logoUrl: string | null;
  loudAudio: boolean;
  fillerCut: boolean;
  hookTeaser: boolean;
  punchIn: boolean;
  safeZones: boolean;
  clipLength: number;
  customPrompt: string;
  /** "fast" = MediaRecorder MP4 straight away, "precise" = ffmpeg.wasm H.264 */
  engine: "fast" | "precise";
  /** zero flagged words and drop a 1 kHz tone over them (TikTok checker) */
  bleep: boolean;
  /** flash a 1.5 s "explicit language removed" card while bleeping */
  bleepCard: boolean;
  /** time ranges (in the source video) that are muted in every export */
  bleeps: { start: number; end: number }[];
};

export const DEFAULT_SETTINGS: StudioSettings = {
  aspect: "9:16",
  captionStyle: "bold",
  reframe: "auto",
  brandColor: "#c9f24d",
  logoUrl: null,
  loudAudio: true,
  fillerCut: false,
  hookTeaser: false,
  punchIn: false,
  safeZones: false,
  clipLength: 30,
  customPrompt: "",
  engine: "fast",
  bleep: true,
  bleepCard: true,
  bleeps: [],
};

export type Usage = {
  month: string;
  videos: number;
  exports: number;
};

type Ctx = {
  project: Project | null;
  setProject: (p: Project | null) => void;
  settings: StudioSettings;
  setSettings: (patch: Partial<StudioSettings>) => void;
  selectedId: string | null;
  select: (id: string | null) => void;
  updateClip: (id: string, patch: Partial<Clip>) => void;
  usage: Usage;
  bumpUsage: (k: "videos" | "exports") => void;
  pro: boolean;
  setPro: (v: boolean) => void;
  plan: "free" | "pro";
  setPlan: (v: "free" | "pro") => void;
};

const StudioContext = createContext<Ctx | null>(null);

const monthKey = () => new Date().toISOString().slice(0, 7);

function load<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const [project, setProjectState] = useState<Project | null>(null);
  const [settings, setSettingsState] = useState<StudioSettings>(DEFAULT_SETTINGS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage>({ month: monthKey(), videos: 0, exports: 0 });
  const [plan, setPlanState] = useState<"free" | "pro">("free");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const u = load<Usage>("clipforge.usage", { month: monthKey(), videos: 0, exports: 0 });
    if (u.month !== monthKey()) setUsage({ month: monthKey(), videos: 0, exports: 0 });
    else setUsage(u);
    const p = load<"free" | "pro">("clipforge.plan", "free");
    setPlanState(p);
    const s = load<Partial<StudioSettings>>("clipforge.settings", {});
    setSettingsState((prev) => ({ ...prev, ...s, logoUrl: null }));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem("clipforge.usage", JSON.stringify(usage));
  }, [usage, hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem("clipforge.plan", JSON.stringify(plan));
  }, [plan, hydrated]);
  useEffect(() => {
    if (!hydrated) return;
    const { logoUrl, ...rest } = settings;
    void logoUrl;
    localStorage.setItem("clipforge.settings", JSON.stringify(rest));
  }, [settings, hydrated]);

  const setProject = useCallback((p: Project | null) => {
    setProjectState(p);
    setSelectedId(p?.clips?.[0]?.id ?? null);
  }, []);

  const setSettings = useCallback((patch: Partial<StudioSettings>) => {
    setSettingsState((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateClip = useCallback((id: string, patch: Partial<Clip>) => {
    setProjectState((prev) =>
      prev ? { ...prev, clips: prev.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : prev,
    );
  }, []);

  const bumpUsage = useCallback((k: "videos" | "exports") => {
    setUsage((prev) => (prev.month === monthKey() ? { ...prev, [k]: prev[k] + 1 } : { month: monthKey(), videos: 0, exports: 0, [k]: 1 }));
  }, []);

  const value = useMemo(
    () => ({
      project,
      setProject,
      settings,
      setSettings,
      selectedId,
      select: setSelectedId,
      updateClip,
      usage,
      bumpUsage,
      pro: plan === "pro",
      setPro: (v: boolean) => setPlanState(v ? "pro" : "free"),
      plan,
      setPlan: setPlanState,
    }),
    [project, setProject, settings, setSettings, selectedId, updateClip, usage, bumpUsage, plan],
  );

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio() {
  const c = useContext(StudioContext);
  if (!c) throw new Error("useStudio outside provider");
  return c;
}

/** Build a ready-to-edit demo project without touching the network. */
export function makeDemoProject(clips: Clip[]): Project {
  return {
    id: "demo",
    createdAt: Date.now(),
    source: {
      kind: "demo",
      name: "nextcloud-10yr-interview.mp4",
      size: 412_000_000,
      duration: DEMO.duration,
      width: 1920,
      height: 1080,
    },
    transcript: demoTranscriptWords(),
    clips,
    language: "en",
    brief: "",
    ranged: false,
    range: [0, DEMO.duration],
  };
}
