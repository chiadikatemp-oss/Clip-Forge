"use client";

import type { Clip, TranscriptWord } from "./types";
import { clamp } from "./format";

const STOP = new Set(
  "a an the and or but so of to in on for with at by from as is are was were be been it its this that these those i you he she they we me my your our their his her them us do does did have has had not no yes if then than just really very about".split(
    " ",
  ),
);

const HOOKS = [
  /\b(zero|nothing|nobody|never|no one)\b/i,
  /\b(secret|mistake|wrong|truth|lie|fail(ed|ure)?)\b/i,
  /\$[\d,.]+\s?(k|m|million|billion|thousand)?/i,
  /\b\d[\d,.]*\s?(%|percent|thousand|million|billion|k\b|x\b)/i,
  /\b(how|why|what|when)\b/i,
  /\b(one thing|the only|biggest|hardest|best|worst)\b/i,
  /\b(everyone|most people|nobody tells you)\b/i,
  /\b(deleted|fired|quit|broke|crash|died|almost)\b/i,
];

export type Sentence = {
  start: number;
  end: number;
  text: string;
  words: TranscriptWord[];
  speaker: string;
  score: number;
  hook: boolean;
  filler: boolean;
};

const FILLER_RE = /^(um|uh|erm|hmm|like,?|so,?|okay,?|right,?|you know,?|i mean,?)$/i;

/** true when a transcript has no real words (the energy-only fallback uses "—") */
export function isPlaceholder(text: string) {
  const letters = text.replace(/[^a-zA-Z]/g, "");
  return letters.length < 3;
}

export function wordsFromPlain(words: { start: number; end: number; text: string; speaker?: string }[]): TranscriptWord[] {
  return words
    .map((w) => ({
      start: w.start,
      end: w.end,
      text: w.text.trim(),
      speaker: w.speaker || "Speaker 1",
      filler: FILLER_RE.test(w.text.trim()),
    }))
    .filter((w) => w.text.length > 0);
}

/** Group words into sentence-ish blocks on punctuation + pauses. */
export function sentences(words: TranscriptWord[]): Sentence[] {
  const out: Sentence[] = [];
  let cur: TranscriptWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur
      .map((w) => w.text)
      .join(" ")
      .replace(/\s+([,.!?;:])/g, "$1")
      .trim();
    const speaker = mode(cur.map((w) => w.speaker));
    out.push({
      start: cur[0].start,
      end: cur[cur.length - 1].end,
      text,
      words: cur,
      speaker,
      score: 0,
      hook: HOOKS.some((r) => r.test(text)),
      filler: FILLER_RE.test(text) || text.split(" ").every((w) => FILLER_RE.test(w)),
    });
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const gapNext = words[i + 1] ? words[i + 1].start - w.end : 1;
    const endsSentence = /[.!?]$/.test(w.text) || /[.!?]["')\]]$/.test(w.text);
    const longGap = gapNext > 0.55;
    const speakerChange = words[i + 1] && words[i + 1].speaker !== w.speaker;
    if (endsSentence || longGap || speakerChange || cur.length >= 34) flush();
  });
  flush();
  return out;
}

function mode(arr: string[]) {
  const m = new Map<string, number>();
  arr.forEach((a) => m.set(a, (m.get(a) || 0) + 1));
  let best = arr[0] || "Speaker 1";
  let n = 0;
  m.forEach((v, k) => {
    if (v > n) {
      n = v;
      best = k;
    }
  });
  return best;
}

export type ScoreOpts = {
  targetLen?: number;
  minLen?: number;
  maxLen?: number;
  brief?: string;
  energyAt?: (t: number) => number;
};

const clampScore = (v: number) => Math.round(clamp(v, 0, 100));

