"""ClipForge local web workspace and JSON API.

Run directly:
    python webapp.py --host 0.0.0.0 --port 8000 --no-browser

The desktop/EXE entry point starts this app on loopback and opens the browser.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import socket
import sys
import threading
import time
import uuid
from urllib.parse import urlsplit
import webbrowser
import zipfile

from flask import Flask, jsonify, render_template, request, send_file, send_from_directory
from werkzeug.utils import secure_filename

from analysis import _ranking_segments, analyze_project, rank_transcript_windows
from moderation import (
    ModerationBlocked,
    check_source_url,
    check_transcript,
    clean_source_input,
    moderation_failed,
    moderation_from_dict,
    moderation_to_dict,
)
from project_store import DEFAULT_SETTINGS, ProjectManager, utc_now
from rendering import (
    CAPTION_STYLES,
    REFRAME_MODES,
    RenderOptions,
    export_fcpxml,
    export_srt,
    render_clip,
    render_timeline,
    suggested_caption,
)
from source_loader import (
    VIDEO_EXTENSIONS, _clean_subtitle_text, download_video_link, parse_subtitle_timing,
)


BASE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
DEFAULT_BRAND = {
    "name": "ClipForge",
    "font_family": "Arial Black",
    "caption_color": "#FFFFFF",
    "accent_color": "#FFD60A",
    "caption_box_color": "#111111",
    "logo_url": "",
}
DEFAULT_APP_SETTINGS = {
    "model": "base",
    "language": "auto",
    "aspect": "9:16",
    "caption_style": "bold",
    "resolution": 1080,
}


def _data_root(app: Flask) -> Path:
    return Path(app.config["CLIPFORGE_DATA_DIR"])


def _brand_path(app: Flask) -> Path:
    return _data_root(app) / "brand.json"


def _settings_path(app: Flask) -> Path:
    return _data_root(app) / "settings.json"


def load_brand(app: Flask) -> dict:
    try:
        with _brand_path(app).open("r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        data = {}
    brand = dict(DEFAULT_BRAND)
    brand.update({key: value for key, value in data.items() if key in DEFAULT_BRAND or key == "logo_path"})
    logo = _data_root(app) / "brand" / "logo.png"
    if not logo.is_file():
        for suffix in (".jpg", ".jpeg", ".webp"):
            candidate = _data_root(app) / "brand" / ("logo" + suffix)
            if candidate.is_file():
                logo = candidate
                break
    brand["logo_path"] = str(logo) if logo.is_file() else ""
    return brand


def public_brand(brand: dict) -> dict:
    public = dict(brand)
    public["logo_url"] = "/api/brand/logo" if brand.get("logo_path") else ""
    public.pop("logo_path", None)
    return public


def save_brand(app: Flask, data: dict, logo=None) -> dict:
    brand = load_brand(app)
    for key in ("name", "font_family", "caption_color", "accent_color", "caption_box_color"):
        if key in data:
            value = str(data[key]).strip()
            if key.endswith("_color"):
                if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                    raise ValueError(f"{key} must be a six-digit hex color")
                value = value.upper()
            brand[key] = value[:80]
    if logo is not None and getattr(logo, "filename", ""):
        suffix = Path(logo.filename).suffix.lower()
        if suffix not in (".png", ".jpg", ".jpeg", ".webp"):
            raise ValueError("Logo must be a PNG, JPG, or WebP image")
        directory = _data_root(app) / "brand"
        directory.mkdir(parents=True, exist_ok=True)
        for old in directory.glob("logo.*"):
            old.unlink(missing_ok=True)
        destination = directory / ("logo" + suffix)
        logo.save(destination)
        brand["logo_path"] = str(destination)
    stored = {key: value for key, value in brand.items() if key != "logo_path"}
    _brand_path(app).write_text(json.dumps(stored, indent=2), encoding="utf-8")
    return load_brand(app)


def load_settings(app: Flask) -> dict:
    settings = dict(DEFAULT_APP_SETTINGS)
    try:
        with _settings_path(app).open("r", encoding="utf-8") as handle:
            settings.update(json.load(handle))
    except (OSError, ValueError):
        pass
    return settings


def save_settings(app: Flask, data: dict) -> dict:
    settings = load_settings(app)
    if data.get("model") in ("tiny", "base", "small", "medium"):
        settings["model"] = data["model"]
    if isinstance(data.get("language"), str):
        settings["language"] = data["language"][:20]
    if data.get("aspect") in ("9:16", "1:1", "16:9"):
        settings["aspect"] = data["aspect"]
    if data.get("caption_style") in CAPTION_STYLES:
        settings["caption_style"] = data["caption_style"]
    try:
        resolution = int(data.get("resolution", settings.get("resolution", 1080)))
    except (TypeError, ValueError):
        resolution = 0
    if resolution in (720, 1080):
        settings["resolution"] = resolution
    _settings_path(app).write_text(json.dumps(settings, indent=2), encoding="utf-8")
    return settings


def _project_summary(project: dict) -> dict:
    return {
        "id": project["id"],
        "name": project["name"],
        "source_name": project.get("source_name", ""),
        "status": project.get("status"),
        "stage": project.get("stage"),
        "progress": project.get("progress", 0),
        "duration": project.get("duration", 0),
        "width": project.get("width", 0),
        "height": project.get("height", 0),
        "clip_count": len(project.get("clips", [])),
        "created_at": project.get("created_at"),
        "updated_at": project.get("updated_at"),
        "error": project.get("error", ""),
        "moderation": project.get("moderation"),
    }


def _find_clip(project: dict, clip_id: str) -> dict:
    for clip in project.get("clips", []):
        if clip["id"] == clip_id:
            return clip
    raise LookupError("Clip not found")


def _passed_safety_check(project: dict) -> bool:
    moderation = project.get("moderation") or {}
    return (project.get("status") == "ready" and moderation.get("allowed") is True
            and moderation.get("status") == "passed")


def _require_render_safe(project: dict, clips: list[dict] | None = None):
    """Re-check editable output text so caption/title edits cannot bypass the gate."""
    if not _passed_safety_check(project):
        result = project.get("moderation") or {}
        if result.get("allowed") is True:
            raise ModerationBlocked(moderation_failed("The project is not ready for rendering."))
        raise ModerationBlocked(moderation_from_dict(result) or moderation_failed(
            "The stored safety check is missing. Clipping is disabled."))
    words = [str(word.get("text", "")) for segment in project.get("transcript", [])
             for word in segment.get("words", [])]
    titles = [str(clip.get("title", "")) for clip in (clips or [])]
    text = " ".join(words + titles)
    result = check_transcript(text, source="Edited transcript and clip titles")
    if not result.allowed:
        raise ModerationBlocked(result)


def _validate_bounds(project: dict, start, end):
    start, end = float(start), float(end)
    duration = float(project.get("duration") or 0)
    if start < 0 or end <= start or end > duration + 0.05:
        raise ValueError("Clip boundaries must be inside the source video")
    return round(start, 3), round(end, 3)


def _render_options(app: Flask, project: dict, payload: dict | None = None) -> RenderOptions:
    payload = payload or {}
    keys = {"aspect", "reframe", "caption_style", "resolution", "remove_silences",
            "remove_fillers", "punch_in", "hook_teaser", "loudness", "framing_position"}
    values = {key: value for key, value in (project.get("settings") or {}).items() if key in keys}
    values.update({key: value for key, value in payload.items() if key in keys})
    values["brand"] = load_brand(app)
    return RenderOptions(**values).normalized()


def _safe_stem(value: str) -> str:
    stem = secure_filename(re.sub(r"[^A-Za-z0-9 _-]", "", value or "clip"))[:48]
    return stem or "clip"


def _prepare_link_project(app: Flask, project_id: str, url: str):
    manager = app.config["PROJECT_MANAGER"]
    try:
        result = check_source_url(url)
        if not result.allowed:
            raise ModerationBlocked(result)
        project = manager.get(project_id)
        directory = manager.project_directory(project)
        path, metadata = download_video_link(
            url, str(directory), app.config.get("FFMPEG"), lambda _message: None)
        metadata["webpage_url"] = url
        manager.update(
            project_id,
            source_file=os.path.basename(path),
            source_name=metadata.get("title") or url,
            name=(metadata.get("title") or "Linked video")[:100],
            metadata=metadata,
            stage="Reading video",
            progress=20,
        )
        analyze_project(manager, project_id)
    except ModerationBlocked as exc:
        manager.update(
            project_id, status="blocked", stage="Blocked by safety check", progress=100,
            moderation=moderation_to_dict(exc.result), error="",
        )
    except Exception as exc:  # noqa: BLE001
        manager.update(project_id, status="error", stage="Download failed", progress=100, error=str(exc))


def _sample_transcript() -> list[dict]:
    """Known complete transcript for the bundled public-domain narration."""
    phrases = [
        (0.15, 3.75, "And so, my fellow Americans,"),
        (3.75, 7.15, "ask not what your country can do for you;"),
        (7.15, 10.85, "ask what you can do for your country."),
    ]
    segments = []
    for repeat in range(2):
        offset = repeat * 11.0
        for start, end, text in phrases:
            tokens = text.split()
            step = (end - start) / len(tokens)
            segments.append({
                "start": round(offset + start, 3), "end": round(offset + end, 3), "text": text,
                "words": [{"start": round(offset + start + index * step, 3),
                           "end": round(offset + start + (index + 1) * step, 3),
                           "text": token, "hidden": False}
                          for index, token in enumerate(tokens)],
            })
    return segments


def create_app(project_root=None, data_root=None) -> Flask:
    app = Flask(
        __name__,
        template_folder=str(BASE_DIR / "templates"),
        static_folder=str(BASE_DIR / "static"),
    )
    app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 * 1024 * 1024
    data_dir = Path(data_root) if data_root else Path(
        os.environ.get("CLIPFORGE_DATA_DIR", Path.home() / ".clipforge"))
    app.config["PROJECT_MANAGER"] = ProjectManager(project_root or data_dir / "projects")
    app.config["CLIPFORGE_DATA_DIR"] = data_dir.expanduser().resolve()
    app.config["CLIPFORGE_DATA_DIR"].mkdir(parents=True, exist_ok=True)
    try:
        import clipforge
        app.config["FFMPEG"] = clipforge.get_ffmpeg()
    except Exception:
        app.config["FFMPEG"] = None

    @app.before_request
    def _reject_cross_site_writes():
        # The UI talks to a loopback server. Do not let an unrelated website
        # submit clips, change settings, or trigger exports through the browser.
        if not request.path.startswith("/api/") or request.method in ("GET", "HEAD", "OPTIONS"):
            return None
        origin = request.headers.get("Origin")
        if origin:
            try:
                source = urlsplit(origin)
                expected_host = request.headers.get("X-Forwarded-Host", request.host).split(",", 1)[0]
                if source.netloc.lower() != expected_host.strip().lower():
                    return jsonify({"error": "Cross-site requests are not allowed."}), 403
            except ValueError:
                return jsonify({"error": "Invalid request origin."}), 403
        if request.headers.get("Sec-Fetch-Site") == "cross-site":
            return jsonify({"error": "Cross-site requests are not allowed."}), 403
        return None

    @app.after_request
    def _headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/api/health")
    def health():
        return jsonify({"ok": True, "app": "ClipForge", "time": utc_now()})

    @app.get("/api/projects")
    def projects():
        manager = app.config["PROJECT_MANAGER"]
        return jsonify({"projects": [_project_summary(item) for item in manager.list()]})

    @app.post("/api/projects")
    def create_project():
        manager = app.config["PROJECT_MANAGER"]
        upload = request.files.get("file")
        link = clean_source_input(request.form.get("link", ""))
        brief = str(request.form.get("brief", ""))[:1000]
        try:
            range_start = max(0.0, float(request.form.get("range_start", 0) or 0))
            range_end = max(0.0, float(request.form.get("range_end", 0) or 0))
        except (TypeError, ValueError):
            return jsonify({"error": "Analysis range must be a number of seconds."}), 400
        if range_end and range_end <= range_start:
            return jsonify({"error": "Analysis range end must be after its start."}), 400
        model = request.form.get("model", "base")
        language = request.form.get("language", "auto")
        if bool(upload) == bool(link):
            return jsonify({"error": "Choose one video file or one video link."}), 400
        if model not in ("tiny", "base", "small", "medium"):
            return jsonify({"error": "Unsupported transcription model."}), 400

        if link:
            link_result = check_source_url(link)
            if not link_result.allowed:
                return jsonify({
                    "error": link_result.summary,
                    "moderation": moderation_to_dict(link_result),
                }), 403
            project = manager.create("Linked video", "source.mp4", {"webpage_url": link})
            project["settings"].update(load_settings(app))
            project["settings"].update({
                "brief": brief, "model": model, "language": language,
                "range_start": range_start, "range_end": range_end,
            })
            manager.save(project)
            threading.Thread(
                target=_prepare_link_project, args=(app, project["id"], link), daemon=True
            ).start()
            return jsonify({"project": manager.get(project["id"])}), 202

        filename = secure_filename(upload.filename or "video.mp4")
        if Path(filename).suffix.lower() not in VIDEO_EXTENSIONS:
            return jsonify({"error": "Use an MP4, MOV, MKV, AVI, WebM, or M4V file."}), 400
        name = Path(filename).stem or "Untitled project"
        project = manager.create(name, filename, {
            "filename": filename,
            "title": name,
        })
        project["settings"].update(load_settings(app))
        try:
            saved_name = manager.save_upload(project["id"], upload, filename)
            metadata = dict(project["metadata"])
            metadata["filename"] = saved_name
            subtitle = request.files.get("subtitle")
            if subtitle is not None and getattr(subtitle, "filename", ""):
                suffix = Path(subtitle.filename).suffix.lower()
                if suffix not in (".srt", ".vtt"):
                    raise ValueError("Subtitles must be .srt or .vtt")
                raw = subtitle.read(5_000_001).decode("utf-8", errors="replace")
                if len(raw) > 5_000_000:
                    raise ValueError("Subtitle file is too large (maximum 5 MB).")
                metadata["subtitle"] = _clean_subtitle_text(raw)
                metadata["subtitle_segments"] = parse_subtitle_timing(raw)
            project["metadata"] = metadata
            project["source_file"] = saved_name
            project["source_name"] = saved_name
            project["settings"].update({
                "brief": brief, "model": model, "language": language,
                "range_start": range_start, "range_end": range_end,
            })
            manager.save(project)
        except Exception as exc:  # noqa: BLE001
            manager.delete(project["id"])
            return jsonify({"error": str(exc)}), 400
        threading.Thread(target=analyze_project, args=(manager, project["id"]), daemon=True).start()
        return jsonify({"project": manager.get(project["id"])}), 202

    @app.post("/api/sample")
    def create_sample_project():
        sample = BASE_DIR / "static" / "sample.mp4"
        if not sample.is_file():
            return jsonify({"error": "The bundled sample video is missing."}), 404
        manager = app.config["PROJECT_MANAGER"]
        segments = _sample_transcript()
        project = manager.create("ClipForge sample — Ask not", "sample.mp4", {
            "title": "ClipForge sample — Ask not", "filename": "sample.mp4",
            "subtitle": " ".join(segment["text"] for segment in segments),
            "subtitle_segments": segments, "prefer_subtitles": True,
        })
        project["source_name"] = "ClipForge sample.mp4"
        project["settings"].update(load_settings(app))
        project["settings"].update({
            "brief": "Find the strongest self-contained statements.", "min_len": 6, "max_len": 15,
        })
        manager.save(project)
        destination = manager.project_directory(project) / "sample.mp4"
        destination.write_bytes(sample.read_bytes())
        threading.Thread(target=analyze_project, args=(manager, project["id"]), daemon=True).start()
        return jsonify({"project": manager.get(project["id"])}), 202

    @app.get("/api/projects/<project_id>")
    def get_project(project_id):
        try:
            return jsonify({"project": app.config["PROJECT_MANAGER"].get(project_id)})
        except FileNotFoundError:
            return jsonify({"error": "Project not found"}), 404

    @app.delete("/api/projects/<project_id>")
    def delete_project(project_id):
        app.config["PROJECT_MANAGER"].delete(project_id)
        return jsonify({"ok": True})

    @app.post("/api/projects/<project_id>/rerank")
    def rerank(project_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        if not _passed_safety_check(project):
            return jsonify({"error": "The project has not passed the safety check."}), 409
        payload = request.get_json(silent=True) or {}
        variant = int(payload.get("variant", int(time.time())))
        settings = project.get("settings") or {}
        clips = rank_transcript_windows(
            _ranking_segments(project.get("transcript", []), settings),
            min_len=max(3.0, float(settings.get("min_len", 15))),
            max_len=max(6.0, float(settings.get("max_len", 45))), clips=15,
            brief=settings.get("brief", ""), variant=variant,
        )
        manager.update(project_id, clips=clips, stage="Ready", progress=100)
        return jsonify({"project": manager.get(project_id)})

    @app.patch("/api/projects/<project_id>/settings")
    def update_project_settings(project_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        payload = request.get_json(silent=True) or {}
        settings = dict(project.get("settings") or {})
        for key in DEFAULT_SETTINGS:
            if key in payload:
                settings[key] = payload[key]
        if settings.get("aspect") not in ("9:16", "1:1", "16:9"):
            return jsonify({"error": "Unsupported aspect ratio."}), 400
        if settings.get("caption_style") not in CAPTION_STYLES:
            return jsonify({"error": "Unsupported caption style."}), 400
        if settings.get("reframe") not in REFRAME_MODES:
            return jsonify({"error": "Unsupported reframe mode."}), 400
        if settings.get("model") not in ("tiny", "base", "small", "medium"):
            return jsonify({"error": "Unsupported transcription model."}), 400
        try:
            settings["resolution"] = 720 if int(settings.get("resolution", 1080)) <= 720 else 1080
            settings["range_start"] = max(0.0, float(settings.get("range_start", 0) or 0))
            settings["range_end"] = max(0.0, float(settings.get("range_end", 0) or 0))
            settings["framing_position"] = max(0.0, min(1.0, float(settings.get("framing_position", 0.5))))
            settings["min_len"] = max(3.0, float(settings.get("min_len", 15)))
            settings["max_len"] = max(6.0, float(settings.get("max_len", 45)))
            for key in ("remove_silences", "remove_fillers", "punch_in", "hook_teaser", "loudness"):
                settings[key] = bool(settings.get(key))
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid numeric settings."}), 400
        if settings["max_len"] < settings["min_len"]:
            return jsonify({"error": "Maximum clip length must be at least the minimum."}), 400
        if settings["range_end"] and settings["range_end"] <= settings["range_start"]:
            return jsonify({"error": "Analysis range end must be after its start."}), 400
        if settings["range_end"] > float(project.get("duration") or 0) + 0.05:
            return jsonify({"error": "Analysis range is outside the video."}), 400
        settings["brief"] = str(settings.get("brief", ""))[:1000]
        settings["language"] = str(settings.get("language", "auto"))[:20]
        manager.update(project_id, settings=settings)
        return jsonify({"project": manager.get(project_id)})

    @app.patch("/api/projects/<project_id>/clips/<clip_id>")
    def update_clip(project_id, clip_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        clip = _find_clip(project, clip_id)
        payload = request.get_json(silent=True) or {}
        if "start" in payload or "end" in payload:
            clip["start"], clip["end"] = _validate_bounds(
                project, payload.get("start", clip["start"]), payload.get("end", clip["end"]))
        if "title" in payload:
            clip["title"] = str(payload["title"])[:120]
        if "selected" in payload:
            clip["selected"] = bool(payload["selected"])
        manager.save(project)
        return jsonify({"clip": clip})

    @app.post("/api/projects/<project_id>/clips")
    def add_clip(project_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        if not _passed_safety_check(project):
            return jsonify({"error": "The project has not passed the safety check."}), 409
        payload = request.get_json(silent=True) or {}
        start, end = _validate_bounds(project, payload.get("start"), payload.get("end"))
        words = [
            word.get("text", "") for segment in project.get("transcript", [])
            for word in segment.get("words", [])
            if float(word.get("end", 0)) >= start and float(word.get("start", 0)) <= end
        ]
        clip = {
            "id": uuid.uuid4().hex[:12],
            "start": start,
            "end": end,
            "title": str(payload.get("title") or "Manual clip")[:120],
            "reason": "Created manually from the transcript.",
            "score": 70,
            "text": " ".join(words),
            "selected": True,
        }
        project.setdefault("clips", []).append(clip)
        manager.save(project)
        return jsonify({"clip": clip}), 201

    @app.delete("/api/projects/<project_id>/clips/<clip_id>")
    def delete_clip(project_id, clip_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        project["clips"] = [clip for clip in project.get("clips", []) if clip["id"] != clip_id]
        manager.save(project)
        return jsonify({"ok": True})

    @app.post("/api/projects/<project_id>/clips/<clip_id>/duplicate")
    def duplicate_clip(project_id, clip_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        source = dict(_find_clip(project, clip_id))
        source["id"] = uuid.uuid4().hex[:12]
        source["title"] = (source.get("title", "Clip") + " copy")[:120]
        project.setdefault("clips", []).append(source)
        manager.save(project)
        return jsonify({"clip": source}), 201

    @app.patch("/api/projects/<project_id>/transcript/<int:segment_index>/<int:word_index>")
    def edit_word(project_id, segment_index, word_index):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        try:
            word = project["transcript"][segment_index]["words"][word_index]
        except (IndexError, KeyError):
            return jsonify({"error": "Word not found"}), 404
        payload = request.get_json(silent=True) or {}
        if "text" in payload:
            word["text"] = str(payload["text"])[:120]
        if "hidden" in payload:
            word["hidden"] = bool(payload["hidden"])
        manager.save(project)
        return jsonify({"word": word})

    @app.get("/api/projects/<project_id>/source")
    def source_video(project_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        path = manager.source_path(project)
        if not path.is_file():
            return jsonify({"error": "Source video is missing."}), 404
        mimetype = {
            ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime",
            ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
        }.get(path.suffix.lower(), "application/octet-stream")
        return send_file(path, conditional=True, mimetype=mimetype)

    def _clip_context(project_id, clip_id):
        manager = app.config["PROJECT_MANAGER"]
        project = manager.get(project_id)
        clip = _find_clip(project, clip_id)
        return manager, project, clip

    @app.post("/api/projects/<project_id>/clips/<clip_id>/preview")
    def preview_clip(project_id, clip_id):
        try:
            manager = app.config["PROJECT_MANAGER"]
            project = manager.get(project_id)
            if not _passed_safety_check(project):
                return jsonify({"error": "The project has not passed the safety check."}), 409
            clip = _find_clip(project, clip_id)
            _require_render_safe(project, [clip])
            options = _render_options(app, project, request.get_json(silent=True))
            directory = manager.export_directory(project_id)
            output = directory / f"{_safe_stem(clip.get('title'))}_{clip_id}_preview.mp4"
            project["_source_absolute"] = str(manager.source_path(project))
            render_clip(project, clip, str(output), options, preview=True, logf=lambda _message: None)
            _words, duration, _segments = render_timeline(project, clip, options)
            return jsonify({"url": f"/api/projects/{project_id}/exports/{output.name}",
                            "duration": duration})
        except ModerationBlocked as exc:
            return jsonify({"error": exc.result.summary, "moderation": moderation_to_dict(exc.result)}), 403
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404
        except Exception as exc:  # noqa: BLE001
            return jsonify({"error": str(exc)}), 500

    @app.post("/api/projects/<project_id>/clips/<clip_id>/export")
    def export_one(project_id, clip_id):
        try:
            manager = app.config["PROJECT_MANAGER"]
            project = manager.get(project_id)
            if not _passed_safety_check(project):
                return jsonify({"error": "The project has not passed the safety check."}), 409
            clip = _find_clip(project, clip_id)
            _require_render_safe(project, [clip])
            options = _render_options(app, project, request.get_json(silent=True))
            directory = manager.export_directory(project_id)
            stem = f"{_safe_stem(clip.get('title'))}_{clip_id}"
            output = directory / f"{stem}.mp4"
            project["_source_absolute"] = str(manager.source_path(project))
            render_clip(project, clip, str(output), options, logf=lambda _message: None)
            srt = directory / f"{stem}.srt"
            xml = directory / f"{stem}.fcpxml"
            export_srt(project, clip, str(srt), options)
            export_fcpxml(project, clip, str(xml), str(manager.source_path(project)), options)
            return jsonify({
                "url": f"/api/projects/{project_id}/exports/{output.name}",
                "srt_url": f"/api/projects/{project_id}/exports/{srt.name}",
                "xml_url": f"/api/projects/{project_id}/exports/{xml.name}",
                "suggested": suggested_caption(project, clip),
            })
        except ModerationBlocked as exc:
            return jsonify({"error": exc.result.summary, "moderation": moderation_to_dict(exc.result)}), 403
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404
        except Exception as exc:  # noqa: BLE001
            return jsonify({"error": str(exc)}), 500

    @app.post("/api/projects/<project_id>/export")
    def export_project(project_id):
        try:
            manager = app.config["PROJECT_MANAGER"]
            project = manager.get(project_id)
            if not _passed_safety_check(project):
                return jsonify({"error": "The project has not passed the safety check."}), 409
            payload = request.get_json(silent=True) or {}
            clip_ids = payload.get("clip_ids") or [
                clip["id"] for clip in project.get("clips", []) if clip.get("selected", True)]
            clips = [_find_clip(project, clip_id) for clip_id in clip_ids]
            if not clips:
                return jsonify({"error": "Select at least one clip to export."}), 400
            _require_render_safe(project, clips)
            options = _render_options(app, project, payload)
            directory = manager.export_directory(project_id)
            project["_source_absolute"] = str(manager.source_path(project))
            files = []
            captions = []
            for clip in clips:
                stem = f"{_safe_stem(clip.get('title'))}_{clip['id']}"
                mp4 = directory / f"{stem}.mp4"
                srt = directory / f"{stem}.srt"
                xml = directory / f"{stem}.fcpxml"
                render_clip(project, clip, str(mp4), options, logf=lambda _message: None)
                export_srt(project, clip, str(srt), options)
                export_fcpxml(project, clip, str(xml), str(manager.source_path(project)), options)
                files.extend((mp4, srt, xml))
                captions.append(suggested_caption(project, clip)["caption"])
            post_file = directory / "post_captions.txt"
            post_file.write_text("\n\n---\n\n".join(captions), encoding="utf-8")
            files.append(post_file)
            archive = directory / f"ClipForge_export_{int(time.time())}.zip"
            with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
                for path in files:
                    bundle.write(path, arcname=path.name)
            return jsonify({"url": f"/api/projects/{project_id}/exports/{archive.name}",
                            "files": len(files)})
        except ModerationBlocked as exc:
            return jsonify({"error": exc.result.summary, "moderation": moderation_to_dict(exc.result)}), 403
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404
        except Exception as exc:  # noqa: BLE001
            return jsonify({"error": str(exc)}), 500

    @app.get("/api/projects/<project_id>/clips/<clip_id>/captions")
    def clip_captions(project_id, clip_id):
        try:
            manager, project, clip = _clip_context(project_id, clip_id)
            _require_render_safe(project, [clip])
            output = manager.export_directory(project_id) / f"{_safe_stem(clip.get('title'))}_{clip_id}.srt"
            export_srt(project, clip, str(output), _render_options(app, project))
            return send_file(output, as_attachment=True, download_name=output.name)
        except ModerationBlocked as exc:
            return jsonify({"error": exc.result.summary, "moderation": moderation_to_dict(exc.result)}), 403
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404

    @app.get("/api/projects/<project_id>/clips/<clip_id>/xml")
    def clip_xml(project_id, clip_id):
        try:
            manager, project, clip = _clip_context(project_id, clip_id)
            _require_render_safe(project, [clip])
            output = manager.export_directory(project_id) / f"{_safe_stem(clip.get('title'))}_{clip_id}.fcpxml"
            export_fcpxml(project, clip, str(output), str(manager.source_path(project)),
                          _render_options(app, project))
            return send_file(output, as_attachment=True, download_name=output.name)
        except ModerationBlocked as exc:
            return jsonify({"error": exc.result.summary, "moderation": moderation_to_dict(exc.result)}), 403
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404

    @app.get("/api/projects/<project_id>/clips/<clip_id>/suggested-caption")
    def clip_suggested_caption(project_id, clip_id):
        try:
            _manager, project, clip = _clip_context(project_id, clip_id)
            _require_render_safe(project, [clip])
            return jsonify(suggested_caption(project, clip))
        except ModerationBlocked as exc:
            return jsonify({"error": exc.result.summary, "moderation": moderation_to_dict(exc.result)}), 403
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404

    @app.get("/api/projects/<project_id>/exports/<path:filename>")
    def project_export(project_id, filename):
        manager = app.config["PROJECT_MANAGER"]
        directory = manager.export_directory(project_id, create=False)
        if not directory.is_dir():
            return jsonify({"error": "Export not found"}), 404
        return send_from_directory(directory, filename, conditional=True)

    @app.get("/api/brand")
    def get_brand():
        return jsonify({"brand": public_brand(load_brand(app))})

    @app.post("/api/brand")
    def update_brand():
        try:
            brand = save_brand(app, request.get_json(silent=True) or {}, request.files.get("logo"))
            return jsonify({"brand": public_brand(brand)})
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.get("/api/brand/logo")
    def brand_logo():
        brand = load_brand(app)
        if not brand.get("logo_path"):
            return jsonify({"error": "No logo uploaded"}), 404
        return send_file(brand["logo_path"])

    @app.get("/api/settings")
    def get_settings():
        return jsonify({"settings": load_settings(app)})

    @app.post("/api/settings")
    def update_settings():
        return jsonify({"settings": save_settings(app, request.get_json(silent=True) or {})})

    @app.errorhandler(413)
    def too_large(_error):
        return jsonify({"error": "The selected file is too large."}), 413

    @app.errorhandler(ValueError)
    def invalid_request(error):
        if request.path.startswith("/api/"):
            return jsonify({"error": str(error)}), 400
        raise error

    @app.errorhandler(404)
    def not_found(_error):
        if request.path.startswith("/api/"):
            return jsonify({"error": "Not found"}), 404
        return render_template("index.html"), 200

    return app


app = create_app()


def _free_port(preferred: int | None) -> int:
    if preferred:
        return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def main(host: str | None = None, port: int | None = None, open_browser: bool = True):
    parser = argparse.ArgumentParser(description="ClipForge local web workspace")
    parser.add_argument("--host", default=host or "127.0.0.1")
    parser.add_argument("--port", type=int, default=port)
    parser.add_argument("--no-browser", action="store_true", default=not open_browser)
    args = parser.parse_args()
    selected_port = _free_port(args.port)
    url = f"http://{'127.0.0.1' if args.host == '0.0.0.0' else args.host}:{selected_port}"
    print(f"ClipForge is running at {url}")
    print("Press Ctrl+C to stop. Your projects stay in the local ClipForge data folder.")
    if open_browser and not args.no_browser:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host=args.host, port=selected_port, threaded=True, debug=False, use_reloader=False)


if __name__ == "__main__":
    main()
