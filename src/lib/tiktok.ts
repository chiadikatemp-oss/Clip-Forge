/**
 * TikTok posting checker.
 *
 * Everything here is heuristic and explainable on purpose: each finding points
 * at the exact rule it is based on, shows the flagged words, and offers a fix
 * (bleep the word, cut the sentence, trim the clip, swap the caption) that can
 * be applied straight to the project. It is a pre-flight sanity check, not a
 * guarantee of approval — TikTok's moderators and its automated systems are the
 * final word, and rules differ per market.
 */

import type { Clip, TranscriptWord } from "./types";

export type PolicyRisk = "community" | "copyright" | "ad" | "quality";

export type PolicyRule = {
  id: string;
  risk: PolicyRisk;
  /** how TikTok states the rule */
  name: string;
  blurb: string;
  /** section reference in the TikTok Community Guidelines */
  ref: string;
  severity: "high" | "medium" | "low";
};

export const POLICY_RULES = {
  profanity: {
    id: "profanity",
    risk: "community",
    name: "Profanity & slurs",
    blurb: "Hate speech and gratuitous profanity are removed; heavy swearing also limits reach on the For You feed.",
    ref: "Community Guidelines · Hate speech & harassment",
    severity: "high",
  },
  harassment: {
    id: "harassment",
    risk: "community",
    name: "Harassment & personal attacks",
    blurb: "Insults, threats and degrading comments aimed at a person are not allowed, even in a joke.",
    ref: "Community Guidelines · Harassment & bullying",
    severity: "high",
  },
  violence: {
    id: "violence",
    risk: "community",
    name: "Violence & threats",
    blurb: "Threats, glorified violence and graphic injury are restricted or removed.",
    ref: "Community Guidelines · Violent & graphic content",
    severity: "high",
  },
  adult: {
    id: "adult",
    risk: "community",
    name: "Adult & sexual content",
    blurb: "Nudity, sexual acts and sexually suggestive framing are restricted to 18+ or removed.",
    ref: "Community Guidelines · Nudity & sexual content",
    severity: "high",
  },
  regulated: {
    id: "regulated",
    risk: "community",
    name: "Drugs, alcohol & weapons",
    blurb: "Showing or promoting drugs, alcohol, tobacco, vaping or weapons limits distribution.",
    ref: "Community Guidelines · Regulated goods & activities",
    severity: "medium",
  },
  medical: {
    id: "medical",
    risk: "community",
    name: "Unverified health claims",
    blurb: "Medical claims that promise a cure or tell people to stop treatment need a source and cautious wording.",
    ref: "Community Guidelines · Misinformation",
    severity: "medium",
  },
  misinformation: {
    id: "misinformation",
    risk: "community",
    name: "Misinformation",
    blurb: "Claims about elections, vaccines or crisis events are fact-checked and can be labelled or removed.",
    ref: "Community Guidelines · Misinformation",
    severity: "medium",
  },
  gambling: {
    id: "gambling",
    risk: "community",
    name: "Gambling & financial promises",
    blurb: "Betting promotion and guaranteed-return claims are restricted and often removed.",
    ref: "Community Guidelines · Gambling & financial services",
    severity: "medium",
  },
  aiLabel: {
    id: "aiLabel",
    risk: "ad",
    name: "AI-generated media label",
    blurb: "Realistic synthetic voice, faces or events must carry TikTok's AI-generated label.",
    ref: "Community Guidelines · AI-generated media",
    severity: "medium",
  },
  adDisclosure: {
    id: "adDisclosure",
    risk: "ad",
    name: "Paid partnership disclosure",
    blurb: "Sponsored clips need the paid partnership / brand content toggle, not just a mention.",
    ref: "Branded content policy",
    severity: "medium",
  },
  copyright: {
    id: "copyright",
    risk: "copyright",
    name: "Copyrighted audio & footage",
    blurb: "Third-party music or clips can be muted, muted-and-removed or claimed.",
    ref: "Intellectual property policy",
    severity: "high",
  },
  captions: {
    id: "captions",
    risk: "quality",
    name: "Caption readability",
    blurb: "Auto-captions help reach and accessibility, but clutter or tiny text hurts watch time.",
    ref: "Best practice · not a removal rule",
    severity: "low",
  },
  safeZone: {
    id: "safeZone",
    risk: "quality",
    name: "Safe zone",
    blurb: "TikTok's caption, username and action rail cover the bottom ~25% and the right ~12% of a 9:16 frame.",
    ref: "Best practice · not a removal rule",
    severity: "low",
  },
  length: {
    id: "length",
    risk: "quality",
    name: "Clip length",
    blurb: "Under ~7s a clip loops with almost no payoff; over ~90s completion rate usually collapses.",
    ref: "Best practice · not a removal rule",
    severity: "low",
  },
  watermark: {
    id: "watermark",
    risk: "quality",
    name: "Recycled content",
    blurb: "Clips carrying another app's watermark are treated as unoriginal and get below-average reach.",
    ref: "Community Guidelines · Unoriginal content",
    severity: "medium",
  },
  shout: {
    id: "shout",
    risk: "quality",
    name: "ALL-CAPS shouting",
    blurb: "Mostly-uppercase captions or titles read as spam and are harder to scan.",
    ref: "Best practice · not a removal rule",
    severity: "low",
  },
} satisfies Record<string, PolicyRule>;