function briefBoost(text: string, brief: string) {
  if (!brief) return 0;
  const terms = brief
    .toLowerCase()
    .split(/[^a-z0-9$%]+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
  if (!terms.length) return 0;
  const low = text.toLowerCase();
  let hits = 0;
  terms.forEach((t) => {
    if (low.includes(t)) hits++;
  });
  return (hits / terms.length) * 26;
}

/** Score every sentence-aligned window for "would a stranger stop scrolling". */
export function scoreClips(ss: Sentence[], opts: ScoreOpts = {}): Clip[] {
  const minLen = opts.minLen ?? 15;
  const maxLen = opts.maxLen ?? 45;
  const target = opts.targetLen ?? 30;
  const brief = (opts.brief || "").trim();
  const cands: Clip[] = [];
  const n = ss.length;
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      const start = ss[i].start;
      const end = ss[j].end;
      const len = end - start;
      if (len > maxLen) break;
      if (len < minLen) continue;
      const words = ss.slice(i, j + 1).flatMap((s) => s.words);
      const text = ss
        .slice(i, j + 1)
        .map((s) => s.text)
        .join(" ");
      if (isPlaceholder(text)) {
        // no recognised words (energy fallback): score on length, energy and pacing only
      }
      const content = text.split(/\s+/).filter((w) => !STOP.has(w.toLowerCase().replace(/[^\w$%]/g, "")));
      const nWords = Math.max(1, words.length);

      let hookHits = 0;
      HOOKS.forEach((r) => {
        if (r.test(ss[i].text)) hookHits++;
      });
      const numberHits = (text.match(/\$?\d[\d,.]*\s?(%|percent|k|m|million|billion|thousand|dollars?)?/gi) || []).length;
      const questions = (text.match(/\?/g) || []).length;
      const payoff = HOOKS.some((r) => r.test(ss[j].text)) || /[.!]$/.test(ss[j].text);
      const density = content.length / Math.max(1, len);
      const lenFit = Math.exp(-Math.pow((len - target) / (target * 0.55), 2));
      const startBonus = hookHits * 7 + (numberHits > 0 ? 3 : 0);
      const energy =
        opts.energyAt && len > 0
          ? avgEnergy(opts.energyAt, start, end)
          : 0.5;
      const fillerPenalty = ss.slice(i, j + 1).filter((s) => s.filler).length * 6;
      const briefB = briefBoost(text, brief);
      const speakers = new Set(ss.slice(i, j + 1).map((s) => s.speaker)).size;
      // a second voice is great (question + answer); a crowd is not
      const speakerPenalty = Math.max(0, speakers - 2) * 9;
      const asksThenAnswers = /[?]\s*$/.test(ss[i].text) && speakers === 2 ? 4 : 0;

      let score =
        26 +
        startBonus +
        questions * 4 +
        (payoff ? 6 : 0) +
        Math.min(18, density * 5) * (isPlaceholder(text) ? 0.2 : 1) +
        lenFit * 16 +
        energy * 12 +
        Math.min(12, numberHits * 2) +
        briefB +
        asksThenAnswers -
        speakerPenalty -
        fillerPenalty;
      score = clampScore(score + (hash(start.toFixed(1)) % 5));

      cands.push({
        id: `c${i}-${j}`,
        start: +start.toFixed(2),
        end: +end.toFixed(2),
        score,
        title: isPlaceholder(text)
          ? momentTitle(start, end, hookHits > 0, !!payoff)
          : titleFor(text, ss[i].text, brief),
        reason: reasonFor({ hookHits, numberHits, questions, payoff, len, energy, briefHits: briefB > 8 }),
        text,
        words,
        hook: isPlaceholder(ss[i].text)
          ? `Starting at ${Math.floor(start / 60)}:${String(Math.floor(start % 60)).padStart(2, "0")}`
          : ss[i].text.split(" ").slice(0, 8).join(" "),
        speakers: [...new Set(words.map((w) => w.speaker))],
      });
    }
  }
  // non-max suppression
  cands.sort((a, b) => b.score - a.score);
  const picked: Clip[] = [];
  for (const c of cands) {
    const bad = picked.some((p) => {
      const ov = Math.min(c.end, p.end) - Math.max(c.start, p.start);
      return ov > 0.35 * Math.min(c.end - c.start, p.end - p.start);
    });
    if (!bad) picked.push(c);
    if (picked.length >= 15) break;
  }

  // two clips with a near-identical headline look like a bug — pick another line,
  // then fall back to a moment name
  const used = new Set<string>();
  const similar = (a: string, b: string) => {
    const w = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(Boolean);
    const A = new Set(w(a));
    const B = new Set(w(b));
    if (!A.size || !B.size) return false;
    let shared = 0;
    A.forEach((x) => B.has(x) && shared++);
    return shared / Math.min(A.size, B.size) > 0.6;
  };
  for (const c of picked) {
    let t = c.title;
    if ([...used].some((u) => similar(u, t))) {
      const alt = c.text
        .split(/(?<=[.?!])\s+/)
        .map((x) => x.replace(LEAD_FILLER, "").trim())
        .filter((x) => x.split(" ").length >= 4)
        .map((x) => x.replace(/[.?!,;:]+$/g, "").split(/\s+/).slice(0, 10).join(" "))
        .find((x) => ![...used].some((u) => similar(u, x)) && !similar(x, t));
      t = alt || momentTitle(c.start + 11, c.end, false, false);
      c.title = t.charAt(0).toUpperCase() + t.slice(1);
    }
    used.add(t.toLowerCase());
  }
  return picked;
}

