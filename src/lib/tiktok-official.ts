"use client";

/**
 * TikTok pre-flight: one verdict used by the studio, the checker panel and the
 * render path, so a blocked clip is blocked everywhere.
 *
 * Two layers:
 *   1. the official policy inventory (`TIKTOK_POLICIES`) — the 12 categories of
 *      TikTok's Community Guidelines plus the branded-content / AI-label rules,
 *      each with its own local detectors;
 *   2. the clip-level engine in `tiktok.ts` (keywords in the transcript, title
 *      and settings, copyright cues, reach checks).
 *
 * The policy inventory also scans *link metadata* (title, author, description a
 * platform exposes through oEmbed): there is no video bytes to read from a link,
 * so metadata is what can be checked before you attach the file.
 */

import type { Clip, TranscriptWord } from "./types";
import { checkAll, isBlocked, blockReason, type ClipPolicy, type Finding, type PolicyReport, type PolicyOptions } from "./tiktok";

/* ------------------------------------------------------------------ */
/* official inventory                                                  */
/* ------------------------------------------------------------------ */

export type GuidelineId =
  | "safety"
  | "mental"
  | "sensitive"
  | "civic"
  | "minor"
  | "harassment"
  | "hate"
  | "violent"
  | "sexual"
  | "misinfo"
  | "regulated"
  | "ip"
  | "branded"
  | "ai";

export type GuidelinePolicy = {
  id: GuidelineId;
  /** heading text, matching TikTok's own category name */
  title: string;
  /** what TikTok does about it */
  verdict: "removed" | "restricted" | "labelled" | "disclosure";
  summary: string;
  /** the local detectors behind this policy */
  detectors: string[];
  href: string;
};

export const TIKTOK_GUIDELINES_URL = "https://www.tiktok.com/community-guidelines/en/";
export const TIKTOK_BRANDED_URL = "https://www.tiktok.com/legal/page/global/bc-policy/en";
export const TIKTOK_AI_URL = "https://www.tiktok.com/community-guidelines/en/integrity-authenticity/";

export const TIKTOK_POLICIES: GuidelinePolicy[] = [
  {
    id: "safety",
    title: "Safety & civility",
    verdict: "removed",
    summary: "Content that threatens, incites or celebrates harm to people or animals.",
    detectors: ["threats", "dangerous acts", "animal harm"],
    href: `${TIKTOK_GUIDELINES_URL}#safety-civility`,
  },
  {
    id: "mental",
    title: "Mental & behavioural health",
    verdict: "restricted",
    summary: "Suicide, self-harm and eating-disorder content is blocked or limited to support resources.",
    detectors: ["self-harm terms", "suicide mentions"],
    href: `${TIKTOK_GUIDELINES_URL}#mental-behavioral-health`,
  },
  {
    id: "sensitive",
    title: "Sensitive & mature themes",
    verdict: "restricted",
    summary: "Graphic injury, corpses and shocking footage get an opt-in warning or are removed.",
    detectors: ["graphic violence terms"],
    href: `${TIKTOK_GUIDELINES_URL}#sensitive-mature`,
  },
  {
    id: "civic",
    title: "Civic & election integrity",
    verdict: "restricted",
    summary: "Election misinformation, paid political influence and QAnon-style conspiracies are not eligible for the For You feed.",
    detectors: ["election terms", "conspiracy terms"],
    href: `${TIKTOK_GUIDELINES_URL}#civic-election-integrity`,
  },
  {
    id: "minor",
    title: "Youth safety",
    verdict: "removed",
    summary: "Anything sexualising, exploiting or endangering minors is removed and reported.",
    detectors: ["minor + sexual terms", "minor + grooming terms"],
    href: `${TIKTOK_GUIDELINES_URL}#youth-safety`,
  },
  {
    id: "harassment",
    title: "Harassment & bullying",
    verdict: "removed",
    summary: "Insults, degrading comments, doxxing and coordinated pile-ons aimed at a person.",
    detectors: ["insults", "threats", "personal data"],
    href: `${TIKTOK_GUIDELINES_URL}#harassment-bullying`,
  },
  {
    id: "hate",
    title: "Hate speech",
    verdict: "removed",
    summary: "Attacks or dehumanising speech about a protected group, including coded slurs.",
    detectors: ["slur list", "dehumanising phrases"],
    href: `${TIKTOK_GUIDELINES_URL}#hate-speech`,
  },
  {
    id: "violent",
    title: "Violent extremism",
    verdict: "removed",
    summary: "Promotion of terrorism, violent extremism or weapons instructions.",
    detectors: ["extremism terms", "weapon instructions"],
    href: `${TIKTOK_GUIDELINES_URL}#violent-extremism`,
  },
  {
    id: "sexual",
    title: "Nudity & sexual content",
    verdict: "restricted",
    summary: "Nudity and sexual acts are 18+ only; sexual solicitation is removed.",
    detectors: ["adult terms", "solicitation"],
    href: `${TIKTOK_GUIDELINES_URL}#nudity-sexual`,
  },
  {
    id: "misinfo",
    title: "Integrity & authenticity",
    verdict: "labelled",
    summary: "Health, climate and crisis misinformation may be labelled, unsearchable or removed.",
    detectors: ["health claims", "misinformation terms"],
    href: `${TIKTOK_GUIDELINES_URL}#integrity-authenticity`,
  },
  {
    id: "regulated",
    title: "Regulated goods & activities",
    verdict: "restricted",
    summary: "Alcohol, tobacco, drugs, weapons, gambling and financial promotions are limited or gated.",
    detectors: ["substances", "weapons", "gambling", "financial promises"],
    href: `${TIKTOK_GUIDELINES_URL}#regulated-goods`,
  },
  {
    id: "ip",
    title: "Intellectual property",
    verdict: "restricted",
    summary: "Third-party music and footage is muted, removed or claimed.",
    detectors: ["named commercial tracks", "re-upload filenames"],
    href: "https://www.tiktok.com/legal/page/global/copyright-policy/en",
  },
  {
    id: "branded",
    title: "Branded content",
    verdict: "disclosure",
    summary: "Sponsored clips must use the paid-partnership / brand-content toggle.",
    detectors: ["sponsor phrases", "promo codes"],
    href: TIKTOK_BRANDED_URL,
  },
  {
    id: "ai",
    title: "AI-generated media",
    verdict: "disclosure",
    summary: "Realistic synthetic people, voices or events must carry the AI-generated label.",
    detectors: ["AI media mentions", "synthetic voice hints"],
    href: TIKTOK_AI_URL,
  },
];