export type PolicyRuleId = keyof typeof POLICY_RULES;

export type Finding = {
  id: string;
  rule: PolicyRuleId;
  clipId?: string;
  clipTitle?: string;
  /** where the problem is: transcript words, the title, or the clip metadata */
  where: "words" | "title" | "clip" | "source";
  hits: string[];
  detail: string;
  at?: number;
  /** suggested fix, already phrased for a button */
  fix?: { kind: "bleep" | "cut" | "none"; from?: number; to?: number; label: string };
};

export type ClipPolicy = {
  clip: Clip;
  level: "clear" | "review" | "high";
  score: number;
  findings: Finding[];
};

export type PolicyReport = {
  clips: ClipPolicy[];
  overall: {
    level: "clear" | "review" | "high";
    safe: number;
    review: number;
    high: number;
    total: number;
  };
  /** findings that are not tied to one clip (source-level, all clips) */
  global: Finding[];
};

/* ------------------------------------------------------------- lexicons */

const PROFANITY = [
  "fuck", "fkd", "f*ck", "fuk", "wtf", "sh1t", "b1tch", "phuck", "fack", "fcuk", "stfu", "ffs",
  "fuck", "fucking", "fucked", "fucker", "motherfucker", "shit", "shitty", "bullshit", "bitch",
  "bastard", "asshole", "arsehole", "dick", "prick", "cunt", "twat", "ass", "damn", "goddamn",
  "hell", "crap", "piss", "slut", "whore", "retard", "retarded", "porn", "pornography",
];

const SLURS = [
  "nigger", "nigga", "faggot", "fag", "tranny", "kike", "spic", "chink", "wetback", "raghead",
  "coon", "gook", "paki", "gypsy", "homo", "dyke", "tard",
];

const HARASSMENT = [
  "kys", "you're worthless", "youre worthless", "nobody cares about you", "go die", "kill urself",
  "get lost", "you suck", "brain dead", "braindead", "subhuman", "vermin", "parasite", "clown show",
  "idiot", "moron", "stupid", "dumbass", "loser", "clown", "pathetic", "worthless", "ugly",
  "fat", "disgusting", "kill yourself", "kys", "nobody likes you", "shut up", "freak", "psycho",
  "scum", "trash", "hate you", "hate him", "hate her", "hate them",
];

const VIOLENCE = [
  "unalive", "unalived", "grape", "grape her", "grape him", "pool noodle", "shoot up", "kill list",
  "murder her", "murder him", "snuff", "suicide", "suicidal", "self harm", "cut myself", "hang yourself",
  "kill", "killing", "murder", "murdered", "shoot", "shooting", "shot him", "shot her", "stab",
  "stabbing", "attack", "attacked", "beat him", "beat her", "bomb", "behead", "massacre",
  "die", "death threat", "hurt you", "hunt you down", "blood", "gore", "corpse",
];

const ADULT = [
  "only fans", "onlyfan", "spicy link", "nudes", "send nudes", "sugar daddy", "sugar baby", "escort",
  "cam girl", "camgirl", "sexting", "nsfw",
  "sex", "sexy", "sexual", "nude", "nudes", "naked", "porn", "orgasm", "horny", "fetish",
  "onlyfans", "strip", "stripper", "erotic", "hookup", "threesome", "milf", "dildo",
];

