/**
 * ClipForge desktop shell.
 *
 * The renderer is the very same web app (statically exported to /out) served
 * from a privileged custom origin, so IndexedDB, WASM, workers and video
 * seeking all work exactly like on the web — with zero network access.
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, shell, protocol, screen } = require("electron");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");

const IS_DEV = process.argv.includes("--dev") || !!process.env.CLIPFORGE_DEV_URL;
const DEV_URL = process.env.CLIPFORGE_DEV_URL || "http://127.0.0.1:3000";
const ROOT = path.join(__dirname, "..", "out");
const SCHEME = "app";
const HOST = "clipforge";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".srt": "text/plain; charset=utf-8",
  ".ass": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".edl": "text/plain; charset=utf-8",
};

let mainWindow = null;

// CI hook: launch the packaged app headlessly, verify the renderer really drew
// the studio, write a JSON verdict and quit. Never enabled by the user.
const SMOKE = !!process.env.CLIPFORGE_SMOKE;
const SMOKE_OUT = process.env.CLIPFORGE_SMOKE_OUT || "";

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

/** Resolve a URL path to a file inside /out, refusing anything outside it. */
function resolveAsset(pathname) {
  let rel = decodeURIComponent(pathname.split("?")[0].split("#")[0]);
  if (rel === "/" || rel === "") rel = "/index.html";
  if (rel.endsWith("/")) rel += "index.html";
  const candidate = path.normalize(path.join(ROOT, rel));
  if (!candidate.startsWith(ROOT)) return null;
  return candidate;
}

/** Serve from disk with byte-range support so <video> can seek. */
async function serveFile(filePath, request) {
  let stat;
  try {
    stat = await fsp.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, "index.html");
      stat = await fsp.stat(filePath);
    }
  } catch {
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
  const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
  const range = request.headers.get("range") || request.headers.get("Range");
  const headers = {
    "content-type": type,
    "accept-ranges": "bytes",
    "cache-control": "no-cache",
    "cross-origin-resource-policy": "cross-origin",
  };
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
      if (start <= end) {
        headers["content-range"] = `bytes ${start}-${end}/${stat.size}`;
        headers["content-length"] = String(end - start + 1);
        const stream = fs.createReadStream(filePath, { start, end });
        return new Response(Readable.toWeb(stream), { status: 206, headers });
      }
    }
  }
  headers["content-length"] = String(stat.size);
  return new Response(Readable.toWeb(fs.createReadStream(filePath)), { status: 200, headers });
}

async function registerProtocol() {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    const filePath = resolveAsset(url.pathname);
    if (!filePath) return new Response("Forbidden", { status: 403 });
    const res = await serveFile(filePath, request);
    if (res.status === 404 && !path.extname(filePath)) {
      // allow extension-less routes: /studio -> /studio/index.html
      const alt = path.join(filePath, "index.html");
      const altRes = await serveFile(alt, request);
      if (altRes.status === 200) return altRes;
    }
    return res;
  });
}

function appUrl(route = "/") {
  return `${SCHEME}://${HOST}${route}`;
}

