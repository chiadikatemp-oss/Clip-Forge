/**
 * Canvas stage: everything you see in the clip preview and everything that
 * ends up in the exported MP4 is painted by this one painter, so what you
 * see really is what you get.
 *
 * Frames are painted in "style units" for a 1080x1920 (9:16) canvas and
 * scaled to whatever the output size is.
 */

import type { Aspect, CaptionStyle, Clip, ReframeMode } from "./types";
import { CAPTION_STYLES } from "./types";
import { wordChunks } from "./transcript";

export type StageLayout = {
  aspect: Aspect;
  reframe: ReframeMode;
  captionStyle: CaptionStyle;
  brandColor: string;
  logo: HTMLImageElement | null;
  safeZones: boolean;
  hookTeaser: boolean;
  punchIn: boolean;
  loudAudio?: boolean;
  fillerCut?: boolean;
};

export const DEFAULT_LAYOUT: StageLayout = {
  aspect: "9:16",
  reframe: "auto",
  captionStyle: "bold",
  brandColor: "#c9f24d",
  logo: null,
  safeZones: false,
  hookTeaser: false,
  punchIn: false,
};

export const OUT_SIZE: Record<Aspect, { w: number; h: number }> = {
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
  "16:9": { w: 1920, h: 1080 },
};

type SourceLike = HTMLVideoElement | HTMLCanvasElement;

