import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const BASE = "https://clipforge.app";

const PATHS = [
  "",
  "/studio",
  "/examples",
  "/pricing",
  "/download",
  "/tiktok-community-guidelines-checker",
  "/podcast-clip-maker",
  "/youtube-to-shorts",
  "/ai-clipping-for-clippers",
  "/about",
  "/opus-clip-alternative",
  "/how-to-turn-long-videos-into-shorts",
  "/support",
  "/legal/privacy",
  "/legal/terms",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return PATHS.map((p) => ({
    url: `${BASE}${p}`,
    lastModified: now,
    changeFrequency: p === "" ? "weekly" : "monthly",
    priority: p === "" ? 1 : p === "/studio" ? 0.9 : 0.6,
  }));
}
