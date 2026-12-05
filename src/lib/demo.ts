/**
 * Generates the built-in demo episode for ClipForge.
 *
 * Why: the whole app renders on the user's own machine, so we ship a small
 * self-contained "episode" (canvas video + synthesized speech-like audio)
 * that demonstrates every feature when someone has no file at hand.
 * The same generator produces the landing-page mock reel and the tests.
 */

export type DemoTurn = {
  who: 0 | 1;
  start: number;
  end: number;
  text: string;
};

export type DemoScript = {
  title: string;
  ep: string;
  duration: number;
  turns: DemoTurn[];
  speakers: string[];
};

const S1 = "Maya";
const S2 = "Dev";

/** The demo episode: a 13-ish minute interview, shortened to ~2 min for local preview. */
export const DEMO: DemoScript = {
  title: "From 0 to 40k users without ads",
  ep: "Demo episode · ClipForge",
  duration: 128,
  speakers: [S1, S2],
  turns: [
    { who: 0, start: 0.6, end: 5.6, text: "So we got zero to forty thousand users and we spent exactly zero dollars on ads. Not one cent." },
    { who: 1, start: 5.9, end: 9.4, text: "Wait. Zero? That can't be right. What was the budget?" },
    { who: 0, start: 9.8, end: 16.4, text: "Zero. The first nine hundred users came from three posts. One was a screenshot of our dashboard at two in the morning." },
    { who: 1, start: 16.8, end: 19.6, text: "A screenshot. And that did what, exactly?" },
    { who: 0, start: 20.0, end: 28.4, text: "It did two hundred thousand impressions overnight. People love seeing a real problem, not a polished landing page." },
    { who: 1, start: 28.8, end: 32.2, text: "Okay, but the thing everyone asks me is how do you keep it free?" },
    { who: 0, start: 32.6, end: 42.0, text: "Because our biggest cost was video rendering, and we moved all of it to the user's own computer. That alone saved us eleven thousand dollars a month." },
    { who: 1, start: 42.4, end: 45.0, text: "Eleven thousand dollars. Every month. That's the whole company." },
    { who: 0, start: 45.4, end: 54.6, text: "Exactly. Most AI tools rent a GPU farm. We said, the laptop in your bag is already a GPU farm. It's just sitting there." },
    { who: 1, start: 55.0, end: 58.2, text: "So the deal is: no upload, no wait, nothing leaves my laptop." },
    { who: 0, start: 58.6, end: 67.0, text: "Nothing leaves your laptop. Your footage is yours. Honestly the privacy thing ended up being our best growth channel." },
    { who: 1, start: 67.4, end: 71.6, text: "Tell me about the moment it almost died. There always is one." },
    { who: 0, start: 72.0, end: 81.0, text: "Month four. We deleted the production database. One command. No backup. Six weeks of customer work gone." },
    { who: 1, start: 81.4, end: 84.0, text: "And you told people? You didn't hide it?" },
    { who: 0, start: 84.4, end: 93.2, text: "We emailed every single customer the same day, with the exact what, when and how. Nine people replied. Eight of them said thank you." },
    { who: 1, start: 93.6, end: 96.4, text: "That is not the normal story. Normally everyone leaves." },
    { who: 0, start: 96.8, end: 106.0, text: "Trust compounds faster than growth. You just have to be honest when it costs you the most, not when it's convenient." },
    { who: 1, start: 106.4, end: 110.6, text: "What would you tell someone starting today, with nothing?" },
    { who: 0, start: 111.0, end: 121.4, text: "Pick one painful problem you personally have. Charge ten dollars for it before you build it. If nobody pays, you just saved yourself a year." },
    { who: 1, start: 121.8, end: 126.6, text: "Charge before you build. That's the whole strategy?" },
    { who: 0, start: 126.9, end: 132.4, text: "That's it. Everything else is just shipping, every single day, for a very long time." },
  ],
};

export function demoTranscriptWords(): { start: number; end: number; text: string; speaker: string; filler?: boolean }[] {
  const out: { start: number; end: number; text: string; speaker: string; filler?: boolean }[] = [];
  for (const t of DEMO.turns) {
    const words = t.text.replace(/\s+/g, " ").trim().split(" ");
    const weights = words.map((w) => Math.max(1.6, w.replace(/[^\w$]/g, "").length + 1));
    const total = weights.reduce((a, b) => a + b, 0);
    const dur = t.end - t.start;
    let acc = 0;
    words.forEach((w, i) => {
      const s = t.start + (acc / total) * dur;
      acc += weights[i];
      const e = t.start + (acc / total) * dur;
      out.push({
        start: +s.toFixed(3),
        end: +Math.min(e + 0.04, t.end + 0.08).toFixed(3),
        text: w,
        speaker: DEMO.speakers[t.who],
        filler: /^(um|uh|like|so|okay,)$/i.test(w),
      });
    });
  }
  return out;
}

