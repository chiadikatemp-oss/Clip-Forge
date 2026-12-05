"""Advanced local rendering: layouts, caption styles, pacing, SRT and FCPXML."""
from __future__ import annotations

from dataclasses import dataclass, field
import os
from pathlib import Path
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET

import clipforge


CAPTION_STYLES = ("bold", "box", "glow", "karaoke", "clean", "pop", "off")
ASPECTS = ("9:16", "1:1", "16:9")
REFRAME_MODES = ("active", "split", "screen_cam", "center", "fit_blur")
FILLER_WORDS = {"um", "uh", "erm", "ah", "like", "yeah", "okay", "right"}


@dataclass
class RenderOptions:
    aspect: str = "9:16"
    reframe: str = "active"
    caption_style: str = "bold"
    resolution: int = 1080
    remove_silences: bool = False
    remove_fillers: bool = False
    punch_in: bool = False
    hook_teaser: bool = False
    loudness: bool = True
    framing_position: float = 0.5
    brand: dict = field(default_factory=dict)

    def normalized(self):
        try:
            resolution = int(self.resolution or 1080)
        except (TypeError, ValueError):
            resolution = 1080
        try:
            framing = float(self.framing_position if self.framing_position is not None else 0.5)
        except (TypeError, ValueError):
            framing = 0.5
        return RenderOptions(
            aspect=self.aspect if self.aspect in ASPECTS else "9:16",
            reframe=self.reframe if self.reframe in REFRAME_MODES else "active",
            caption_style=self.caption_style if self.caption_style in CAPTION_STYLES else "bold",
            resolution=720 if resolution <= 720 else 1080,
            remove_silences=bool(self.remove_silences),
            remove_fillers=bool(self.remove_fillers),
            punch_in=bool(self.punch_in),
            hook_teaser=bool(self.hook_teaser),
            loudness=bool(self.loudness),
            framing_position=max(0.0, min(1.0, framing)),
            brand=dict(self.brand or {}),
        )


def dimensions(aspect: str, resolution: int) -> tuple[int, int]:
    resolution = int(resolution) // 2 * 2
    if aspect == "1:1":
        return resolution, resolution
    if aspect == "16:9":
        return round(resolution * 16 / 9 / 2) * 2, resolution
    return resolution, round(resolution * 16 / 9 / 2) * 2


def _ass_color(value: str, alpha: int = 0) -> str:
    value = (value or "#ffffff").strip().lstrip("#")
    if len(value) == 3:
        value = "".join(char * 2 for char in value)
    if len(value) != 6:
        value = "FFFFFF"
    try:
        int(value, 16)
    except ValueError:
        value = "FFFFFF"
    red, green, blue = value[0:2], value[2:4], value[4:6]
    return f"&H{alpha:02X}{blue}{green}{red}"


def _ass_escape(text: str) -> str:
    return (str(text).replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
            .replace("\n", "\\N"))


def _style_values(style: str, brand: dict, width: int, height: int):
    primary = _ass_color(brand.get("caption_color") or "#FFFFFF")
    accent = _ass_color(brand.get("accent_color") or "#FFD60A")
    box = _ass_color(brand.get("caption_box_color") or "#111111", 70)
    font = brand.get("font_family") or "Arial Black"
    font = re.sub(r"[^A-Za-z0-9 _-]", "", str(font))[:48] or "Arial Black"
    base = {
        "font": font,
        "size": 78 if height >= 1900 else 62,
        "primary": primary,
        "accent": accent,
        "outline": _ass_color("#000000"),
        "back": box,
        "bold": -1,
        "italic": 0,
        "underline": 0,
        "strike": 0,
        "scale_x": 100,
        "scale_y": 100,
        "spacing": 0,
        "angle": 0,
        "border_style": 1,
        "outline_width": 5,
        "shadow": 2,
        "alignment": 2,
        "margin_l": 70,
        "margin_r": 70,
        "margin_v": int(height * (0.16 if width < height else 0.10)),
        "encoding": 1,
    }
    if style == "box":
        base.update(border_style=3, outline_width=9, shadow=0, size=base["size"] - 4)
    elif style == "glow":
        base.update(outline=_ass_color(brand.get("accent_color") or "#8B5CF6"),
                    outline_width=8, shadow=5, size=base["size"] + 2)
    elif style == "clean":
        base.update(font="Arial", size=base["size"] - 18, bold=0,
                    outline_width=1, shadow=0, margin_v=int(height * 0.12))
    elif style in ("pop", "karaoke"):
        base.update(size=base["size"] + 6, outline_width=7, shadow=3)
    return base


