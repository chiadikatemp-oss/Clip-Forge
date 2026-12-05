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
  webpack: (config) => {
    // onnxruntime-web ships node-only fallbacks that would break an export build
    config.resolve.fallback = {
      ...(config.resolve.fallback || {}),
      fs: false,
      path: false,
      crypto: false,
      perf_hooks: false,
      module: false,
      worker_threads: false,
      os: false,
      url: false,
    };
    return config;
  },
};

export default nextConfig;