const REGULATED = [
  "zaza", "plug", "trap house", "lean", "perc", "percs", "adderall", "script", "pills", "blunt",
  "vape pen", "nicotine", "cigar", "whisky", "tequila", "shots", "bong", "glock", "ar15", "ak47",
  "switch blade", "brass knuckles",
  "cocaine", "heroin", "meth", "weed", "marijuana", "cannabis", "drugs", "drug", "xanax",
  "oxycontin", "fentanyl", "vape", "vaping", "juul", "cigarette", "cigarettes", "smoking",
  "alcohol", "vodka", "whiskey", "beer", "wine", "drunk", "gun", "guns", "rifle", "pistol",
  "ammo", "knife", "weapon", "weapons",
];

const MEDICAL = [
  "miracle cure", "cures cancer", "cure cancer", "big pharma", "detox tea", "parasite cleanse",
  "diet pill", "fat burner", "guaranteed weight loss", "reverses aging", "ozempic", "ivermectin",
  "cure", "cures", "cured", "heals", "healed", "miracle", "detox", "big pharma", "doctor's hate",
  "doctors hate", "stop taking", "no side effects", "guaranteed to work", "reverse diabetes",
  "lose 10 pounds", "lose weight fast", "biggest scam", "big pharma doesn't",
];

const MISINFO = [
  "plandemic", "scamdemic", "vaccine injury", "vaccines cause", "election fraud", "rigged election",
  "false flag", "crisis actors", "flat earth", "chemtrails", "adrenochrome", "qanon", "great reset",
  "hoax", "plandemic", "fake news", "election was stolen", "stolen election", "vaccine causes",
  "vaccines cause", "autism", "5g causes", "microchip", "chemtrail", "climate hoax",
  "crisis actor", "deep state",
];

const GAMBLING = [
  "draftkings", "fanduel", "bet365", "prizepicks", "underdog fantasy", "sports betting", "casino bonus",
  "free spins", "sign up bonus", "referral code", "airdrop", "pump and dump", "rug pull", "ponzi",
  "nft drop", "presale", "dm for signals", "trading signals", "forex signals",
  "bet", "betting", "sportsbook", "casino", "poker", "slots", "jackpot", "parlay", "crash game",
  "guaranteed returns", "guaranteed profit", "make money fast", "get rich", "double your money",
  "crypto giveaway", "financial freedom", "passive income guaranteed",
];

const AI_MENTION = [
  "ai", "a.i.", "deepfake", "deep fake", "synthetic", "generated voice", "cloned voice",
  "voice clone", "text to speech", "gpt", "midjourney", "sora",
];

const SPONSOR = [
  "sponsored", "sponsor", "this video is sponsored", "brand deal", "partner", "affiliate",
  "promo code", "discount code", "use my code", "ad", "advertisement", "paid partnership",
  "gifted", "thanks to our sponsor",
];

const MUSIC = ["music", "song", "track", "album", "playlist", "on spotify", "listen on"];

/* ------------------------------------------------------------- helpers */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9'\s.!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** whole-word-ish match so "assess" never trips "ass" */
function hit(text: string, term: string) {
  const t = norm(text);
  const n = norm(term);
  if (!n) return false;
  if (n.includes(" ")) return t.includes(n);
  const re = new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i");
  return re.test(t);
}

function scan(text: string, terms: string[]) {
  return terms.filter((t) => hit(text, t));
}

const unique = <T,>(a: T[]) => Array.from(new Set(a));

function clipText(c: Clip) {
  return c.text || c.words.map((w) => w.text).join(" ");
}

/** a word chunk plus its neighbours, so the fix can cut a whole sentence */
function contextAround(words: TranscriptWord[], index: number) {
  let a = index;
  let b = index;
  while (a > 0 && index - a < 12 && words[a - 1].end >= words[a].start - 0.6) a--;
  while (b < words.length - 1 && b - index < 12 && words[b + 1].start <= words[b].end + 0.6) b++;
  return { from: words[a].start, to: Math.min(words[b].end + 0.2, words[words.length - 1].end) };
}

/* ------------------------------------------------------------- checks */

export type PolicyOptions = {
  /** the post title the user typed in the inspector */
  title?: string;
  captionStyle?: string;
  safeZones?: boolean;
  aspect?: string;
  /** did the user feed footage they did not shoot? (affects copyright advice) */
  ownsFootage?: boolean;
  /** brand kit logo present */
  logo?: boolean;
};

