export type Word = { s: number; e: number; w: string; speaker?: string; filler?: boolean };

export type TranscriptWord = {
  start: number;
  end: number;
  text: string;
  speaker: string;
  filler?: boolean;
};

export type Clip = {
  id: string;
  start: number;
  end: number;
  score: number;
  title: string;
  reason: string;
  text: string;
  words: TranscriptWord[];
  hook: string;
  speakers: string[];
  picked?: number;
  aspect?: Aspect;
  captionStyle?: CaptionStyle;
  /** silences removed inside the clip during export */
  trims?: { start: number; end: number }[];
  skip?: boolean;
};

export type Aspect = "9:16" | "1:1" | "16:9";

export type CaptionStyle =
  | "bold"
  | "box"
  | "glow"
  | "karaoke"
  | "clean"
  | "pop"
  | "off";

export type ReframeMode = "auto" | "split" | "screen-cam" | "center" | "blur";

export type CaptionStyleMeta = {
  id: CaptionStyle;
  name: string;
  blurb: string;
  font: string;
  weight: number;
  uppercase: boolean;
  color: string;
  highlight: string;
  box: boolean;
  stage: {
    fontFamily: string;
    fontSize: number;
    fontWeight: number;
    color: string;
    uppercase: boolean;
    letterSpacing: string;
    textShadow: string;
    background?: string;
    padding?: string;
    borderRadius?: string;
    textTransform?: any;
  };
};

export const CAPTION_STYLES: CaptionStyleMeta[] = [
  {
    id: "bold",
    name: "Bold",
    blurb: "Heavy outline, word-by-word",
    font: "Anton",
    weight: 400,
    uppercase: true,
    color: "#ffffff",
    highlight: "#c9f24d",
    box: false,
    stage: {
      fontFamily: "var(--font-caption)",
      fontSize: 34,
      fontWeight: 400,
      color: "#ffffff",
      uppercase: true,
      letterSpacing: "0.01em",
      textShadow: "0 3px 0 #0b0b0f, 3px 0 0 #0b0b0f, -3px 0 0 #0b0b0f, 0 -3px 0 #0b0b0f, 0 6px 16px rgba(0,0,0,.6)",
    },
  },
  {
    id: "box",
    name: "Box",
    blurb: "Solid slab behind every word",
    font: "Poppins",
    weight: 800,
    uppercase: false,
    color: "#0e0f13",
    highlight: "#c9f24d",
    box: true,
    stage: {
      fontFamily: "var(--font-display)",
      fontSize: 23,
      fontWeight: 800,
      color: "#f7f6f2",
      uppercase: false,
      letterSpacing: "-0.02em",
      textShadow: "0 8px 18px rgba(0,0,0,.6)",
      background: "linear-gradient(rgba(14,15,19,0.92) 0 0)",
      padding: "4px 10px",
      borderRadius: "8px",
    },
  },
  {
    id: "glow",
    name: "Glow",
    blurb: "Neon halo for moody footage",
    font: "Poppins",
    weight: 800,
    uppercase: true,
    color: "#ffffff",
    highlight: "#8ef0ff",
    box: false,
    stage: {
      fontFamily: "var(--font-display)",
      fontSize: 27,
      fontWeight: 800,
      color: "#ffffff",
      uppercase: true,
      letterSpacing: "-0.02em",
      textShadow: "0 0 10px rgba(142,240,255,.95), 0 0 26px rgba(75,78,240,.95), 0 4px 14px rgba(0,0,0,.5)",
    },
  },
  {
    id: "karaoke",
    name: "Karaoke",
    blurb: "Line fills word as it's spoken",
    font: "Bebas Neue",
    weight: 400,
    uppercase: false,
    color: "#ffffff",
    highlight: "#ff6a4d",
    box: false,
    stage: {
      fontFamily: "'Bebas Neue', var(--font-caption)",
      fontSize: 34,
      fontWeight: 400,
      color: "#fff",
      uppercase: false,
      letterSpacing: "0.02em",
      textShadow: "0 2px 0 #101010, 0 8px 20px rgba(0,0,0,.7)",
    },
  },
  {
    id: "clean",
    name: "Clean",
    blurb: "Editorial, calm, safe for all",
    font: "Playfair Display",
    weight: 500,
    uppercase: false,
    color: "#ffffff",
    highlight: "#ffffff",
    box: false,
    stage: {
      fontFamily: "var(--font-serif)",
      fontSize: 24,
      fontWeight: 500,
      color: "#ffffff",
      uppercase: false,
      letterSpacing: "-0.01em",
      textShadow: "0 2px 10px rgba(0,0,0,.85)",
    },
  },
  {
    id: "pop",
    name: "Pop",
    blurb: "Playful sticker lettering",
    font: "Archivo Black",
    weight: 400,
    uppercase: true,
    color: "#ffffff",
    highlight: "#c9f24d",
    box: false,
    stage: {
      fontFamily: "'Archivo Black', var(--font-display)",
      fontSize: 26,
      fontWeight: 400,
      color: "#fff",
      uppercase: true,
      letterSpacing: "-0.02em",
      textShadow: "3px 3px 0 #4b4ef0, -2px -2px 0 #4b4ef0, 0 6px 0 #16161c, 0 10px 18px rgba(0,0,0,.45)",
    },
  },
  {
    id: "off",
    name: "Off",
    blurb: "No captions burned in",
    font: "Poppins",
    weight: 700,
    uppercase: false,
    color: "#ffffff",
    highlight: "#ffffff",
    box: false,
    stage: {
      fontFamily: "var(--font-display)",
      fontSize: 20,
      fontWeight: 700,
      color: "#fff",
      uppercase: false,
      letterSpacing: "0",
      textShadow: "none",
    },
  },
];

export const ASPECTS: { id: Aspect; name: string; w: number; h: number; note: string }[] = [
  { id: "9:16", name: "9:16", w: 1080, h: 1920, note: "Shorts · Reels · TikTok" },
  { id: "1:1", name: "1:1", w: 1080, h: 1080, note: "Feed square" },
  { id: "16:9", name: "16:9", w: 1920, h: 1080, note: "YouTube landscape" },
];

export const REFRAME_MODES: { id: ReframeMode; name: string; blurb: string }[] = [
  { id: "auto", name: "Active speaker", blurb: "Track whoever is talking" },
  { id: "split", name: "Split screen", blurb: "Two speakers, stacked" },
  { id: "center", name: "Center crop", blurb: "Fixed crop, no tracking" },
  { id: "blur", name: "Fit + blur", blurb: "Whole frame, blurred bars" },
];

export const LANGUAGES = [
  { id: "auto", name: "Auto-detect" },
  { id: "en", name: "English" },
  { id: "es", name: "Spanish" },
  { id: "pt", name: "Portuguese" },
  { id: "fr", name: "French" },
  { id: "de", name: "German" },
  { id: "it", name: "Italian" },
  { id: "nl", name: "Dutch" },
  { id: "pl", name: "Polish" },
  { id: "tr", name: "Turkish" },
  { id: "ru", name: "Russian" },
  { id: "ar", name: "Arabic" },
  { id: "hi", name: "Hindi" },
  { id: "id", name: "Indonesian" },
  { id: "vi", name: "Vietnamese" },
  { id: "ja", name: "Japanese" },
  { id: "ko", name: "Korean" },
  { id: "zh", name: "Chinese" },
];