def _style_line(name: str, values: dict) -> str:
    return (
        f"Style: {name},{values['font']},{values['size']},{values['primary']},"
        f"{values['accent']},{values['outline']},{values['back']},{values['bold']},"
        f"{values['italic']},{values['underline']},{values['strike']},{values['scale_x']},"
        f"{values['scale_y']},{values['spacing']},{values['angle']},{values['border_style']},"
        f"{values['outline_width']},{values['shadow']},{values['alignment']},"
        f"{values['margin_l']},{values['margin_r']},{values['margin_v']},{values['encoding']}\n"
    )


def project_words(project: dict, start: float, end: float) -> list[dict]:
    words = []
    for segment in project.get("transcript", []):
        for word in segment.get("words", []):
            if isinstance(word, dict):
                ws, we, text = float(word.get("start", 0)), float(word.get("end", 0)), word.get("text", "")
                hidden = bool(word.get("hidden"))
            else:
                ws, we, text = float(word[0]), float(word[1]), str(word[2])
                hidden = False
            if we >= start and ws <= end:
                words.append({"start": ws, "end": we, "text": text, "hidden": hidden})
    return sorted(words, key=lambda item: item["start"])


def render_timeline(project: dict, clip: dict, options: RenderOptions):
    """Map word timestamps through pacing and hook cuts into final screen time."""
    options = options.normalized()
    start, end = float(clip["start"]), float(clip["end"])
    duration = max(0.2, end - start)
    source_words = project_words(project, start, end)
    relative = [dict(word, start=word["start"] - start, end=word["end"] - start)
                for word in source_words]
    keep = _keep_ranges(duration, relative, options.remove_silences, options.remove_fillers)
    kept_duration = sum(item[1] - item[0] for item in keep) if keep else duration
    segments = []
    output_cursor = 0.0
    if options.hook_teaser and kept_duration > 3.4:
        segments.append((max(0.0, kept_duration - 3.0), kept_duration, output_cursor))
        output_cursor += 3.0
    for source_start, source_end in (keep or [[0.0, duration]]):
        segments.append((source_start, source_end, output_cursor))
        output_cursor += source_end - source_start

    timeline_words = []
    for word in relative:
        for source_start, source_end, output_start in segments:
            overlap_start = max(source_start, word["start"])
            overlap_end = min(source_end, word["end"])
            if overlap_end <= overlap_start:
                continue
            timeline_words.append(dict(
                word,
                start=start + output_start + overlap_start - source_start,
                end=start + output_start + overlap_end - source_start,
            ))
    timeline_words.sort(key=lambda item: item["start"])
    return timeline_words, output_cursor, segments


def _caption_chunks(words: list[dict], start: float, end: float):
    visible = [word for word in words if not word.get("hidden") and word["text"].strip()]
    chunks, current = [], []
    for word in visible:
        ws = max(start, word["start"]) - start
        we = min(end, word["end"]) - start
        if we <= ws:
            we = ws + 0.12
        if current and (len(current) >= 4 or we - current[0][0] > 2.4 or ws - current[-1][1] > 0.7):
            chunks.append(current)
            current = []
        current.append((max(0, ws), max(0, we), str(word["text"]).strip()))
    if current:
        chunks.append(current)
    return chunks


def _ass_ts(seconds: float) -> str:
    seconds = max(0, seconds)
    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    secs = seconds % 60
    return f"{hours}:{minutes:02d}:{secs:05.2f}"