function scanClip(clip: Clip, opts: PolicyOptions): Finding[] {
  const out: Finding[] = [];
  const words = clip.words || [];
  const body = clipText(clip);
  const title = opts.title ?? clip.title;

  const pushWords = (
    rule: PolicyRuleId,
    terms: string[],
    detail: string,
    fixKind?: "bleep" | "cut",
  ) => {
    const found = scan(body, terms);
    if (!found.length) return;
    // locate the first one so the fix can point at it
    const idx = words.findIndex((w) => terms.some((t) => hit(w.text, t)));
    const ctx = idx >= 0 ? contextAround(words, idx) : undefined;
    out.push({
      id: `${clip.id}:${rule}:words`,
      rule,
      clipId: clip.id,
      clipTitle: clip.title,
      where: "words",
      hits: unique(found).slice(0, 6),
      detail,
      at: idx >= 0 ? words[idx].start : undefined,
      fix: ctx
        ? {
            kind: fixKind ?? (POLICY_RULES[rule].severity === "high" ? "cut" : "bleep"),
            from: ctx.from,
            to: ctx.to,
            label: (fixKind ?? (POLICY_RULES[rule].severity === "high" ? "cut" : "bleep")) === "cut"
              ? "Cut the sentence"
              : "Bleep the word",
          }
        : undefined,
    });
  };

  pushWords(
    "profanity",
    SLURS,
    "Slurs are a hard removal: the clip will not publish. Cut the sentence before you post.",
    "cut",
  );
  pushWords(
    "profanity",
    PROFANITY.filter((p) => !SLURS.includes(p)),
    "Swearing is allowed but reduces reach and can trip the automated classifier. Bleeping keeps the moment.",
    "bleep",
  );
  pushWords(
    "harassment",
    HARASSMENT,
    "This reads as an attack on a person. Rephrase or cut it — report volume is what gets clips removed.",
  );
  pushWords(
    "violence",
    VIOLENCE,
    "Threats and graphic violence are restricted. Keep the story, drop the description.",
  );
  pushWords("adult", ADULT, "Sexual content is 18+ only and often removed outright. Cut it for a public post.");
  pushWords(
    "regulated",
    REGULATED,
    "Showing or promoting this limits distribution (and sometimes age-gates the whole account).",
  );
  pushWords("medical", MEDICAL, "Medical promises need evidence and cautious wording, or the clip gets labelled.");
  pushWords("misinformation", MISINFO, "This is in TikTok's fact-checked topics. Cite a source on screen or cut it.");
  pushWords("gambling", GAMBLING, "Betting and guaranteed-return claims are restricted; use neutral wording.");

  if (scan(body, AI_MENTION).length) {
    out.push({
      id: `${clip.id}:aiLabel`,
      rule: "aiLabel",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "words",
      hits: unique(scan(body, AI_MENTION)).slice(0, 4),
      detail: "The clip talks about AI media. If you used a synthetic voice or face anywhere, switch on the AI-generated label when posting.",
    });
  }
  if (scan(body, SPONSOR).length) {
    out.push({
      id: `${clip.id}:adDisclosure`,
      rule: "adDisclosure",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "words",
      hits: unique(scan(body, SPONSOR)).slice(0, 4),
      detail: "Sponsor mentioned: enable the paid partnership / brand content toggle, otherwise reach is throttled.",
    });
  }
  const music = scan(body, MUSIC);
  if (music.length && music.some((m) => hit(body, "on spotify") || hit(body, "listen on"))) {
    out.push({
      id: `${clip.id}:copyright:music`,
      rule: "copyright",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "words",
      hits: music.slice(0, 4),
      detail: "A commercial track is named. If the audio is not cleared, the clip can be muted or claimed — swap it for a TikTok Commercial Music library track.",
    });
  }

  /* ---- title / caption checks */
  const titleHits = scan(title, [...PROFANITY, ...HARASSMENT]);
  if (titleHits.length) {
    out.push({
      id: `${clip.id}:title:profanity`,
      rule: "profanity",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "title",
      hits: unique(titleHits).slice(0, 4),
      detail: "The post title carries the word even if the audio is bleeped — rewrite the title too.",
      fix: { kind: "none", label: "Rewrite the title" },
    });
  }
  const letters = title.replace(/[^A-Za-z]/g, "");
  if (letters.length > 12 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.7) {
    out.push({
      id: `${clip.id}:title:shout`,
      rule: "shout",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "title",
      hits: [title.slice(0, 40)],
      detail: "Mostly uppercase. Sentence case reads better in the For You caption.",
    });
  }
  if (/\b(free money|click link in bio|dm me|whatsapp|telegram)\b/i.test(title + " " + body)) {
    out.push({
      id: `${clip.id}:title:offplatform`,
      rule: "gambling",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "title",
      hits: unique(title.match(/\b(free money|click link in bio|dm me|whatsapp|telegram)\b/gi) || []),
      detail: "Off-platform contact or money promises in the caption look like spam and are down-ranked.",
    });
  }

  /* ---- clip-level metadata checks */
  const len = clip.end - clip.start;
  if (len < 7) {
    out.push({
      id: `${clip.id}:length:short`,
      rule: "length",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "clip",
      hits: [`${len.toFixed(1)}s`],
      detail: "Under 7 seconds the loop gets no payoff. Use 20–45s for a story beat, 7–15s for a punchline.",
    });
  } else if (len > 90) {
    out.push({
      id: `${clip.id}:length:long`,
      rule: "length",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "clip",
      hits: [`${Math.round(len)}s`],
      detail: "Over 90 seconds completion rate usually collapses. Split it into two clips.",
    });
  }
  if (opts.aspect === "9:16" && opts.safeZones === false) {
    out.push({
      id: `${clip.id}:safeZone`,
      rule: "safeZone",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "clip",
      hits: [],
      detail: "Safe-zone guides are off. TikTok's caption block and action rail can cover your text — turn them on in Captions.",
    });
  }
  if (opts.captionStyle === "off") {
    out.push({
      id: `${clip.id}:captions`,
      rule: "captions",
      clipId: clip.id,
      clipTitle: clip.title,
      where: "clip",
      hits: [],
      detail: "No burned-in captions. Most viewers watch muted, and TikTok ranks captioned clips better.",
    });
  }
  return out;
}