function downloadsDir() {
  return path.join(app.getPath("downloads"), "ClipForge");
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: Math.min(1480, Math.round(width * 0.92)),
    height: Math.min(940, Math.round(height * 0.92)),
    minWidth: 1080,
    minHeight: 720,
    backgroundColor: "#0e0f13",
    show: false,
    autoHideMenuBar: false,
    title: "ClipForge",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (!SMOKE) mainWindow.show();
  });

  mainWindow.on("closed", () => (mainWindow = null));

  // keep navigation inside the app; send real links to the browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const ok = IS_DEV ? url.startsWith(DEV_URL) : url.startsWith(`${SCHEME}://${HOST}`);
    if (!ok) {
      event.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });

  if (SMOKE) {
    // runSmokeTest() drives the load itself and owns the process exit code
    runSmokeTest();
  } else {
    const target = IS_DEV ? DEV_URL : appUrl("/");
    mainWindow.loadURL(target);
  }

  mainWindow.webContents.on("did-fail-load", (_e, code, desc, url) => {
    if (SMOKE) return;
    if (IS_DEV) {
      setTimeout(() => mainWindow && mainWindow.loadURL(DEV_URL), 1200);
    } else {
      dialog.showErrorBox(
        "ClipForge could not start",
        `Failed to load the application (${code} ${desc}).\n${url}\n\nReinstall ClipForge to repair the installation.`,
      );
    }
  });
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const send = (channel, payload) => {
    if (mainWindow) mainWindow.webContents.send(channel, payload);
  };
  const template = [
    ...(isMac ? [{ role: "appMenu" }] : []),
    {
      label: "File",
      submenu: [
        {
          label: "Open video…",
          accelerator: "CmdOrCtrl+O",
          click: () => send("menu:open-file"),
        },
        {
          label: "Open sample video",
          click: () => send("menu:open-sample"),
        },
        {
          label: "Open demo episode",
          click: () => send("menu:open-demo"),
        },
        { type: "separator" },
        {
          label: "Open exports folder",
          click: async () => {
            await fsp.mkdir(downloadsDir(), { recursive: true });
            shell.openPath(downloadsDir());
          },
        },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "How ClipForge handles your files",
          click: () =>
            dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "Your files stay here",
              message: "Nothing is uploaded.",
              detail:
                "ClipForge decodes, analyses and renders on this computer. There is no upload step and no account. " +
                "Exports are written to your Downloads/ClipForge folder. Project settings are stored locally and can be " +
                "cleared from Help → Clear local data.",
              buttons: ["Got it"],
            }),
        },
        {
          label: "Clear local data",
          click: async () => {
            const res = await dialog.showMessageBox(mainWindow, {
              type: "warning",
              title: "Clear local data?",
              message: "Remove preferences and remembered videos from this computer?",
              detail: "Exported clips in Downloads/ClipForge are not touched.",
              buttons: ["Cancel", "Clear"],
              defaultId: 0,
              cancelId: 0,
            });
            if (res.response === 1) {
              await send("menu:clear-data");
            }
          },
        },
        { type: "separator" },
        {
          label: `Version ${app.getVersion()}`,
          enabled: false,
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* -------------------------------------------------------------------- ipc */

ipcMain.handle("app:info", () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  platform: process.platform,
  exportsDir: downloadsDir(),
  isDesktop: true,
}));

