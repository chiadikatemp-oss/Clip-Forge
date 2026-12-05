"use client";

import { useCallback, useRef, useState } from "react";
import { analyseDemo, analyseFile } from "./pipeline";
import type { Clip, TranscriptWord } from "./types";

export type Stage = "idle" | "probe" | "audio" | "transcribe" | "score" | "done" | "error";

export type AnalysisState = {
  stage: Stage;
  pct: number;
  note: string;
  log: { t: number; text: string }[];
};

export function useAnalysis() {
  const [state, setState] = useState<AnalysisState>({ stage: "idle", pct: 0, note: "", log: [] });
  const runId = useRef(0);

  const report = useCallback((p: { stage: string; pct: number; note?: string }) => {
    setState((prev) => ({
      stage: p.stage as Stage,
      pct: p.pct,
      note: p.note || prev.note,
      log: p.note ? [...prev.log.slice(-30), { t: Date.now(), text: p.note }] : prev.log,
    }));
  }, []);

  const analyse = useCallback(
    async (opts: {
      demo: boolean;
      file?: File;
      brief?: string;
      clipLength?: number;
      range?: [number, number] | null;
      language?: string;
    }) => {
      const id = ++runId.current;
      setState({ stage: "probe", pct: 2, note: "Starting…", log: [{ t: Date.now(), text: "Analysis started locally" }] });
      try {
        const out = opts.demo
          ? await analyseDemo({ brief: opts.brief, clipLength: opts.clipLength, range: opts.range, onProgress: report })
          : await analyseFile({
              file: opts.file!,
              brief: opts.brief,
              clipLength: opts.clipLength,
              range: opts.range,
              language: opts.language,
              onProgress: report,
            });
        if (id !== runId.current) return null;
        setState((prev) => ({ ...prev, stage: "done", pct: 100, note: `${out.clips.length} clips ready` }));
        return out;
      } catch (e: any) {
        if (id !== runId.current) return null;
        setState((prev) => ({ ...prev, stage: "error", note: e?.message || "Analysis failed" }));
        throw e;
      }
    },
    [report],
  );

  const reset = useCallback(() => setState({ stage: "idle", pct: 0, note: "", log: [] }), []);

  return { ...state, analyse, reset, report, setState };
}

export function resegment(clips: Clip[], words: TranscriptWord[], brief: string, target: number) {
  return { clips, words, brief, target };
}