/* ------------------------------------------------------------------ */
/* verdict                                                             */
/* ------------------------------------------------------------------ */

export type Verdict = {
  report: PolicyReport;
  blocked: Set<string>;
  reasons: Record<string, string>;
  policy: PolicyOptions;
};

export function derivePolicy(opts: {
  aspect?: string;
  captionStyle?: string;
  safeZones?: boolean;
  logoUrl?: string | null;
}): PolicyOptions {
  return {
    aspect: opts.aspect,
    captionStyle: opts.captionStyle,
    safeZones: opts.safeZones,
    logo: !!opts.logoUrl,
    ownsFootage: true,
  };
}

export function evaluate(clips: Clip[], policy: PolicyOptions): Verdict {
  const report = checkAll(clips, policy);
  const blocked = new Set<string>();
  const reasons: Record<string, string> = {};
  for (const c of report.clips) {
    if (isBlocked(c)) {
      blocked.add(c.clip.id);
      reasons[c.clip.id] = blockReason(c);
    }
  }
  return { report, blocked, reasons, policy };
}

/** which official policies a set of findings maps onto */
export function policiesFor(findings: Finding[]): GuidelineId[] {
  const set = new Set<GuidelineId>();
  for (const f of findings) {
    switch (f.rule) {
      case "profanity":
        set.add("hate");
        break;
      case "harassment":
        if (set.add("harassment")) set.add("safety");
        break;
      case "violence":
        set.add("violent");
        set.add("sensitive");
        break;
      case "adult":
        set.add("sexual");
        break;
      case "regulated":
        set.add("regulated");
        break;
      case "medical":
      case "misinformation":
        set.add("misinfo");
        break;
      case "gambling":
        set.add("regulated");
        set.add("civic");
        break;
      case "aiLabel":
        set.add("ai");
        break;
      case "adDisclosure":
        set.add("branded");
        break;
      case "copyright":
        set.add("ip");
        break;
      default:
        break;
    }
  }
  return Array.from(set);
}

/* ------------------------------------------------------------------ */
/* link metadata scan                                                  */
/* ------------------------------------------------------------------ */

export type LinkScan = {
  url: string;
  kind: "youtube" | "tiktok" | "vimeo" | "unknown";
  ok: boolean;
  title?: string;
  author?: string;
  description?: string;
  error?: string;
  /** findings from the metadata (title/author/description) */
  findings: Finding[];
  level: "clear" | "review" | "high";
  blocked: boolean;
  policies: GuidelineId[];
  note: string;
};


