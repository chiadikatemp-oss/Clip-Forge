"""Transcript analysis and clip ranking for the ClipForge web workspace."""
from __future__ import annotations

import hashlib
import math
import os
import random
import re
import tempfile

import clipforge
from moderation import (
    ModerationBlocked,
    check_metadata,
    check_transcript,
    finish_moderation,
    moderation_failed,
    moderation_to_dict,
)


FILLER_RE = re.compile(r"\b(?:um|uh|erm|ah|like|you know|i mean|sort of|kind of)\b", re.I)
INTRO_RE = re.compile(
    r"\b(?:welcome back|subscribe|sponsored by|today'?s episode|let'?s get started|"
    r"before we start|announcement|break for an ad)\b", re.I)


def _stage(manager, project_id: str, stage: str, progress: int):
    manager.update(project_id, stage=stage, progress=progress)


def _serialize_segments(segments):
    serialised = []
    for segment in segments:
        words = []
        for word in segment.get("words", []):
            if isinstance(word, dict):
                words.append({
                    "start": float(word.get("start", 0)),
                    "end": float(word.get("end", 0)),
                    "text": str(word.get("text", "")),
                    "hidden": bool(word.get("hidden")),
                })
            else:
                words.append({
                    "start": float(word[0]), "end": float(word[1]),
                    "text": str(word[2]), "hidden": False,
                })
        serialised.append({
            "start": float(segment.get("start", 0)),
            "end": float(segment.get("end", 0)),
            "text": str(segment.get("text", "")),
            "words": words,
        })
    return serialised


def _block(manager, project_id: str, result, stage: str):
    manager.update(
        project_id,
        status="blocked",
        stage=stage,
        progress=100,
        moderation=moderation_to_dict(result),
        error="",
    )


def _title_from_text(text: str) -> str:
    cleaned = FILLER_RE.sub("", text or "").strip()
    words = re.findall(r"[\w'’$-]+", cleaned, re.UNICODE)
    if not words:
        return "Untitled clip"
    title = " ".join(words[:11]).strip(" ,;:-")
    if len(title) > 78:
        title = title[:75].rsplit(" ", 1)[0] + "…"
    return title[:1].upper() + title[1:]


def _reason_for(text: str, score: float, brief: str = "") -> str:
    reasons = []
    if re.search(r"\b(?:number one|secret|never|nobody|shocking|insane|crazy|wild|"
                 r"million|billion|record|unbelievable)\b", text, re.I):
        reasons.append("opens with a strong hook")
    if re.search(r"\d[\d,.]*(?:\s*(?:thousand|million|billion|k|m)\b| dollars?)", text, re.I):
        reasons.append("uses concrete numbers")
    if "?" in text:
        reasons.append("frames a curiosity question")
    if brief and any(word.lower() in text.lower() for word in re.findall(r"\w+", brief) if len(word) > 3):
        reasons.append("matches your editing brief")
    if score >= 5:
        reasons.append("has high speech energy")
    if not reasons:
        reasons.append("is a self-contained thought with a clean payoff")
    return "Picked because it " + ", ".join(reasons[:3]) + "."


def _normalise_scores(candidates: list[dict]) -> list[dict]:
    if not candidates:
        return []
    best = max(candidate["raw_score"] for candidate in candidates) or 1.0
    for candidate in candidates:
        candidate["score"] = max(35, min(99, round(48 + 50 * candidate["raw_score"] / best)))
    return candidates


