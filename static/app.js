const state = {
  view: "create",
  projects: [],
  project: null,
  clipId: null,
  brand: null,
  settings: null,
  pollTimer: null,
  wordMode: null,
  editingWord: null,
  exportTargets: [],
  previewUrl: null,
  previewDuration: null,
  patchTimer: null,
  manualStart: null,
  manualEnd: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
}[char]));

function formatTime(seconds) {
  seconds = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function toast(message, type = "") {
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.textContent = message;
  $("#toast-stack").append(node);
  setTimeout(() => node.remove(), 4200);
}

function loading(show, message) {
  $("#loading-overlay").hidden = !show;
  if (message) $("#loading-overlay p").textContent = message;
}

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : {};
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

const viewMeta = {
  create: ["Workspace", "Create"],
  projects: ["Local library", "Projects"],
  brand: ["Identity", "Brand kit"],
  settings: ["Preferences", "Settings"],
  editor: ["Project editor", "Editor"],
  processing: ["Local analysis", "Finding your clips"],
};

function showView(view) {
  if (state.pollTimer && view !== "processing") {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
  state.view = view;
  $$(".view").forEach((node) => node.classList.toggle("active", node.id === `view-${view}`));
  $$(".nav-item").forEach((node) => node.classList.toggle("active", node.dataset.view === view));
  const [eyebrow, title] = viewMeta[view] || viewMeta.create;
  $("#view-eyebrow").textContent = eyebrow;
  $("#view-title").textContent = title;
  if (view === "projects") loadProjects();
  if (view === "create") loadRecentProjects();
  if (view === "brand") loadBrand();
  if (view === "settings") loadSettings();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function statusLabel(status) {
  return ({ ready: "Ready", processing: "Processing", blocked: "Blocked", error: "Needs attention" })[status] || status;
}

function projectCard(project, compact = false) {
  const status = statusLabel(project.status);
  return `<button class="project-card" data-open-project="${escapeHtml(project.id)}">
    <div class="project-thumb"><span>▶</span></div>
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:6px">
      <h4>${escapeHtml(project.name)}</h4><span class="status ${escapeHtml(project.status)}">${escapeHtml(status)}</span>
    </div>
    <p>${escapeHtml(project.source_name || "Video")} · ${formatTime(project.duration)} · ${project.clip_count || 0} clips</p>
    ${compact ? "" : `<p style="margin-top:7px;color:#a19cb2">${escapeHtml(project.stage || "")}</p>`}
  </button>`;
}

async function loadProjects() {
  try {
    const data = await api("/api/projects");
    state.projects = data.projects;
    $("#projects-grid").innerHTML = state.projects.length
      ? state.projects.map((project) => `<div style="position:relative">${projectCard(project)}<button class="icon-button" data-delete-project="${escapeHtml(project.id)}" title="Delete project" style="position:absolute;right:10px;bottom:10px;width:29px;height:29px">×</button></div>`).join("")
      : emptyProjects();
  } catch (error) {
    toast(error.message, "error");
  }
}

function emptyProjects() {
  return `<div class="card" style="grid-column:1/-1;padding:36px;text-align:center"><h3>No projects yet</h3><p class="muted">Add a long video and ClipForge will find your first set of shorts.</p><button class="primary-button" data-view="create">Create your first project</button></div>`;
}

async function loadRecentProjects() {
  try {
    const data = await api("/api/projects");
    state.projects = data.projects;
    $("#recent-projects").innerHTML = data.projects.length
      ? data.projects.slice(0, 3).map((project) => projectCard(project, true)).join("")
      : `<div class="card" style="grid-column:1/-1;padding:22px;color:#8a849c;font-size:12px">Your finished projects will appear here.</div>`;
  } catch (_error) {
    // The create view remains usable if the library cannot be read.
  }
}

async function openProject(projectId) {
  try {
    const data = await api(`/api/projects/${projectId}`);
    state.project = data.project;
    if (state.project.status === "ready") {
      showView("editor");
      renderEditor();
    } else if (state.project.status === "blocked") {
      showView("projects");
      showModeration(state.project.moderation);
    } else if (state.project.status === "error") {
      showView("projects");
      toast(state.project.error || "Analysis failed.", "error");
    } else {
      showView("processing");
      renderProcessing();
      pollProject(projectId);
    }
  } catch (error) {
    toast(error.message, "error");
  }
}

function renderProcessing() {
  const project = state.project;
  const progress = Number(project.progress || 0);
  $("#progress-number").textContent = `${progress}%`;
  $("#progress-ring").style.setProperty("--progress", `${progress}%`);
  $("#processing-stage").textContent = project.stage || "Preparing your video…";
  $("#processing-detail").textContent = project.status === "processing"
    ? "The complete source is checked before any clip is rendered. You can keep working in another window."
    : project.error || "Finishing the local analysis.";
  const steps = [
    ["01", "Safety check", 30],
    ["02", "Transcription", 65],
    ["03", "Clip ranking", 90],
    ["04", "Ready to edit", 100],
  ];
  $("#processing-steps").innerHTML = steps.map(([number, label, threshold]) => {
    const className = progress >= threshold ? "done" : progress >= threshold - 30 ? "active" : "";
    return `<div class="process-step ${className}"><b>${number} ${progress >= threshold ? "✓" : ""}</b>${label}</div>`;
  }).join("");
}

function pollProject(projectId) {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    try {
      const data = await api(`/api/projects/${projectId}`);
      state.project = data.project;
      if (state.project.status === "processing") {
        renderProcessing();
        return;
      }
      clearInterval(state.pollTimer);
      state.pollTimer = null;
      if (state.project.status === "ready") {
        showView("editor");
        renderEditor();
        toast("Your clips are ready.", "success");
      } else if (state.project.status === "blocked") {
        showView("projects");
        showModeration(state.project.moderation);
        loadProjects();
      } else {
        showView("projects");
        toast(state.project.error || "Analysis failed.", "error");
        loadProjects();
      }
    } catch (error) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
      toast(error.message, "error");
    }
  }, 1200);
}