def build_ass(words: list[dict], clip_start: float, clip_end: float, path: str,
              style: str = "bold", brand: dict | None = None, width: int = 1080,
              height: int = 1920) -> int:
    brand = brand or {}
    values = _style_values(style, brand, width, height)
    header = (
        "[Script Info]\nScriptType: v4.00+\n"
        f"PlayResX: {width}\nPlayResY: {height}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        + _style_line("Cap", values) + "\n[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = [header]
    chunks = _caption_chunks(words, clip_start, clip_end)
    for chunk in chunks:
        a, b = chunk[0][0], min(clip_end - clip_start, chunk[-1][1] + 0.18)
        if b <= a:
            b = a + 0.25
        if style == "karaoke":
            karaoke = "".join(
                f"{{\\kf{max(1, int((we - ws) * 100))}}}{_ass_escape(text)}"
                for ws, we, text in chunk
            )
            lines.append(f"Dialogue: 0,{_ass_ts(a)},{_ass_ts(b)},Cap,,0,0,0,,{karaoke}\n")
        elif style == "pop":
            base = " ".join(_ass_escape(text) for _ws, _we, text in chunk)
            lines.append(f"Dialogue: 0,{_ass_ts(a)},{_ass_ts(b)},Cap,,0,0,0,,{base}\n")
            for active_index, (ws, we, text) in enumerate(chunk):
                active = " ".join(
                    f"{{\\c{values['accent']}}}{_ass_escape(word_text)}{{\\c{values['primary']}}}"
                    if index == active_index else _ass_escape(word_text)
                    for index, (_ws, _we, word_text) in enumerate(chunk)
                )
                lines.append(
                    f"Dialogue: 1,{_ass_ts(ws)},{_ass_ts(min(b, we))},Cap,,0,0,0,,{active}\n"
                )
        else:
            text = " ".join(_ass_escape(word_text) for _ws, _we, word_text in chunk)
            lines.append(f"Dialogue: 0,{_ass_ts(a)},{_ass_ts(b)},Cap,,0,0,0,,{text}\n")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("".join(lines))
    return len(chunks)


def _srt_ts(seconds: float) -> str:
    millis = int(round(max(0, seconds) * 1000))
    hours, millis = divmod(millis, 3_600_000)
    minutes, millis = divmod(millis, 60_000)
    secs, millis = divmod(millis, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def build_srt(words: list[dict], clip_start: float, clip_end: float, path: str) -> int:
    chunks = _caption_chunks(words, clip_start, clip_end)
    lines = []
    for index, chunk in enumerate(chunks, 1):
        start = chunk[0][0]
        end = min(clip_end - clip_start, chunk[-1][1] + 0.18)
        text = " ".join(item[2] for item in chunk)
        lines.append(f"{index}\n{_srt_ts(start)} --> {_srt_ts(end)}\n{text}\n\n")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("".join(lines))
    return len(chunks)


def build_fcpxml(project: dict, clip: dict, path: str, options: RenderOptions | None = None) -> str:
    options = (options or RenderOptions()).normalized()
    width, height = dimensions(options.aspect, options.resolution)
    source = Path(project["source_file"])
    source_uri = Path(project.get("_source_absolute") or source.name).resolve().as_uri()
    _words, duration, segments = render_timeline(project, clip, options)
    root = ET.Element("fcpxml", version="1.9")
    resources = ET.SubElement(root, "resources")
    ET.SubElement(resources, "format", {
        "id": "r1", "frameDuration": "1/30s", "width": str(width), "height": str(height),
    })
    asset = ET.SubElement(resources, "asset", {
        "id": "r2", "name": project.get("source_name", "Source"), "src": source_uri,
        "start": "0s", "duration": f"{float(project.get('duration') or duration):.3f}s",
        "hasVideo": "1", "hasAudio": "1",
    })
    ET.SubElement(asset, "media-rep", {"kind": "original-media", "src": source_uri})
    library = ET.SubElement(root, "library")
    event = ET.SubElement(library, "event", {"name": "ClipForge Export"})
    project_node = ET.SubElement(event, "project", {"name": clip.get("title", "ClipForge clip")})
    sequence = ET.SubElement(project_node, "sequence", {
        "format": "r1", "duration": f"{duration:.3f}s",
        "tcStart": "0s", "tcFormat": "NDF",
    })
    spine = ET.SubElement(sequence, "spine")
    for source_start, source_end, output_start in segments:
        ET.SubElement(spine, "asset-clip", {
            "name": clip.get("title", "ClipForge clip"), "ref": "r2", "offset": f"{output_start:.3f}s",
            "duration": f"{source_end - source_start:.3f}s",
            "start": f"{float(clip['start']) + source_start:.3f}s", "enabled": "1",
        })
    ET.indent(root)
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    return source_uri


def suggested_caption(project: dict, clip: dict) -> dict:
    title = clip.get("title") or "A moment worth sharing"
    text = clip.get("text") or ""
    keywords = []
    for word in re.findall(r"[A-Za-z][A-Za-z0-9_-]{3,}", text.lower()):
        if word not in FILLER_WORDS and word not in keywords:
            keywords.append(word)
    hashtags = " ".join("#" + re.sub(r"[^a-z0-9]", "", word) for word in keywords[:5])
    return {
        "title": title,
        "caption": f"{title}\n\n{hashtags}".strip(),
        "hashtags": hashtags,
    }


def detect_face_centers(inp: str, start: float, end: float) -> list[float]:
    try:
        import cv2
        capture = cv2.VideoCapture(inp)
        cascade = cv2.CascadeClassifier(
            os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml"))
        samples = []
        duration = max(0.1, end - start)
        for index in range(10):
            timestamp = start + duration * (index + 0.5) / 10
            capture.set(cv2.CAP_PROP_POS_MSEC, timestamp * 1000)
            ok, frame = capture.read()
            if not ok:
                continue
            height, width = frame.shape[:2]
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            faces = cascade.detectMultiScale(gray, 1.15, 5, minSize=(50, 50))
            for x, y, face_width, face_height in faces:
                samples.append((float(x + face_width / 2), float(face_width * face_height), width))
        capture.release()
        if not samples:
            return []
        clusters = []
        for center, area, width in sorted(samples):
            for cluster in clusters:
                if abs(center - cluster["center"]) < width * 0.09:
                    cluster["total"] += area
                    cluster["center"] = (cluster["center"] * cluster["count"] + center) / (cluster["count"] + 1)
                    cluster["count"] += 1
                    break
            else:
                clusters.append({"center": center, "total": area, "count": 1})
        clusters.sort(key=lambda item: item["total"], reverse=True)
        return [round(item["center"], 1) for item in clusters[:2]]
    except Exception:
        return []


def _merge_ranges(ranges):
    merged = []
    for start, end in sorted(ranges):
        if end <= start:
            continue
        if merged and start <= merged[-1][1] + 0.03:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return merged


def _keep_ranges(duration: float, words: list[dict], remove_silences: bool,
                 remove_fillers: bool) -> list[list[float]]:
    cuts = []
    if remove_fillers:
        for word in words:
            text = re.sub(r"[^\w'-]", "", word.get("text", "").lower())
            if text in FILLER_WORDS:
                cuts.append([max(0, word["start"] - 0.035), min(duration, word["end"] + 0.035)])
    if remove_silences:
        timed = [word for word in words if word.get("text", "").strip()]
        if timed:
            if timed[0]["start"] > 0.8:
                cuts.append([0, max(0, timed[0]["start"] - 0.12)])
            for previous, current in zip(timed, timed[1:]):
                if current["start"] - previous["end"] > 0.7:
                    cuts.append([previous["end"] + 0.10, current["start"] - 0.10])
            if duration - timed[-1]["end"] > 0.8:
                cuts.append([min(duration, timed[-1]["end"] + 0.12), duration])
    cuts = _merge_ranges(cuts)
    if not cuts:
        return []
    keep, cursor = [], 0.0
    for start, end in cuts:
        if start > cursor:
            keep.append([cursor, start])
        cursor = max(cursor, end)
    if cursor < duration:
        keep.append([cursor, duration])
    return keep


def _select_expression(ranges: list[list[float]]) -> str:
    return "+".join(f"between(t,{start:.3f},{end:.3f})" for start, end in ranges) or "1"


def _layout_filter(input_label: str, output_label: str, options: RenderOptions,
                   width: int, height: int, centers: list[float]) -> list[str]:
    aspect, mode = options.aspect, options.reframe
    if mode == "split" and aspect == "9:16" and len(centers) >= 2:
        pane_width, pane_height = width // 2, height // 2
        crop_width = "min(iw,ih*9/32)"
        first, second = centers[0], centers[1]
        return [
            f"[{input_label}]split=2[split_a][split_b]",
            f"[split_a]crop=w='{crop_width}':h=ih:x='clip({first:.1f}-({crop_width})/2,0,iw-({crop_width}))':y=0,"
            f"scale={pane_width}:{pane_height}[split_top]",
            f"[split_b]crop=w='{crop_width}':h=ih:x='clip({second:.1f}-({crop_width})/2,0,iw-({crop_width}))':y=0,"
            f"scale={pane_width}:{pane_height}[split_bottom]",
            f"[split_top][split_bottom]vstack=inputs=2[{output_label}]",
        ]
    if mode == "fit_blur" or (mode == "screen_cam" and aspect != "9:16"):
        return [
            f"[{input_label}]split=2[blur_bg][blur_fg]",
            f"[blur_bg]scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},"
            f"boxblur=22:2[blurred]",
            f"[blur_fg]scale={width}:{height}:force_original_aspect_ratio=decrease[fitted]",
            f"[blurred][fitted]overlay=(W-w)/2:(H-h)/2[{output_label}]",
        ]
    if mode == "screen_cam":
        stage_height = int(height * 0.78)
        pip_width = int(width * 0.28)
        return [
            f"[{input_label}]split=2[cam_bg][cam_pip]",
            f"[cam_bg]scale={width}:{stage_height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{stage_height}:(ow-iw)/2:(oh-ih)/2:color=0x0b0b14,"
            f"pad={width}:{height}:0:0:color=0x0b0b14[cam_stage]",
            f"[cam_pip]scale={pip_width}:-2[cam_small]",
            f"[cam_stage][cam_small]overlay=W-w-40:H-h-40[{output_label}]",
        ]
    if aspect == "16:9":
        return [
            f"[{input_label}]scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black[{output_label}]",
        ]
    ratio = "9/16" if aspect == "9:16" else "1"
    crop_width = f"min(iw,ih*{ratio})"
    manual_framing = abs(options.framing_position - 0.5) > 0.001
    center = f"iw*{options.framing_position:.4f}" if manual_framing else (
        f"{centers[0]:.1f}" if mode == "active" and centers else None)
    x = (f"clip(({center})-({crop_width})/2,0,iw-({crop_width}))" if center is not None
         else f"(iw-({crop_width}))/2")
    return [
        f"[{input_label}]crop=w='{crop_width}':h=ih:x='{x}':y=0,"
        f"scale={width}:{height}:flags=lanczos[{output_label}]",
    ]


def render_clip(project: dict, clip: dict, output: str, options: RenderOptions,
                preview: bool = False, logf=print) -> bool:
    options = options.normalized()
    project = dict(project)
    project["_source_absolute"] = str(project.get("_source_absolute") or "")
    source = project.get("_source_absolute") or project.get("source_file")
    if not source or not os.path.isfile(source):
        raise FileNotFoundError("The source video is missing.")
    start, end = float(clip["start"]), float(clip["end"])
    duration = max(0.2, end - start)
    if start < 0 or end <= start:
        raise ValueError("Clip boundaries are invalid.")

    width, height = dimensions(options.aspect, 480 if preview else options.resolution)
    centers = detect_face_centers(source, start, end) if options.reframe in ("active", "split") else []
    relative_words = [dict(word, start=word["start"] - start, end=word["end"] - start)
                      for word in project_words(project, start, end)]
    keep = _keep_ranges(duration, relative_words, options.remove_silences, options.remove_fillers)
    kept_source_duration = sum(item[1] - item[0] for item in keep) if keep else duration
    words, final_duration, _segments = render_timeline(project, clip, options)
    timeline_end = start + final_duration

    with tempfile.TemporaryDirectory(prefix="clipforge_render_") as temporary:
        ass_path = os.path.join(temporary, "captions.ass")
        if options.caption_style != "off":
            build_ass(words, start, timeline_end, ass_path, options.caption_style,
                      options.brand, width, height)

        filters = [
            f"[0:v]trim=duration={duration:.3f},setpts=PTS-STARTPTS,fps=30[trimv]",
            f"[0:a]atrim=duration={duration:.3f},asetpts=PTS-STARTPTS[trima]",
        ]
        video_label, audio_label = "trimv", "trima"
        if keep:
            expression = _select_expression(keep)
            filters.extend([
                f"[{video_label}]select='{expression}',setpts=N/FRAME_RATE/TB[keepv]",
                f"[{audio_label}]aselect='{expression}',asetpts=N/SR/TB[keepa]",
            ])
            video_label, audio_label = "keepv", "keepa"

        if options.hook_teaser and kept_source_duration > 3.4:
            tease_start = max(0.0, kept_source_duration - 3.0)
            # Pair audio and video in the same concat segments. Separate audio
            # and video concat graphs can negotiate mismatched stream types.
            filters.extend([
                f"[{video_label}]split=2[hook_main_v][hook_tease_v]",
                f"[{audio_label}]asplit=2[hook_main_a][hook_tease_a]",
                f"[hook_tease_v]trim=start={tease_start:.3f}:end={kept_source_duration:.3f},"
                f"setpts=PTS-STARTPTS[tease_v]",
                f"[hook_main_v]setpts=PTS-STARTPTS[main_v]",
                f"[hook_tease_a]atrim=start={tease_start:.3f}:end={kept_source_duration:.3f},"
                f"asetpts=PTS-STARTPTS[tease_a]",
                f"[hook_main_a]asetpts=PTS-STARTPTS[main_a]",
                f"[tease_v][tease_a][main_v][main_a]concat=n=2:v=1:a=1[hooked_v][hooked_a]",
            ])
            video_label, audio_label = "hooked_v", "hooked_a"

        filters.extend(_layout_filter(video_label, "layoutv", options, width, height, centers))
        if options.punch_in:
            filters.append(
                f"[layoutv]scale=iw*1.06:ih*1.06,crop={width}:{height}[punchv]")
            video_label = "punchv"
        else:
            video_label = "layoutv"

        if options.caption_style != "off":
            filters.append(f"[{video_label}]ass='captions.ass'[captionedv]")
            video_label = "captionedv"

        logo = options.brand.get("logo_path")
        if logo and os.path.isfile(logo):
            filters.extend([
                f"[{video_label}]null[vprelogo]",
                "[1:v]scale='min(iw*0.12,180)':-2[logo]",
                "[vprelogo][logo]overlay=W-w-40:40[vout]",
            ])
        else:
            filters.append(f"[{video_label}]null[vout]")

        if options.loudness:
            filters.append(f"[{audio_label}]loudnorm=I=-14:TP=-1.5:LRA=11[aout]")
        else:
            filters.append(f"[{audio_label}]anull[aout]")

        command = [
            clipforge.get_ffmpeg(), "-y", "-ss", f"{start:.3f}", "-to", f"{end:.3f}",
            "-i", os.path.abspath(source),
        ]
        if logo and os.path.isfile(logo):
            command.extend(["-i", os.path.abspath(logo)])
        command.extend([
            "-filter_complex", ";".join(filters),
            "-map", "[vout]", "-map", "[aout]",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23" if preview else "20",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
            "-movflags", "+faststart", "-shortest", os.path.abspath(output),
        ])
        logf(f"Rendering {clip.get('title', 'clip')} ({width}x{height})...")
        result = subprocess.run(command, capture_output=True, text=True, cwd=temporary)
        if result.returncode != 0:
            raise RuntimeError("ffmpeg failed: " + result.stderr[-1800:])
    return True


def export_srt(project: dict, clip: dict, output: str, options: RenderOptions | None = None) -> str:
    options = (options or RenderOptions()).normalized()
    words, duration, _segments = render_timeline(project, clip, options)
    build_srt(words, float(clip["start"]), float(clip["start"]) + duration, output)
    return output


def export_fcpxml(project: dict, clip: dict, output: str, source_absolute: str,
                  options: RenderOptions | None = None) -> str:
    project = dict(project)
    project["_source_absolute"] = source_absolute
    build_fcpxml(project, clip, output, options)
    return output