async function saveToDownloads(name, data) {
  try {
    await fsp.mkdir(downloadsDir(), { recursive: true });
    const safe = String(name || "clip").replace(/[^\w.\- ]+/g, "_").slice(0, 120);
    let target = path.join(downloadsDir(), safe);
    const ext = path.extname(safe);
    const base = path.basename(safe, ext);
    let i = 2;
    while (fs.existsSync(target)) {
      target = path.join(downloadsDir(), `${base} (${i++})${ext}`);
    }
    await fsp.writeFile(target, Buffer.from(data));
    return { ok: true, path: target, dir: downloadsDir() };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

ipcMain.handle("app:save-file", (_e, { name, data }) => saveToDownloads(name, data));

ipcMain.handle("app:reveal", async (_e, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
    return true;
  }
  await fsp.mkdir(downloadsDir(), { recursive: true });
  shell.openPath(downloadsDir());
  return true;
});

ipcMain.handle("app:open-external", async (_e, url) => {
  if (/^https?:/.test(url)) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle("app:open-video-dialog", async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "Choose a video",
    properties: ["openFile"],
    filters: [
      { name: "Video", extensions: ["mp4", "mov", "mkv", "webm", "m4v", "avi"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (res.canceled || !res.filePaths.length) return null;
  const p = res.filePaths[0];
  const stat = await fsp.stat(p);
  return { path: p, name: path.basename(p), size: stat.size };
});

ipcMain.handle("app:read-file", async (_e, filePath) => {
  const buf = await fsp.readFile(filePath);
  return new Uint8Array(buf);
});

/* ------------------------------------------------------------------ smoke */

/**
 * Headless verification used by .github/workflows/desktop.yml on Windows:
 * load the real exported studio through the app:// protocol, wait for React to
 * hydrate, assert the UI is on screen, round-trip a file through the native
 * save path, then exit with 0/1 and drop a JSON verdict next to the build.
 */
async function runSmokeTest() {
  const os = require("node:os");
  const outPath = SMOKE_OUT || path.join(os.tmpdir(), "clipforge-smoke.json");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const verdict = { ok: false, checks: {}, at: new Date().toISOString() };
  const watchdog = setTimeout(() => {
    console.error("SMOKE FAIL: timed out after 180s");
    app.exit(1);
  }, 180000);

  try {
    await mainWindow.loadURL(appUrl("/studio/"));
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      const ready = await mainWindow.webContents.executeJavaScript(
        `document.readyState === "complete" && !!document.querySelector("main, body *")`,
      );
      if (ready) break;
    }
    await sleep(2500); // let React hydrate and the sample fetch settle

    const probe = await mainWindow.webContents.executeJavaScript(`(() => {
      const text = document.body.innerText || "";
      const vids = Array.from(document.querySelectorAll("video")).length;
      const btns = Array.from(document.querySelectorAll("button")).map((b) => (b.innerText || "").trim());
      return {
        url: location.href,
        title: document.title,
        chars: text.length,
        head: text.slice(0, 160).replace(/\s+/g, " "),
        videos: vids,
        buttons: btns.slice(0, 25),
        hasDrop: /drop|choose|drag/i.test(text),
        hasExport: /export|render|download/i.test(text),
      };
    })()`);
    verdict.checks.page = probe;
    verdict.checks.pageOk = probe.url.includes("/studio") && probe.chars > 200;

    verdict.checks.ffmpegFiles = ["out/ffmpeg/ffmpeg-core.js", "out/ffmpeg/ffmpeg-core.wasm"].every((f) =>
      fs.existsSync(path.join(__dirname, "..", f)),
    );
    verdict.checks.preload = await mainWindow.webContents.executeJavaScript(
      `!!(window.clipforge && window.clipforge.saveFile)`,
    );

    const saved = await saveToDownloads("smoke-test.txt", Buffer.from("clipforge"));
    verdict.checks.save = { ok: !!saved.ok, exists: !!saved.path && fs.existsSync(saved.path) };
    if (saved.path && fs.existsSync(saved.path)) await fsp.unlink(saved.path);

    verdict.checks.sample = fs.existsSync(path.join(__dirname, "..", "out/samples/sample-interview.mp4"));
    verdict.checks.chunker = await mainWindow.webContents.executeJavaScript(
      `[...document.querySelectorAll("script[src]")].some((s) => s.src.includes("/_next/static/chunks/"))`,
    );
    // the guidelines checker page must exist in the export and hydrate
    await mainWindow.loadURL(appUrl("/tiktok-community-guidelines-checker/"));
    await sleep(2000);
    const policy = await mainWindow.webContents.executeJavaScript(
      `({ text: document.body.innerText.length, tiktok: /tiktok/i.test(document.body.innerText), rules: /community guidelines/i.test(document.body.innerText) })`,
    );
    verdict.checks.policyPage = { ...policy, ok: policy.text > 800 && policy.tiktok && policy.rules };
    verdict.info = {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform,
      exportsDir: downloadsDir(),
    };
    const c = verdict.checks;
    verdict.ok = !!(
      c.pageOk &&
      c.ffmpegFiles &&
      c.preload &&
      c.save.ok &&
      c.save.exists &&
      c.sample &&
      c.policyPage.ok
    );
  } catch (err) {
    verdict.error = String(err && err.stack ? err.stack : err);
  }

  try {
    await fsp.writeFile(outPath, JSON.stringify(verdict, null, 2));
    console.log("smoke verdict ->", outPath);
  } catch (err) {
    console.error("smoke: cannot write verdict", err);
  }
  clearTimeout(watchdog);
  console.log("SMOKE " + (verdict.ok ? "PASS" : "FAIL"), JSON.stringify(verdict.checks).slice(0, 800));
  app.exit(verdict.ok ? 0 : 1);
}

/* ------------------------------------------------------------------- boot */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (!IS_DEV) {
      if (!fs.existsSync(ROOT)) {
        dialog.showErrorBox(
          "ClipForge build missing",
          `The web app has not been exported yet (${ROOT}).\n\nRun "npm run build" first, or "npm run desktop:dev" to use the dev server.`,
        );
        app.quit();
        return;
      }
      await registerProtocol();
    }
    buildMenu();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