function currentClip() {
  return state.project?.clips.find((clip) => clip.id === state.clipId) || null;
}

function renderEditor() {
  const project = state.project;
  if (!project) return;
  $("#editor-project-name").textContent = project.name;
  $("#editor-project-meta").textContent = `${formatTime(project.duration)} · ${project.width}×${project.height} · ${project.clips.length} clips · checked locally`;
  renderClipList();
  renderTranscript();
  renderCaptionStyles();
  syncInspector();
  const first = project.clips[0];
  if (first) selectClip(first.id);
  else {
    $("#clip-list").innerHTML = `<div class="info-box">No speech was found. Try a video with clear dialogue or add an SRT subtitle track.</div>`;
    $("#transcript").innerHTML = `<p class="muted">No transcript available.</p>`;
  }
}

function renderClipList() {
  const query = $("#clip-search").value.toLowerCase().trim();
  const clips = (state.project?.clips || []).filter((clip) =>
    `${clip.title} ${clip.text} ${clip.reason}`.toLowerCase().includes(query));
  $("#clip-count").textContent = state.project?.clips.length || 0;
  $("#clip-list").innerHTML = clips.length ? clips.map((clip) => `
    <div class="clip-item ${clip.id === state.clipId ? "active" : ""}" data-select-clip="${escapeHtml(clip.id)}">
      <div class="clip-item-top"><span class="clip-score">${clip.score}</span><input class="clip-check" type="checkbox" data-toggle-clip="${escapeHtml(clip.id)}" ${clip.selected ? "checked" : ""} aria-label="Select ${escapeHtml(clip.title)}"></div>
      <h4>${escapeHtml(clip.title)}</h4><p>${formatTime(clip.end - clip.start)} · ${escapeHtml(clip.reason)}</p><small>${formatTime(clip.start)} → ${formatTime(clip.end)}</small>
    </div>`).join("") : `<div class="info-box">No clips match this search.</div>`;
}

function selectClip(clipId) {
  const clip = state.project?.clips.find((item) => item.id === clipId);
  if (!clip) return;
  if (state.wordMode) resetManualClip();
  state.clipId = clipId;
  state.previewUrl = null;
  state.previewDuration = null;
  renderClipList();
  $("#detail-score").textContent = clip.score;
  $("#detail-title").textContent = clip.title;
  $("#detail-reason").textContent = clip.reason;
  $("#detail-range").textContent = `${formatTime(clip.start)} → ${formatTime(clip.end)}`;
  $("#detail-length").textContent = `${(clip.end - clip.start).toFixed(1)} seconds`;
  $("#detail-source").textContent = state.project.source_name;
  $("#clip-start").value = clip.start;
  $("#clip-end").value = clip.end;
  $("#clip-title").value = clip.title;
  const video = $("#source-video");
  const sourceUrl = `/api/projects/${state.project.id}/source`;
  if (!video.src.endsWith(sourceUrl)) video.src = sourceUrl;
  video.currentTime = clip.start;
  updatePreviewLayout();
  highlightTranscriptBoundaries();
}

function updatePreviewLayout() {
  const settings = state.project?.settings || {};
  const stage = $("#preview-stage");
  stage.classList.toggle("square", settings.aspect === "1:1");
  stage.classList.toggle("wide", settings.aspect === "16:9");
  const labels = { active: "Active speaker", split: "2-speaker split", screen_cam: "Screen + cam", center: "Center crop", fit_blur: "Fit + blur" };
  $("#preview-badge").textContent = `${settings.aspect || "9:16"} · ${labels[settings.reframe] || "Active speaker"}`;
}

