import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: true },
  // The desktop build ships a pre-rendered app: every route is a static HTML
  // file that the Electron shell serves from its own origin (app://clipforge),
  // so fetching assets, wasm, workers and IndexedDB all behave like a website
  // while remaining fully offline.
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