def rank_clip_windows(segs, data, sr, min_len=15, max_len=45, clips=15, brief="", variant=0):
    raw = clipforge.score_windows(segs, data, sr, min_len, max_len)
    candidates = []
    for item in raw:
        text = item.get("text") or ""
        penalty = 2.5 if INTRO_RE.search(text) else 0.0
        filler_penalty = min(1.5, len(FILLER_RE.findall(text)) * 0.08)
        brief_bonus = 0.0
        if brief:
            brief_words = [word.lower() for word in re.findall(r"\w+", brief) if len(word) > 3]
            brief_bonus = min(3.0, sum(1.0 for word in brief_words if word in text.lower()))
        jitter = random.Random(f"{variant}:{item['start']}:{item['end']}:{text[:40]}").uniform(-0.35, 0.35)
        raw_score = max(0.0, item["score"] - penalty - filler_penalty + brief_bonus + jitter)
        candidates.append({
            "start": round(float(item["start"]), 3),
            "end": round(float(item["end"]), 3),
            "raw_score": raw_score,
            "title": _title_from_text(text),
            "reason": _reason_for(text, raw_score, brief),
            "text": text,
        })
    candidates = _normalise_scores(candidates)[:clips]
    for index, candidate in enumerate(candidates, 1):
        candidate["id"] = hashlib.sha1(
            f"{candidate['start']}:{candidate['end']}:{index}:{variant}".encode()
        ).hexdigest()[:12]
        candidate["selected"] = True
        candidate.pop("raw_score", None)
    return candidates


def rank_transcript_windows(segs, min_len=15, max_len=45, clips=15, brief="", variant=0):
    """Audio-free alternative ranking used by 'Find different moments'."""
    candidates = []
    for i, first in enumerate(segs):
        for j in range(i, len(segs)):
            length = segs[j]["end"] - first["start"]
            if length > max_len:
                break
            if length < min_len:
                continue
            text = " ".join(segment.get("text", "") for segment in segs[i:j + 1]).strip()
            if not text:
                continue
            words = max(1, len(text.split()))
            hooks = len(clipforge.HOOK_RE.findall(text))
            questions = min(3, text.count("?"))
            brief_words = [word.lower() for word in re.findall(r"\w+", brief) if len(word) > 3]
            brief_hits = sum(1 for word in brief_words if word in text.lower())
            filler_penalty = min(2.0, len(FILLER_RE.findall(text)) * 0.1)
            intro_penalty = 3.0 if INTRO_RE.search(text) else 0.0
            length_bonus = math.exp(-((length - 30.0) / 25.0) ** 2)
            jitter = random.Random(f"{variant}:{first['start']}:{segs[j]['end']}:{text[:40]}").uniform(0, 1.2)
            score = (hooks * 10.0 / words * 4 + questions * 0.7 + brief_hits * 1.4
                     + length_bonus + jitter - filler_penalty - intro_penalty)
            candidates.append({
                "start": round(float(first["start"]), 3),
                "end": round(float(segs[j]["end"]), 3),
                "raw_score": max(0.0, score),
                "title": _title_from_text(text),
                "reason": _reason_for(text, score, brief),
                "text": text,
            })
    candidates = _normalise_scores(candidates)[:clips]
    for index, candidate in enumerate(candidates, 1):
        candidate["id"] = hashlib.sha1(
            f"{candidate['start']}:{candidate['end']}:{index}:{variant}".encode()
        ).hexdigest()[:12]
        candidate["selected"] = True
        candidate.pop("raw_score", None)
    return candidates


def _ranking_segments(segs, settings):
    """Limit ranking only; moderation above always sees the complete source."""
    duration = max((float(segment.get("end", 0)) for segment in segs), default=0)
    try:
        start = max(0.0, float(settings.get("range_start", 0) or 0))
        end = float(settings.get("range_end", 0) or 0) or duration
    except (TypeError, ValueError):
        return segs
    if end <= start:
        return []
    return [segment for segment in segs
            if float(segment.get("end", 0)) > start and float(segment.get("start", 0)) < end]