function renderTranscript() {
  const query = $("#transcript-search").value.toLowerCase().trim();
  const container = $("#transcript");
  if (!state.project?.transcript?.length) {
    container.innerHTML = `<p class="muted">No transcript available.</p>`;
    return;
  }
  const parts = [];
  state.project.transcript.forEach((segment, segmentIndex) => {
    const words = segment.words || [];
    const matching = words.map((word, wordIndex) => ({ word, wordIndex })).filter(({ word }) =>
      !query || word.text.toLowerCase().includes(query));
    if (query && !matching.length) return;
    parts.push(`<span style="color:#b0aabd;font-size:10px;margin-right:6px">${formatTime(segment.start)}</span>`);
    matching.forEach(({ word, wordIndex }) => {
      const classes = ["word"];
      if (word.hidden) classes.push("hidden-word");
      if (state.wordMode === "start" && Math.abs(word.start - (currentClip()?.start || -1)) < 0.01) classes.push("selected-start");
      if (state.wordMode === "end" && Math.abs(word.end - (currentClip()?.end || -1)) < 0.01) classes.push("selected-end");
      parts.push(`<button class="${classes.join(" ")}" data-word="${segmentIndex}:${wordIndex}" data-time="${word.start}" title="Click to seek · double-click to edit">${escapeHtml(word.text)}</button>`);
    });
    parts.push("<br>");
  });
  container.innerHTML = parts.join(" ") || `<p class="muted">No words match “${escapeHtml(query)}”.</p>`;
}

function highlightTranscriptBoundaries() {
  renderTranscript();
}

function renderCaptionStyles() {
  const styles = [
    ["bold", "Bold", "WORD BY WORD"], ["box", "Box", "<span>BLACK BOX</span>"],
    ["glow", "Glow", "NEON GLOW"], ["karaoke", "Karaoke", "KARA<mark>OKE</mark>"],
    ["clean", "Clean", "clean minimal"], ["pop", "Pop", "BIG <mark>POP</mark>"], ["off", "Off", "captions off"],
  ];
  const active = state.project?.settings?.caption_style || "bold";
  $("#caption-styles").innerHTML = styles.map(([value, label, sample]) =>
    `<button class="caption-option ${value === active ? "active" : ""}" data-caption-style="${value}"><div class="caption-sample">${sample}</div>${label}</button>`
  ).join("");
}

function syncInspector() {
  const settings = state.project?.settings || {};
  $$("[data-setting]").forEach((input) => {
    input.checked = Boolean(settings[input.dataset.setting]);
  });
  $$("#aspect-options button").forEach((button) => button.classList.toggle("active", button.dataset.value === settings.aspect));
  $$("#reframe-options button").forEach((button) => button.classList.toggle("active", button.dataset.value === settings.reframe));
  $("#export-resolution").value = String(settings.resolution || 1080);
  const framing = Number(settings.framing_position ?? 0.5);
  $("#framing-position").value = Math.round(framing * 100);
  $("#framing-output").textContent = Math.abs(framing - 0.5) < 0.005 ? "Auto face" : `${Math.round(framing * 100)}%`;
  if (state.brand) {
    $("#inspector-font").value = state.brand.font_family || "Arial Black";
    $("#inspector-caption-color").value = state.brand.caption_color || "#ffffff";
    $("#inspector-accent-color").value = state.brand.accent_color || "#ffd60a";
    $("#inspector-box-color").value = state.brand.caption_box_color || "#111111";
  }
  updatePreviewLayout();
}