const PALETTES: { bg: [string, string]; fg: string; accent: string }[] = [
  { bg: ["#0b1f2a", "#123c46"], fg: "#08222b", accent: "#3ee6c4" },
  { bg: ["#1a1024", "#2a1a3a"], fg: "#241533", accent: "#b18cff" },
  { bg: ["#12141c", "#20243a"], fg: "#171a26", accent: "#8ea2ff" },
];

/** Paint one frame of the demo episode. Runs in any browser canvas. */
export function paintDemoFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  opts: { turn?: DemoTurn | null; labels?: boolean } = {},
) {
  const turn = opts.turn ?? DEMO.turns.find((x) => t >= x.start && t < x.end) ?? DEMO.turns[DEMO.turns.length - 1];
  const p = PALETTES[turn.who];
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, p.bg[0]);
  g.addColorStop(1, p.bg[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // soft studio glow
  const glow = ctx.createRadialGradient(w * 0.3, h * 0.28, 10, w * 0.3, h * 0.28, w * 0.7);
  glow.addColorStop(0, `${p.accent}44`);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // desk
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fillRect(0, h * 0.74, w, h * 0.26);

  // "person": shoulders + head, who 0 left-ish, who 1 right-ish
  const cx = turn.who === 0 ? w * 0.36 : w * 0.64;
  const headR = h * 0.115;
  const headY = h * 0.44 + Math.sin(t * 1.9 + turn.who) * h * 0.004;
  const breathe = 1 + Math.sin(t * 1.7) * 0.01;
  ctx.save();
  ctx.translate(cx, headY);
  ctx.fillStyle = p.fg;
  ctx.beginPath();
  ctx.ellipse(0, headR * 2.35, headR * 2.35, headR * 1.55 * breathe, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, 0, headR * 0.92, headR, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `${p.accent}cc`;
  ctx.beginPath();
  ctx.ellipse(0, -headR * 0.62, headR * 0.9, headR * 0.42, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  // eyes look toward camera
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.beginPath();
  ctx.ellipse(-headR * 0.3, headR * 0.02, headR * 0.11, headR * 0.09, 0, 0, Math.PI * 2);
  ctx.ellipse(headR * 0.3, headR * 0.02, headR * 0.11, headR * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // rim light + mic
  ctx.strokeStyle = `${p.accent}88`;
  ctx.lineWidth = Math.max(2, w * 0.004);
  ctx.beginPath();
  ctx.arc(cx, headY, headR * 1.02, Math.PI * 0.72, Math.PI * 1.05);
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fillRect(cx + headR * 2.1, h * 0.52, w * 0.012, h * 0.22);
  ctx.beginPath();
  ctx.ellipse(cx + headR * 2.1 + w * 0.006, h * 0.52, w * 0.014, h * 0.02, 0, 0, Math.PI * 2);
  ctx.fill();

  // second (non speaking) body dimmed behind
  const ox = turn.who === 0 ? w * 0.72 : w * 0.24;
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(ox, h * 0.5, headR * 0.8, headR * 0.88, 0, 0, Math.PI * 2);
  ctx.ellipse(ox, h * 0.78, headR * 1.9, headR * 1.25, 0, 0, Math.PI * 2);
  ctx.fill();

  if (opts.labels !== false) {
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.font = `600 ${Math.round(h * 0.026)}px Inter, system-ui, sans-serif`;
    ctx.fillText(DEMO.speakers[turn.who], cx - headR * 0.8, h * 0.9);
    ctx.fillStyle = `${p.accent}`;
    ctx.beginPath();
    ctx.arc(cx - headR * 0.8 - h * 0.018, h * 0.9 - h * 0.008, h * 0.007, 0, Math.PI * 2);
    ctx.fill();
  }

  // subtle vignette
  const v = ctx.createRadialGradient(w / 2, h / 2, h * 0.2, w / 2, h / 2, h * 0.95);
  v.addColorStop(0, "transparent");
  v.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

/** Draw a fake but convincing waveform for a given time window. */
export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
  seed = 1,
  color = "rgba(255,255,255,0.35)",
) {
  const bars = Math.max(24, Math.floor(w / 4));
  ctx.fillStyle = color;
  for (let i = 0; i < bars; i++) {
    const p = i / bars;
    const v =
      Math.abs(
        Math.sin(p * 34 + t * 2.1 + seed) * 0.6 +
          Math.sin(p * 11 - t * 1.3 + seed * 2) * 0.4 +
          Math.sin(p * 71 + t * 3.7) * 0.2,
      ) + 0.08;
    const bh = Math.min(1, v) * h;
    ctx.fillRect(x + p * w, y + (h - bh) / 2, Math.max(1.5, (w / bars) * 0.6), bh);
  }
}

export function demoClipWords(start: number, end: number) {
  return demoTranscriptWords().filter((w) => w.start >= start - 0.35 && w.start < end);
}
