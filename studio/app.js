(() => {
  "use strict";

  const FILLERS = new Set(["um", "uh", "umm", "uhh", "uhm", "erm", "er", "ah", "ahh", "hmm", "hm"]);
  const $ = (id) => document.getElementById(id);

  const state = {
    meta: null,
    selectedVideo: null,
    project: null,
    brandKit: {
      font_name: "Arial Black",
      primary_color: "#FFFFFF",
      accent_color: "#FACC15",
      box_color: "#111118",
      has_logo: false,
      logo_url: "",
      logo_position: "top-right",
      logo_size_pct: 14,
      logo_opacity: 0.9,
    },
    activeClipId: null,
    selectedWordIdx: null,
    activeJobId: null,
    activeExportJobId: null,
    ytJobId: null,
    lastLogCount: 0,
    lastCaptionKey: "",
    previewSize: { w: 0, h: 0 },
    resizeRaf: null,
    playing: false,
    demoTime: 0,
    demoRaf: null,
    demoLastTs: 0,
    patchTimers: {},
    toastTimer: null,
    safeZones: false,
    dragging: false,
    dragStartX: 0,
    dragStartOffset: 0,
    vidLoadedUrl: "",
  };

  // ---------------- Utils ----------------
  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  function parseTime(val) {
    const s = String(val || "").trim();
    if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    const parts = s.split(":").map((p) => parseFloat(p));
    if (parts.some((n) => Number.isNaN(n))) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  function fmtBytes(b) {
    const n = Number(b) || 0;
    if (n >= 1e9) return (n / 1e9).toFixed(2) + " GB";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + " MB";
    if (n >= 1e3) return Math.round(n / 1e3) + " KB";
    return n + " B";
  }

  function scoreClass(sc) {
    if (sc >= 80) return "score-hi";
    if (sc >= 65) return "score-mid";
    return "score-lo";
  }

  function toast(msg, kind = "") {
    const el = $("toast");
    el.textContent = msg;
    el.className = "toast" + (kind ? " " + kind : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  async function api(url, opts = {}) {
    const { timeoutMs = 30000, ...fetchOpts } = opts;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl && timeoutMs > 0 ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        headers: fetchOpts.body && typeof fetchOpts.body === "string" ? { "Content-Type": "application/json" } : undefined,
        signal: ctrl ? ctrl.signal : undefined,
        ...fetchOpts,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Request timed out waiting for the local ClipForge server.");
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function activeClip() {
    if (!state.project || !state.project.clips) return null;
    return state.project.clips.find((c) => c.id === state.activeClipId) || state.project.clips[0] || null;
  }

  function isDemo() {
    return Boolean(state.project && state.project.is_demo);
  }

  function currentTime() {
    if (isDemo()) return state.demoTime;
    return $("vid-main").currentTime || 0;
  }

  function seekTo(t) {
    const clip = activeClip();
    const clamped = Math.max(0, Math.min(state.project ? state.project.duration : 99999, Number(t) || 0));
    if (isDemo()) {
      state.demoTime = clamped;
      drawDemoFrame();
      updatePlaybackUI();
      return;
    }
    const vm = $("vid-main");
    const vb = $("vid-bg");
    const va = $("vid-aux");
    try { vm.currentTime = clamped; } catch (_) {}
    if (!vb.classList.contains("hidden") && vb.readyState >= 1) {
      try { vb.currentTime = clamped; } catch (_) {}
    }
    if (!va.classList.contains("hidden") && va.readyState >= 1) {
      try { va.currentTime = clamped; } catch (_) {}
    }
    if (clip) updatePlaybackUI();
  }

  // ---------------- Views ----------------
  function showView(name) {
    $("view-home").classList.toggle("hidden", name !== "home");
    $("view-progress").classList.toggle("hidden", name !== "progress");
    $("view-editor").classList.toggle("hidden", name !== "editor");
    const va = $("view-animator");
    if (va) va.classList.toggle("hidden", name !== "animator");
    $("topbar-project").classList.toggle("hidden", name !== "editor");
    $("btn-nav-new").classList.toggle("hidden", name !== "editor");
    $("btn-nav-export-all").classList.toggle("hidden", name !== "editor");
    $("btn-nav-demo").classList.toggle("hidden", name === "editor" || name === "animator");
    const tabClip = $("btn-mode-clipper");
    const tabAnim = $("btn-mode-animator");
    if (tabClip) tabClip.classList.toggle("active", name !== "animator");
    if (tabAnim) tabAnim.classList.toggle("active", name === "animator");
    document.body.classList.toggle("mode-editor", name === "editor");
    if (name !== "editor") pausePlayback();
    if (name === "animator") {
      ensureAnimatorLoaded();
      startAnimCanvasLoop();
    } else {
      stopAnimCanvasLoop();
    }
  }

  // ---------------- Home / Video selection ----------------
  function renderSelectedVideo(v) {
    state.selectedVideo = v || null;
    $("dz-uploading").classList.add("hidden");
    if (!v) {
      $("dz-empty").classList.remove("hidden");
      $("dz-selected").classList.add("hidden");
      return;
    }
    $("dz-empty").classList.add("hidden");
    $("dz-selected").classList.remove("hidden");
    $("sel-name").textContent = v.name;
    const parts = [];
    if (v.width && v.height) parts.push(`${v.width}×${v.height}`);
    if (v.duration) parts.push(fmtTime(v.duration));
    if (v.size) parts.push(fmtBytes(v.size));
    $("sel-meta").textContent = parts.join(" · ") || v.path;
  }

  async function chooseVideoFile() {
    // Prefer native zero-copy dialog on Windows/desktop so multi-GB files open instantly
    if (state.meta && state.meta.capabilities && state.meta.capabilities.native_dialog) {
      try {
        const res = await api("/api/pick-file", { method: "POST" });
        if (res.available) {
          if (res.video) {
            renderSelectedVideo(res.video);
            toast(`Opened ${res.video.name}`, "ok");
          }
          return;
        }
      } catch (_) {
        // fall through to browser file picker
      }
    }
    $("file-input").value = "";
    $("file-input").click();
  }

  function uploadFileBrowser(file) {
    if (!file) return;
    $("dz-empty").classList.add("hidden");
    $("dz-selected").classList.add("hidden");
    $("dz-uploading").classList.remove("hidden");
    $("upload-label").textContent = `Loading ${file.name} (${fmtBytes(file.size)})...`;
    $("upload-bar").style.width = "2%";

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/upload?name=${encodeURIComponent(file.name)}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.min(99, Math.round((e.loaded / e.total) * 100));
        $("upload-bar").style.width = pct + "%";
        $("upload-label").textContent = `Loading ${file.name}... ${pct}%`;
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300 && data.video) {
          renderSelectedVideo(data.video);
          toast(`Loaded ${data.video.name}`, "ok");
        } else {
          renderSelectedVideo(state.selectedVideo);
          toast(data.error || "Upload failed", "err");
        }
      } catch (_) {
        renderSelectedVideo(state.selectedVideo);
        toast("Upload failed", "err");
      }
    };
    xhr.onerror = () => {
      renderSelectedVideo(state.selectedVideo);
      toast("Upload connection failed", "err");
    };
    xhr.send(file);
  }

  function setYtStatus(msg, cls = "") {
    const st = $("yt-status");
    if (!msg) {
      st.textContent = "";
      st.className = "inline-status hidden";
      return;
    }
    st.textContent = msg;
    st.className = cls ? `inline-status ${cls}` : "inline-status";
  }

  function setYtBusy(busy, pct = 0) {
    $("btn-yt-import").disabled = busy;
    $("btn-yt-import").textContent = busy ? "Importing..." : "Import link";
    $("btn-yt-cancel").classList.toggle("hidden", !busy);
    $("yt-progress-wrap").classList.toggle("hidden", !busy);
    if (busy) {
      const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
      $("yt-prog-bar").style.width = `${clamped}%`;
      $("yt-prog-pct").textContent = `${Math.round(clamped)}%`;
    }
  }

  function detectClientLinkSource(rawUrl) {
    const s = String(rawUrl || "").trim().toLowerCase();
    if (!s) return "";
    if (/(^|\/\/|\.)(twitch\.tv)\//i.test(s) || /^clips\.twitch\.tv/i.test(s) || /^twitch\.tv/i.test(s)) return "twitch";
    if (/(^|\/\/|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(s)) return "youtube";
    if (/^https?:\/\//i.test(s)) return "other";
    return "";
  }

  function updateLinkSourceBadge() {
    const inp = $("yt-url");
    if (!inp) return;
    const kind = detectClientLinkSource(inp.value);
    const ytI = $("yt-icon-yt");
    const twI = $("yt-icon-tw");
    const pill = $("link-source-pill");
    if (ytI) ytI.classList.toggle("hidden", kind === "twitch");
    if (twI) twI.classList.toggle("hidden", kind !== "twitch");
    if (pill) {
      if (!kind) {
        pill.classList.add("hidden");
      } else {
        pill.classList.remove("hidden", "yt", "tw", "other");
        if (kind === "twitch") { pill.textContent = "Twitch"; pill.classList.add("tw"); }
        else if (kind === "youtube") { pill.textContent = "YouTube"; pill.classList.add("yt"); }
        else { pill.textContent = "Link"; pill.classList.add("other"); }
      }
    }
  }

  async function importYoutubeUrl() {
    const url = $("yt-url").value.trim();
    if (!url) {
      setYtStatus("Paste a YouTube or Twitch link first (e.g. youtube.com/watch?v=... or twitch.tv/videos/...).", "err");
      $("yt-url").focus();
      return null;
    }
    if (state.ytJobId) {
      toast("A link import is already running.");
      return null;
    }
    const kind = detectClientLinkSource(url);
    const srcName = kind === "twitch" ? "Twitch" : (kind === "youtube" ? "YouTube" : "video link");
    const quality = ($("yt-quality") && $("yt-quality").value) || "1080p";
    const cookies = ($("yt-cookies") && $("yt-cookies").value) || "";
    const rangeStart = ($("yt-range-start") && $("yt-range-start").value.trim()) || "";
    const rangeEnd = ($("yt-range-end") && $("yt-range-end").value.trim()) || "";
    setYtBusy(true, 4);
    setYtStatus(`Connecting to ${srcName} & fetching video info...`);

    try {
      const { job } = await api("/api/import-url", {
        method: "POST",
        body: JSON.stringify({
          url,
          quality,
          cookies_from_browser: cookies,
          range_start: rangeStart || null,
          range_end: rangeEnd || null,
        }),
      });
      state.ytJobId = job.id;

      return await new Promise((resolve) => {
        let retries = 0;
        const poll = async () => {
          try {
            const j = await api(`/api/jobs/${job.id}`, { timeoutMs: 12000 });
            retries = 0;
            setYtBusy(true, j.progress || 5);
            setYtStatus(j.stage || `Downloading ${srcName} video...`);
            if (j.status === "running") {
              setTimeout(poll, 650);
              return;
            }
            state.ytJobId = null;
            setYtBusy(false);
            if (j.status === "done" && j.result && j.result.video) {
              const v = j.result.video;
              renderSelectedVideo(v);
              if (v.start_hint && !rangeStart && $("h-rstart") && !$("h-rstart").value.trim()) {
                $("h-rstart").value = fmtTime(v.start_hint);
              }
              const tag = v.source_kind === "twitch" ? "Twitch" : (v.source_kind === "youtube" ? "YouTube" : "Video");
              setYtStatus(`Imported (${tag}): ${v.name}`);
              toast(`${tag} video imported and ready to clip!`, "ok");
              resolve(v);
            } else if (j.status === "cancelled") {
              setYtStatus("Import cancelled.", "warn");
              resolve(null);
            } else {
              const errMsg = j.error || "Could not import URL.";
              setYtStatus(errMsg, "err");
              if (/cookies|subscriber/i.test(errMsg) && $("yt-opts-details")) {
                $("yt-opts-details").open = true;
              }
              resolve(null);
            }
          } catch (pollErr) {
            retries += 1;
            if (retries <= 4) {
              setTimeout(poll, 1200);
              return;
            }
            state.ytJobId = null;
            setYtBusy(false);
            setYtStatus(pollErr.message || "Lost connection while downloading.", "err");
            resolve(null);
          }
        };
        poll();
      });
    } catch (err) {
      state.ytJobId = null;
      setYtBusy(false);
      setYtStatus(err.message || `Could not start ${srcName} import.`, "err");
      return null;
    }
  }

  async function cancelYoutubeImport() {
    if (!state.ytJobId) return;
    $("btn-yt-cancel").disabled = true;
    setYtStatus("Cancelling download...", "warn");
    await api(`/api/jobs/${state.ytJobId}/cancel`, { method: "POST" }).catch(() => {});
    $("btn-yt-cancel").disabled = false;
  }

  // ---------------- Analysis Job ----------------
  async function startAnalysis() {
    const pastedUrl = $("yt-url").value.trim();
    if (!state.selectedVideo && pastedUrl) {
      const imported = await importYoutubeUrl();
      if (!imported) return;
    }
    if (!state.selectedVideo) {
      toast("Choose a video file or paste a YouTube / Twitch link first.", "err");
      chooseVideoFile();
      return;
    }
    const payload = {
      video_path: state.selectedVideo.path,
      reframe: $("h-reframe").value,
      aspect: $("h-aspect").value,
      caption_style: $("h-caption-style").value,
      clips: parseInt($("h-clips").value, 10) || 6,
      min_len: parseFloat($("h-minlen").value) || 15,
      max_len: parseFloat($("h-maxlen").value) || 60,
      language: $("h-lang").value,
      model: $("h-model").value,
      topic_prompt: $("topic-prompt").value.trim(),
      range_start: parseTime($("h-rstart").value),
      range_end: parseTime($("h-rend").value),
      use_vad: $("h-vad").checked,
    };

    try {
      const { job } = await api("/api/analyze", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      state.activeJobId = job.id;
      state.lastLogCount = 0;
      $("prog-title").textContent = `Analyzing ${state.selectedVideo.name}`;
      $("prog-logs").textContent = "";
      $("prog-fill").style.width = "4%";
      $("prog-pct").textContent = "0%";
      $("prog-stage").textContent = "Starting...";
      $("btn-cancel-job").textContent = "Cancel";
      $("btn-cancel-job").disabled = false;
      updateStagePills(0);
      showView("progress");
      pollAnalysisJob(job.id, 0);
    } catch (err) {
      toast(err.message, "err");
    }
  }

  function updateStagePills(pct) {
    const s1 = $("st-1"), s2 = $("st-2"), s3 = $("st-3");
    s1.className = "stage-pill " + (pct < 12 ? "active" : "done");
    s2.className = "stage-pill " + (pct >= 12 && pct < 88 ? "active" : (pct >= 88 ? "done" : ""));
    s3.className = "stage-pill " + (pct >= 88 && pct < 100 ? "active" : (pct >= 100 ? "done" : ""));
  }

  async function pollAnalysisJob(jid, errCount = 0) {
    if (state.activeJobId !== jid) return;
    try {
      const j = await api(`/api/jobs/${jid}`, { timeoutMs: 12000 });
      $("prog-elapsed").textContent = fmtTime(j.elapsed);
      $("prog-pct").textContent = `${j.progress}%`;
      $("prog-fill").style.width = `${Math.max(4, j.progress)}%`;
      $("prog-stage").textContent = j.stage || "";
      updateStagePills(j.progress);

      const logs = j.logs || [];
      if (logs.length !== state.lastLogCount) {
        const box = $("prog-logs");
        const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 40;
        box.textContent = logs.join("\n");
        state.lastLogCount = logs.length;
        if (nearBottom) box.scrollTop = box.scrollHeight;
      }

      if (j.status === "running") {
        setTimeout(() => pollAnalysisJob(jid, 0), 650);
      } else if (j.status === "done" && j.result && j.result.project) {
        state.activeJobId = null;
        openProject(j.result.project);
        toast(`Found ${j.result.project.clips.length} ranked clip(s)!`, "ok");
      } else if (j.status === "cancelled") {
        state.activeJobId = null;
        toast("Analysis cancelled.");
        showView("home");
      } else {
        state.activeJobId = null;
        toast(j.error || "Analysis failed", "err");
        $("btn-cancel-job").textContent = "Back to home";
        $("btn-cancel-job").disabled = false;
      }
    } catch (err) {
      const nextErr = errCount + 1;
      if (nextErr <= 10) {
        if (nextErr >= 3) $("prog-stage").textContent = `Reconnecting to local server (${nextErr}/10)...`;
        setTimeout(() => pollAnalysisJob(jid, nextErr), Math.min(3000, 900 * nextErr));
        return;
      }
      state.activeJobId = null;
      $("prog-stage").textContent = "Lost connection to ClipForge server.";
      $("btn-cancel-job").textContent = "Back to home";
      $("btn-cancel-job").disabled = false;
      toast("Lost connection to local ClipForge server.", "err");
    }
  }

  async function openDemoStudio() {
    try {
      const { project } = await api("/api/demo", { method: "POST" });
      openProject(project);
      toast("Loaded interactive demo studio", "ok");
    } catch (err) {
      toast(err.message, "err");
    }
  }

  // ---------------- Editor / Project Loading ----------------
  function openProject(proj) {
    state.project = proj;
    state.activeClipId = (proj.clips && proj.clips[0]) ? proj.clips[0].id : null;
    state.selectedWordIdx = null;
    $("btn-cancel-job").textContent = "Cancel";

    $("proj-filename").textContent = proj.video_name;
    $("proj-meta").textContent = `${proj.width}×${proj.height} · ${fmtTime(proj.duration)} · ${(proj.language || "?").toUpperCase()}`;
    $("proj-demo-badge").classList.toggle("hidden", !proj.is_demo);
    $("exp-outdir").value = proj.default_outdir || "clips";
    $("exp-results").classList.add("hidden");
    $("exp-progress").classList.add("hidden");

    const vm = $("vid-main"), vb = $("vid-bg"), va = $("vid-aux"), dc = $("demo-canvas");
    if (proj.is_demo) {
      vm.classList.add("hidden");
      vb.classList.add("hidden");
      va.classList.add("hidden");
      dc.classList.remove("hidden");
      state.vidLoadedUrl = "";
    } else {
      dc.classList.add("hidden");
      vm.classList.remove("hidden");
      vb.classList.remove("hidden");
      if (state.vidLoadedUrl !== proj.video_url) {
        vm.src = proj.video_url;
        vb.src = proj.video_url;
        va.src = proj.video_url;
        state.vidLoadedUrl = proj.video_url;
      }
    }

    renderClipsList();
    renderTranscriptSearch();
    selectClip(state.activeClipId, true);
    applyBrandKitToUI();
    showView("editor");
  }

  function renderClipsList() {
    const list = $("clips-list");
    const clips = (state.project && state.project.clips) || [];
    $("clip-count-badge").textContent = String(clips.length);
    $("btn-export-all").textContent = `Export all clips (${clips.length})`;
    $("btn-nav-export-all").textContent = `Export all (${clips.length})`;

    list.innerHTML = clips.map((c) => {
      const dur = Math.max(1, Math.round(c.end - c.start));
      const active = c.id === state.activeClipId ? " active" : "";
      const thumbHtml = c.has_thumb
        ? `<img class="cc-thumb" src="/api/thumb/${encodeURIComponent(c.id)}" alt="">`
        : `<div class="cc-thumb">#${c.rank}</div>`;
      return `
        <div class="clip-card${active}" data-cid="${escHtml(c.id)}">
          <button class="cc-del" data-del="${escHtml(c.id)}" title="Delete clip" type="button">×</button>
          <div class="cc-top">
            ${thumbHtml}
            <div class="cc-meta">
              <div class="cc-badges">
                <span class="score-badge ${scoreClass(c.score)}">${c.score}</span>
                <span class="cc-time">${fmtTime(dur)} · ${fmtTime(c.start)}–${fmtTime(c.end)}</span>
              </div>
              <div class="cc-title">${escHtml(c.title)}</div>
            </div>
          </div>
          <div class="cc-hook">${escHtml(c.hook || "")}</div>
        </div>
      `;
    }).join("");

    list.querySelectorAll(".clip-card").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target && e.target.dataset.del) return;
        selectClip(card.dataset.cid, true);
      });
    });
    list.querySelectorAll(".cc-del").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const cid = btn.dataset.del;
        try {
          const res = await api(`/api/project/clips/${encodeURIComponent(cid)}`, { method: "DELETE" });
          state.project = res.project;
          if (state.activeClipId === cid) {
            state.activeClipId = (state.project.clips[0] && state.project.clips[0].id) || null;
          }
          renderClipsList();
          if (state.activeClipId) selectClip(state.activeClipId, true);
          toast("Clip removed");
        } catch (err) {
          toast(err.message, "err");
        }
      });
    });
  }

  function renderTranscriptSearch() {
    const q = ($("tx-search").value || "").trim().toLowerCase();
    const segs = (state.project && state.project.segments) || [];
    const matched = q ? segs.filter((s) => (s.text || "").toLowerCase().includes(q)) : segs;
    $("tx-match-count").textContent = q ? `${matched.length} match(es)` : `${segs.length} segment(s)`;

    const rx = q ? new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig") : null;
    $("tx-list").innerHTML = matched.map((s) => {
      const safe = escHtml(s.text || "(speech energy)");
      const body = rx ? safe.replace(rx, "<mark>$1</mark>") : safe;
      return `
        <div class="tx-seg" data-start="${s.start}" data-end="${s.end}">
          <div class="tx-ts">
            <span>${fmtTime(s.start)} – ${fmtTime(s.end)}</span>
            <span class="muted">Click to seek · Shift+click to set clip</span>
          </div>
          <div>${body}</div>
        </div>
      `;
    }).join("");

    $("tx-list").querySelectorAll(".tx-seg").forEach((el) => {
      el.addEventListener("click", (e) => {
        const sa = parseFloat(el.dataset.start);
        const sb = parseFloat(el.dataset.end);
        if (e.shiftKey) {
          $("mc-start").value = fmtTime(sa);
          $("mc-end").value = fmtTime(Math.min(state.project.duration, Math.max(sb, sa + 20)));
          toast("Filled manual clip range");
        }
        seekTo(sa);
      });
    });
  }

  function selectClip(cid, jumpToStart = false) {
    state.activeClipId = cid;
    state.selectedWordIdx = null;
    const clip = activeClip();
    if (!clip) return;

    document.querySelectorAll(".clip-card").forEach((el) => {
      el.classList.toggle("active", el.dataset.cid === clip.id);
    });

    const sb = $("ed-score-badge");
    sb.textContent = String(clip.score);
    sb.className = `score-badge ${scoreClass(clip.score)}`;
    $("ed-title").value = clip.title || "";
    $("ed-reason").textContent = clip.reason || "";
    $("ed-social").value = clip.social_caption || "";
    syncSocialControls(clip);
    updateClipRangePill();
    syncInspectorFromClip();
    renderWordStrip();
    applyPreviewLayout();

    if (jumpToStart) {
      pausePlayback();
      seekTo(clip.start);
    } else {
      updatePlaybackUI();
    }
  }

  function syncSocialControls(clip) {
    if (!clip) return;
    const plat = clip.caption_platform || "all";
    const tone = clip.caption_tone || "viral";
    document.querySelectorAll("#social-plat-pills .mini-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.plat === plat);
    });
    $("sel-social-tone").value = tone;
    const niches = clip.niches || [];
    const nBox = $("social-niches");
    if (niches.length) {
      nBox.innerHTML = niches.map((n) => `<span class="niche-chip">${escHtml(n)}</span>`).join("");
      nBox.classList.remove("hidden");
    } else {
      nBox.innerHTML = "";
      nBox.classList.add("hidden");
    }
    updateSocialStats();
  }

  function updateSocialStats() {
    const clip = activeClip();
    const txt = $("ed-social").value || "";
    const tags = txt.match(/#[a-zA-Z0-9_]+/g) || [];
    const plat = (clip && clip.caption_platform) || "all";
    const charsEl = $("lbl-social-chars");
    const overX = plat === "x" && txt.length > 280;
    charsEl.textContent = plat === "x" ? `${txt.length} / 280 chars` : `${txt.length} chars`;
    charsEl.className = overX ? "tiny-txt over-limit" : "muted tiny-txt";
    $("lbl-social-tags").textContent = `${tags.length} hashtag${tags.length === 1 ? "" : "s"}`;
  }

  async function regenerateSocialCaption(opts = {}) {
    const clip = activeClip();
    if (!clip) return;
    const plat = opts.platform || clip.caption_platform || "all";
    const tone = opts.tone || clip.caption_tone || "viral";
    try {
      const res = await api(`/api/project/clips/${encodeURIComponent(clip.id)}/caption`, {
        method: "POST",
        body: JSON.stringify({ platform: plat, tone, remix: Boolean(opts.remix) }),
      });
      clip.caption_platform = res.platform;
      clip.caption_tone = res.tone;
      clip.caption_variant = res.variant;
      clip.niches = res.niches || [];
      clip.social_caption = res.social_caption;
      $("ed-social").value = clip.social_caption;
      syncSocialControls(clip);
      if (opts.remix) toast("Generated fresh caption remix!", "ok");
    } catch (err) {
      toast(err.message, "err");
    }
  }

  function updateClipRangePill() {
    const clip = activeClip();
    if (!clip) return;
    const dur = Math.max(0.5, clip.end - clip.start);
    $("ed-range-pill").textContent = `${fmtTime(clip.start)}–${fmtTime(clip.end)} (${Math.round(dur)}s)`;
    $("tc-dur").textContent = fmtTime(dur);
  }

  function scheduleClipPatch(clipId, payload) {
    if (!clipId) return;
    clearTimeout(state.patchTimers[clipId]);
    state.patchTimers[clipId] = setTimeout(async () => {
      try {
        await api(`/api/project/clips/${encodeURIComponent(clipId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } catch (err) {
        toast(`Save failed: ${err.message}`, "err");
      }
    }, 260);
  }

  function updateClipSetting(patch, applyAll = false) {
    const clip = activeClip();
    if (!clip) return;
    clip.settings = { ...(clip.settings || {}), ...patch };
    if (applyAll && state.project) {
      for (const other of state.project.clips) {
        const clean = { ...patch };
        delete clean.crop_offset;
        other.settings = { ...(other.settings || {}), ...clean };
      }
    }
    syncInspectorFromClip();
    applyPreviewLayout();
    updateCaptionOverlay();
    renderWordStrip();
    if (isDemo()) drawDemoFrame();

    const body = { settings: clip.settings };
    if (applyAll) body.apply_settings_all = true;
    scheduleClipPatch(clip.id, body);
  }

  function syncInspectorFromClip() {
    const clip = activeClip();
    if (!clip) return;
    const s = clip.settings || {};

    // Aspect pills
    const ar = s.aspect || "9:16";
    document.querySelectorAll("#aspect-pills .pill-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.aspect === ar);
    });

    // Reframe cards
    const rf = s.reframe || "fit+blur";
    document.querySelectorAll("#reframe-grid .mode-card").forEach((b) => {
      b.classList.toggle("active", b.dataset.reframe === rf);
    });
    const panPct = Math.round((Number(s.crop_offset) || 0) * 100);
    $("sl-pan").value = String(panPct);
    $("lbl-pan").textContent = `${panPct > 0 ? "+" : ""}${panPct}%`;
    const isCropMode = ["auto", "active-speaker", "smart-crop", "center-crop", "split-screen"].includes(rf);
    $("pan-group").classList.toggle("hidden", !isCropMode);
    $("cam-corner-group").classList.toggle("hidden", rf !== "screen-cam");
    $("sel-cam-corner").value = s.cam_corner || "bottom-right";

    // Caption controls
    const cs = s.caption_style || "bold";
    document.querySelectorAll("#caption-grid .cap-card").forEach((b) => {
      b.classList.toggle("active", b.dataset.style === cs);
    });
    $("sl-fsize").value = String(s.font_size ?? 78);
    $("lbl-fsize").textContent = `${s.font_size ?? 78} px`;
    $("sl-mv").value = String(s.margin_v ?? 300);
    $("lbl-mv").textContent = `${s.margin_v ?? 300} px`;
    $("sl-wpc").value = String(s.words_per_chunk ?? 4);
    $("lbl-wpc").textContent = String(s.words_per_chunk ?? 4);
    $("chk-upper").checked = s.uppercase !== false;

    // Pacing controls
    $("chk-silences").checked = Boolean(s.remove_silences);
    const silMs = Math.round((Number(s.silence_min_s) || 0.65) * 100);
    $("sl-silmin").value = String(silMs);
    $("lbl-silmin").textContent = `${(silMs / 100).toFixed(2)} s`;
    $("silence-thr-group").style.opacity = s.remove_silences ? "1" : "0.45";
    $("chk-fillers").checked = Boolean(s.remove_fillers);
    $("chk-zoom").checked = Boolean(s.punch_zoom);
    $("chk-teaser").checked = Boolean(s.hook_teaser);
    $("chk-loudnorm").checked = s.loudnorm !== false;
    $("teaser-badge").classList.toggle("hidden", !s.hook_teaser);

    // Export options
    const q = s.quality || "1080p";
    document.querySelectorAll("#quality-pills .pill-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.quality === q);
    });
    $("exp-srt").checked = s.export_srt !== false;
    $("exp-xml").checked = Boolean(s.export_xml);
    $("exp-txt").checked = s.export_caption_txt !== false;
  }

  function applyPreviewLayout() {
    const clip = activeClip();
    if (!clip) return;
    const s = clip.settings || {};
    const pf = $("preview-frame");
    const ar = s.aspect || "9:16";
    const rf = s.reframe || "fit+blur";

    pf.classList.remove("ar-9-16", "ar-1-1", "ar-16-9");
    pf.classList.add(ar === "1:1" ? "ar-1-1" : (ar === "16:9" ? "ar-16-9" : "ar-9-16"));
    pf.dataset.reframe = rf;

    const draggable = ["auto", "active-speaker", "smart-crop", "center-crop", "split-screen"].includes(rf);
    pf.classList.toggle("draggable", draggable);

    const va = $("vid-aux");
    const vm = $("vid-main");
    const div = $("split-divider");
    const offset = Number(s.crop_offset) || 0;
    const posX = Math.max(0, Math.min(100, 50 + offset * 50));

    if (!isDemo()) {
      const needAux = rf === "split-screen" || rf === "screen-cam";
      va.classList.toggle("hidden", !needAux);
      if (needAux && va.readyState >= 1) {
        try { va.currentTime = vm.currentTime; } catch (_) {}
      }
      if (rf === "screen-cam") {
        const corner = s.cam_corner || "bottom-right";
        const ox = corner.includes("right") ? "92%" : "8%";
        const oy = corner.includes("bottom") ? "92%" : "8%";
        va.style.objectPosition = `${ox} ${oy}`;
        va.style.transformOrigin = `${ox} ${oy}`;
        vm.style.objectPosition = "50% 50%";
      } else if (rf === "split-screen") {
        vm.style.objectPosition = `${Math.max(5, Math.min(45, 25 + offset * 15))}% 50%`;
        va.style.objectPosition = `${Math.max(55, Math.min(95, 75 + offset * 15))}% 50%`;
        va.style.transformOrigin = "center";
      } else {
        vm.style.objectPosition = `${posX}% 50%`;
      }
    }

    if (rf === "split-screen" && ar !== "16:9") {
      div.classList.remove("hidden");
      div.style.top = "50%";
    } else if (rf === "screen-cam" && ar !== "16:9") {
      div.classList.remove("hidden");
      div.style.top = "62%";
    } else {
      div.classList.add("hidden");
    }

    // Resize demo canvas internal resolution cleanly
    if (isDemo()) {
      const dc = $("demo-canvas");
      if (ar === "1:1") { dc.width = 640; dc.height = 640; }
      else if (ar === "16:9") { dc.width = 854; dc.height = 480; }
      else { dc.width = 540; dc.height = 960; }
      drawDemoFrame();
    }

    updateLogoOverlay();
    updateCaptionOverlay(true);
  }

  // ---------------- Demo Studio Canvas Renderer ----------------
  function drawDemoFrame() {
    if (!isDemo()) return;
    const clip = activeClip();
    const s = (clip && clip.settings) || {};
    const dc = $("demo-canvas");
    const ctx = dc.getContext("2d");
    const W = dc.width, H = dc.height;
    const t = state.demoTime;
    const rf = s.reframe || "fit+blur";
    const offset = Number(s.crop_offset) || 0;

    // Helper: draw synthetic 16:9 2-speaker podcast interview onto an offscreen canvas
    if (!drawDemoFrame.src) {
      const c = document.createElement("canvas");
      c.width = 640; c.height = 360;
      drawDemoFrame.src = c;
    }
    const sc = drawDemoFrame.src;
    const sx = sc.getContext("2d");

    // Rich studio backdrop
    const grad = sx.createLinearGradient(0, 0, 640, 360);
    grad.addColorStop(0, "#101b29");
    grad.addColorStop(0.5, "#192234");
    grad.addColorStop(1, "#1e162c");
    sx.fillStyle = grad;
    sx.fillRect(0, 0, 640, 360);

    // Subtle warm studio practical lights
    const g1 = sx.createRadialGradient(160, 70, 5, 160, 70, 140);
    g1.addColorStop(0, "rgba(16,185,129,0.28)");
    g1.addColorStop(1, "transparent");
    sx.fillStyle = g1; sx.fillRect(0, 0, 320, 260);
    const g2 = sx.createRadialGradient(485, 75, 5, 485, 75, 145);
    g2.addColorStop(0, "rgba(99,102,241,0.32)");
    g2.addColorStop(1, "transparent");
    sx.fillStyle = g2; sx.fillRect(320, 0, 320, 260);

    // Desk
    sx.fillStyle = "#0b0e14";
    sx.fillRect(0, 272, 640, 88);
    sx.fillStyle = "rgba(255,255,255,0.06)";
    sx.fillRect(0, 272, 640, 2);

    const activeSpk = Math.floor(t / 4.5) % 2;
    const drawSpeaker = (cx, color, label, speaking) => {
      const pulse = speaking ? (0.5 + 0.5 * Math.sin(t * 14)) : 0;
      // Shoulders
      sx.fillStyle = color;
      sx.beginPath();
      sx.ellipse(cx, 286, 68, 74, 0, Math.PI, 0);
      sx.fill();
      // Head
      sx.fillStyle = "#e2b89b";
      sx.beginPath();
      sx.arc(cx, 170, 34, 0, Math.PI * 2);
      sx.fill();
      // Hair
      sx.fillStyle = "#18181b";
      sx.beginPath();
      sx.arc(cx, 162, 35, Math.PI * 1.05, Math.PI * 1.95);
      sx.fill();
      // Speaking mouth bar
      sx.fillStyle = "#3f2720";
      sx.fillRect(cx - 8, 183, 16, 2 + pulse * 5);
      // Mic arm
      sx.strokeStyle = "#52525b";
      sx.lineWidth = 4;
      sx.beginPath();
      sx.moveTo(cx + (cx < 320 ? -85 : 85), 275);
      sx.lineTo(cx + (cx < 320 ? -24 : 24), 210);
      sx.stroke();
      sx.fillStyle = "#27272a";
      sx.beginPath();
      sx.ellipse(cx + (cx < 320 ? -18 : 18), 206, 11, 7, 0, 0, Math.PI * 2);
      sx.fill();
      // Active speaker ring & label
      if (speaking) {
        sx.strokeStyle = "#34d399";
        sx.lineWidth = 2;
        sx.strokeRect(cx - 96, 86, 192, 180);
      }
      sx.fillStyle = speaking ? "rgba(16,185,129,0.9)" : "rgba(0,0,0,0.55)";
      sx.fillRect(cx - 46, 294, 92, 22);
      sx.fillStyle = speaking ? "#03150e" : "#cbd5e1";
      sx.font = "bold 11px sans-serif";
      sx.textAlign = "center";
      sx.fillText(label, cx, 309);
    };

    drawSpeaker(172, "#1f3a52", "SPEAKER 1", activeSpk === 0);
    drawSpeaker(468, "#312e59", "SPEAKER 2", activeSpk === 1);

    // Subtle live waveform center-bottom
    for (let i = 0; i < 16; i++) {
      const h = 4 + Math.abs(Math.sin(t * 7 + i * 0.65)) * 18;
      sx.fillStyle = i % 2 === 0 ? "rgba(52,211,153,0.75)" : "rgba(56,189,248,0.65)";
      sx.fillRect(268 + i * 6.5, 326 - h, 4, h);
    }

    // Punch-in zoom scale
    const zm = (s.punch_zoom && ((t % 8) > 4)) ? 1.07 : 1.0;

    ctx.save();
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    if (zm > 1) {
      ctx.translate(W / 2, H / 2);
      ctx.scale(zm, zm);
      ctx.translate(-W / 2, -H / 2);
    }

    const drawCover = (dx, dy, dw, dh, normX = 0.5) => {
      const sar = sc.width / sc.height;
      const dar = dw / dh;
      let sw = sc.width, sh = sc.height, sx0 = 0, sy0 = 0;
      if (sar > dar) {
        sw = sc.height * dar;
        sx0 = Math.max(0, Math.min(sc.width - sw, normX * (sc.width - sw)));
      } else {
        sh = sc.width / dar;
        sy0 = (sc.height - sh) / 2;
      }
      ctx.drawImage(sc, sx0, sy0, sw, sh, dx, dy, dw, dh);
    };

    const drawContain = (dx, dy, dw, dh) => {
      const sar = sc.width / sc.height;
      const dar = dw / dh;
      let rw = dw, rh = dh;
      if (sar > dar) rh = dw / sar;
      else rw = dh * sar;
      ctx.drawImage(sc, 0, 0, sc.width, sc.height, dx + (dw - rw) / 2, dy + (dh - rh) / 2, rw, rh);
    };

    if (rf === "fit+blur") {
      ctx.save();
      ctx.filter = "blur(24px) brightness(0.72) saturate(0.92)";
      drawCover(-24, -24, W + 48, H + 48, 0.5);
      ctx.restore();
      drawContain(0, 0, W, H);
    } else if (rf === "original") {
      drawContain(0, 0, W, H);
    } else if (rf === "split-screen" && H >= W) {
      const hh = Math.floor(H / 2);
      drawCover(0, 0, W, hh, Math.max(0, Math.min(1, 0.14 + offset * 0.2)));
      drawCover(0, hh, W, H - hh, Math.max(0, Math.min(1, 0.86 + offset * 0.2)));
    } else if (rf === "screen-cam" && H >= W) {
      const th = Math.floor(H * 0.62);
      ctx.save();
      ctx.filter = "blur(18px) brightness(0.7)";
      drawCover(-16, -16, W + 32, th + 32, 0.5);
      ctx.restore();
      drawContain(0, 0, W, th);
      const corner = s.cam_corner || "bottom-right";
      const cx0 = corner.includes("right") ? sc.width * 0.56 : 0;
      const cy0 = corner.includes("bottom") ? sc.height * 0.25 : 0;
      ctx.drawImage(sc, cx0, cy0, sc.width * 0.44, sc.height * 0.65, 0, th, W, H - th);
    } else if (rf === "active-speaker") {
      const targetNorm = activeSpk === 0 ? 0.14 : 0.86;
      drawCover(0, 0, W, H, Math.max(0, Math.min(1, targetNorm + offset * 0.35)));
    } else if (rf === "auto") {
      if (H > W) {
        const hh = Math.floor(H / 2);
        drawCover(0, 0, W, hh, Math.max(0, Math.min(1, 0.14 + offset * 0.2)));
        drawCover(0, hh, W, H - hh, Math.max(0, Math.min(1, 0.86 + offset * 0.2)));
      } else {
        drawCover(0, 0, W, H, 0.5 + offset * 0.5);
      }
    } else {
      drawCover(0, 0, W, H, Math.max(0, Math.min(1, 0.5 + offset * 0.5)));
    }

    ctx.restore();
  }

  // ---------------- Live Captions & Brand Kit Overlay ----------------
  function groupChunks(words, maxWords) {
    const out = [];
    let cur = [];
    let cStart = 0;
    const lim = Math.max(1, Math.min(8, Number(maxWords) || 4));
    for (const w of words) {
      if (w.deleted) continue;
      if (cur.length && (cur.length >= lim || (w.end - cStart) > 2.2 || (w.start - cur[cur.length - 1].end) > 0.55)) {
        out.push(cur);
        cur = [];
      }
      if (!cur.length) cStart = w.start;
      cur.push(w);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  function updateCaptionOverlay(forceMeasure = false) {
    const el = $("caption-overlay");
    const clip = activeClip();
    if (!clip) {
      if (state.lastCaptionKey !== "") { el.innerHTML = ""; state.lastCaptionKey = ""; }
      return;
    }
    const s = clip.settings || {};
    const style = (s.caption_style || "bold").toLowerCase();
    if (style === "off") {
      if (state.lastCaptionKey !== "off") { el.innerHTML = ""; state.lastCaptionKey = "off"; }
      return;
    }

    if (forceMeasure || !state.previewSize.w || !state.previewSize.h) {
      const rect = $("preview-frame").getBoundingClientRect();
      state.previewSize = { w: Math.round(rect.width) || 300, h: Math.round(rect.height) || 533 };
    }
    const fw = state.previewSize.w;
    const fh = state.previewSize.h;
    const scale = Math.min(fw, fh) / 1080;
    const fontSizePx = Math.max(10, Math.round((Number(s.font_size) || 78) * scale * (style === "clean" ? 0.84 : 1)));
    const bottomPct = Math.max(3, Math.min(80, ((Number(s.margin_v) || 300) / 1920) * 100));

    const bk = state.brandKit || {};
    const words = (clip.words || []).filter((w) => !w.deleted && w.end >= clip.start && w.start <= clip.end);
    const chunks = groupChunks(words, s.words_per_chunk || 4);
    if (!chunks.length) {
      if (state.lastCaptionKey !== "empty") { el.innerHTML = ""; state.lastCaptionKey = "empty"; }
      return;
    }

    const t = currentTime();
    let chunkIdx = chunks.findIndex((ch, idx) => {
      const a = ch[0].start - 0.05;
      const b = idx + 1 < chunks.length ? Math.min(ch[ch.length - 1].end + 0.14, chunks[idx + 1][0].start) : ch[ch.length - 1].end + 0.25;
      return t >= a && t <= b;
    });
    // When paused right at clip start, show first caption chunk so user can style live!
    if (chunkIdx < 0 && !state.playing && Math.abs(t - clip.start) < 0.8) {
      chunkIdx = 0;
    }
    if (chunkIdx < 0) {
      if (state.lastCaptionKey !== "none") { el.innerHTML = ""; state.lastCaptionKey = "none"; }
      return;
    }
    const activeChunk = chunks[chunkIdx];
    const useUpper = s.uppercase !== false && style !== "clean";
    let activeIdx = activeChunk.findIndex((w) => t >= w.start - 0.03 && t <= w.end + 0.08);
    if (activeIdx < 0 && !state.playing) activeIdx = 0;

    const chunkTextKey = activeChunk.map((w) => w.word).join("\x1f");
    const renderKey = [
      clip.id, style, fontSizePx, bottomPct.toFixed(1),
      bk.font_name || "", bk.primary_color || "", bk.accent_color || "", bk.box_color || "",
      useUpper ? 1 : 0, chunkIdx, activeIdx, chunkTextKey,
    ].join("|");
    if (renderKey === state.lastCaptionKey) return;
    state.lastCaptionKey = renderKey;

    el.className = `caption-overlay style-${style}`;
    el.style.fontFamily = `"${bk.font_name || "Arial Black"}", sans-serif`;
    el.style.fontSize = `${fontSizePx}px`;
    el.style.bottom = `${bottomPct}%`;
    el.style.color = bk.primary_color || "#FFFFFF";
    el.style.setProperty("--cap-accent", bk.accent_color || "#FACC15");

    const spans = activeChunk.map((w, i) => {
      const txt = escHtml(useUpper ? w.word.toUpperCase() : w.word);
      const cls = i === activeIdx ? "cw active" : "cw";
      return `<span class="${cls}">${txt}</span>`;
    }).join("");

    if (style === "box") {
      const bg = bk.box_color || "#111118";
      el.innerHTML = `<span class="cap-box-inner" style="background:${escHtml(bg)}cc">${spans}</span>`;
    } else {
      el.innerHTML = spans;
    }
  }

  function updateLogoOverlay() {
    const img = $("logo-overlay");
    const bk = state.brandKit || {};
    if (!bk.has_logo || !bk.logo_url) {
      img.classList.add("hidden");
      return;
    }
    if (img.dataset.src !== bk.logo_url) {
      img.src = bk.logo_url;
      img.dataset.src = bk.logo_url;
    }
    img.classList.remove("hidden");
    img.style.width = `${bk.logo_size_pct || 14}%`;
    img.style.opacity = String(bk.logo_opacity ?? 0.9);
    img.style.top = img.style.bottom = img.style.left = img.style.right = "auto";
    const m = "3.4%";
    const pos = bk.logo_position || "top-right";
    if (pos.includes("top")) img.style.top = m; else img.style.bottom = m;
    if (pos.includes("left")) img.style.left = m; else img.style.right = m;
  }

  // ---------------- Interactive Word Strip ----------------
  function renderWordStrip() {
    const strip = $("word-strip");
    const clip = activeClip();
    if (!clip || !clip.words || !clip.words.length) {
      strip.innerHTML = `<span class="muted small-txt">No word timestamps available for this clip.</span>`;
      updateWordButtons();
      return;
    }
    const showFillers = Boolean(clip.settings && clip.settings.remove_fillers);
    strip.innerHTML = clip.words.map((w, idx) => {
      const clean = w.word.toLowerCase().replace(/[^a-z']/g, "");
      const outside = w.end < clip.start || w.start > clip.end;
      const cls = [
        "w-chip",
        idx === state.selectedWordIdx ? "selected" : "",
        outside ? "outside" : "",
        w.deleted ? "deleted" : "",
        (showFillers && FILLERS.has(clean)) ? "filler-mark" : "",
      ].filter(Boolean).join(" ");
      return `<span class="${cls}" data-wi="${idx}" title="${fmtTime(w.start)}">${escHtml(w.word)}</span>`;
    }).join("");

    strip.querySelectorAll(".w-chip").forEach((el) => {
      const idx = parseInt(el.dataset.wi, 10);
      el.addEventListener("click", () => {
        state.selectedWordIdx = idx;
        renderWordStrip();
        const w = clip.words[idx];
        if (w) seekTo(w.start);
      });
      el.addEventListener("dblclick", () => editWordAt(idx));
    });
    updateWordButtons();
  }

  function updateWordButtons() {
    const clip = activeClip();
    const has = Boolean(clip && state.selectedWordIdx != null && clip.words[state.selectedWordIdx]);
    $("btn-word-in").disabled = !has;
    $("btn-word-out").disabled = !has;
    $("btn-word-edit").disabled = !has;
    $("btn-word-del").disabled = !has;
  }

  function editWordAt(idx) {
    const clip = activeClip();
    if (!clip || !clip.words[idx]) return;
    const cur = clip.words[idx].word;
    const next = window.prompt("Edit caption word:", cur);
    if (next == null) return;
    const trimmed = next.trim();
    if (!trimmed) {
      clip.words[idx].deleted = true;
    } else {
      clip.words[idx].word = trimmed;
      clip.words[idx].deleted = false;
    }
    renderWordStrip();
    updateCaptionOverlay();
    scheduleClipPatch(clip.id, { words: clip.words });
  }

  function setClipBoundary(which, newVal) {
    const clip = activeClip();
    if (!clip) return;
    const dur = state.project.duration || 99999;
    if (which === "start") {
      clip.start = Math.round(Math.max(0, Math.min(clip.end - 0.8, newVal)) * 1000) / 1000;
    } else {
      clip.end = Math.round(Math.min(dur, Math.max(clip.start + 0.8, newVal)) * 1000) / 1000;
    }
    updateClipRangePill();
    renderClipsList();
    renderWordStrip();
    updatePlaybackUI();
    scheduleClipPatch(clip.id, { start: clip.start, end: clip.end });
  }

  // ---------------- Playback ----------------
  function setPlayingIcon(playing) {
    state.playing = playing;
    $("ic-play").classList.toggle("hidden", playing);
    $("ic-pause").classList.toggle("hidden", !playing);
  }

  function startPlayback() {
    const clip = activeClip();
    if (!clip) return;
    if (currentTime() < clip.start - 0.1 || currentTime() >= clip.end - 0.08) {
      seekTo(clip.start);
    }
    if (isDemo()) {
      setPlayingIcon(true);
      state.demoLastTs = performance.now();
      const tick = (now) => {
        if (!state.playing || !isDemo()) return;
        const dt = Math.min(0.1, (now - state.demoLastTs) / 1000);
        state.demoLastTs = now;
        state.demoTime += dt;
        const c = activeClip();
        if (c && state.demoTime >= c.end) state.demoTime = c.start;
        drawDemoFrame();
        updatePlaybackUI();
        state.demoRaf = requestAnimationFrame(tick);
      };
      state.demoRaf = requestAnimationFrame(tick);
      return;
    }
    const vm = $("vid-main"), vb = $("vid-bg"), va = $("vid-aux");
    vm.play().then(() => {
      setPlayingIcon(true);
      if (!vb.classList.contains("hidden")) {
        try { vb.currentTime = vm.currentTime; vb.play().catch(() => {}); } catch (_) {}
      }
      if (!va.classList.contains("hidden")) {
        try { va.currentTime = vm.currentTime; va.play().catch(() => {}); } catch (_) {}
      }
    }).catch(() => {});
  }

  function pausePlayback() {
    setPlayingIcon(false);
    if (state.demoRaf) {
      cancelAnimationFrame(state.demoRaf);
      state.demoRaf = null;
    }
    try { $("vid-main").pause(); } catch (_) {}
    try { $("vid-bg").pause(); } catch (_) {}
    try { $("vid-aux").pause(); } catch (_) {}
  }

  function togglePlayback() {
    if (state.playing) pausePlayback();
    else startPlayback();
  }

  function updatePlaybackUI() {
    const clip = activeClip();
    if (!clip) return;
    const t = currentTime();
    const len = Math.max(0.1, clip.end - clip.start);
    const rel = Math.max(0, Math.min(len, t - clip.start));
    $("tc-cur").textContent = fmtTime(rel);
    $("scrub").value = String(Math.round((rel / len) * 1000));

    // Punch-in zoom CSS beat for real video
    const pf = $("preview-frame");
    const zoomOn = Boolean(clip.settings && clip.settings.punch_zoom && !isDemo() && ((rel % 8) > 4));
    pf.classList.toggle("zoom-beat", zoomOn);

    // Highlight active playing word chip
    const chips = $("word-strip").children;
    const words = clip.words || [];
    for (let i = 0; i < chips.length && i < words.length; i++) {
      const w = words[i];
      const on = t >= w.start && t <= w.end;
      chips[i].classList.toggle("playing", on);
    }
    updateCaptionOverlay();
  }

  // ---------------- Brand Kit ----------------
  function applyBrandKitToUI() {
    const bk = state.brandKit || {};
    $("bk-pos").value = bk.logo_position || "top-right";
    $("bk-size").value = String(bk.logo_size_pct || 14);
    $("lbl-bk-size").textContent = `${bk.logo_size_pct || 14}%`;
    const opPct = Math.round((Number(bk.logo_opacity ?? 0.9)) * 100);
    $("bk-op").value = String(opPct);
    $("lbl-bk-op").textContent = `${opPct}%`;
    $("bk-prim").value = bk.primary_color || "#FFFFFF";
    $("bk-accent").value = bk.accent_color || "#FACC15";
    $("bk-box").value = bk.box_color || "#111118";

    const preset = $("bk-font-preset");
    const custom = $("bk-font-custom");
    const fn = bk.font_name || "Arial Black";
    const opts = Array.from(preset.options).map((o) => o.value);
    if (opts.includes(fn)) {
      preset.value = fn;
      custom.classList.add("hidden");
    } else {
      preset.value = "__custom__";
      custom.value = fn;
      custom.classList.remove("hidden");
    }

    const thumb = $("bk-logo-thumb");
    if (bk.has_logo && bk.logo_url) {
      thumb.innerHTML = `<img src="${escHtml(bk.logo_url)}" alt="Logo">`;
      $("btn-bk-clear").classList.remove("hidden");
    } else {
      thumb.textContent = "No logo";
      $("btn-bk-clear").classList.add("hidden");
    }
    updateLogoOverlay();
    updateCaptionOverlay();
  }

  function readBrandFromUI() {
    const preset = $("bk-font-preset").value;
    const fontName = preset === "__custom__" ? ($("bk-font-custom").value.trim() || "Arial Black") : preset;
    return {
      ...state.brandKit,
      logo_position: $("bk-pos").value,
      logo_size_pct: parseInt($("bk-size").value, 10) || 14,
      logo_opacity: (parseInt($("bk-op").value, 10) || 90) / 100,
      font_name: fontName,
      primary_color: $("bk-prim").value,
      accent_color: $("bk-accent").value,
      box_color: $("bk-box").value,
    };
  }

  async function saveBrandKit() {
    state.brandKit = readBrandFromUI();
    try {
      const saved = await api("/api/brand", {
        method: "POST",
        body: JSON.stringify(state.brandKit),
      });
      state.brandKit = saved;
      applyBrandKitToUI();
      toast("Brand Kit saved", "ok");
    } catch (err) {
      toast(err.message, "err");
    }
  }

  // ---------------- Export ----------------
  async function startExport(all = false) {
    const clip = activeClip();
    if (!state.project) return;
    if (isDemo()) {
      toast("Choose a real video file on Home to export MP4, SRT & XML.", "err");
      return;
    }
    if (!all && !clip) return;
    const outdir = $("exp-outdir").value.trim() || state.project.default_outdir || "clips";
    const body = all ? { outdir } : { clip_id: clip.id, outdir, settings: clip.settings };
    $("btn-export-one").disabled = true;
    $("btn-export-all").disabled = true;
    $("btn-nav-export-all").disabled = true;
    $("exp-progress").classList.remove("hidden");
    $("exp-results").classList.add("hidden");
    $("exp-stage").textContent = "Starting FFmpeg render...";
    $("exp-pct").textContent = "0%";
    $("exp-fill").style.width = "4%";

    try {
      const { job } = await api(all ? "/api/export-all" : "/api/export", {
        method: "POST",
        body: JSON.stringify(body),
      });
      state.activeExportJobId = job.id;
      pollExportJob(job.id);
    } catch (err) {
      toast(err.message, "err");
      resetExportButtons();
      $("exp-progress").classList.add("hidden");
    }
  }

  function resetExportButtons() {
    $("btn-export-one").disabled = false;
    $("btn-export-all").disabled = false;
    $("btn-nav-export-all").disabled = false;
  }

  async function pollExportJob(jid, errCount = 0) {
    if (state.activeExportJobId !== jid) return;
    try {
      const j = await api(`/api/jobs/${jid}`, { timeoutMs: 12000 });
      $("exp-stage").textContent = j.stage || "Rendering...";
      $("exp-pct").textContent = `${j.progress}%`;
      $("exp-fill").style.width = `${Math.max(4, j.progress)}%`;

      if (j.status === "running") {
        setTimeout(() => pollExportJob(jid, 0), 650);
      } else if (j.status === "done" && j.result) {
        state.activeExportJobId = null;
        resetExportButtons();
        $("exp-progress").classList.add("hidden");
        renderExportResults(j.result);
        toast(`Exported ${j.result.exported.length} clip(s)!`, "ok");
      } else {
        state.activeExportJobId = null;
        resetExportButtons();
        $("exp-progress").classList.add("hidden");
        toast(j.error || (j.status === "cancelled" ? "Export cancelled" : "Export failed"), j.status === "cancelled" ? "" : "err");
      }
    } catch (_) {
      const nextErr = errCount + 1;
      if (nextErr <= 10) {
        if (nextErr >= 3) $("exp-stage").textContent = `Reconnecting (${nextErr}/10)...`;
        setTimeout(() => pollExportJob(jid, nextErr), Math.min(3000, 900 * nextErr));
        return;
      }
      state.activeExportJobId = null;
      resetExportButtons();
      $("exp-progress").classList.add("hidden");
      toast("Lost connection to local server during export.", "err");
    }
  }

  function renderExportResults(result) {
    const box = $("exp-results");
    const items = (result.exported || []).map((item) => {
      const links = [];
      if (item.files.mp4) {
        links.push(`<a class="exp-dl" href="${escHtml(item.files.mp4.url)}" download>MP4 (${fmtBytes(item.files.mp4.size)})</a>`);
      }
      if (item.files.srt) {
        links.push(`<a class="exp-dl sec" href="${escHtml(item.files.srt.url)}" download>.SRT</a>`);
      }
      if (item.files.xml) {
        links.push(`<a class="exp-dl sec" href="${escHtml(item.files.xml.url)}" download>.FCPXML</a>`);
      }
      if (item.files.caption_txt) {
        links.push(`<a class="exp-dl sec" href="${escHtml(item.files.caption_txt.url)}" download>Post .TXT</a>`);
      }
      return `
        <div class="exp-res-item">
          <div><strong>${escHtml(item.title)}</strong> <span class="muted">(${fmtTime(item.duration)})</span></div>
          <div class="exp-res-links">${links.join("")}</div>
        </div>
      `;
    }).join("");

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span style="color:#34d399;font-weight:700;">Export complete</span>
        <button id="btn-open-outdir" class="btn btn-secondary btn-xs" type="button">Open folder</button>
      </div>
      <div class="muted tiny-txt" style="word-break:break-all;">${escHtml(result.outdir)}</div>
      ${items}
    `;
    box.classList.remove("hidden");
    const ob = $("btn-open-outdir");
    if (ob) {
      ob.addEventListener("click", async () => {
        try {
          await api("/api/open-folder", { method: "POST", body: JSON.stringify({ path: result.outdir }) });
        } catch (err) {
          toast(err.message, "err");
        }
      });
    }
  }

  // ---------------- Event Wiring ----------------
  function switchRightTab(tab) {
    document.querySelectorAll(".insp-tab").forEach((b) => b.classList.toggle("active", b.dataset.rtab === tab));
    ["reframe", "captions", "pacing", "brand", "export"].forEach((k) => {
      $(`rpanel-${k}`).classList.toggle("hidden", k !== tab);
    });
  }

  function wireEvents() {
    // Topbar
    $("btn-home-logo").addEventListener("click", () => showView("home"));
    $("btn-nav-new").addEventListener("click", () => showView("home"));
    $("btn-nav-demo").addEventListener("click", openDemoStudio);
    $("btn-open-demo").addEventListener("click", openDemoStudio);
    $("btn-nav-brand").addEventListener("click", async () => {
      if (!state.project) await openDemoStudio();
      showView("editor");
      switchRightTab("brand");
    });
    $("btn-nav-export-all").addEventListener("click", () => {
      switchRightTab("export");
      startExport(true);
    });

    // Dropzone
    const dz = $("dropzone");
    $("btn-choose-file").addEventListener("click", (e) => { e.stopPropagation(); chooseVideoFile(); });
    $("btn-change-file").addEventListener("click", (e) => { e.stopPropagation(); chooseVideoFile(); });
    dz.addEventListener("click", () => chooseVideoFile());
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag-over"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("drag-over"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("drag-over");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) uploadFileBrowser(file);
    });
    $("file-input").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) uploadFileBrowser(file);
    });

    $("btn-yt-import").addEventListener("click", importYoutubeUrl);
    $("btn-yt-cancel").addEventListener("click", cancelYoutubeImport);
    $("yt-url").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        importYoutubeUrl();
      }
    });
    $("yt-url").addEventListener("input", () => {
      if ($("yt-status").classList.contains("err")) setYtStatus("");
    });
    $("btn-find-clips").addEventListener("click", startAnalysis);

    // Cancel analysis
    $("btn-cancel-job").addEventListener("click", async () => {
      if (!state.activeJobId) { showView("home"); return; }
      $("btn-cancel-job").disabled = true;
      await api(`/api/jobs/${state.activeJobId}/cancel`, { method: "POST" }).catch(() => {});
    });

    // Left tabs
    document.querySelectorAll(".seg-tab").forEach((b) => {
      b.addEventListener("click", () => {
        const k = b.dataset.ltab;
        document.querySelectorAll(".seg-tab").forEach((x) => x.classList.toggle("active", x.dataset.ltab === k));
        $("lpanel-clips").classList.toggle("hidden", k !== "clips");
        $("lpanel-transcript").classList.toggle("hidden", k !== "transcript");
      });
    });
    $("tx-search").addEventListener("input", renderTranscriptSearch);
    $("btn-mc-in").addEventListener("click", () => { $("mc-start").value = fmtTime(currentTime()); });
    $("btn-mc-out").addEventListener("click", () => { $("mc-end").value = fmtTime(currentTime()); });
    $("btn-mc-add").addEventListener("click", async () => {
      const sa = parseTime($("mc-start").value);
      const sb = parseTime($("mc-end").value);
      if (sa == null || sb == null || sb <= sa + 0.5) {
        toast("Enter valid start and end times (e.g. 0:10 -> 0:40).", "err");
        return;
      }
      try {
        const res = await api("/api/project/clips", {
          method: "POST",
          body: JSON.stringify({ start: sa, end: sb }),
        });
        state.project = res.project;
        renderClipsList();
        selectClip(res.clip_id, true);
        $("ltab-clips").click();
        toast("Manual clip added!", "ok");
      } catch (err) {
        toast(err.message, "err");
      }
    });

    // Right inspector tabs
    document.querySelectorAll(".insp-tab").forEach((b) => {
      b.addEventListener("click", () => switchRightTab(b.dataset.rtab));
    });

    // Editable title & social caption
    $("ed-title").addEventListener("input", () => {
      const clip = activeClip();
      if (!clip) return;
      clip.title = $("ed-title").value;
      const cardTitle = document.querySelector(`.clip-card[data-cid="${CSS.escape(clip.id)}"] .cc-title`);
      if (cardTitle) cardTitle.textContent = clip.title;
      scheduleClipPatch(clip.id, { title: clip.title });
    });
    $("ed-social").addEventListener("input", () => {
      const clip = activeClip();
      if (!clip) return;
      clip.social_caption = $("ed-social").value;
      updateSocialStats();
      scheduleClipPatch(clip.id, { social_caption: clip.social_caption });
    });
    document.querySelectorAll("#social-plat-pills .mini-pill").forEach((b) => {
      b.addEventListener("click", () => regenerateSocialCaption({ platform: b.dataset.plat }));
    });
    $("sel-social-tone").addEventListener("change", () => {
      regenerateSocialCaption({ tone: $("sel-social-tone").value });
    });
    $("btn-remix-caption").addEventListener("click", () => {
      regenerateSocialCaption({ remix: true });
    });
    $("btn-copy-tags").addEventListener("click", async () => {
      const tags = ($("ed-social").value || "").match(/#[a-zA-Z0-9_]+/g) || [];
      if (!tags.length) { toast("No hashtags in caption yet."); return; }
      const joined = tags.join(" ");
      try {
        await navigator.clipboard.writeText(joined);
        toast(`Copied ${tags.length} hashtags!`, "ok");
      } catch (_) {
        toast(joined);
      }
    });
    $("btn-copy-caption").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("ed-social").value);
        toast("Copied post caption & hashtags!", "ok");
      } catch (_) {
        $("ed-social").select();
        document.execCommand("copy");
        toast("Copied post caption!", "ok");
      }
    });

    // Video playback events
    const vm = $("vid-main"), vb = $("vid-bg"), va = $("vid-aux");
    vm.addEventListener("timeupdate", () => {
      const clip = activeClip();
      if (!clip || isDemo()) return;
      if (state.playing && vm.currentTime >= clip.end) {
        seekTo(clip.start);
        return;
      }
      // Keep synced layers tight
      if (!vb.classList.contains("hidden") && Math.abs(vb.currentTime - vm.currentTime) > 0.18) {
        try { vb.currentTime = vm.currentTime; } catch (_) {}
      }
      if (!va.classList.contains("hidden") && Math.abs(va.currentTime - vm.currentTime) > 0.18) {
        try { va.currentTime = vm.currentTime; } catch (_) {}
      }
      updatePlaybackUI();
    });
    vm.addEventListener("loadedmetadata", () => {
      const clip = activeClip();
      if (clip) seekTo(clip.start);
    });
    vm.addEventListener("ended", () => pausePlayback());

    $("btn-play").addEventListener("click", togglePlayback);
    $("btn-restart").addEventListener("click", () => {
      const clip = activeClip();
      if (clip) seekTo(clip.start);
    });
    $("scrub").addEventListener("input", () => {
      const clip = activeClip();
      if (!clip) return;
      const frac = parseInt($("scrub").value, 10) / 1000;
      seekTo(clip.start + frac * (clip.end - clip.start));
    });
    $("btn-mute").addEventListener("click", () => {
      vm.muted = !vm.muted;
      $("btn-mute").style.opacity = vm.muted ? "0.45" : "1";
    });
    $("btn-safe-zones").addEventListener("click", () => {
      state.safeZones = !state.safeZones;
      $("safe-zones").classList.toggle("hidden", !state.safeZones);
      $("btn-safe-zones").classList.toggle("active-toggle", state.safeZones);
    });

    // Quick trim nudge buttons
    $("btn-in-minus").addEventListener("click", () => { const c = activeClip(); if (c) setClipBoundary("start", c.start - 0.5); });
    $("btn-in-plus").addEventListener("click", () => { const c = activeClip(); if (c) setClipBoundary("start", c.start + 0.5); });
    $("btn-out-minus").addEventListener("click", () => { const c = activeClip(); if (c) setClipBoundary("end", c.end - 0.5); });
    $("btn-out-plus").addEventListener("click", () => { const c = activeClip(); if (c) setClipBoundary("end", c.end + 0.5); });

    // Word toolbar buttons
    $("btn-word-in").addEventListener("click", () => {
      const c = activeClip();
      if (c && state.selectedWordIdx != null && c.words[state.selectedWordIdx]) {
        setClipBoundary("start", Math.max(0, c.words[state.selectedWordIdx].start - 0.08));
        toast("Clip start snapped to word");
      }
    });
    $("btn-word-out").addEventListener("click", () => {
      const c = activeClip();
      if (c && state.selectedWordIdx != null && c.words[state.selectedWordIdx]) {
        setClipBoundary("end", c.words[state.selectedWordIdx].end + 0.12);
        toast("Clip end snapped to word");
      }
    });
    $("btn-word-edit").addEventListener("click", () => {
      if (state.selectedWordIdx != null) editWordAt(state.selectedWordIdx);
    });
    $("btn-word-del").addEventListener("click", () => {
      const c = activeClip();
      if (c && state.selectedWordIdx != null && c.words[state.selectedWordIdx]) {
        c.words[state.selectedWordIdx].deleted = !c.words[state.selectedWordIdx].deleted;
        renderWordStrip();
        updateCaptionOverlay();
        scheduleClipPatch(c.id, { words: c.words });
      }
    });

    // Drag-to-adjust horizontal focus directly on preview
    const pf = $("preview-frame");
    pf.addEventListener("pointerdown", (e) => {
      const c = activeClip();
      if (!c) return;
      const rf = (c.settings && c.settings.reframe) || "fit+blur";
      if (!["auto", "active-speaker", "smart-crop", "center-crop", "split-screen"].includes(rf)) return;
      state.dragging = true;
      state.dragStartX = e.clientX;
      state.dragStartOffset = Number((c.settings && c.settings.crop_offset) || 0);
      pf.classList.add("dragging");
      pf.setPointerCapture(e.pointerId);
      $("drag-hud").classList.remove("hidden");
    });
    pf.addEventListener("pointermove", (e) => {
      if (!state.dragging) return;
      const dx = e.clientX - state.dragStartX;
      const w = pf.getBoundingClientRect().width || 300;
      const next = Math.max(-1, Math.min(1, state.dragStartOffset - (dx / w) * 1.6));
      const pct = Math.round(next * 100);
      $("drag-hud").textContent = `Pan: ${pct > 0 ? "+" : ""}${pct}%`;
      updateClipSetting({ crop_offset: Math.round(next * 1000) / 1000 });
    });
    const endDrag = () => {
      if (!state.dragging) return;
      state.dragging = false;
      pf.classList.remove("dragging");
      $("drag-hud").classList.add("hidden");
    };
    pf.addEventListener("pointerup", endDrag);
    pf.addEventListener("pointercancel", endDrag);

    // Reframe controls
    document.querySelectorAll("#aspect-pills .pill-btn").forEach((b) => {
      b.addEventListener("click", () => updateClipSetting({ aspect: b.dataset.aspect }));
    });
    document.querySelectorAll("#reframe-grid .mode-card").forEach((b) => {
      b.addEventListener("click", () => updateClipSetting({ reframe: b.dataset.reframe }));
    });
    $("sl-pan").addEventListener("input", () => {
      updateClipSetting({ crop_offset: parseInt($("sl-pan").value, 10) / 100 });
    });
    $("btn-reset-pan").addEventListener("click", () => updateClipSetting({ crop_offset: 0 }));
    $("sel-cam-corner").addEventListener("change", () => updateClipSetting({ cam_corner: $("sel-cam-corner").value }));
    $("btn-apply-reframe-all").addEventListener("click", () => {
      const c = activeClip();
      if (!c) return;
      const s = c.settings || {};
      updateClipSetting({ aspect: s.aspect, reframe: s.reframe, cam_corner: s.cam_corner }, true);
      toast("Applied reframe to all clips", "ok");
    });

    // Caption controls
    document.querySelectorAll("#caption-grid .cap-card").forEach((b) => {
      b.addEventListener("click", () => updateClipSetting({ caption_style: b.dataset.style }));
    });
    $("sl-fsize").addEventListener("input", () => updateClipSetting({ font_size: parseInt($("sl-fsize").value, 10) }));
    $("sl-mv").addEventListener("input", () => updateClipSetting({ margin_v: parseInt($("sl-mv").value, 10) }));
    $("sl-wpc").addEventListener("input", () => updateClipSetting({ words_per_chunk: parseInt($("sl-wpc").value, 10) }));
    $("chk-upper").addEventListener("change", () => updateClipSetting({ uppercase: $("chk-upper").checked }));
    $("btn-apply-cap-all").addEventListener("click", () => {
      const c = activeClip();
      if (!c) return;
      const s = c.settings || {};
      updateClipSetting({
        caption_style: s.caption_style,
        font_size: s.font_size,
        margin_v: s.margin_v,
        words_per_chunk: s.words_per_chunk,
        uppercase: s.uppercase,
      }, true);
      toast("Applied caption style to all clips", "ok");
    });

    // Pacing controls
    $("chk-silences").addEventListener("change", () => updateClipSetting({ remove_silences: $("chk-silences").checked }));
    $("sl-silmin").addEventListener("input", () => updateClipSetting({ silence_min_s: parseInt($("sl-silmin").value, 10) / 100 }));
    $("chk-fillers").addEventListener("change", () => updateClipSetting({ remove_fillers: $("chk-fillers").checked }));
    $("chk-zoom").addEventListener("change", () => updateClipSetting({ punch_zoom: $("chk-zoom").checked }));
    $("chk-teaser").addEventListener("change", () => updateClipSetting({ hook_teaser: $("chk-teaser").checked }));
    $("chk-loudnorm").addEventListener("change", () => updateClipSetting({ loudnorm: $("chk-loudnorm").checked }));
    $("btn-apply-pacing-all").addEventListener("click", () => {
      const c = activeClip();
      if (!c) return;
      const s = c.settings || {};
      updateClipSetting({
        remove_silences: s.remove_silences,
        silence_min_s: s.silence_min_s,
        remove_fillers: s.remove_fillers,
        punch_zoom: s.punch_zoom,
        hook_teaser: s.hook_teaser,
        loudnorm: s.loudnorm,
      }, true);
      toast("Applied pacing to all clips", "ok");
    });

    // Brand Kit controls (live preview + explicit save)
    const liveBrand = () => {
      state.brandKit = readBrandFromUI();
      $("lbl-bk-size").textContent = `${state.brandKit.logo_size_pct}%`;
      $("lbl-bk-op").textContent = `${Math.round(state.brandKit.logo_opacity * 100)}%`;
      updateLogoOverlay();
      updateCaptionOverlay();
    };
    ["bk-pos", "bk-size", "bk-op", "bk-prim", "bk-accent", "bk-box", "bk-font-custom"].forEach((id) => {
      $(id).addEventListener("input", liveBrand);
    });
    $("bk-font-preset").addEventListener("change", () => {
      $("bk-font-custom").classList.toggle("hidden", $("bk-font-preset").value !== "__custom__");
      liveBrand();
    });
    $("btn-bk-save").addEventListener("click", saveBrandKit);

    $("btn-bk-upload").addEventListener("click", async () => {
      if (state.meta && state.meta.capabilities && state.meta.capabilities.native_dialog) {
        try {
          const res = await api("/api/brand/pick-logo", { method: "POST" });
          if (res.available) {
            if (res.brand_kit) {
              state.brandKit = res.brand_kit;
              applyBrandKitToUI();
              toast("Logo updated!", "ok");
            }
            return;
          }
        } catch (_) {}
      }
      $("logo-file-input").value = "";
      $("logo-file-input").click();
    });
    $("logo-file-input").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const res = await fetch(`/api/brand/logo?name=${encodeURIComponent(f.name)}`, {
          method: "POST",
          body: f,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Logo upload failed");
        state.brandKit = data.brand_kit;
        applyBrandKitToUI();
        toast("Logo uploaded!", "ok");
      } catch (err) {
        toast(err.message, "err");
      }
    });
    $("btn-bk-clear").addEventListener("click", async () => {
      try {
        const saved = await api("/api/brand", { method: "POST", body: JSON.stringify({ clear_logo: true }) });
        state.brandKit = saved;
        applyBrandKitToUI();
        toast("Logo removed");
      } catch (err) {
        toast(err.message, "err");
      }
    });

    // Export controls
    $("btn-exp-browse").addEventListener("click", async () => {
      try {
        const res = await api("/api/pick-folder", { method: "POST" });
        if (res.available && res.path) $("exp-outdir").value = res.path;
        else if (!res.available) toast("Type the output folder path directly.");
      } catch (_) {}
    });
    document.querySelectorAll("#quality-pills .pill-btn").forEach((b) => {
      b.addEventListener("click", () => updateClipSetting({ quality: b.dataset.quality }));
    });
    $("exp-srt").addEventListener("change", () => updateClipSetting({ export_srt: $("exp-srt").checked }));
    $("exp-xml").addEventListener("change", () => updateClipSetting({ export_xml: $("exp-xml").checked }));
    $("exp-txt").addEventListener("change", () => updateClipSetting({ export_caption_txt: $("exp-txt").checked }));
    $("btn-export-one").addEventListener("click", () => startExport(false));
    $("btn-export-all").addEventListener("click", () => startExport(true));
    $("btn-exp-cancel").addEventListener("click", async () => {
      if (state.activeExportJobId) {
        await api(`/api/jobs/${state.activeExportJobId}/cancel`, { method: "POST" }).catch(() => {});
      }
    });

    // Keyboard shortcuts in editor
    window.addEventListener("keydown", (e) => {
      if ($("view-editor").classList.contains("hidden")) return;
      const tag = (e.target && e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.code === "Space") { e.preventDefault(); togglePlayback(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); seekTo(currentTime() - 2); }
      else if (e.key === "ArrowRight") { e.preventDefault(); seekTo(currentTime() + 2); }
      else if (e.key === "i" || e.key === "I") { $("btn-word-in").click(); }
      else if (e.key === "o" || e.key === "O") { $("btn-word-out").click(); }
    });

    window.addEventListener("resize", () => {
      if ($("view-editor").classList.contains("hidden")) return;
      if (state.resizeRaf) return;
      state.resizeRaf = requestAnimationFrame(() => {
        state.resizeRaf = null;
        updateCaptionOverlay(true);
      });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden && state.playing) pausePlayback();
      if (document.hidden) stopAnimCanvasLoop();
      else if ($("view-animator") && !$("view-animator").classList.contains("hidden")) startAnimCanvasLoop();
    });

    // Dynamic YouTube / Twitch source icon & pill
    if ($("yt-url")) {
      $("yt-url").addEventListener("input", updateLinkSourceBadge);
      $("yt-url").addEventListener("paste", () => setTimeout(updateLinkSourceBadge, 0));
    }

    // Topbar section switcher (Clipper | AI Animator)
    if ($("btn-mode-clipper")) {
      $("btn-mode-clipper").addEventListener("click", () => {
        if (state.project) showView("editor");
        else showView("home");
      });
    }
    if ($("btn-mode-animator")) {
      $("btn-mode-animator").addEventListener("click", () => showView("animator"));
    }
    if ($("btn-anim-back-clipper")) {
      $("btn-anim-back-clipper").addEventListener("click", () => {
        if (state.project) showView("editor");
        else showView("home");
      });
    }

    wireAnimatorEvents();
  }

  // ---------------- AI Animation Studio ----------------
  const animState = {
    loaded: false,
    meta: null,
    mode: "single", // "single" | "storyboard"
    style: "3d",
    aspect: "9:16",
    refId: "",
    refUrl: "",
    refName: "",
    refImgEl: null,
    scenes: [
      { prompt: "A cute 3D animated hedgehog in a straw hat watering a big pink flower bud in a sunny garden.", narration: "Every big bloom starts with one tiny act of patience.", style: "3d", camera: "push-in", transition: "cut", duration: 5 },
      { prompt: "Sparkly pollen floats through warm golden sun rays as the flower blooms bright pink.", narration: "Watch how magic wakes up the entire garden.", style: "3d", camera: "orbit", transition: "crossfade", duration: 5 },
    ],
    history: [],
    activeResult: null,
    jobId: null,
    lastLogCount: 0,
    playing: true,
    rafId: null,
    t0: 0,
    elapsed: 0,
    stageMode: "live", // "live" | "result"
  };

  function animDims(aspect, res) {
    const ratios = { "9:16": [9, 16], "16:9": [16, 9], "3:4": [3, 4], "4:3": [4, 3], "1:1": [1, 1], "21:9": [21, 9] };
    const tiers = { "720p": [720, 1280], "1080p": [1080, 1920], "2k": [1440, 2560], "4k": [2160, 3840] };
    const [rw, rh] = ratios[aspect] || [9, 16];
    const [sh, ml] = tiers[res] || [1080, 1920];
    let w, h;
    if (rw <= rh) { w = sh; h = Math.round(sh * (rh / rw)); if (h > ml) { h = ml; w = Math.round(h * (rw / rh)); } }
    else { h = sh; w = Math.round(sh * (rw / rh)); if (w > ml) { w = ml; h = Math.round(w * (rh / rw)); } }
    return [Math.floor(w / 2) * 2, Math.floor(h / 2) * 2];
  }

  function updateAnimDimLabels() {
    const res = ($("anim-resolution") && $("anim-resolution").value) || "1080p";
    const fps = ($("anim-fps") && $("anim-fps").value) || "24";
    const [w, h] = animDims(animState.aspect, res);
    if ($("anim-dim-label")) $("anim-dim-label").textContent = `${w} × ${h} · ${fps} fps`;
    const stObj = animState.meta && animState.meta.styles.find((s) => s.id === animState.style);
    if ($("anim-stage-badge")) $("anim-stage-badge").textContent = `${animState.aspect} · ${stObj ? stObj.name : animState.style.toUpperCase()}`;
    // Resize preview canvas to match selected aspect ratio
    const cv = $("anim-preview-canvas");
    if (cv) {
      const maxH = 440, maxW = 480;
      const sc = Math.min(maxW / w, maxH / h);
      const cw = Math.max(180, Math.round(w * sc));
      const ch = Math.max(180, Math.round(h * sc));
      if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    }
  }

  function updateVoiceEstimate() {
    const txt = animState.mode === "storyboard"
      ? animState.scenes.map((s) => s.narration || "").join(" ").trim()
      : ($("anim-narration") ? $("anim-narration").value.trim() : "");
    const words = txt ? txt.split(/\s+/).length : 0;
    const spd = parseFloat(($("anim-voice-speed") && $("anim-voice-speed").value) || "1.0") || 1.0;
    const sec = words ? Math.max(1.5, (words / (2.55 * spd))) : 0;
    const vSel = $("anim-voice") ? $("anim-voice").value : "none";
    if ($("anim-voice-est")) {
      $("anim-voice-est").textContent = vSel === "none" ? "Voiceover off" : (words ? `${words} words · ~${sec.toFixed(1)}s` : "Type narration script");
    }
  }

  async function ensureAnimatorLoaded() {
    if (animState.loaded) return;
    try {
      const meta = await api("/api/animator/meta");
      animState.meta = meta;
      animState.loaded = true;
      animState.history = meta.history || [];

      // Models
      const mSel = $("anim-model");
      mSel.innerHTML = "";
      meta.models.forEach((m) => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = `${m.name} [${m.badge}]`;
        mSel.appendChild(opt);
      });
      updateAnimModelMeta();

      // Presets
      const pGrid = $("anim-presets-grid");
      pGrid.innerHTML = "";
      meta.presets.forEach((p) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "preset-chip";
        btn.innerHTML = `<div class="preset-swatch" style="background:${p.grad}"><span>${p.style}</span></div>` +
          `<div class="preset-title"></div><div class="preset-meta">${p.aspect} · ${p.duration}s</div>`;
        btn.querySelector(".preset-title").textContent = p.title;
        btn.addEventListener("click", () => applyAnimPreset(p));
        pGrid.appendChild(btn);
      });

      // Style cards
      const sGrid = $("anim-styles-grid");
      sGrid.innerHTML = "";
      meta.styles.forEach((st) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "style-card" + (st.id === animState.style ? " active" : "");
        btn.dataset.style = st.id;
        btn.title = st.desc;
        btn.innerHTML = `<div class="style-card-swatch" style="background:${st.grad}"><span class="style-card-badge"></span></div><div class="style-card-name"></div>`;
        btn.querySelector(".style-card-badge").textContent = st.badge;
        btn.querySelector(".style-card-name").textContent = st.name;
        btn.addEventListener("click", () => selectAnimStyle(st.id));
        sGrid.appendChild(btn);
      });

      // Aspect pills
      const aRow = $("anim-aspect-pills");
      aRow.innerHTML = "";
      meta.aspects.forEach((a) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "pill-btn" + (a.key === animState.aspect ? " active" : "");
        b.dataset.aspect = a.key;
        b.textContent = a.key;
        b.title = a.label;
        b.addEventListener("click", () => {
          animState.aspect = a.key;
          aRow.querySelectorAll(".pill-btn").forEach((x) => x.classList.toggle("active", x.dataset.aspect === a.key));
          updateAnimDimLabels();
        });
        aRow.appendChild(b);
      });

      // Select dropdowns
      const fillSel = (id, list, valKey, txtKey, defVal) => {
        const el = $(id);
        el.innerHTML = "";
        list.forEach((it) => {
          const o = document.createElement("option");
          o.value = it[valKey];
          o.textContent = it[txtKey];
          el.appendChild(o);
        });
        if (defVal !== undefined) el.value = defVal;
      };
      fillSel("anim-camera", meta.cameras, "key", "label", "push-in");
      fillSel("anim-soundtrack", meta.soundtracks, "key", "label", "cozy");
      fillSel("anim-resolution", meta.resolutions, "key", "label", "1080p");
      const capList = meta.caption_styles.map((k) => ({ key: k, label: k === "off" ? "Off (no captions)" : k[0].toUpperCase() + k.slice(1) }));
      fillSel("anim-caption-style", capList, "key", "label", "bold");

      const vSel = $("anim-voice");
      vSel.innerHTML = "";
      meta.voices.forEach((v) => {
        const o = document.createElement("option");
        o.value = v.id;
        o.textContent = v.id === "none" ? v.name : `${v.name} (${v.tag})`;
        vSel.appendChild(o);
      });
      vSel.value = "en-US-AriaNeural";

      $("anim-outdir").value = meta.default_outdir || "";
      updateKeyLabels(meta.keys || {});

      // Pre-load first showcase prompt so Live Preview immediately looks alive!
      if (!$("anim-prompt").value.trim() && meta.presets && meta.presets[0]) {
        applyAnimPreset(meta.presets[0], true);
      }
      const caps = meta.capabilities || {};
      if ($("anim-cap-badge")) {
        $("anim-cap-badge").textContent = caps.animator_render
          ? `Local Ultra ready · ${caps.edge_tts ? "Neural voices + " : ""}${caps.offline_sapi ? "Offline SAPI" : "Audio synth"}`
          : "Interactive Live Preview mode (install/run ClipForge.exe for MP4 rendering)";
      }
      renderStoryboardList();
      renderAnimHistory();
      updateAnimDimLabels();
      updateVoiceEstimate();
    } catch (e) {
      toast("Could not load AI Animator metadata: " + e.message, "err");
    }
  }

  function updateAnimModelMeta() {
    if (!animState.meta) return;
    const id = $("anim-model").value;
    const m = animState.meta.models.find((x) => x.id === id);
    if (!m) return;
    $("anim-model-badge").textContent = m.badge;
    $("anim-model-desc").textContent = m.desc;
  }

  function selectAnimStyle(styleId) {
    animState.style = styleId;
    document.querySelectorAll("#anim-styles-grid .style-card").forEach((c) => {
      c.classList.toggle("active", c.dataset.style === styleId);
    });
    const st = animState.meta && animState.meta.styles.find((s) => s.id === styleId);
    if ($("anim-style-label") && st) $("anim-style-label").textContent = `${st.name} — ${st.desc}`;
    if (styleId === "claymation" && $("anim-fps")) $("anim-fps").value = "12";
    updateAnimDimLabels();
  }

  function applyAnimPreset(p, silent = false) {
    setAnimTab("single");
    $("anim-prompt").value = p.prompt;
    $("anim-narration").value = p.narration || "";
    selectAnimStyle(p.style);
    animState.aspect = p.aspect || "9:16";
    document.querySelectorAll("#anim-aspect-pills .pill-btn").forEach((x) => x.classList.toggle("active", x.dataset.aspect === animState.aspect));
    if ($("anim-camera") && p.camera) $("anim-camera").value = p.camera;
    if ($("anim-soundtrack") && p.soundtrack) $("anim-soundtrack").value = p.soundtrack;
    if ($("anim-voice") && p.voice) $("anim-voice").value = p.voice;
    if ($("anim-duration") && p.duration) {
      $("anim-duration").value = String(p.duration);
      $("lbl-anim-dur").textContent = `${p.duration}s`;
      document.querySelectorAll(".anim-dur-chips .mini-pill").forEach((b) => b.classList.toggle("active", Number(b.dataset.dur) === Number(p.duration)));
    }
    setAnimStageMode("live");
    updateAnimDimLabels();
    updateVoiceEstimate();
    if (!silent) toast(`Loaded preset: ${p.title}`, "ok");
  }

  function setAnimTab(mode) {
    animState.mode = mode;
    $("btn-tab-single").classList.toggle("active", mode === "single");
    $("btn-tab-storyboard").classList.toggle("active", mode === "storyboard");
    $("anim-single-panel").classList.toggle("hidden", mode !== "single");
    $("anim-storyboard-panel").classList.toggle("hidden", mode !== "storyboard");
    updateVoiceEstimate();
  }

  function setAnimStageMode(mode) {
    animState.stageMode = mode;
    const isRes = mode === "result" && animState.activeResult && animState.activeResult.video_url;
    $("btn-stage-live").classList.toggle("active", !isRes);
    $("btn-stage-result").classList.toggle("active", isRes);
    $("anim-preview-canvas").classList.toggle("hidden", isRes);
    $("anim-stage-caption").classList.toggle("hidden", isRes);
    $("anim-result-video").classList.toggle("hidden", !isRes);
    $("btn-anim-play-preview").classList.toggle("hidden", isRes);
    if (isRes) {
      stopAnimCanvasLoop();
      const v = $("anim-result-video");
      if (v.src !== location.origin + animState.activeResult.video_url) {
        v.src = animState.activeResult.video_url;
      }
      v.play().catch(() => {});
    } else {
      try { $("anim-result-video").pause(); } catch (_) {}
      if ($("view-animator") && !$("view-animator").classList.contains("hidden")) {
        startAnimCanvasLoop();
      }
    }
  }

  function renderStoryboardList() {
    const wrap = $("anim-scenes-list");
    if (!wrap || !animState.meta) return;
    wrap.innerHTML = "";
    animState.scenes.forEach((sc, idx) => {
      const card = document.createElement("div");
      card.className = "sb-scene";
      const styleOpts = animState.meta.styles.map((s) => `<option value="${s.id}" ${s.id === sc.style ? "selected" : ""}>${s.name}</option>`).join("");
      const camOpts = animState.meta.cameras.map((c) => `<option value="${c.key}" ${c.key === sc.camera ? "selected" : ""}>${c.label}</option>`).join("");
      const trOpts = animState.meta.transitions.map((t) => `<option value="${t.key}" ${t.key === sc.transition ? "selected" : ""}>${t.label}</option>`).join("");
      card.innerHTML = `
        <div class="sb-head">
          <span class="sb-num">Scene ${idx + 1}</span>
          <div class="anim-inline-actions">
            ${animState.scenes.length > 1 ? `<button type="button" class="link-btn danger-txt sb-del">Remove</button>` : ""}
          </div>
        </div>
        <textarea class="textarea sb-prompt" rows="2" placeholder="Visual scene prompt..."></textarea>
        <input type="text" class="input input-xs sb-narr" placeholder="Optional narration line for this scene...">
        <div class="sb-grid">
          <select class="select select-xs sb-style" title="Scene style">${styleOpts}</select>
          <select class="select select-xs sb-cam" title="Camera motion">${camOpts}</select>
          <select class="select select-xs sb-tr" title="Transition in" ${idx === 0 ? "disabled" : ""}>${trOpts}</select>
          <input type="number" class="input input-xs sb-dur" min="3" max="20" step="0.5" value="${sc.duration}" title="Duration (sec)">
        </div>`;
      card.querySelector(".sb-prompt").value = sc.prompt || "";
      card.querySelector(".sb-narr").value = sc.narration || "";
      card.querySelector(".sb-prompt").addEventListener("input", (e) => { sc.prompt = e.target.value; });
      card.querySelector(".sb-narr").addEventListener("input", (e) => { sc.narration = e.target.value; updateVoiceEstimate(); });
      card.querySelector(".sb-style").addEventListener("change", (e) => { sc.style = e.target.value; });
      card.querySelector(".sb-cam").addEventListener("change", (e) => { sc.camera = e.target.value; });
      card.querySelector(".sb-tr").addEventListener("change", (e) => { sc.transition = e.target.value; });
      card.querySelector(".sb-dur").addEventListener("change", (e) => { sc.duration = Math.max(3, Math.min(20, parseFloat(e.target.value) || 5)); });
      const del = card.querySelector(".sb-del");
      if (del) del.addEventListener("click", () => { animState.scenes.splice(idx, 1); renderStoryboardList(); updateVoiceEstimate(); });
      wrap.appendChild(card);
    });
  }

  function updateKeyLabels(keys) {
    const f = keys.fal || {};
    const o = keys.openai || {};
    if ($("lbl-key-fal")) $("lbl-key-fal").textContent = f.configured ? `(saved ${f.hint})` : "(not set)";
    if ($("lbl-key-openai")) $("lbl-key-openai").textContent = o.configured ? `(saved ${o.hint})` : "(not set)";
  }

  async function uploadAnimRefFile(file) {
    if (!file) return;
    try {
      const resp = await fetch(`/api/animator/upload-ref?name=${encodeURIComponent(file.name)}`, {
        method: "POST",
        body: file,
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Upload failed");
      setAnimRef(data);
      toast(`Attached reference image: ${data.name}`, "ok");
    } catch (e) {
      toast(e.message, "err");
    }
  }

  function setAnimRef(data) {
    if (!data || !data.ref_id) {
      animState.refId = ""; animState.refUrl = ""; animState.refName = ""; animState.refImgEl = null;
      $("anim-ref-empty").classList.remove("hidden");
      $("anim-ref-loaded").classList.add("hidden");
      return;
    }
    animState.refId = data.ref_id;
    animState.refUrl = data.url;
    animState.refName = data.name;
    $("anim-ref-thumb").src = data.url;
    $("anim-ref-name").textContent = data.name;
    $("anim-ref-empty").classList.add("hidden");
    $("anim-ref-loaded").classList.remove("hidden");
    const im = new Image();
    im.onload = () => { animState.refImgEl = im; };
    im.src = data.url;
  }

  let voicePreviewSeq = 0;
  async function previewAnimatorVoice() {
    const voice = $("anim-voice").value;
    if (!voice || voice === "none") {
      toast("Pick a narrator voice first.", "err");
      return;
    }
    const seq = ++voicePreviewSeq;
    try { $("anim-voice-audio").pause(); } catch (_) {}
    if ("speechSynthesis" in window) { try { window.speechSynthesis.cancel(); } catch (_) {} }
    const text = ($("anim-narration").value.trim() || "Welcome to ClipForge AI Animation Studio. Every great story begins with one spark.").slice(0, 220);
    const btn = $("btn-anim-preview-voice");
    btn.disabled = true;
    btn.textContent = "Loading...";
    try {
      const res = await api("/api/animator/voice-preview", {
        method: "POST",
        body: JSON.stringify({
          voice,
          text,
          voice_speed: parseFloat($("anim-voice-speed").value) || 1.0,
          voice_pitch: parseInt($("anim-voice-pitch").value, 10) || 0,
        }),
        timeoutMs: 18000,
      });
      if (seq !== voicePreviewSeq) return;
      const au = $("anim-voice-audio");
      au.src = res.url;
      await au.play();
      toast(`Playing ${res.engine} preview (${res.duration}s${res.cached ? " · cached" : ""})`, "ok");
    } catch (err) {
      if (seq !== voicePreviewSeq) return;
      if ("speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text);
          u.rate = parseFloat($("anim-voice-speed").value) || 1.0;
          window.speechSynthesis.speak(u);
          toast("Playing browser voice audition (neural voice runs inside ClipForge.exe).", "ok");
        } catch (_) {
          toast(err.message, "err");
        }
      } else {
        toast(err.message, "err");
      }
    } finally {
      if (seq === voicePreviewSeq) {
        btn.disabled = false;
        btn.textContent = "Preview";
      }
    }
  }

  function showAnimResult(rec) {
    animState.activeResult = rec;
    $("btn-stage-result").classList.remove("hidden");
    setAnimStageMode("result");
    $("anim-result-actions").classList.remove("hidden");
    const engTag = rec.engine_used ? ` · ${rec.engine_used}` : "";
    $("anim-res-meta").textContent = `${rec.width}×${rec.height} · ${rec.fps} fps · ${rec.duration}s · ${rec.style.toUpperCase()}${engTag} · Seed ${rec.seed}` +
      (rec.voice_engine && rec.voice_engine !== "none" ? ` · Voice: ${rec.voice_engine}` : "");
    const btns = $("anim-res-btns");
    btns.innerHTML = "";
    if (rec.files && rec.files.mp4) {
      const a = document.createElement("a");
      a.href = rec.files.mp4.url; a.download = rec.files.mp4.name;
      a.className = "btn btn-primary btn-xs"; a.textContent = `Download MP4 (${fmtBytes(rec.files.mp4.size)})`;
      btns.appendChild(a);
    }
    if (rec.files && rec.files.srt) {
      const a = document.createElement("a");
      a.href = rec.files.srt.url; a.download = rec.files.srt.name;
      a.className = "btn btn-secondary btn-xs"; a.textContent = "Download SRT";
      btns.appendChild(a);
    }
    const sendBtn = document.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "btn btn-accent btn-xs";
    sendBtn.textContent = "Open in Clipper";
    sendBtn.addEventListener("click", async () => {
      try {
        const res = await api(`/api/animator/${rec.id}/send-to-clipper`, { method: "POST" });
        if (res.video) {
          renderSelectedVideo(res.video);
          showView("home");
          toast("Animation loaded into Clipper — ready to reframe or slice!", "ok");
        }
      } catch (e) { toast(e.message, "err"); }
    });
    btns.appendChild(sendBtn);
    $("anim-res-caption").value = rec.social_caption || "";
  }

  function renderAnimHistory() {
    const list = $("anim-history-list");
    if (!list) return;
    $("anim-hist-count").textContent = `${animState.history.length} clip${animState.history.length === 1 ? "" : "s"}`;
    if (!animState.history.length) {
      list.innerHTML = `<div class="muted tiny-txt anim-empty-hist">Your generated animations will appear here — ready to download or send straight into ClipForge Clipper.</div>`;
      return;
    }
    list.innerHTML = "";
    animState.history.forEach((rec) => {
      const row = document.createElement("div");
      row.className = "anim-hist-item";
      row.innerHTML = `${rec.thumb_url ? `<img class="anim-hist-thumb" src="${rec.thumb_url}" alt="">` : `<div class="anim-hist-thumb"></div>`}` +
        `<div class="anim-hist-info"><div class="anim-hist-title"></div><div class="anim-hist-meta">${rec.style.toUpperCase()} · ${rec.aspect} · ${rec.duration}s · ${rec.fps}fps</div></div>` +
        `<button type="button" class="link-btn danger-txt hist-del" title="Remove">&times;</button>`;
      row.querySelector(".anim-hist-title").textContent = rec.title || "AI Animation";
      row.addEventListener("click", (e) => {
        if (e.target.classList.contains("hist-del")) return;
        showAnimResult(rec);
      });
      row.querySelector(".hist-del").addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          const r = await api(`/api/animator/${rec.id}`, { method: "DELETE" });
          animState.history = r.history || [];
          renderAnimHistory();
        } catch (_) {}
      });
      list.appendChild(row);
    });
  }

  async function startAnimGeneration() {
    if (animState.jobId) return;
    const payload = {
      style: animState.style,
      model: $("anim-model").value,
      aspect: animState.aspect,
      resolution: $("anim-resolution").value,
      fps: parseInt($("anim-fps").value, 10) || 24,
      camera: $("anim-camera").value,
      motion_intensity: (parseFloat($("anim-motion").value) || 60) / 100.0,
      duration: parseFloat($("anim-duration").value) || 8,
      soundtrack: $("anim-soundtrack").value,
      voice: $("anim-voice").value,
      voice_speed: parseFloat($("anim-voice-speed").value) || 1.0,
      voice_pitch: parseInt($("anim-voice-pitch").value, 10) || 0,
      caption_style: $("anim-caption-style").value,
      lip_sync: $("anim-lipsync").checked,
      auto_fit_voice: $("anim-autofit").checked,
      use_brand_logo: $("anim-brand-logo").checked,
      seed: parseInt($("anim-seed").value, 10) || 428190,
      prompt: $("anim-prompt").value.trim(),
      narration: $("anim-narration").value.trim(),
      ref_id: animState.refId || "",
      outdir: $("anim-outdir").value.trim(),
    };
    if (animState.mode === "storyboard") {
      payload.scenes = animState.scenes;
    }

    $("btn-anim-generate").disabled = true;
    $("btn-anim-generate").textContent = "Rendering animation...";
    $("btn-anim-cancel").classList.remove("hidden");
    $("anim-progress-box").classList.remove("hidden");
    $("anim-prog-fill").style.width = "6%";
    $("anim-prog-pct").textContent = "0%";
    $("anim-prog-stage").textContent = "Starting AI animation pipeline...";
    $("anim-prog-log").textContent = "";
    $("anim-prog-log").classList.add("hidden");
    animState.lastLogCount = 0;

    try {
      const { job } = await api("/api/animator/generate", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      animState.jobId = job.id;
      let pollErrs = 0;
      const resetGenBtn = () => {
        animState.jobId = null;
        $("btn-anim-generate").disabled = false;
        $("btn-anim-generate").textContent = "Generate Animation Video";
        $("btn-anim-cancel").classList.add("hidden");
      };
      const poll = async () => {
        if (animState.jobId !== job.id) return;
        try {
          const j = await api(`/api/jobs/${job.id}`, { timeoutMs: 12000 });
          pollErrs = 0;
          $("anim-prog-fill").style.width = `${Math.max(4, j.progress || 0)}%`;
          $("anim-prog-pct").textContent = `${j.progress || 0}%`;
          $("anim-prog-stage").textContent = j.stage || "";
          const logs = j.logs || [];
          if (logs.length !== animState.lastLogCount) {
            const box = $("anim-prog-log");
            const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 36;
            box.classList.remove("hidden");
            box.textContent = logs.join("\n");
            if (nearBottom) box.scrollTop = box.scrollHeight;
            animState.lastLogCount = logs.length;
          }
          if (j.status === "running") {
            setTimeout(poll, 650);
            return;
          }
          resetGenBtn();
          if (j.status === "done" && j.result && j.result.animation) {
            animState.history.unshift(j.result.animation);
            renderAnimHistory();
            showAnimResult(j.result.animation);
            toast("Animation MP4 rendered!", "ok");
          } else if (j.status === "cancelled") {
            toast("Animation render cancelled.");
          } else {
            toast(j.error || "Animation render failed.", "err");
          }
        } catch (pollErr) {
          pollErrs += 1;
          if (pollErrs <= 6) {
            setTimeout(poll, Math.min(5000, 1000 * pollErrs));
            return;
          }
          resetGenBtn();
          $("anim-prog-stage").textContent = "Lost connection to local server.";
          toast(pollErr.message || "Lost connection while rendering.", "err");
        }
      };
      poll();
    } catch (err) {
      animState.jobId = null;
      $("btn-anim-generate").disabled = false;
      $("btn-anim-generate").textContent = "Generate Animation Video";
      $("btn-anim-cancel").classList.add("hidden");
      $("anim-prog-stage").textContent = err.message;
      toast(err.message, "err");
    }
  }

  // Real-time interactive Canvas 2D live preview (mirrors backend style, camera, particles & lip-sync!)
  function drawAnimLiveFrame(t) {
    const cv = $("anim-preview-canvas");
    if (!cv || animState.stageMode === "result") return;
    const ctx = cv.getContext("2d");
    const w = cv.width, h = cv.height;
    const promptTxt = (animState.mode === "storyboard" && animState.scenes.length)
      ? (animState.scenes[Math.floor((t / 4) % animState.scenes.length)].prompt || "")
      : ($("anim-prompt") ? $("anim-prompt").value : "");
    const low = promptTxt.toLowerCase();
    const st = animState.style;
    const cam = ($("anim-camera") && $("anim-camera").value) || "push-in";
    const inten = (parseFloat(($("anim-motion") && $("anim-motion").value) || "60")) / 100.0;
    const dur = Math.max(3, parseFloat(($("anim-duration") && $("anim-duration").value) || "8"));
    const tEff = st === "claymation" ? Math.floor(t * 10) / 10 : t;
    const p = (tEff % dur) / dur;
    const ease = p * p * (3 - 2 * p);

    ctx.save();
    let zoom = 1.0, dx = 0, dy = 0;
    if (cam === "push-in" || cam === "auto") zoom = 1 + 0.14 * inten * ease;
    else if (cam === "pull-out") zoom = 1 + 0.14 * inten * (1 - ease);
    else if (cam === "pan-right") { zoom = 1.12; dx = (-0.5 + ease) * w * 0.1 * inten; }
    else if (cam === "pan-left") { zoom = 1.12; dx = (0.5 - ease) * w * 0.1 * inten; }
    else if (cam === "orbit") { zoom = 1.1; dx = Math.sin(p * 6.28) * w * 0.04 * inten; dy = Math.cos(p * 6.28) * h * 0.03 * inten; }
    else if (cam === "tilt-up") { zoom = 1.12; dy = (0.5 - ease) * h * 0.09 * inten; }
    else if (cam === "zoom-punch") zoom = 1.03 + 0.14 * inten * Math.pow(Math.abs(Math.sin(p * 6.28)), 3);
    else if (cam === "handheld") { zoom = 1.08; dx = Math.sin(tEff * 5) * 6 * inten; dy = Math.cos(tEff * 4.3) * 5 * inten; }
    ctx.translate(w / 2 + dx, h / 2 + dy);
    ctx.scale(zoom, zoom);
    ctx.translate(-w / 2, -h / 2);

    // If user uploaded a reference image, show it styled with live camera & particles!
    if (animState.refImgEl && st !== "logo") {
      const im = animState.refImgEl;
      const sc = Math.max(w / im.width, h / im.height);
      const dw = im.width * sc, dh = im.height * sc;
      if (st === "cyberpunk") ctx.filter = "contrast(1.25) saturate(1.6) hue-rotate(-18deg)";
      else if (st === "anime" || st === "cartoon") ctx.filter = "contrast(1.18) saturate(1.45)";
      else if (st === "watercolor") ctx.filter = "brightness(1.08) saturate(0.85) blur(0.6px)";
      else ctx.filter = "none";
      ctx.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.filter = "none";
    } else {
      // Sky gradient by setting
      let c1 = "#26306e", c2 = "#ff915f", ground = "#3a2a48", accent = "#f59e0b";
      if (/ocean|underwater|coral|octopus|reef/.test(low)) { c1 = "#0e3e78"; c2 = "#2db9dc"; ground = "#195f8c"; accent = "#ff6ec7"; }
      else if (/garden|sunny|flower|hedgehog/.test(low)) { c1 = "#78d2f0"; c2 = "#ffe18c"; ground = "#56a848"; accent = "#ff73a5"; }
      else if (st === "cyberpunk" || /cyber|neon|synth/.test(low)) { c1 = "#0e0c1a"; c2 = "#781c91"; ground = "#220c2c"; accent = "#28ebf5"; }
      else if (/space|rocket|planet|galaxy/.test(low)) { c1 = "#0a0e20"; c2 = "#482673"; ground = "#1a1030"; accent = "#50d2fa"; }
      else if (/ruin|dusty|forgotten/.test(low)) { c1 = "#1c242e"; c2 = "#56424e"; ground = "#2c2628"; accent = "#ff6e9b"; }
      else if (st === "motion" || st === "logo") { c1 = "#090a0d"; c2 = "#0f2e28"; ground = "#0d1212"; accent = "#10b981"; }

      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, c1); g.addColorStop(1, c2);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Sun / glow orb
      const sx = st === "motion" || st === "logo" ? w * 0.5 : w * (0.72 - 0.08 * p);
      const sy = h * 0.28;
      const rg = ctx.createRadialGradient(sx, sy, 4, sx, sy, Math.min(w, h) * 0.36);
      rg.addColorStop(0, "rgba(255,248,225,0.85)");
      rg.addColorStop(0.45, accent + "66");
      rg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);

      // Ground / grid
      const hy = h * 0.67;
      if (st === "cyberpunk" || /cyber|neon/.test(low)) {
        ctx.fillStyle = ground; ctx.fillRect(0, hy, w, h - hy);
        ctx.strokeStyle = "rgba(210,70,210,0.55)"; ctx.lineWidth = 1;
        for (let k = 1; k < 10; k++) {
          const yy = hy + Math.pow(((k / 9) + tEff * 0.4) % 1, 2) * (h - hy);
          ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke();
        }
        ctx.strokeStyle = "rgba(40,235,245,0.4)";
        for (let k = -6; k <= 6; k++) {
          ctx.beginPath(); ctx.moveTo(w / 2, hy); ctx.lineTo(w / 2 + k * w * 0.18, h); ctx.stroke();
        }
      } else if (st !== "motion" && st !== "logo") {
        ctx.fillStyle = ground;
        ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.88, w * 0.78, h * 0.28, 0, 0, Math.PI * 2); ctx.fill();
      }

      // Expressive animated character with blink + simulated lip-sync when voiceover is enabled!
      const bob = Math.sin(tEff * 3.2) * Math.min(w, h) * 0.018;
      const cx = w * 0.5, cy = h * 0.56 + bob, u = Math.min(w, h) * 0.16;
      const blink = (tEff % 3.4) > 0.13 ? 1 : 0.12;
      const hasVoice = ($("anim-voice") && $("anim-voice").value !== "none") && ($("anim-lipsync") && $("anim-lipsync").checked) && (($("anim-narration") && $("anim-narration").value.trim().length > 0));
      const mouthOpen = hasVoice ? Math.max(0, Math.sin(tEff * 13) * 0.5 + Math.cos(tEff * 8.3) * 0.5) : 0;

      if (st === "logo" && animState.refImgEl) {
        const im = animState.refImgEl;
        const tSz = Math.min(w, h) * (0.44 + 0.04 * Math.sin(tEff * 2.5));
        const sc = tSz / Math.max(im.width, im.height);
        ctx.drawImage(im, cx - im.width * sc / 2, cy - im.height * sc / 2, im.width * sc, im.height * sc);
      } else if (st === "motion" || st === "logo") {
        ctx.strokeStyle = accent; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(cx, cy - 12, u * 1.4, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = "#f4f4f5";
        for (let vi = -4; vi <= 4; vi++) {
          const amp = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(tEff * 6 + vi * 0.9));
          const bh = u * 0.75 * amp;
          ctx.fillRect(cx + vi * 10 - 2.5, cy - 12 - bh / 2, 5, bh);
        }
        ctx.font = "800 13px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText((promptTxt.split(/\s+/).slice(0, 4).join(" ") || "CLIPFORGE ULTRA").toUpperCase(), cx, cy + u * 1.85);
      } else {
        // Character body
        const isRobot = /robot|bot|droid|mech/.test(low);
        const isOcto = /octopus|squid/.test(low);
        const isHedge = /hedgehog/.test(low);
        ctx.fillStyle = isOcto ? "#e879f9" : (isRobot ? "#d6d3d1" : (isHedge ? "#e8c8af" : "#f5ded0"));
        if (isOcto) {
          ctx.strokeStyle = "#e879f9"; ctx.lineWidth = Math.max(4, u * 0.16); ctx.lineCap = "round";
          for (let ti = -3; ti <= 3; ti++) {
            ctx.beginPath(); ctx.moveTo(cx + ti * u * 0.22, cy + u * 0.2);
            ctx.quadraticCurveTo(cx + ti * u * 0.3 + Math.sin(tEff * 4.5 + ti) * u * 0.22, cy + u * 0.65, cx + ti * u * 0.25, cy + u * 1.0);
            ctx.stroke();
          }
        }
        ctx.beginPath(); ctx.ellipse(cx, cy, u * 0.82, u * 0.72, 0, 0, Math.PI * 2); ctx.fill();
        if (st === "anime" || st === "2d" || st === "cartoon") {
          ctx.strokeStyle = "#18121f"; ctx.lineWidth = 3; ctx.stroke();
        }
        if (isHedge || /hat/.test(low)) {
          ctx.fillStyle = "#f6d062";
          ctx.beginPath(); ctx.ellipse(cx, cy - u * 0.58, u * 0.92, u * 0.18, -0.05, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.ellipse(cx, cy - u * 0.72, u * 0.45, u * 0.24, -0.05, Math.PI, Math.PI * 2); ctx.fill();
        }
        if (isRobot) {
          ctx.fillStyle = "#202230";
          ctx.beginPath(); ctx.ellipse(cx, cy - u * 0.08, u * 0.56, u * 0.32, 0, 0, Math.PI * 2); ctx.fill();
        }
        // Eyes
        ctx.fillStyle = isRobot ? "#78f0f5" : "#1c1626";
        [-1, 1].forEach((sgn) => {
          ctx.beginPath(); ctx.ellipse(cx + sgn * u * 0.25, cy - u * 0.08, u * 0.12, Math.max(1.5, u * 0.15 * blink), 0, 0, Math.PI * 2); ctx.fill();
          if (blink > 0.5 && !isRobot) {
            ctx.fillStyle = "#fff";
            ctx.beginPath(); ctx.arc(cx + sgn * u * 0.25 - 3, cy - u * 0.13, Math.max(1.5, u * 0.045), 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = "#1c1626";
          }
        });
        // Mouth (lip-sync!)
        if (mouthOpen > 0.16) {
          ctx.fillStyle = isRobot ? "#78f0f5" : "#5a2448";
          ctx.beginPath(); ctx.ellipse(cx, cy + u * 0.22, u * 0.17, u * (0.06 + 0.14 * mouthOpen), 0, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.strokeStyle = isRobot ? "#78f0f5" : "#2b1d33"; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(cx, cy + u * 0.16, u * 0.14, 0.2, Math.PI - 0.2); ctx.stroke();
        }
        // Blooming flower prop
        if (/flower|bloom|garden|bud/.test(low)) {
          const fx = w * 0.74, fy = h * 0.60, bl = 0.6 + 0.4 * Math.min(1, p * 1.4);
          ctx.strokeStyle = "#44b256"; ctx.lineWidth = 4;
          ctx.beginPath(); ctx.moveTo(fx, h * 0.78); ctx.lineTo(fx, fy); ctx.stroke();
          ctx.fillStyle = "#ff76b2";
          for (let pi = 0; pi < 6; pi++) {
            const a = pi * Math.PI / 3 + tEff * 0.4;
            ctx.beginPath(); ctx.arc(fx + Math.cos(a) * u * 0.24 * bl, fy + Math.sin(a) * u * 0.24 * bl, u * 0.17 * bl, 0, Math.PI * 2); ctx.fill();
          }
          ctx.fillStyle = "#fde047";
          ctx.beginPath(); ctx.arc(fx, fy, u * 0.13 * bl, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    // Floating particles / rain
    for (let i = 0; i < 20; i++) {
      const px = ((i * 0.193 + Math.sin(tEff + i) * 0.03) % 1 + 1) % 1 * w;
      const py = ((i * 0.271 - tEff * (0.08 + (i % 4) * 0.03)) % 1 + 1) % 1 * h;
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,250,210,0.72)" : "rgba(56,189,248,0.62)";
      ctx.beginPath(); ctx.arc(px, py, 2 + (i % 3), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // Live word-by-word caption overlay preview
    const capEl = $("anim-stage-caption");
    const capSt = ($("anim-caption-style") && $("anim-caption-style").value) || "bold";
    const narr = ($("anim-narration") && $("anim-narration").value.trim()) || "";
    if (capEl) {
      if (capSt === "off" || !narr) {
        capEl.classList.add("hidden");
      } else {
        capEl.classList.remove("hidden");
        capEl.className = "anim-stage-caption" + (capSt === "box" ? " style-box" : "");
        const words = narr.split(/\s+/);
        const wi = Math.floor(p * words.length) % words.length;
        const chunkStart = Math.floor(wi / 4) * 4;
        const slice = words.slice(chunkStart, chunkStart + 4);
        capEl.innerHTML = slice.map((wd, k) => {
          const txt = capSt === "clean" ? wd : wd.toUpperCase();
          const esc = txt.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
          return (chunkStart + k === wi) ? `<span class="hi">${esc}</span>` : esc;
        }).join(" ");
      }
    }
  }

  function startAnimCanvasLoop() {
    if (animState.rafId || !animState.playing || animState.stageMode === "result") return;
    animState.t0 = performance.now() - animState.elapsed * 1000;
    let lastDraw = 0;
    const minFrameMs = 1000 / 30; // cap live preview to smooth 30 fps to save CPU/GPU on 120Hz+ displays
    const tick = (now) => {
      if (now - lastDraw >= minFrameMs) {
        lastDraw = now;
        animState.elapsed = (now - animState.t0) / 1000;
        drawAnimLiveFrame(animState.elapsed);
      }
      animState.rafId = requestAnimationFrame(tick);
    };
    animState.rafId = requestAnimationFrame(tick);
  }

  function stopAnimCanvasLoop() {
    if (animState.rafId) {
      cancelAnimationFrame(animState.rafId);
      animState.rafId = null;
    }
  }

  function wireAnimatorEvents() {
    if (!$("view-animator")) return;
    $("anim-model").addEventListener("change", updateAnimModelMeta);
    $("btn-tab-single").addEventListener("click", () => setAnimTab("single"));
    $("btn-tab-storyboard").addEventListener("click", () => { setAnimTab("storyboard"); renderStoryboardList(); });
    $("btn-anim-add-scene").addEventListener("click", () => {
      if (animState.scenes.length >= 10) return toast("Max 10 scenes per storyboard.", "err");
      animState.scenes.push({
        prompt: "Next dramatic animated scene with warm lighting and floating sparks.",
        narration: "",
        style: animState.style,
        camera: "push-in",
        transition: "crossfade",
        duration: 5,
      });
      renderStoryboardList();
    });

    $("btn-anim-enhance").addEventListener("click", async () => {
      const btn = $("btn-anim-enhance");
      btn.disabled = true;
      try {
        const res = await api("/api/animator/enhance", {
          method: "POST",
          body: JSON.stringify({ prompt: $("anim-prompt").value, style: animState.style, camera: $("anim-camera").value }),
        });
        $("anim-prompt").value = res.prompt;
        toast("Prompt enhanced with director lighting & motion cues!", "ok");
      } catch (e) { toast(e.message, "err"); }
      finally { btn.disabled = false; }
    });

    $("btn-anim-autoscript").addEventListener("click", async () => {
      try {
        const res = await api("/api/animator/script", {
          method: "POST",
          body: JSON.stringify({ prompt: $("anim-prompt").value, style: animState.style, duration: parseFloat($("anim-duration").value) || 8 }),
        });
        $("anim-narration").value = res.narration;
        updateVoiceEstimate();
        toast("Narration script written!", "ok");
      } catch (e) { toast(e.message, "err"); }
    });

    const pickRef = async () => {
      if (state.meta && state.meta.capabilities && state.meta.capabilities.native_dialog) {
        try {
          const r = await api("/api/animator/pick-ref", { method: "POST" });
          if (r.available) {
            if (!r.cancelled && r.ref_id) { setAnimRef(r); toast(`Attached: ${r.name}`, "ok"); }
            return;
          }
        } catch (_) {}
      }
      $("anim-ref-input").click();
    };
    $("btn-anim-upload-ref").addEventListener("click", (e) => { e.stopPropagation(); pickRef(); });
    $("anim-ref-empty").addEventListener("click", pickRef);
    $("anim-ref-input").addEventListener("change", (e) => { if (e.target.files[0]) uploadAnimRefFile(e.target.files[0]); e.target.value = ""; });
    $("btn-anim-clear-ref").addEventListener("click", () => setAnimRef(null));

    $("anim-voice").addEventListener("change", updateVoiceEstimate);
    $("anim-narration").addEventListener("input", updateVoiceEstimate);
    $("anim-voice-speed").addEventListener("input", () => {
      $("lbl-voice-speed").textContent = `${parseFloat($("anim-voice-speed").value).toFixed(2)}x`;
      updateVoiceEstimate();
    });
    $("anim-voice-pitch").addEventListener("input", () => {
      const v = parseInt($("anim-voice-pitch").value, 10) || 0;
      $("lbl-voice-pitch").textContent = `${v >= 0 ? "+" : ""}${v} Hz`;
    });
    $("btn-anim-preview-voice").addEventListener("click", previewAnimatorVoice);

    $("anim-motion").addEventListener("input", () => { $("lbl-anim-motion").textContent = `${$("anim-motion").value}%`; });
    $("anim-duration").addEventListener("input", () => {
      const d = $("anim-duration").value;
      $("lbl-anim-dur").textContent = `${d}s`;
      document.querySelectorAll(".anim-dur-chips .mini-pill").forEach((b) => b.classList.toggle("active", b.dataset.dur === d));
    });
    document.querySelectorAll(".anim-dur-chips .mini-pill").forEach((b) => {
      b.addEventListener("click", () => {
        $("anim-duration").value = b.dataset.dur;
        $("lbl-anim-dur").textContent = `${b.dataset.dur}s`;
        document.querySelectorAll(".anim-dur-chips .mini-pill").forEach((x) => x.classList.toggle("active", x === b));
      });
    });
    $("anim-resolution").addEventListener("change", updateAnimDimLabels);
    $("anim-fps").addEventListener("change", updateAnimDimLabels);
    $("btn-anim-rand-seed").addEventListener("click", () => {
      $("anim-seed").value = String(Math.floor(100000 + Math.random() * 899999));
    });
    $("btn-anim-browse-out").addEventListener("click", async () => {
      try {
        const res = await api("/api/pick-folder", { method: "POST" });
        if (res.available && res.path) $("anim-outdir").value = res.path;
        else if (!res.available) toast("Type the save folder path directly.");
      } catch (_) {}
    });

    $("btn-stage-live").addEventListener("click", () => setAnimStageMode("live"));
    $("btn-stage-result").addEventListener("click", () => setAnimStageMode("result"));
    $("btn-anim-play-preview").addEventListener("click", () => {
      animState.playing = !animState.playing;
      $("btn-anim-play-preview").textContent = animState.playing ? "Pause" : "Play";
      if (animState.playing) startAnimCanvasLoop();
      else stopAnimCanvasLoop();
    });
    $("btn-anim-generate").addEventListener("click", startAnimGeneration);
    $("btn-anim-cancel").addEventListener("click", async () => {
      if (animState.jobId) await api(`/api/jobs/${animState.jobId}/cancel`, { method: "POST" }).catch(() => {});
    });
    $("btn-anim-copy-cap").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("anim-res-caption").value || "");
        toast("Viral post caption copied!", "ok");
      } catch (_) { toast("Select and copy the caption text."); }
    });

    // Optional BYOK API Keys Modal (only wired if present in DOM)
    if ($("btn-anim-keys") && $("modal-ai-keys")) {
      const closeKeys = () => $("modal-ai-keys").classList.add("hidden");
      $("btn-anim-keys").addEventListener("click", async () => {
        $("inp-key-fal").value = "";
        $("inp-key-openai").value = "";
        try {
          const r = await api("/api/animator/keys");
          updateKeyLabels(r.keys || {});
        } catch (_) {}
        $("modal-ai-keys").classList.remove("hidden");
      });
      $("btn-close-keys").addEventListener("click", closeKeys);
      $("btn-cancel-keys").addEventListener("click", closeKeys);
      $("modal-ai-keys").addEventListener("click", (e) => { if (e.target === $("modal-ai-keys")) closeKeys(); });
      $("btn-save-keys").addEventListener("click", async () => {
        const upd = {};
        if ($("inp-key-fal").value.trim()) upd.fal = $("inp-key-fal").value.trim();
        if ($("inp-key-openai").value.trim()) upd.openai = $("inp-key-openai").value.trim();
        try {
          const r = await api("/api/animator/keys", { method: "POST", body: JSON.stringify(upd) });
          updateKeyLabels(r.keys || {});
          toast("API keys saved locally!", "ok");
          closeKeys();
        } catch (e) { toast(e.message, "err"); }
      });
      $("btn-clear-keys").addEventListener("click", async () => {
        try {
          const r = await api("/api/animator/keys", { method: "POST", body: JSON.stringify({ fal: "", openai: "" }) });
          updateKeyLabels(r.keys || {});
          toast("Saved API keys cleared.");
          closeKeys();
        } catch (e) { toast(e.message, "err"); }
      });
    }
  }

  async function boot() {
    wireEvents();
    try {
      const meta = await api("/api/meta");
      state.meta = meta;
      if (meta.brand_kit) state.brandKit = meta.brand_kit;
      if (meta.selected_video) renderSelectedVideo(meta.selected_video);
      applyBrandKitToUI();
      if (meta.project) openProject(meta.project);
      else showView("home");
    } catch (err) {
      toast("Could not connect to local ClipForge server.", "err");
    }
  }

  boot();
})();
