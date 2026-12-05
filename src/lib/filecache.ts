"use client";

/**
 * Optional "remember this video" cache. Browsers cannot skip a file picker on
 * reload, so we keep the File in IndexedDB and re-adopt it when the studio
 * boots. Opt-in only — the landing uploader has a checkbox for this.
 */

const DB = "clipforge-files";
const STORE = "files";

export function fileKey(file: File) {
  return `f:${file.name}:${file.size}:${file.lastModified}`;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no indexeddb"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putFile(key: string, file: File, ttlMs = 7 * 24 * 3600 * 1000) {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ file, at: Date.now(), ttlMs, name: file.name, type: file.type, lastModified: file.lastModified }, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

export async function getFile(key: string): Promise<File | null> {
  try {
    const db = await open();
    const rec: any = await new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readonly");
      const r = tx.objectStore(STORE).get(key);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    if (!rec || !rec.file) return null;
    if (rec.at && rec.ttlMs && Date.now() - rec.at > rec.ttlMs) return null;
    return rec.file instanceof File
      ? rec.file
      : new File([rec.file], rec.name || "video.mp4", { type: rec.type || "video/mp4" });
  } catch {
    return null;
  }
}

export async function clearCache() {
  try {
    const db = await open();
    await new Promise<void>((res) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    });
    db.close();
  } catch {}
  try {
    localStorage.removeItem("clipforge.remember");
  } catch {}
}
