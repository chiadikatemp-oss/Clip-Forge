"""Load a local video or download a supported public video link for ClipForge."""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import os
import re
import tempfile

from moderation import ModerationBlocked, check_source_url, looks_like_link, clean_source_input


VIDEO_EXTENSIONS = (".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v")


@dataclass(frozen=True)
class LoadedSource:
    path: str
    metadata: dict
    source: str
    is_link: bool


def _clean_subtitle_text(raw: str) -> str:
    """Turn WebVTT/SRT into scannable text without timestamps or markup."""
    lines = []
    for line in raw.replace("\r", "").splitlines():
        stripped = line.strip()
        if not stripped or stripped.upper() == "WEBVTT" or "-->" in stripped:
            continue
        if stripped.isdigit() or stripped.startswith(("NOTE ", "STYLE", "Kind:", "Language:")):
            continue
        stripped = re.sub(r"<[^>]+>", "", stripped)
        stripped = re.sub(r"\{[^}]+\}", "", stripped)
        lines.append(stripped)
    return " ".join(lines)


def _find_subtitle(video_path: str) -> str:
    stem, _ = os.path.splitext(video_path)
    tracks = []
    for suffix in (".srt", ".vtt", ".en.srt", ".en.vtt"):
        candidate = stem + suffix
        if os.path.isfile(candidate):
            try:
                with open(candidate, "r", encoding="utf-8", errors="replace") as handle:
                    tracks.append(_clean_subtitle_text(handle.read()))
            except OSError:
                continue
    return " ".join(track for track in tracks if track)


def _is_within(path: str, directory: str) -> bool:
    try:
        return os.path.commonpath((os.path.realpath(path), os.path.realpath(directory))) == os.path.realpath(directory)
    except ValueError:
        return False


def _download_video_link(url: str, directory: str, ffmpeg: str | None, logf=print):
    try:
        import yt_dlp
    except ImportError as exc:
        raise RuntimeError(
            "Video links require yt-dlp. Install it with: python -m pip install yt-dlp"
        ) from exc

    options = {
        "format": (
            "bestvideo[ext=mp4][height<=1080]+bestaudio[ext=m4a]/"
            "best[ext=mp4][height<=1080]/"
            "bestvideo[height<=1080]+bestaudio/best[height<=1080]"
        ),
        "outtmpl": os.path.join(directory, "source.%(ext)s"),
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "cachedir": False,
        "socket_timeout": 25,
        "retries": 2,
        "fragment_retries": 2,
        "max_filesize": 2 * 1024 * 1024 * 1024,
        "merge_output_format": "mp4",
        "restrictfilenames": True,
        "writesubtitles": True,
        "writeautomaticsub": True,
        "subtitleslangs": ["en"],
        "subtitlesformat": "vtt",
        "overwrites": True,
    }
    if ffmpeg:
        options["ffmpeg_location"] = ffmpeg

    logf("      Downloading the public video for a local safety check...")
    try:
        with yt_dlp.YoutubeDL(options) as downloader:
            info = downloader.extract_info(url, download=True)
    except Exception as exc:  # yt-dlp exposes several platform-specific errors.
        detail = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", str(exc))
        detail = detail.replace("\n", " ").strip()[-350:]
        raise RuntimeError(
            "The video link could not be downloaded, so it cannot be safety-checked. "
            "Make sure it is a public, available video and try again."
            + (f" ({detail})" if detail else "")
        ) from exc

    if not info or info.get("_type") not in (None, "video"):
        raise RuntimeError("The link did not resolve to a single video. Clipping is disabled.")

    candidates = []
    for item in info.get("requested_downloads") or []:
        candidates.append(item.get("filepath") or item.get("_filename"))
    candidates.extend((info.get("filepath"), info.get("_filename")))
    video_path = next(
        (path for path in candidates if path and os.path.isfile(path)
         and path.lower().endswith(VIDEO_EXTENSIONS) and _is_within(path, directory)),
        None,
    )
    if not video_path:
        raise RuntimeError(
            "The download did not contain a supported video file, so the safety check cannot run."
        )

    subtitles = []
    for items in (info.get("requested_subtitles") or {}).values():
        if isinstance(items, dict):
            items = [items]
        for item in items or []:
            path = item.get("filepath")
            if not path or not os.path.isfile(path) or not _is_within(path, directory):
                continue
            try:
                with open(path, "r", encoding="utf-8", errors="replace") as handle:
                    subtitles.append(_clean_subtitle_text(handle.read()))
            except OSError:
                continue

    metadata = {
        "title": info.get("title") or "",
        "description": info.get("description") or "",
        "tags": info.get("tags") or [],
        "categories": info.get("categories") or [],
        "uploader": info.get("uploader") or "",
        "extractor": info.get("extractor_key") or "",
        "webpage_url": info.get("webpage_url") or "",
        "duration": info.get("duration"),
        "subtitle": " ".join(part for part in subtitles if part),
        "filename": os.path.basename(video_path),
    }
    return os.path.abspath(video_path), metadata


@contextmanager
def open_video_source(source: str, ffmpeg: str | None = None, logf=print):
    """Yield a usable source path; linked downloads are removed on exit.

    Link validation happens before yt-dlp is invoked. The caller can therefore
    reject unsafe sources without making a network request or creating clips.
    """
    source = str(source or "").strip()
    if looks_like_link(source):
        url = clean_source_input(source)
        result = check_source_url(url)
        if not result.allowed:
            logf("LINK BLOCKED: " + result.summary)
            for finding in result.findings:
                logf(f"  - {finding.category}: {finding.description}")
            raise ModerationBlocked(result)
        with tempfile.TemporaryDirectory(prefix="clipforge_link_") as directory:
            path, metadata = _download_video_link(url, directory, ffmpeg, logf)
            yield LoadedSource(path, metadata, url, True)
        return

    path = os.path.abspath(os.path.expanduser(source))
    if not os.path.isfile(path):
        raise FileNotFoundError("Pick an existing video file first.")
    if not path.lower().endswith(VIDEO_EXTENSIONS):
        raise ValueError("Unsupported video file. Use MP4, MOV, MKV, AVI, WebM, or M4V.")
    metadata = {
        "filename": os.path.basename(path),
        "subtitle": _find_subtitle(path),
    }
    yield LoadedSource(path, metadata, path, False)