const WEIGHT: Record<PolicyRule["severity"], number> = { high: 34, medium: 14, low: 5 };

export function levelFor(score: number): "clear" | "review" | "high" {
  if (score <= 0) return "clear";
  if (score < 30) return "review";
  return "high";
}

export function checkClip(clip: Clip, opts: PolicyOptions = {}): ClipPolicy {
  const findings = scanClip(clip, opts);
  const score = Math.min(
    100,
    findings.reduce((acc, f) => acc + WEIGHT[POLICY_RULES[f.rule].severity], 0),
  );
  return { clip, level: levelFor(score), score, findings };
}

export function checkSource(name: string, duration: number): Finding[] {
  const out: Finding[] = [];
  if (duration > 3600) {
    out.push({
      id: "source:long",
      rule: "length",
      where: "source",
      hits: [`${Math.round(duration / 60)} min`],
      detail: "Very long source. Analyse a range so you are not waiting on hours of footage.",
    });
  }
  if (/\b(tiktok|reels|shorts)[-_ ]?(download|saver|watermark)/i.test(name) || /watermark/i.test(name)) {
    out.push({
      id: "source:watermark",
      rule: "watermark",
      where: "source",
      hits: [name],
      detail: "The filename suggests a re-uploaded clip with another app's watermark. Crop or re-cut the original.",
    });
  }
  return out;
}

export function checkAll(clips: Clip[], opts: PolicyOptions = {}, source?: { name: string; duration: number }): PolicyReport {
  const results = clips.filter((c) => !c.skip).map((c) => checkClip(c, opts));
  const global = source ? checkSource(source.name, source.duration) : [];
  const high = results.filter((r) => r.level === "high").length;
  const review = results.filter((r) => r.level === "review").length;
  return {
    clips: results,
    global,
    overall: {
      level: high ? "high" : review ? "review" : "clear",
      high,
      review,
      safe: results.filter((r) => r.level === "clear").length,
      total: results.length,
    },
  };
}

