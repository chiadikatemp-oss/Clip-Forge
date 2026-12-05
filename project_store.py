"""Small, atomic on-disk project store for ClipForge's local web workspace."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import tempfile
import threading
import uuid

from werkzeug.utils import secure_filename


DEFAULT_SETTINGS = {
    "model": "base",
    "language": "auto",
    "brief": "",
    "aspect": "9:16",
    "reframe": "active",
    "caption_style": "bold",
    "resolution": 1080,
    "range_start": 0,
    "range_end": 0,
    "min_len": 15,
    "max_len": 45,
    "framing_position": 0.5,
    "remove_silences": False,
    "remove_fillers": False,
    "punch_in": False,
    "hook_teaser": False,
    "loudness": True,
}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class ProjectManager:
    def __init__(self, root: str | os.PathLike | None = None):
        default = Path(os.environ.get("CLIPFORGE_DATA_DIR", Path.home() / ".clipforge"))
        self.root = Path(root or default / "projects").expanduser().resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    def _directory(self, project_id: str) -> Path:
        if not project_id or any(char not in "0123456789abcdef" for char in project_id.lower()):
            raise ValueError("Invalid project id")
        return self.root / project_id.lower()

    def _json_path(self, project_id: str) -> Path:
        return self._directory(project_id) / "project.json"

    def create(self, name: str, source_file: str, metadata: dict | None = None) -> dict:
        project_id = uuid.uuid4().hex
        directory = self._directory(project_id)
        directory.mkdir(parents=True, exist_ok=False)
        now = utc_now()
        project = {
            "id": project_id,
            "name": name or "Untitled project",
            "source_name": source_file,
            "source_file": source_file,
            "status": "processing",
            "stage": "Queued",
            "progress": 0,
            "created_at": now,
            "updated_at": now,
            "duration": 0,
            "width": 0,
            "height": 0,
            "metadata": metadata or {},
            "moderation": None,
            "transcript": [],
            "clips": [],
            "settings": dict(DEFAULT_SETTINGS),
            "error": "",
        }
        self.save(project)
        return project

    def save(self, project: dict) -> dict:
        project_id = project["id"]
        project["updated_at"] = utc_now()
        path = self._json_path(project_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, temporary = tempfile.mkstemp(prefix="project_", suffix=".json", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(project, handle, ensure_ascii=False, indent=2)
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        return project

    def get(self, project_id: str) -> dict:
        with self._lock:
            path = self._json_path(project_id)
            if not path.is_file():
                raise FileNotFoundError("Project not found")
            with path.open("r", encoding="utf-8") as handle:
                return json.load(handle)

    def update(self, project_id: str, **changes) -> dict:
        with self._lock:
            project = self.get(project_id)
            project.update(changes)
            return self.save(project)

    def list(self) -> list[dict]:
        projects = []
        with self._lock:
            for path in self.root.glob("*/project.json"):
                try:
                    with path.open("r", encoding="utf-8") as handle:
                        projects.append(json.load(handle))
                except (OSError, ValueError):
                    continue
        projects.sort(key=lambda item: item.get("created_at", ""), reverse=True)
        return projects

    def project_directory(self, project: dict | str) -> Path:
        if isinstance(project, str):
            project = self.get(project)
        return self._directory(project["id"])

    def source_path(self, project: dict | str) -> Path:
        directory = self.project_directory(project)
        source_file = self.get(project)["source_file"] if isinstance(project, str) else project["source_file"]
        path = (directory / Path(source_file).name).resolve()
        if path.parent != directory.resolve():
            raise ValueError("Source path is outside the project")
        return path

    def export_directory(self, project_id: str, create: bool = True) -> Path:
        path = self._directory(project_id) / "exports"
        if create:
            path.mkdir(parents=True, exist_ok=True)
        return path

    def delete(self, project_id: str) -> None:
        with self._lock:
            shutil.rmtree(self._directory(project_id), ignore_errors=True)

    def save_upload(self, project_id: str, upload, filename: str | None = None) -> str:
        filename = secure_filename(filename or getattr(upload, "filename", "") or "video.mp4")
        if not filename or not Path(filename).suffix:
            filename = "video.mp4"
        destination = self._directory(project_id) / filename
        with destination.open("wb") as handle:
            shutil.copyfileobj(upload.stream, handle, length=1024 * 1024)
        return filename
