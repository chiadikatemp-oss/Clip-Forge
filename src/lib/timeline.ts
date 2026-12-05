/**
 * Timeline mapping: an exported clip is not always one continuous stretch of
 * source. Jump-cutting filler/silence and the 3-second hook teaser both turn
 * the output into a list of segments. Everything (preview, audio scheduling,
 * canvas export, burned captions) is expressed in *output* time and mapped
 * back to source time through these segments.
 */

import type { Clip } from "./types";
import { trimRegions } from "./transcript";

export type Segment = {
  /** start in the exported clip, seconds from 0 */
  outStart: number;
  outEnd: number;
  /** source range, absolute seconds in the original video */
  srcStart: number;
  srcEnd: number;
  kind: "clip" | "hook";
};

export type Timeline = {
  segments: Segment[];
  duration: number;
  /** true when nothing was cut — cheap path */
  plain: boolean;
  trims: { start: number; end: number }[];
};

export function buildTimeline(clip: Clip, opts: { fillerCut?: boolean; hookTeaser?: boolean } = {}): Timeline {
  const trims = opts.fillerCut ? trimRegions(clip.words || [], clip.start, clip.end) : [];
  const spans: { a: number; b: number }[] = [];
  let cursor = clip.start;
  for (const r of trims) {
    const a = Math.max(clip.start, r.start);
    const b = Math.min(clip.end, r.end);
    if (b <= a) continue;
    if (a > cursor + 0.02) spans.push({ a: cursor, b: a });
    cursor = Math.max(cursor, b);
  }
  if (cursor < clip.end - 0.02) spans.push({ a: cursor, b: clip.end });
  if (!spans.length) spans.push({ a: clip.start, b: clip.end });

  const segments: Segment[] = [];
  let out = 0;

  if (opts.hookTeaser && clip.end - clip.start > 6) {
    const hookLen = 3;
    const a = Math.max(clip.start, clip.end - hookLen);
    segments.push({ outStart: 0, outEnd: hookLen, srcStart: a, srcEnd: clip.end, kind: "hook" });
    out = hookLen;
  }
  for (const s of spans) {
    const dur = Math.max(0.05, s.b - s.a);
    segments.push({ outStart: out, outEnd: out + dur, srcStart: s.a, srcEnd: s.b, kind: "clip" });
    out += dur;
  }
  const plain = segments.length === 1 && segments[0].srcStart === clip.start && segments[0].srcEnd === clip.end;
  return { segments, duration: out, plain, trims };
}

export function segmentAt(tl: Timeline, outT: number): Segment {
  for (const s of tl.segments) {
    if (outT < s.outEnd) return s;
  }
  return tl.segments[tl.segments.length - 1];
}

/** output time -> source time */
export function toSource(tl: Timeline, outT: number): number {
  const s = segmentAt(tl, outT);
  const local = Math.max(0, outT - s.outStart);
  return Math.min(s.srcEnd, s.srcStart + local);
}

/** source time -> output time (null when the moment was cut away) */
export function toOutput(tl: Timeline, srcT: number): number | null {
  for (const s of tl.segments) {
    if (srcT >= s.srcStart - 0.001 && srcT <= s.srcEnd + 0.001) {
      return s.outStart + (srcT - s.srcStart);
    }
  }
  return null;
}
