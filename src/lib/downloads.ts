/**
 * Where the desktop installers live.
 *
 * The desktop.yml workflow publishes the installers to:
 *   - Actions → run → Artifacts ("ClipForge-windows"), and
 *   - a GitHub Release when a v* tag is pushed.
 * Set NEXT_PUBLIC_DOWNLOAD_BASE to a stable release URL (e.g. a dedicated
 * "desktop-latest" release) to make the website link straight at the .exe.
 */

export const REPO = "chiadikatemp-oss/Clip-Forge";
export const REPO_URL = `https://github.com/${REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases`;
export const ACTIONS_URL = `${REPO_URL}/actions/workflows/desktop.yml`;

export const DOWNLOAD_BASE =
  process.env.NEXT_PUBLIC_DOWNLOAD_BASE || `${REPO_URL}/releases/latest/download`;

export const VERSION = "1.0.0";

export type BuildTarget = {
  id: "setup" | "portable" | "mac" | "linux";
  os: "Windows" | "macOS" | "Linux";
  name: string;
  file: string;
  note: string;
  size: string;
};

export const TARGETS: BuildTarget[] = [
  {
    id: "setup",
    os: "Windows",
    name: "ClipForge for Windows",
    file: `/ClipForge-Setup-${VERSION}.exe`,
    note: "Installer · Windows 10/11 · 64-bit · adds Start menu + desktop shortcuts",
    size: "~110 MB",
  },
  {
    id: "portable",
    os: "Windows",
    name: "Portable .exe",
    file: `/ClipForge-Portable-${VERSION}.exe`,
    note: "No install · run from a USB stick or a locked-down machine",
    size: "~110 MB",
  },
  {
    id: "mac",
    os: "macOS",
    name: "ClipForge for macOS",
    file: "/ClipForge-1.0.0-arm64.dmg",
    note: "Apple silicon · unsigned build (right-click → Open the first time)",
    size: "~110 MB",
  },
  {
    id: "linux",
    os: "Linux",
    name: "AppImage",
    file: "/ClipForge-1.0.0-x64.AppImage",
    note: "chmod +x and run · most distributions",
    size: "~110 MB",
  },
];

export function downloadUrl(t: BuildTarget) {
  return `${DOWNLOAD_BASE}${t.file}`;
}