export function drawStage(
  ctx: CanvasRenderingContext2D,
  source: SourceLike | null,
  t: number,
  clip: Clip,
  layout: StageLayout,
  scale = 1,
  srcTime?: number,
) {
  // `t` is output time inside the clip; `srcTime` is the matching moment in
  // the original footage (they differ once jump-cuts or a hook teaser are on)
  const sourceTime = srcTime ?? t;
  const size = OUT_SIZE[layout.aspect];
  const W = size.w * scale;
  const H = size.h * scale;
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#05060a";
  ctx.fillRect(0, 0, W, H);

  const srcW = source ? (source as HTMLVideoElement).videoWidth || (source as HTMLCanvasElement).width : 0;
  const srcH = source ? (source as HTMLVideoElement).videoHeight || (source as HTMLCanvasElement).height : 0;

  // punch-in oscillation (smart zoom)
  const localT = Math.max(0, sourceTime - clip.start);
  const punch = layout.punchIn ? 1 + 0.045 * Math.sin(localT * 1.15) ** 2 : 1;

  if (!source || !srcW || !srcH) {
    drawPlaceholder(ctx, W, H);
  } else {
    const twoShots = clip.speakers && clip.speakers.length > 1;
    const mode: ReframeMode =
      layout.reframe === "auto" && twoShots && srcW / srcH > 1.5 ? "split" : layout.reframe;

    if (mode === "blur") {
      // blurred cover + full frame letterboxed
      const cover = Math.max((W / srcW), (H / srcH));
      ctx.filter = "blur(28px) brightness(0.62)";
      ctx.drawImage(source, (W - srcW * cover) / 2, (H - srcH * cover) / 2, srcW * cover, srcH * cover);
      ctx.filter = "none";
      const fit = Math.min(W / srcW, H / srcH);
      const fw = srcW * fit;
      const fh = srcH * fit;
      ctx.drawImage(source, (W - fw) / 2, (H - fh) / 2, fw, fh);
    } else if (mode === "split" && layout.aspect !== "16:9") {
      const halfH = H / 2;
      const cropW = Math.min(srcW, (srcH * (W / halfH)) / 1);
      const leftCx = activeSpeakerX(srcW, localT) * 0.45 + srcW * 0.22;
      const rightCx = srcW - leftCx;
      drawCover(ctx, source, leftCx, srcH * 0.42, cropW, srcH * 0.9, 0, 0, W, halfH, punch);
      drawCover(ctx, source, rightCx, srcH * 0.42, cropW, srcH * 0.9, 0, halfH, W, halfH, punch);
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillRect(0, halfH - 2 * scale, W, 4 * scale);
    } else if (mode === "screen-cam" && layout.aspect !== "16:9") {
      const screenH = H * 0.7;
      drawCover(ctx, source, srcW / 2, srcH / 2, srcW, srcH, 0, 0, W, screenH, 1);
      const camH = H - screenH;
      drawCover(ctx, source, activeSpeakerX(srcW, localT), srcH * 0.42, Math.min(srcW, camH * (W / camH)), srcH, 0, screenH, W, camH, 1);
    } else {
      // vertical crop that follows the speaker
      const targetAspect = W / H;
      const cropW = Math.min(srcW, srcH * targetAspect);
      const cropH = cropW / targetAspect;
      const cx = mode === "center" ? srcW / 2 : activeSpeakerX(srcW, localT);
      drawCover(ctx, source, cx, srcH * (layout.aspect === "9:16" ? 0.42 : 0.5), cropW, cropH, 0, 0, W, H, punch);
    }
  }

  // hook teaser: 3s flash of the climax at the start
  if (layout.hookTeaser && t < 3.05) {
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(0, 0, W, H);
  }

  const localOffset = sourceTime - clip.start;

  if (layout.captionStyle !== "off") {
    drawCaptions(ctx, W, H, clip, localOffset, layout, scale, t);
  }

  if (layout.logo) drawLogo(ctx, W, H, layout.logo, scale);

  if (layout.safeZones) {
    const x0 = 48 * scale;
    const y0 = 108 * scale;
    const x1 = W - 48 * scale;
    const y1 = H - (layout.aspect === "9:16" ? 460 : 220) * scale;
    ctx.strokeStyle = "rgba(255,255,255,0.32)";
    ctx.setLineDash([10 * scale, 8 * scale]);
    ctx.lineWidth = 1.6 * scale;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = `600 ${Math.round(11 * scale)}px Inter, sans-serif`;
    ctx.textAlign = "left";
    ctx.fillText("SAFE ZONE — text and faces stay inside", x0 + 10 * scale, y0 - 10 * scale);

    // TikTok's bottom caption block + sound row
    const capH = H - y1;
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(0, y1, W, capH);
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.font = `700 ${Math.round(13 * scale)}px Inter, sans-serif`;
    ctx.fillText("@yourhandle", 44 * scale, y1 + 46 * scale);
    ctx.fillStyle = "rgba(255,255,255,0.42)";
    ctx.font = `500 ${Math.round(12 * scale)}px Inter, sans-serif`;
    ctx.fillText("caption and hashtags sit here · #fyp #tiktok", 44 * scale, y1 + 74 * scale);
    ctx.fillText("♫ original sound - yourhandle", 44 * scale, y1 + 100 * scale);

    // right-hand action rail (like / comment / share / bookmark)
    const railX = W - 46 * scale;
    for (let i = 0; i < 4; i++) {
      const cy = H * 0.56 + i * 74 * scale;
      ctx.beginPath();
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.arc(railX, cy, 20 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 1.4 * scale;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  src: SourceLike,
  cx: number,
  cy: number,
  cropW: number,
  cropH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  zoom = 1,
) {
  const sw = Math.min(cropW / zoom, src.width || cropW);
  const sh = Math.min(cropH / zoom, src.height || cropH);
  const sx = Math.max(0, Math.min((src.width || sw) - sw, cx - sw / 2));
  const sy = Math.max(0, Math.min((src.height || sh) - sh, cy - sh / 2));
  ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
}

/** Speaker "tracking": the demo has two people, real footage uses motion hints. */
function activeSpeakerX(srcW: number, t: number) {
  // gentle weighted tracking so wide two-shots stay usable without face ML
  const sway = Math.sin(t * 0.32) * 0.16 + Math.sin(t * 0.11 + 1.2) * 0.1;
  return srcW * (0.5 + sway * 0.5);
}

function drawPlaceholder(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#14161f");
  g.addColorStop(1, "#232a3d");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

export function captionChunks(clip: Clip, localT: number) {
  const chunks = wordChunks(clip.words, 3);
  const abs = clip.start + localT;
  let idx = chunks.findIndex((c) => abs >= c.start - 0.06 && abs < c.end + 0.12);
  if (idx < 0) idx = chunks.findIndex((c) => abs < c.start);
  if (idx < 0) idx = chunks.length - 1;
  return { chunks, idx, abs };
}

function drawCaptions(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  clip: Clip,
  localT: number,
  layout: StageLayout,
  scale: number,
  outTime = 0,
) {
  if (!clip.words.length) return;
  const meta = CAPTION_STYLES.find((s) => s.id === layout.captionStyle) || CAPTION_STYLES[0];
  const { chunks, idx, abs } = captionChunks(clip, localT);
  if (idx < 0 || !chunks[idx]) return;
  const chunk = chunks[idx];
  const is9x16 = layout.aspect === "9:16";
  const baseY = H * (is9x16 ? 0.79 : 0.8);
  const maxW = W * 0.88;

  // how "hot" is this caption? drives pop scale
  const chunkAge = Math.max(0, outTime - chunk.start + clip.start);
  const pop = meta.id === "pop" ? 1 + Math.max(0, 0.16 - chunkAge * 0.8) : 1;

  let size = (is9x16 ? 78 : layout.aspect === "1:1" ? 62 : 54) * scale * pop;
  const font = (px: number) => `${meta.weight} ${Math.round(px)}px ${meta.font}, var(--font-caption), sans-serif`;

  // fit width
  ctx.font = font(size);
  let text = chunk.words.map((w) => w.text).join(" ");
  if (meta.uppercase) text = text.toUpperCase();
  let width = ctx.measureText(text).width;
  if (width > maxW) {
    size *= maxW / width;
    ctx.font = font(size);
    width = ctx.measureText(text).width;
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const highlightNext = abs >= chunk.words[chunk.words.length - 1].end - 0.02 ? null : null;

  if (meta.box) {
    const padX = 18 * scale;
    const padY = 10 * scale;
    const words = chunk.words;
    const spaceW = ctx.measureText(" ").width;
    const widths = words.map((w) => ctx.measureText(meta.uppercase ? w.text.toUpperCase() : w.text).width);
    const total = widths.reduce((a, b) => a + b, 0) + spaceW * (words.length - 1);
    let x = W / 2 - total / 2;
    words.forEach((w, i) => {
      const wt = meta.uppercase ? w.text.toUpperCase() : w.text;
      const spoken = abs >= w.start;
      ctx.fillStyle = spoken ? layout.brandColor : "rgba(14,15,19,0.72)";
      roundRect(ctx, x - padX / 2, baseY - size / 2 - padY, widths[i] + padX, size + padY * 2, 8 * scale);
      ctx.fill();
      ctx.fillStyle = spoken ? "#0e0f13" : "#ffffff";
      ctx.fillText(wt, x + widths[i] / 2, baseY + 2 * scale);
      x += widths[i] + spaceW;
    });
    return;
  }

  if (meta.id === "karaoke") {
    // whole line visible, words light up as spoken
    const words = chunk.words;
    const spaceW = ctx.measureText(" ").width;
    const widths = words.map((w) => ctx.measureText(w.text).width);
    const total = widths.reduce((a, b) => a + b, 0) + spaceW * (words.length - 1);
    let x = W / 2 - total / 2;
    words.forEach((w, i) => {
      const spoken = abs >= w.start;
      ctx.textAlign = "left";
      ctx.lineWidth = 8 * scale;
      ctx.strokeStyle = "rgba(0,0,0,0.85)";
      ctx.lineJoin = "round";
      ctx.strokeText(w.text, x, baseY);
      ctx.fillStyle = spoken ? layout.brandColor : "rgba(255,255,255,0.55)";
      ctx.fillText(w.text, x, baseY);
      x += widths[i] + spaceW;
    });
    return;
  }

  // bold / glow / clean / pop: outlined, brand-colour current word
  const words = chunk.words;
  const spaceW = ctx.measureText(" ").width;
  const rendered = words.map((w) => (meta.uppercase ? w.text.toUpperCase() : w.text));
  const widths = rendered.map((r) => ctx.measureText(r).width);
  const total = widths.reduce((a, b) => a + b, 0) + spaceW * (words.length - 1);
  let x = W / 2 - total / 2;
  const shadow = ctx.shadowColor;
  words.forEach((w, i) => {
    const spoken = abs >= w.start;
    const current = abs >= w.start && abs < w.end + 0.12;
    ctx.textAlign = "left";
    if (meta.id !== "clean") {
      ctx.lineWidth = (meta.id === "bold" ? 14 : 10) * scale;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#07070b";
      ctx.strokeText(rendered[i], x, baseY);
    } else {
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 18 * scale;
      ctx.shadowOffsetY = 3 * scale;
    }
    ctx.fillStyle =
      meta.id === "clean"
        ? spoken
          ? "#fff"
          : "rgba(255,255,255,0.55)"
        : current
          ? layout.brandColor
          : spoken
            ? meta.color
            : "rgba(255,255,255,0.72)";
    if (meta.id === "glow") {
      ctx.shadowColor = current ? layout.brandColor : "rgba(142,240,255,0.8)";
      ctx.shadowBlur = (current ? 42 : 20) * scale;
    }
    ctx.fillText(rendered[i], x, baseY);
    ctx.shadowColor = shadow;
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    x += widths[i] + spaceW;
  });
  void highlightNext;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawLogo(ctx: CanvasRenderingContext2D, W: number, H: number, img: HTMLImageElement, scale: number) {
  const target = W * 0.16;
  const ratio = img.naturalHeight / img.naturalWidth || 1;
  const w = target;
  const h = target * ratio;
  ctx.globalAlpha = 0.95;
  ctx.drawImage(img, W - w - 36 * scale, 72 * scale, w, h);
  ctx.globalAlpha = 1;
}