const PROFANITY_LINK = ["fuck", "fucking", "shit", "bitch", "slut", "whore", "porn", "nsfw", "xxx"];
const HARASS_LINK = ["kys", "kill yourself", "hate him", "hate her", "exposed", "drama", "roast", "cringe"];
const ADULT_LINK = ["nude", "naked", "onlyfans", "sexy", "18+", "nsfw", "escort"];
const REGULATED_LINK = ["drugs", "cocaine", "weed", "vape", "alcohol", "beer", "gun", "weapon", "knife"];
const GAMBLING_LINK = ["casino", "betting", "sportsbook", "jackpot", "airdrop", "signals", "guaranteed profit"];
const MISINFO_LINK = ["hoax", "plandemic", "stolen election", "vaccine", "conspiracy", "false flag"];
const MUSIC_LINK = ["official video", "music video", "remix", "prod.", "beat", "soundtrack"];
const SPONSOR_LINK = ["sponsored", "promo code", "use my code", "brand deal", "affiliate"];

const LINK_TERMS: { rule: Finding["rule"]; terms: string[]; label: string }[] = [
  { rule: "profanity", terms: PROFANITY_LINK, label: "profanity in the title" },
  { rule: "harassment", terms: HARASS_LINK, label: "harassment in the title" },
  { rule: "adult", terms: ADULT_LINK, label: "adult content in the title" },
  { rule: "regulated", terms: REGULATED_LINK, label: "regulated goods in the title" },
  { rule: "gambling", terms: GAMBLING_LINK, label: "gambling or financial promises" },
  { rule: "misinformation", terms: MISINFO_LINK, label: "flagged misinformation topics" },
  { rule: "copyright", terms: MUSIC_LINK, label: "copyrighted audio cues" },
  { rule: "adDisclosure", terms: SPONSOR_LINK, label: "sponsorship cues" },
];

export function linkKind(url: string): LinkScan["kind"] {
  try {
    const u = new URL(url);
    if (/youtu\.?be|youtube\.com/.test(u.hostname)) return "youtube";
    if (/tiktok\.com/.test(u.hostname)) return "tiktok";
    if (/vimeo\.com/.test(u.hostname)) return "vimeo";
    return "unknown";
  } catch {
    return "unknown";
  }
}

function scanText(text: string, rule: (typeof LINK_TERMS)[number]["rule"], terms: string[]): Finding[] {
  const t = text.toLowerCase();
  const hits = terms.filter((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(t));
  if (!hits.length) return [];
  return [
    {
      id: `link:${rule}`,
      rule,
      where: "title",
      hits: hits.slice(0, 5),
      detail: `Link metadata contains ${rule} cues — check the clip before publishing.`,
    },
  ];
}

/**
 * Metadata-only scan of a link. YouTube and TikTok expose public oEmbed data;
 * nothing about the video itself is downloaded or analysed, and the request is
 * made by the browser (or the desktop app) directly to the platform.
 */
export async function scanLink(url: string, timeoutMs = 8000): Promise<LinkScan> {
  const kind = linkKind(url);
  const base: LinkScan = {
    url,
    kind,
    ok: false,
    findings: [],
    level: "clear",
    blocked: false,
    policies: [],
    note: "",
  };
  if (kind === "unknown") {
    return { ...base, error: "Paste a YouTube, TikTok or Vimeo link — or drop the video file instead." };
  }
  let platform = "";
  try {
    platform = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return { ...base, error: "That is not a valid URL." };
  }
  const endpoint =
    kind === "youtube"
      ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`
      : kind === "tiktok"
        ? `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`
        : `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`;

  let meta: { title?: string; author_name?: string; author?: string } = {};
  let error: string | undefined;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(endpoint, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) {
      throw new Error(
        res.status === 404
          ? "That link is private, deleted or region-locked — nothing to scan."
          : `${platform} answered ${res.status}. Private or blocked content cannot be read.`,
      );
    }
    meta = await res.json();
  } catch (e: any) {
    error = /abort/i.test(String(e?.name))
      ? `${platform} did not answer in time. Check the link, or attach the file to scan it locally.`
      : e?.message && !/^(fetch failed|Failed to fetch|NetworkError)/i.test(e.message)
        ? e.message
        : `${platform} could not be reached from here (offline, ad-blocked or CORS). Attach the file to scan it locally instead.`;
  }

  const text = [meta.title, meta.author_name, meta.author].filter(Boolean).join(" · ");
  const findings: Finding[] = error ? [] : LINK_TERMS.flatMap((t) => scanText(text, t.rule, t.terms));
  const blocking = findings.flatMap((f) => policiesFor([f]));
  const level = blocking.some((id) => (["hate", "sexual", "harassment", "violent", "minor"] as GuidelineId[]).includes(id))
    ? "high"
    : findings.length
      ? "review"
      : "clear";
  return {
    ...base,
    ok: !error,
    title: meta.title,
    author: meta.author_name || meta.author,
    error,
    findings,
    level,
    blocked: level === "high",
    policies: policiesFor(findings),
    note: error
      ? "Links can only be checked through public metadata; the file itself is checked locally once you attach it."
      : "Metadata only: TikTok judges the video and audio too. Attach the file to check the actual transcript.",
  };
}