async function patchClip(patch, clipId = state.clipId) {
  const clip = state.project?.clips.find((item) => item.id === clipId);
  if (!clip) return;
  if ("start" in patch || "end" in patch) invalidatePreview();
  try {
    const data = await api(`/api/projects/${state.project.id}/clips/${clip.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
    });
    Object.assign(clip, data.clip);
    renderClipList();
    if (state.clipId === clipId) {
      $("#detail-title").textContent = clip.title;
      $("#detail-range").textContent = `${formatTime(clip.start)} → ${formatTime(clip.end)}`;
      $("#detail-length").textContent = `${(clip.end - clip.start).toFixed(1)} seconds`;
      highlightTranscriptBoundaries();
    }
  } catch (error) {
    toast(error.message, "error");
  }
}

function invalidatePreview() {
  if (!state.previewUrl || !state.project) return;
  state.previewUrl = null;
  state.previewDuration = null;
  const clip = currentClip();
  const video = $("#source-video");
  video.src = `/api/projects/${state.project.id}/source`;
  if (clip) video.currentTime = clip.start;
  updatePreviewLayout();
}

async function patchSettings(patch) {
  if (!state.project) return;
  invalidatePreview();
  Object.assign(state.project.settings, patch);
  try {
    await api(`/api/projects/${state.project.id}/settings`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
    });
    renderCaptionStyles();
    syncInspector();
  } catch (error) {
    toast(error.message, "error");
  }
}

function collectRenderOptions() {
  return {
    ...(state.project?.settings || {}),
    resolution: Number($("#export-resolution").value || state.project?.settings?.resolution || 1080),
  };
}

async function renderPreview() {
  const clip = currentClip();
  if (!clip) return;
  loading(true, "Rendering a local preview…");
  try {
    const data = await api(`/api/projects/${state.project.id}/clips/${clip.id}/preview`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(collectRenderOptions()),
    });
    state.previewUrl = data.url;
    state.previewDuration = Number(data.duration) || null;
    const video = $("#source-video");
    video.src = data.url;
    video.currentTime = 0;
    video.play().catch(() => {});
    $("#preview-badge").textContent = "Rendered preview";
    toast("Preview rendered.", "success");
  } catch (error) {
    if (error.data?.moderation) showModeration(error.data.moderation);
    else toast(error.message, "error");
  } finally {
    loading(false);
  }
}

function openExportModal(clips) {
  if (!clips.length) return toast("Select at least one clip first.", "error");
  state.exportTargets = clips;
  $("#export-modal-title").textContent = clips.length === 1 ? "Export clip" : `Export ${clips.length} clips`;
  $("#export-modal-detail").textContent = clips.length === 1
    ? "MP4, SRT, FCPXML, and a suggested post caption will be created locally."
    : "A ZIP with every selected MP4, SRT, FCPXML, and post caption will be created locally.";
  $("#export-results").innerHTML = "";
  $("#confirm-export-button").disabled = false;
  $("#confirm-export-button").textContent = "Start export";
  openModal("export-modal");
}

async function confirmExport() {
  const button = $("#confirm-export-button");
  button.disabled = true;
  button.textContent = "Rendering…";
  loading(true, "Rendering your clips locally…");
  try {
    let data;
    if (state.exportTargets.length === 1) {
      const clip = state.exportTargets[0];
      data = await api(`/api/projects/${state.project.id}/clips/${clip.id}/export`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(collectRenderOptions()),
      });
    } else {
      data = await api(`/api/projects/${state.project.id}/export`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...collectRenderOptions(), clip_ids: state.exportTargets.map((clip) => clip.id) }),
      });
    }
    const results = $("#export-results");
    if (data.suggested) {
      results.innerHTML = `<div class="export-result"><strong>Ready to post</strong>
        <a href="${data.url}" download>Download MP4</a><a href="${data.srt_url}" download>SRT</a><a href="${data.xml_url}" download>FCPXML</a>
        <textarea rows="4">${escapeHtml(data.suggested.caption)}</textarea></div>`;
    } else {
      results.innerHTML = `<div class="export-result"><strong>Export ready</strong><a href="${data.url}" download>Download ZIP · ${data.files} files</a></div>`;
    }
    button.textContent = "Export again";
    toast("Export complete.", "success");
  } catch (error) {
    button.textContent = "Try again";
    if (error.data?.moderation) showModeration(error.data.moderation);
    else toast(error.message, "error");
  } finally {
    button.disabled = false;
    loading(false);
  }
}

function showModeration(moderation) {
  if (!moderation) return;
  const unsafeOnly = moderation.findings?.length && moderation.findings.every((finding) => finding.category === "Unsafe or unsupported link");
  $("#moderation-kicker").textContent = moderation.status === "error" ? "SAFETY CHECK INCOMPLETE" : unsafeOnly ? "UNSAFE OR UNSUPPORTED LINK" : "POTENTIAL GUIDELINES VIOLATION";
  $("#moderation-summary").textContent = moderation.summary;
  $("#moderation-findings").innerHTML = (moderation.findings || []).slice(0, 8).map((finding) => `
    <div class="finding"><strong>[${escapeHtml(String(finding.severity || "block").toUpperCase())}] ${escapeHtml(finding.category)}</strong>
    <p>${escapeHtml(finding.description)}</p><small>${escapeHtml(finding.source)}: ${escapeHtml(finding.evidence)}</small></div>`).join("")
    || `<div class="finding"><strong>Check could not finish</strong><p>${escapeHtml(moderation.note || "No clips were created.")}</p></div>`;
  openModal("moderation-modal");
}

function openModal(id) {
  $(`#${id}`).hidden = false;
  document.body.style.overflow = "hidden";
}

function closeModal(id) {
  $(`#${id}`).hidden = true;
  if (!$$(".modal-backdrop").some((node) => !node.hidden)) document.body.style.overflow = "";
}

async function loadBrand() {
  try {
    const data = await api("/api/brand");
    state.brand = data.brand;
    $("#brand-name").value = state.brand.name || "ClipForge";
    $("#brand-font").value = state.brand.font_family || "Arial Black";
    $("#brand-caption-color").value = state.brand.caption_color || "#ffffff";
    $("#brand-accent-color").value = state.brand.accent_color || "#ffd60a";
    $("#brand-box-color").value = state.brand.caption_box_color || "#111111";
    updateBrandPreview();
  } catch (error) {
    toast(error.message, "error");
  }
}

function updateBrandPreview() {
  const name = $("#brand-name").value || "ClipForge";
  const accent = $("#brand-accent-color").value || "#ffd60a";
  const caption = $("#brand-caption-color").value || "#ffffff";
  $("#brand-preview-name").textContent = name;
  $("#brand-caption-preview").style.color = caption;
  $("#brand-caption-preview mark").style.color = accent;
  const logo = $("#brand-logo-preview");
  logo.textContent = name.slice(0, 2).toUpperCase();
  logo.classList.toggle("has-logo", Boolean(state.brand?.logo_url));
  if (state.brand?.logo_url) logo.style.backgroundImage = `url('${state.brand.logo_url}')`;
  else logo.style.backgroundImage = "";
}

async function saveBrand(event) {
  event.preventDefault();
  const form = new FormData();
  form.append("name", $("#brand-name").value);
  form.append("font_family", $("#brand-font").value);
  form.append("caption_color", $("#brand-caption-color").value);
  form.append("accent_color", $("#brand-accent-color").value);
  form.append("caption_box_color", $("#brand-box-color").value);
  const logo = $("#brand-logo-input").files[0];
  if (logo) form.append("logo", logo);
  loading(true, "Saving your brand kit…");
  try {
    const data = await api("/api/brand", { method: "POST", body: form });
    state.brand = data.brand;
    updateBrandPreview();
    invalidatePreview();
    if (state.project) syncInspector();
    toast("Brand kit saved.", "success");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading(false);
  }
}

async function loadSettings() {
  try {
    const data = await api("/api/settings");
    state.settings = data.settings;
    $("#settings-model").value = state.settings.model;
    $("#settings-resolution").value = String(state.settings.resolution);
    $("#settings-aspect").value = state.settings.aspect;
    $("#settings-captions").value = state.settings.caption_style;
  } catch (error) {
    toast(error.message, "error");
  }
}

async function saveSettings(event) {
  event.preventDefault();
  try {
    const data = await api("/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: $("#settings-model").value,
        resolution: Number($("#settings-resolution").value),
        aspect: $("#settings-aspect").value,
        caption_style: $("#settings-captions").value,
      }),
    });
    state.settings = data.settings;
    toast("Settings saved.", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

function openWordEditor(segmentIndex, wordIndex) {
  const word = state.project.transcript[segmentIndex]?.words[wordIndex];
  if (!word) return;
  state.editingWord = { segmentIndex, wordIndex };
  $("#word-text").value = word.text;
  $("#word-hidden").checked = Boolean(word.hidden);
  openModal("word-modal");
}

async function saveWord() {
  if (!state.editingWord) return;
  const { segmentIndex, wordIndex } = state.editingWord;
  try {
    const data = await api(`/api/projects/${state.project.id}/transcript/${segmentIndex}/${wordIndex}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: $("#word-text").value, hidden: $("#word-hidden").checked }),
    });
    state.project.transcript[segmentIndex].words[wordIndex] = data.word;
    closeModal("word-modal");
    renderTranscript();
    toast("Caption updated everywhere.", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

function resetManualClip() {
  state.wordMode = null;
  state.manualStart = null;
  state.manualEnd = null;
  $("#add-clip-button").textContent = "＋ Create clip from transcript";
}

async function createManualClip() {
  if (state.manualStart === null || state.manualEnd === null) return;
  const start = Math.min(state.manualStart, state.manualEnd);
  const end = Math.max(state.manualStart, state.manualEnd);
  if (end - start < 0.2) return toast("Choose an end at least a moment after the start.", "error");
  const words = state.project.transcript.flatMap((segment) => segment.words || [])
    .filter((word) => word.end >= start && word.start <= end && !word.hidden)
    .map((word) => word.text).join(" ").trim();
  const title = words.split(/\s+/).slice(0, 10).join(" ").slice(0, 100) || "Manual clip";
  try {
    const data = await api(`/api/projects/${state.project.id}/clips`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ start, end, title }),
    });
    state.project.clips.push(data.clip);
    resetManualClip();
    renderClipList();
    selectClip(data.clip.id);
    toast("Manual clip created.", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

function bindEvents() {
  document.addEventListener("click", async (event) => {
    const viewButton = event.target.closest("[data-view]");
    if (viewButton) {
      event.preventDefault();
      showView(viewButton.dataset.view);
      return;
    }
    const closeButton = event.target.closest("[data-close-modal]");
    if (closeButton) return closeModal(closeButton.dataset.closeModal);
    const projectButton = event.target.closest("[data-open-project]");
    if (projectButton) return openProject(projectButton.dataset.openProject);
    const deleteButton = event.target.closest("[data-delete-project]");
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      if (!confirm("Delete this local project and its exports?")) return;
      try {
        await api(`/api/projects/${deleteButton.dataset.deleteProject}`, { method: "DELETE" });
        loadProjects();
        toast("Project deleted.");
      } catch (error) {
        toast(error.message, "error");
      }
      return;
    }
    const clipButton = event.target.closest("[data-select-clip]");
    if (clipButton && !event.target.closest("[data-toggle-clip]")) return selectClip(clipButton.dataset.selectClip);
    const captionButton = event.target.closest("[data-caption-style]");
    if (captionButton) return patchSettings({ caption_style: captionButton.dataset.captionStyle });
    const aspectButton = event.target.closest("#aspect-options button");
    if (aspectButton) return patchSettings({ aspect: aspectButton.dataset.value });
    const reframeButton = event.target.closest("#reframe-options button");
    if (reframeButton) return patchSettings({ reframe: reframeButton.dataset.value });
    const tabButton = event.target.closest("[data-tab]");
    if (tabButton) {
      $$("[data-tab]").forEach((node) => node.classList.toggle("active", node === tabButton));
      $$("[data-pane]").forEach((node) => node.classList.toggle("active", node.dataset.pane === tabButton.dataset.tab));
      return;
    }
    const briefButton = event.target.closest("[data-brief]");
    if (briefButton) {
      $("#brief-input").value = briefButton.dataset.brief;
      return;
    }
    const wordButton = event.target.closest("[data-word]");
    if (wordButton) {
      const [segmentIndex, wordIndex] = wordButton.dataset.word.split(":").map(Number);
      const word = state.project.transcript[segmentIndex].words[wordIndex];
      $("#source-video").currentTime = word.start;
      if (state.wordMode === "start" || state.wordMode === "end") {
        if (state.wordMode === "start") {
          state.manualStart = word.start;
          if (state.manualEnd !== null) {
            state.wordMode = "ready";
            $("#add-clip-button").textContent = `✓ Create clip ${formatTime(Math.min(state.manualStart, state.manualEnd))} → ${formatTime(Math.max(state.manualStart, state.manualEnd))}`;
          } else {
            state.wordMode = "manual-end";
            $("#add-clip-button").textContent = "Now click the last word →";
            toast(`Start set at ${formatTime(word.start)}. Click the last word.`);
          }
        } else {
          state.manualEnd = word.end;
          if (state.manualStart !== null) {
            state.wordMode = "ready";
            $("#add-clip-button").textContent = `✓ Create clip ${formatTime(Math.min(state.manualStart, state.manualEnd))} → ${formatTime(Math.max(state.manualStart, state.manualEnd))}`;
          } else {
            state.wordMode = "manual-start";
            $("#add-clip-button").textContent = "Now click the first word →";
            toast(`End set at ${formatTime(word.end)}. Click the first word.`);
          }
        }
      }
      return;
    }
  });

  document.addEventListener("dblclick", (event) => {
    const wordButton = event.target.closest("[data-word]");
    if (!wordButton) return;
    event.preventDefault();
    const [segmentIndex, wordIndex] = wordButton.dataset.word.split(":").map(Number);
    openWordEditor(segmentIndex, wordIndex);
  });

  document.addEventListener("change", async (event) => {
    const toggle = event.target.closest("[data-toggle-clip]");
    if (toggle) {
      event.stopPropagation();
      const clip = state.project.clips.find((item) => item.id === toggle.dataset.toggleClip);
      try {
        await api(`/api/projects/${state.project.id}/clips/${clip.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ selected: toggle.checked }),
        });
        clip.selected = toggle.checked;
      } catch (error) {
        toast(error.message, "error");
      }
      return;
    }
    const setting = event.target.closest("[data-setting]");
    if (setting) return patchSettings({ [setting.dataset.setting]: setting.checked });
    if (event.target.id === "export-resolution") return patchSettings({ resolution: Number(event.target.value) });
    if (event.target.id === "framing-position") {
      const value = Number(event.target.value) / 100;
      $("#framing-output").textContent = Math.abs(value - 0.5) < 0.005 ? "Auto face" : `${event.target.value}%`;
      patchSettings({ framing_position: value });
    }
    if (["inspector-font", "inspector-caption-color", "inspector-accent-color", "inspector-box-color"].includes(event.target.id)) {
      const patch = {
        font_family: $("#inspector-font").value,
        caption_color: $("#inspector-caption-color").value,
        accent_color: $("#inspector-accent-color").value,
        caption_box_color: $("#inspector-box-color").value,
      };
      try {
        const data = await api("/api/brand", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
        });
        state.brand = data.brand;
        invalidatePreview();
      } catch (error) {
        toast(error.message, "error");
      }
    }
  });

  $("#upload-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = $("#file-input").files[0];
    const link = $("#link-input").value.trim();
    if (!file && !link) return toast("Choose a video or paste a link first.", "error");
    if (file && link) return toast("Choose either a file or a link, not both.", "error");
    const form = new FormData();
    if (file) form.append("file", file);
    if (link) form.append("link", link);
    const subtitle = $("#subtitle-input").files[0];
    if (subtitle && !file) return toast("Attach subtitles to a local video file.", "error");
    if (subtitle) form.append("subtitle", subtitle);
    form.append("brief", $("#brief-input").value);
    form.append("model", $("#model-input").value);
    form.append("language", $("#language-input").value);
    form.append("range_start", $("#range-start").value || "0");
    form.append("range_end", $("#range-end").value || "0");
    const button = $("#find-clips-button");
    button.disabled = true;
    button.textContent = "Preparing…";
    try {
      const data = await api("/api/projects", { method: "POST", body: form });
      state.project = data.project;
      showView("processing");
      renderProcessing();
      pollProject(state.project.id);
    } catch (error) {
      if (error.data?.moderation) showModeration(error.data.moderation);
      else toast(error.message, "error");
    } finally {
      button.disabled = false;
      button.innerHTML = "<span>✦</span> Find my clips";
    }
  });

  $("#sample-button").addEventListener("click", async () => {
    const button = $("#sample-button");
    button.disabled = true;
    button.textContent = "Preparing sample…";
    try {
      const data = await api("/api/sample", { method: "POST" });
      state.project = data.project;
      showView("processing");
      renderProcessing();
      pollProject(state.project.id);
    } catch (error) {
      toast(error.message, "error");
    } finally {
      button.disabled = false;
      button.textContent = "▶ Try the 22s sample";
    }
  });

  const dropzone = $("#dropzone");
  ["dragenter", "dragover"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  }));
  ["dragleave", "drop"].forEach((name) => dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
  }));
  dropzone.addEventListener("drop", (event) => {
    const file = event.dataTransfer.files[0];
    if (!file) return;
    $("#file-input").files = event.dataTransfer.files;
    updateSelectedFile();
    $("#link-input").value = "";
  });
  $("#file-input").addEventListener("change", updateSelectedFile);
  $("#link-input").addEventListener("input", () => {
    if ($("#link-input").value.trim()) {
      $("#selected-file").hidden = true;
      $("#file-input").value = "";
    }
  });

  $("#clip-search").addEventListener("input", renderClipList);
  $("#transcript-search").addEventListener("input", renderTranscript);
  $("#clip-start").addEventListener("change", () => {
    const clip = currentClip();
    if (!clip) return;
    const start = Number($("#clip-start").value);
    const end = Number($("#clip-end").value);
    if (start < 0 || end <= start || end > state.project.duration + 0.05) return toast("Invalid clip boundaries.", "error");
    patchClip({ start, end });
  });
  $("#clip-end").addEventListener("change", () => {
    const clip = currentClip();
    if (!clip) return;
    const start = Number($("#clip-start").value);
    const end = Number($("#clip-end").value);
    if (start < 0 || end <= start || end > state.project.duration + 0.05) return toast("Invalid clip boundaries.", "error");
    patchClip({ start, end });
  });
  $("#clip-title").addEventListener("input", () => {
    const clipId = state.clipId;
    const title = $("#clip-title").value;
    $("#detail-title").textContent = title;
    clearTimeout(state.patchTimer);
    state.patchTimer = setTimeout(() => patchClip({ title }, clipId), 350);
  });

  $("#play-button").addEventListener("click", () => {
    const video = $("#source-video");
    const clip = currentClip();
    if (!clip) return;
    const rangeStart = state.previewDuration ? 0 : clip.start;
    const rangeEnd = state.previewDuration || clip.end;
    if (video.paused) {
      if (video.currentTime < rangeStart || video.currentTime >= rangeEnd) video.currentTime = rangeStart;
      video.play().catch(() => {});
    } else video.pause();
  });
  $("#source-video").addEventListener("play", () => { $("#play-button").textContent = "❚❚"; });
  $("#source-video").addEventListener("pause", () => { $("#play-button").textContent = "▶"; });
  $("#source-video").addEventListener("timeupdate", () => {
    const video = $("#source-video");
    const clip = currentClip();
    if (!clip) return;
    const rangeStart = state.previewDuration ? 0 : clip.start;
    const rangeEnd = state.previewDuration || clip.end;
    const length = Math.max(0.1, rangeEnd - rangeStart);
    if (!video.paused && video.currentTime >= rangeEnd) {
      video.pause();
      video.currentTime = rangeStart;
    }
    $("#preview-time").textContent = `${formatTime(Math.max(0, video.currentTime - rangeStart))} / ${formatTime(length)}`;
    const progress = ((video.currentTime - rangeStart) / length) * 1000;
    $("#preview-scrub").value = Math.max(0, Math.min(1000, progress));
  });
  $("#source-video").addEventListener("loadedmetadata", () => {
    const clip = currentClip();
    if (clip) $("#source-video").currentTime = state.previewDuration ? 0 : clip.start;
  });
  $("#restart-button").addEventListener("click", () => {
    const clip = currentClip();
    if (clip) $("#source-video").currentTime = state.previewDuration ? 0 : clip.start;
  });
  $("#preview-scrub").addEventListener("input", () => {
    const clip = currentClip();
    if (!clip) return;
    const rangeStart = state.previewDuration ? 0 : clip.start;
    const length = (state.previewDuration || clip.end) - rangeStart;
    $("#source-video").currentTime = rangeStart + (Number($("#preview-scrub").value) / 1000) * length;
  });
  $("#preview-button").addEventListener("click", renderPreview);
  $("#rerank-button").addEventListener("click", async () => {
    if (!state.project) return;
    try {
      const data = await api(`/api/projects/${state.project.id}/rerank`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variant: Date.now() }),
      });
      state.project = data.project;
      renderEditor();
      toast("Fresh moments found.", "success");
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("#duplicate-clip-button").addEventListener("click", async () => {
    const clip = currentClip();
    if (!clip) return;
    try {
      const data = await api(`/api/projects/${state.project.id}/clips/${clip.id}/duplicate`, { method: "POST" });
      state.project.clips.push(data.clip);
      renderClipList();
      selectClip(data.clip.id);
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("#delete-clip-button").addEventListener("click", async () => {
    const clip = currentClip();
    if (!clip || !confirm(`Delete “${clip.title}”?`)) return;
    try {
      await api(`/api/projects/${state.project.id}/clips/${clip.id}`, { method: "DELETE" });
      state.project.clips = state.project.clips.filter((item) => item.id !== clip.id);
      renderEditor();
      toast("Clip deleted.");
    } catch (error) {
      toast(error.message, "error");
    }
  });
  $("#add-clip-button").addEventListener("click", () => {
    if (state.wordMode === "ready") return createManualClip();
    state.wordMode = "start";
    state.manualStart = null;
    state.manualEnd = null;
    $("#add-clip-button").textContent = "Click the first word of your new clip…";
    toast("Click the first word of your new clip.");
  });
  $("#set-start-mode").addEventListener("click", () => {
    resetManualClip();
    state.wordMode = "start";
    toast("Click a word to set the start.");
  });
  $("#set-end-mode").addEventListener("click", () => {
    resetManualClip();
    state.wordMode = "end";
    toast("Click a word to set the end.");
  });
  $("#safe-zone-toggle").addEventListener("change", () => {
    $(".safe-zone")?.remove();
    if ($("#safe-zone-toggle").checked) {
      const guide = document.createElement("div");
      guide.className = "safe-zone";
      $("#preview-stage").append(guide);
    }
  });
  $("#export-current-button").addEventListener("click", () => {
    const clip = currentClip();
    if (clip) openExportModal([clip]);
  });
  $("#export-all-button").addEventListener("click", () => {
    const clips = (state.project?.clips || []).filter((clip) => clip.selected);
    openExportModal(clips);
  });
  $("#confirm-export-button").addEventListener("click", confirmExport);
  $("#download-srt-button").addEventListener("click", () => {
    const clip = currentClip();
    if (clip) window.location.href = `/api/projects/${state.project.id}/clips/${clip.id}/captions`;
  });
  $("#download-xml-button").addEventListener("click", () => {
    const clip = currentClip();
    if (clip) window.location.href = `/api/projects/${state.project.id}/clips/${clip.id}/xml`;
  });
  $("#save-word-button").addEventListener("click", saveWord);
  $("#brand-form").addEventListener("submit", saveBrand);
  $("#settings-form").addEventListener("submit", saveSettings);
  ["brand-name", "brand-font", "brand-caption-color", "brand-accent-color", "brand-box-color"].forEach((id) => {
    $(`#${id}`).addEventListener("input", updateBrandPreview);
  });
  $("#help-button").addEventListener("click", () => openModal("help-modal"));
  $$(".modal-backdrop").forEach((backdrop) => backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeModal(backdrop.id);
  }));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      const open = $$(".modal-backdrop").find((node) => !node.hidden);
      if (open) closeModal(open.id);
    }
  });
}

function updateSelectedFile() {
  const file = $("#file-input").files[0];
  const node = $("#selected-file");
  if (!file) return node.hidden = true;
  node.hidden = false;
  node.innerHTML = `<span>✓ ${escapeHtml(file.name)}</span><span>${(file.size / 1024 / 1024).toFixed(1)} MB</span>`;
}

async function init() {
  bindEvents();
  await Promise.all([loadBrand(), loadSettings(), loadRecentProjects()]);
  $("#model-input").value = state.settings?.model || "base";
}

document.addEventListener("DOMContentLoaded", init);
