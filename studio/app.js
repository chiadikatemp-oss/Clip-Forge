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
    state.toastTimer = setTimeout(() => el.classList.add("hidden"), kind === "err" ? 6500 : 2800);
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
    $("topbar-project").classList.toggle("hidden", name !== "editor");
    $("btn-nav-new").classList.toggle("hidden", name !== "editor");
    $("btn-nav-export-all").classList.toggle("hidden", name !== "editor");
    $("btn-nav-demo").classList.toggle("hidden", name === "editor");
    document.body.classList.toggle("mode-editor", name === "editor");
    if (name !== "editor") pausePlayback();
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
              if ($("h-rstart")) {
                if (v.start_hint && !rangeStart) {
                  $("h-rstart").value = fmtTime(v.start_hint);
                } else if (!rangeStart && state.lastAutoStartHint) {
                  $("h-rstart").value = "";
                }
                state.lastAutoStartHint = Boolean(v.start_hint && !rangeStart);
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
    state.activeExportJobId = null;
    resetExportButtons();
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
      vm.removeAttribute("src"); vm.load();
      vb.removeAttribute("src"); vb.load();
      va.removeAttribute("src"); va.load();
      dc.classList.remove("hidden");
      state.vidLoadedUrl = "";
    } else {
      dc.classList.add("hidden");
      vm.classList.remove("hidden");
      if (state.vidLoadedUrl !== proj.video_url) {
        // Load primary video immediately; lazy-load secondary vb/va layers only when
        // the active reframe mode actually uses them so browser HTTP/1.1 slots stay free.
        vm.src = proj.video_url;
        vb.removeAttribute("src"); vb.dataset.loadedUrl = ""; vb.load();
        va.removeAttribute("src"); va.dataset.loadedUrl = ""; va.load();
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
      const ss = c.subscores;
      const tip = ss
        ? `Hook ${ss.hook} · Story ${ss.story} · Payoff ${ss.payoff} · Energy ${ss.energy} · Clarity ${ss.clarity}`
        : `Editorial viral score: ${c.score}/100`;
      const partHtml = (clips.length > 1 && c.story_part)
        ? `<span class="cc-part" title="${escHtml(c.story_role || "Storyline order")}">${escHtml(c.story_part.replace(/\/\d+$/, ""))}</span>`
        : "";
      const archHtml = c.archetype
        ? `<span class="cc-arch">${escHtml(c.archetype)}</span>`
        : "";
      const linkHtml = (clips.length > 1 && c.story_link)
        ? `<div class="cc-link" title="${escHtml(c.story_link)}">↳ ${escHtml(c.story_role ? c.story_role + " · " : "")}${escHtml((c.story_threads && c.story_threads.length) ? c.story_threads.join(", ") : c.story_link)}</div>`
        : "";
      return `
        <div class="clip-card${active}" data-cid="${escHtml(c.id)}">
          <button class="cc-del" data-del="${escHtml(c.id)}" title="Delete clip" type="button">×</button>
          <div class="cc-top">
            ${thumbHtml}
            <div class="cc-meta">
              <div class="cc-badges">
                ${partHtml}
                <span class="score-badge ${scoreClass(c.score)}" title="${escHtml(tip)}">${c.score}</span>
                ${archHtml}
                <span class="cc-time">${fmtTime(dur)} · ${fmtTime(c.start)}–${fmtTime(c.end)}</span>
              </div>
              <div class="cc-title">${escHtml(c.title)}</div>
            </div>
          </div>
          <div class="cc-hook">${escHtml(c.hook || "")}</div>
          ${linkHtml}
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
      const vb = $("vid-bg");
      const vurl = (state.project && state.project.video_url) || "";
      const needBg = rf === "fit+blur";
      vb.classList.toggle("hidden", !needBg);
      if (needBg && vurl && vb.dataset.loadedUrl !== vurl) {
        vb.src = vurl;
        vb.dataset.loadedUrl = vurl;
      } else if (needBg && vb.readyState >= 1) {
        try { vb.currentTime = vm.currentTime; } catch (_) {}
      }
      const needAux = rf === "split-screen" || rf === "screen-cam";
      va.classList.toggle("hidden", !needAux);
      if (needAux && vurl && va.dataset.loadedUrl !== vurl) {
        va.src = vurl;
        va.dataset.loadedUrl = vurl;
      } else if (needAux && va.readyState >= 1) {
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
  function renderExportError(msg, retryAll) {
    const box = $("exp-results");
    box.innerHTML = `
      <div class="exp-error-box">
        <div class="exp-error-title">Export could not complete</div>
        <div class="exp-error-msg">${escHtml(msg || "Unknown error")}</div>
        <button type="button" id="btn-exp-retry" class="btn btn-secondary btn-xs">Retry export</button>
      </div>
    `;
    box.classList.remove("hidden");
    const rbtn = $("btn-exp-retry");
    if (rbtn) rbtn.addEventListener("click", () => startExport(Boolean(retryAll)));
    try { box.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_) {}
  }

  async function startExport(all = false) {
    const clip = activeClip();
    if (!state.project) {
      toast("Analyze a video first before exporting.", "err");
      return;
    }
    if (isDemo()) {
      toast("Choose a local video file or paste a YouTube/Twitch link on Home to export real MP4, SRT & XML.", "err");
      return;
    }
    if (!all && !clip) {
      toast("Select a clip first to export.", "err");
      return;
    }
    if (all && (!state.project.clips || state.project.clips.length === 0)) {
      toast("No clips available to export.", "err");
      return;
    }
    // Pause preview playback so browser decoding/Range streams don't compete with FFmpeg or API calls
    pausePlayback();
    switchRightTab("export");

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
    try { $("exp-progress").scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_) {}

    try {
      const resp = await api(all ? "/api/export-all" : "/api/export", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (resp.outdir) {
        $("exp-outdir").value = resp.outdir;
        if (state.project) state.project.default_outdir = resp.outdir;
        if (resp.used_fallback) {
          toast(`Default folder unavailable; saving to ${resp.outdir}`);
        }
      }
      state.activeExportJobId = resp.job.id;
      pollExportJob(resp.job.id, 0, all);
    } catch (err) {
      const msg = (err && err.message) || "Could not start export.";
      toast(msg, "err");
      resetExportButtons();
      $("exp-progress").classList.add("hidden");
      renderExportError(msg, all);
    }
  }

  function resetExportButtons() {
    $("btn-export-one").disabled = false;
    $("btn-export-all").disabled = false;
    $("btn-nav-export-all").disabled = false;
  }

  async function pollExportJob(jid, errCount = 0, wasAll = false) {
    if (state.activeExportJobId !== jid) return;
    try {
      const j = await api(`/api/jobs/${jid}`, { timeoutMs: 12000 });
      $("exp-stage").textContent = j.stage || "Rendering...";
      $("exp-pct").textContent = `${j.progress}%`;
      $("exp-fill").style.width = `${Math.max(4, j.progress)}%`;

      if (j.status === "running") {
        setTimeout(() => pollExportJob(jid, 0, wasAll), 650);
      } else if (j.status === "done" && j.result) {
        state.activeExportJobId = null;
        resetExportButtons();
        $("exp-progress").classList.add("hidden");
        renderExportResults(j.result);
        try { $("exp-results").scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_) {}
        const tNote = j.result.elapsed ? ` in ${j.result.elapsed}s` : "";
        toast(`Exported ${j.result.exported.length} clip(s)${tNote}!`, "ok");
      } else {
        state.activeExportJobId = null;
        resetExportButtons();
        $("exp-progress").classList.add("hidden");
        if (j.status === "cancelled") {
          toast("Export cancelled");
        } else {
          const msg = j.error || "Export failed";
          toast(msg, "err");
          renderExportError(msg, wasAll);
        }
      }
    } catch (_) {
      const nextErr = errCount + 1;
      if (nextErr <= 10) {
        if (nextErr >= 3) $("exp-stage").textContent = `Reconnecting (${nextErr}/10)...`;
        setTimeout(() => pollExportJob(jid, nextErr, wasAll), Math.min(3000, 900 * nextErr));
        return;
      }
      state.activeExportJobId = null;
      resetExportButtons();
      $("exp-progress").classList.add("hidden");
      const msg = "Lost connection to local server during export.";
      toast(msg, "err");
      renderExportError(msg, wasAll);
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
    });

    // Dynamic YouTube / Twitch source icon & pill
    if ($("yt-url")) {
      $("yt-url").addEventListener("input", updateLinkSourceBadge);
      $("yt-url").addEventListener("paste", () => setTimeout(updateLinkSourceBadge, 0));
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