function avgEnergy(fn: (t: number) => number, a: number, b: number) {
  let s = 0;
  let n = 0;
  for (let t = a; t < b; t += 0.25) {
    s += fn(t);
    n++;
  }
  return n ? s / n : 0.5;
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const LEAD_FILLER =
  /^(so|and|but|okay|well|um|uh|right|because|like|i mean|the thing is|honestly)[,\s]+/i;
const TAIL_STOP = new Set(
  "a an the and or but of to in on for with at by from as is are was were be it its that this those these i you he she we they my your our their his her them us do does did have has had not no if then than just really very about what how why when who which while so too also".split(
    " ",
  ),
);

function trimTail(words: string[]) {
  let w = [...words];
  while (w.length > 2 && TAIL_STOP.has(w[w.length - 1].toLowerCase().replace(/[^a-z']/g, ""))) w.pop();
  return w;
}

/** Titles are built from words when we have them, from the moment when we do not. */
const MOMENT_TITLES = [
  "The moment it clicks",
  "The part everyone replays",
  "This is the one",
  "Watch till the end",
  "It gets good here",
  "The bit that landed",
  "The turning point",
  "Say it louder",
  "That changed everything",
  "Nobody expected that",
  "The honest answer",
  "Straight to the point",
];

function momentTitle(start: number, end: number, hook: boolean, payoff: boolean) {
  const idx = Math.abs(Math.round(start * 7 + (end - start) * 3)) % MOMENT_TITLES.length;
  if (hook && payoff) return MOMENT_TITLES[idx];
  if (hook) return MOMENT_TITLES[(idx + 3) % MOMENT_TITLES.length];
  return MOMENT_TITLES[(idx + 7) % MOMENT_TITLES.length];
}

function titleFor(text: string, first: string, brief: string) {
  const sentencesList = text
    .split(/(?<=[.?!])\s+/)
    .map((x) => x.replace(LEAD_FILLER, "").trim())
    .filter((x) => x.split(" ").length >= 3);
  if (!sentencesList.length) sentencesList.push(first);
  const value = (x: string) => {
    let v = Math.min(9, x.split(" ").length) * 0.35;
    if (/\$?\d[\d,.]*/.test(x)) v += 7;
    if (HOOKS.some((r) => r.test(x))) v += 5;
    if (/\?$/.test(x)) v += 1;
    if (/\b(we|i|you|our)\b/i.test(x)) v += 2;
    if (/\b(first|today|year|months?|days?)\b/i.test(x)) v += 1.5;
    if (/\b(zero|never|nothing|nobody|everyone|most people)\b/i.test(x)) v += 2.5;
    return v;
  };
  let best = [...sentencesList].sort((a, b) => value(b) - value(a))[0] || first;
  best = best.replace(LEAD_FILLER, "").replace(/["“”]/g, "");

  // prefer a front clause that still carries a number or a hook
  const clauses = best.split(/[,;:—]/).map((x) => x.trim()).filter(Boolean);
  let chosen = clauses[0] || best;
  if (clauses.length > 1 && chosen.split(" ").length < 4) chosen = `${chosen}, ${clauses[1]}`;

  let words = trimTail(chosen.replace(/[.?!,;:]+$/g, "").split(/\s+/).slice(0, 10));
  if (words.length < 3) words = trimTail(best.replace(/[.?!,;:]+$/g, "").split(/\s+/).slice(0, 10));
  let t = words.join(" ").trim();
  if (brief && /funny|laugh/i.test(brief)) t = `“${t}”`;
  if (!t) t = "The moment it clicks";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function reasonFor(o: {
  hookHits: number;
  numberHits: number;
  questions: number;
  payoff: boolean;
  len: number;
  energy: number;
  briefHits: boolean;
}) {
  const bits: string[] = [];
  if (o.hookHits) bits.push("opens on a pattern-interrupt");
  if (o.numberHits) bits.push("concrete number");
  if (o.questions) bits.push("asks the question viewers have");
  if (o.payoff) bits.push("closes on a payoff");
  if (o.energy > 0.6) bits.push("high vocal energy");
  if (o.briefHits) bits.push("matches your brief");
  if (!bits.length) bits.push("self-contained and tight");
  return bits.slice(0, 2).join(" + ") + `, ${Math.round(o.len)}s`;
}

/** Fillers + near-silence inside a window -> trims list for jump cuts. */
export function trimRegions(words: TranscriptWord[], a: number, b: number) {
  const out: { start: number; end: number }[] = [];
  const inside = words.filter((w) => w.start >= a - 0.05 && w.end <= b + 0.05);
  for (let i = 0; i < inside.length - 1; i++) {
    const gap = inside[i + 1].start - inside[i].end;
    if (gap > 0.42) out.push({ start: inside[i].end - 0.06, end: inside[i + 1].start + 0.06 });
  }
  inside.forEach((w) => {
    if (w.filler && w.end - w.start > 0.1) out.push({ start: w.start - 0.04, end: w.end + 0.04 });
  });
  return out.filter((r) => r.end - r.start > 0.1 && r.start >= a - 0.1 && r.end <= b + 0.1);
}

export function toSrt(words: TranscriptWord[], offset: number) {
  const lines: string[] = [];
  if (words.length && isPlaceholder(words.map((w) => w.text).join(" "))) {
    // no speech model ran: ship one honest cue rather than a wall of dashes
    const a = Math.max(0, words[0].start - offset);
    const b = Math.max(a + 1, words[words.length - 1].end - offset);
    return `1\n${srtTimeLocal(a)} --> ${srtTimeLocal(b)}\n[no speech recognised in this clip]\n`;
  }
  let i = 0;
  let idx = 1;
  while (i < words.length) {
    const group: TranscriptWord[] = [];
    const s = words[i].start;
    while (i < words.length && group.length < 7 && (words[i].end - s < 3.2 || group.length < 2)) {
      group.push(words[i]);
      i++;
    }
    const a = Math.max(0, group[0].start - offset);
    const b = Math.max(a + 0.3, group[group.length - 1].end - offset);
    lines.push(
      `${idx++}\n${srtTimeLocal(a)} --> ${srtTimeLocal(b)}\n${group.map((w) => w.text).join(" ")}\n`,
    );
  }
  return lines.join("\n");
}

function srtTimeLocal(t: number) {
  const p = (n: number, w = 2) => String(Math.floor(n)).padStart(w, "0");
  return `${p(t / 3600)}:${p((t % 3600) / 60)}:${p(t % 60)},${p((t % 1) * 1000, 3)}`;
}

export function wordChunks(words: TranscriptWord[], maxWords = 3) {
  const chunks: { start: number; end: number; words: TranscriptWord[] }[] = [];
  let cur: TranscriptWord[] = [];
  for (const w of words) {
    if (cur.length && (cur.length >= maxWords || w.start - cur[cur.length - 1].end > 0.5)) {
      chunks.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) chunks.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
  return chunks;
}