/** Post copy TikTok-ready: hook, clean body, hashtags, disclosure line. */
export function buildPostKit(clip: Clip, findings: Finding[] = []) {
  const noWords = !clip.text || clip.text.replace(/[^a-zA-Z]/g, "").length < 3;
  // keywords pulled from the clip itself beat a fixed hashtag list
  const stop = new Set(
    "the a an and or but so of to in on for with at by from as is are was were be been it its this that i you we they he she my your our their do does did have has had not no if then than just really very about what how why when who which while right yeah okay know think thing things going gonna actually literally basically maybe somebody anyone everyone something nothing here there where because would could should".split(
      " ",
    ),
  );
  const keywords = Array.from(
    new Set(
      (clip.text || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 3 && !stop.has(w) && !/\d/.test(w)),
    ),
  ).slice(0, 3);
  const hashtags = [
    "#fyp",
    "#tiktok",
    clip.speakers?.length > 1 ? "#podcast" : "#creator",
    "#shorts",
    ...keywords.map((k) => `#${k}`),
  ];
  if (findings.some((f) => f.rule === "aiLabel")) hashtags.push("#ai");
  if (findings.some((f) => f.rule === "adDisclosure")) hashtags.push("#ad");
  const blocked = findings.flatMap((f) => (f.where === "words" ? f.hits : []));
  const censor = (t: string) =>
    blocked.reduce((acc, w) => {
      if (w.length < 3) return acc;
      const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
      return acc.replace(re, (m) => m[0] + "*".repeat(Math.max(2, m.length - 1)));
    }, t);
  const rawHook = (clip.hook || "").trim();
  // a one-word "hook" ("Zero.") is not a caption opener — the clip title is
  const hookSource = rawHook.split(/\s+/).filter(Boolean).length >= 3 ? rawHook : clip.title;
  const hook = censor(hookSource.replace(/[.?!]+$/, ""));
  const body = noWords
    ? `The best ${Math.round(clip.end - clip.start)} seconds of the whole recording — captioned and vertical.`
    : censor(clip.text.slice(0, 150)).replace(/\s+\S*$/, "…");
  return {
    title: clip.title.slice(0, 100),
    caption: `${hook}\n\n${body}\n\n${hashtags.join(" ")}`,
    hashtags,
    disclosure: findings.some((f) => f.rule === "adDisclosure")
      ? "Paid partnership — turn on the brand content toggle"
      : findings.some((f) => f.rule === "aiLabel")
        ? "Synthetic media — turn on the AI-generated label"
        : null,
  };
}

/** Split a clip at a word time so a flagged sentence can be trimmed. */
export function trimSuggestion(clip: Clip, from: number, to: number) {
  const before = { start: clip.start, end: Math.max(clip.start + 3, from - 0.12) };
  const after = { start: Math.min(clip.end - 3, to + 0.12), end: clip.end };
  const useBefore = before.end - before.start >= 4;
  return useBefore ? before : after.end - after.start >= 4 ? after : null;
}

export const RISK_LABEL: Record<PolicyRisk, string> = {
  community: "Community guidelines",
  copyright: "Copyright",
  ad: "Ads & disclosure",
  quality: "Reach / best practice",
};

export function bleepPattern(words: TranscriptWord[], terms: string[]) {
  return words
    .map((w, i) => ({ start: w.start, end: w.end, muted: terms.some((t) => hit(w.text, t)), i }))
    .filter((w) => w.muted);
}

/* ------------------------------------------------------------------ */
/* blocked clips                                                       */
/* ------------------------------------------------------------------ */

/**
 * A clip is blocked from rendering when it contains content TikTok removes
 * outright (slurs, hate, threats, sexual content) or repeats a high-severity
 * violation three ways. "Review" findings never block — they only warn, because
 * plenty of postable clips talk about regulated or sensitive subjects.
 */
export const BLOCKING_RULES: PolicyRuleId[] = ["profanity", "harassment", "violence", "adult"];

export function blockingFindings(clipPolicy: ClipPolicy): Finding[] {
  return clipPolicy.findings.filter(
    (f) => BLOCKING_RULES.includes(f.rule) && POLICY_RULES[f.rule].severity === "high" && f.where !== "clip",
  );
}

export function isBlocked(clipPolicy: ClipPolicy): boolean {
  if (blockingFindings(clipPolicy).length) return true;
  const high = clipPolicy.findings.filter((f) => POLICY_RULES[f.rule].severity === "high");
  return high.length >= 2;
}

export function blockReason(clipPolicy: ClipPolicy): string {
  const f = blockingFindings(clipPolicy)[0];
  if (f) return `${POLICY_RULES[f.rule].name}: “${f.hits[0] || "flagged content"}”`;
  return "several high-risk guideline violations";
}

/** cheap way for the studio to know which clips it may render right now */
export function blockedClipIds(clips: Clip[], opts: PolicyOptions = {}): Set<string> {
  const out = new Set<string>();
  for (const c of clips) {
    if (c.skip) continue;
    if (isBlocked(checkClip(c, opts))) out.add(c.id);
  }
  return out;
}