def analyze_project(manager, project_id: str):
    """Run the mandatory full-source moderation pass, then rank highlights."""
    try:
        project = manager.get(project_id)
        settings = project.get("settings") or {}
        source_path = manager.source_path(project)
        _stage(manager, project_id, "Checking link and metadata", 8)

        metadata_result = check_metadata(project.get("metadata") or {})
        if not metadata_result.allowed:
            _block(manager, project_id, metadata_result, "Blocked by safety check")
            return

        _stage(manager, project_id, "Reading video", 18)
        duration, width, height = clipforge.probe(str(source_path))
        if duration <= 0:
            raise RuntimeError("The video duration could not be read.")
        manager.update(project_id, duration=duration, width=width, height=height)

        _stage(manager, project_id, "Extracting audio", 30)
        ffmpeg = clipforge.get_ffmpeg()
        with tempfile.TemporaryDirectory(prefix="clipforge_analysis_") as temporary:
            wav = os.path.join(temporary, "audio16k.wav")
            data, sr = clipforge._extract_audio(str(source_path), ffmpeg, wav)
            subtitle_segments = (project.get("metadata") or {}).get("subtitle_segments") or []
            transcript_source = "Full audio transcript"
            if subtitle_segments and (project.get("metadata") or {}).get("prefer_subtitles"):
                segs = subtitle_segments
                transcript_source = "Video subtitles"
                _stage(manager, project_id, "Reading the complete sample transcript", 55)
            else:
                _stage(manager, project_id, "Transcribing the full video", 45)
                try:
                    segs = clipforge.transcribe(
                        data, sr, settings.get("model", "base"), print,
                        language=settings.get("language", "auto"),
                    )
                except TypeError:
                    # Backward compatibility for embedders that replace transcribe().
                    segs = clipforge.transcribe(data, sr, settings.get("model", "base"), print)
                except Exception:
                    if not subtitle_segments:
                        raise
                    segs = subtitle_segments
                    transcript_source = "Video subtitles"
                    _stage(manager, project_id, "Using the supplied subtitle track", 60)
                if not segs and subtitle_segments:
                    segs = subtitle_segments
                    transcript_source = "Video subtitles"

        transcript = " ".join(segment.get("text", "") for segment in segs if segment.get("text"))
        subtitles = str((project.get("metadata") or {}).get("subtitle") or "")
        _stage(manager, project_id, "Checking transcript against guidelines", 72)
        transcript_result = check_transcript(transcript, source=transcript_source)
        findings = list(transcript_result.findings)
        checked = list(metadata_result.checked_sources) + list(transcript_result.checked_sources)
        if (subtitles.strip() and subtitles.strip() != transcript.strip()
                and transcript_source != "Video subtitles"):
            subtitle_result = check_transcript(subtitles, source="Video subtitles")
            findings.extend(subtitle_result.findings)
            checked.extend(subtitle_result.checked_sources)
        moderation_result = finish_moderation(findings, tuple(dict.fromkeys(checked)))
        if not moderation_result.allowed:
            _block(manager, project_id, moderation_result, "Blocked by safety check")
            return

        _stage(manager, project_id, "Ranking the strongest moments", 86)
        ranking_segments = _ranking_segments(segs, settings)
        if ranking_segments:
            clips = rank_clip_windows(
                ranking_segments, data, sr,
                min_len=max(3.0, float(settings.get("min_len", 15))),
                max_len=max(6.0, float(settings.get("max_len", 45))), clips=15,
                brief=settings.get("brief", ""),
            )
        else:
            clips = []
        manager.update(
            project_id,
            status="ready",
            stage="Ready" if clips else "No speech found",
            progress=100,
            transcript=_serialize_segments(segs),
            clips=clips,
            moderation=moderation_to_dict(moderation_result),
            error="",
        )
    except ModerationBlocked as exc:
        _block(manager, project_id, exc.result, "Blocked by safety check")
    except Exception as exc:  # noqa: BLE001
        manager.update(
            project_id,
            status="error",
            stage="Analysis failed",
            progress=100,
            error=str(exc),
            moderation=moderation_to_dict(moderation_failed(str(exc))),
        )
