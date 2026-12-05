/**
 * Preload bridge. Deliberately tiny: the renderer gets a small, explicit API
 * instead of node integration.
 */

const { contextBridge, ipcRenderer, webUtils } = require("electron");

const listeners = new Map();

function on(channel, cb) {
  const wrapped = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, wrapped);
  listeners.set(cb, { channel, wrapped });
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
    listeners.delete(cb);
  };
}

contextBridge.exposeInMainWorld("clipforge", {
  isDesktop: true,
  platform: process.platform,
  info: () => ipcRenderer.invoke("app:info"),
  saveFile: (name, data) => ipcRenderer.invoke("app:save-file", { name, data }),
  revealFile: (path) => ipcRenderer.invoke("app:reveal", path),
  openExternal: (url) => ipcRenderer.invoke("app:open-external", url),
  openVideoDialog: () => ipcRenderer.invoke("app:open-video-dialog"),
  readFile: (path) => ipcRenderer.invoke("app:read-file", path),
  /** path of a File dropped onto the window (Chromium 32+ hides .path) */
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  onMenu: (event, cb) => on(`menu:${event}`, cb),
});
