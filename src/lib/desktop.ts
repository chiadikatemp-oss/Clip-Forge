"use client";

/**
 * Optional desktop shell bridge (Electron). On the web every function is a
 * no-op so the same code paths run in both builds.
 */

export type DesktopInfo = {
  version: string;
  electron: string;
  chrome: string;
  platform: string;
  exportsDir: string;
  isDesktop: boolean;
};

type Bridge = {
  isDesktop: boolean;
  platform: string;
  info: () => Promise<DesktopInfo>;
  saveFile: (name: string, data: Uint8Array) => Promise<{ ok: boolean; path?: string; dir?: string; error?: string }>;
  revealFile: (path?: string) => Promise<boolean>;
  openExternal: (url: string) => Promise<boolean>;
  openVideoDialog: () => Promise<{ path: string; name: string; size: number } | null>;
  readFile: (path: string) => Promise<Uint8Array>;
  pathForFile: (file: File) => string;
  onMenu: (event: string, cb: (payload?: unknown) => void) => () => void;
};

export function desktop(): Bridge | null {
  if (typeof window === "undefined") return null;
  const b = (window as any).clipforge as Bridge | undefined;
  return b && b.isDesktop ? b : null;
}

export function isDesktop() {
  return !!desktop();
}

/** Read a dropped file's real path (desktop) so huge files can stream from disk. */
export function pathForFile(file: File): string {
  const d = desktop();
  if (!d) return "";
  try {
    return d.pathForFile(file) || "";
  } catch {
    return "";
  }
}

/** Load a file from an absolute path without copying it through the renderer. */
export async function fileFromPath(absPath: string): Promise<File | null> {
  const d = desktop();
  if (!d) return null;
  const bytes = await d.readFile(absPath);
  const name = absPath.split(/[\\/]/).pop() || "video.mp4";
  const ext = (name.split(".").pop() || "mp4").toLowerCase();
  const type =
    ext === "webm"
      ? "video/webm"
      : ext === "mov"
        ? "video/quicktime"
        : ext === "mkv"
          ? "video/x-matroska"
          : "video/mp4";
  return new File([bytes.slice().buffer as ArrayBuffer], name, { type });
}

/** Save an exported blob: native Downloads/ClipForge on desktop, download link on web. */
export async function saveExport(blob: Blob, filename: string): Promise<{ path?: string; dir?: string; usedDesktop: boolean }> {
  const d = desktop();
  if (d) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const res = await d.saveFile(filename, buf);
    if (res.ok) return { path: res.path, dir: res.dir, usedDesktop: true };
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { usedDesktop: false };
}

export async function saveText(text: string, filename: string) {
  return saveExport(new Blob([text], { type: "text/plain" }), filename);
}

export async function revealInFolder(path?: string) {
  await desktop()?.revealFile(path);
}

export async function pickVideoFile(): Promise<{ path: string; name: string; size: number } | null> {
  const d = desktop();
  if (!d) return null;
  return d.openVideoDialog();
}

export function subscribeMenu(event: string, cb: (payload?: unknown) => void): () => void {
  const d = desktop();
  if (!d) return () => {};
  return d.onMenu(event, cb);
}

export async function clearLocalData() {
  try {
    const { clearCache } = await import("./filecache");
    await clearCache();
  } catch {}
  try {
    localStorage.clear();
  } catch {}
}
