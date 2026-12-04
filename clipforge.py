#!/usr/bin/env python3
"""
ClipForge - a 100% free, offline AI clipper & studio.
Long video -> scored viral clips, reframed (Fit+Blur / Auto / Active Speaker /
2-Speaker Split / Screen+Cam), word-by-word animated captions, tight pacing edits,
Brand Kit overlay, loudness-leveled MP4 + SRT + Premiere/DaVinci FCPXML.

Usage (Studio UI):  python clipforge.py
Usage (Server):     python clipforge.py --studio --host 0.0.0.0 --port 8080 --no-browser
Usage (CLI):        python clipforge.py --input video.mp4 --output clips --reframe fit+blur
"""
import argparse
import faulthandler
import os
import sys
import tempfile

# Re-export engine symbols for backward compatibility
from clipforge_engine import (  # noqa: F401
    APP_NAME,
    APP_VERSION,
    ASPECT_RATIOS,
    CAPTION_PLATFORMS,
    CAPTION_STYLES,
    CAPTION_TONES,
    DEFAULT_BRAND_KIT,
    DEFAULT_CLIP_SETTINGS,
    LANGUAGES,
    REFRAME_ALIASES,
    REFRAME_CHOICES,
    YOUTUBE_COOKIE_BROWSERS,
    YOUTUBE_QUALITIES,
    analyze_faces,
    analyze_video,
    build_ass,
    build_edit_timeline,
    build_fcpxml,
    build_fit_blur_filter,
    build_srt,
    cleanup_stale_temp_dirs,
    detect_clip_niches,
    detect_face_x,
    detect_link_source,
    download_video_url,
    download_youtube_url,
    ensure_ssl_certs,
    export_clip_bundle,
    extract_twitch_info,
    extract_youtube_id,
    find_js_runtimes,
    fmt_mmss as _fmt_mmss,
    generate_hashtags,
    generate_social_caption,
    get_ffmpeg,
    hex_to_ass,
    is_video_url,
    load_brand_kit,
    normalize_reframe,
    normalize_video_url,
    normalize_youtube_url,
    probe,
    probe_video_url,
    probe_youtube_url,
    read_wav_mono,
    remap_words_to_timeline,
    render_clip,
    run_pipeline,
    save_brand_kit,
    score_windows,
    transcribe,
)

_CRASH_LOG = os.path.join(tempfile.gettempdir(), "clipforge_crash.log")
try:
    _crash_fh = open(_CRASH_LOG, "w", encoding="utf-8")
    faulthandler.enable(file=_crash_fh, all_threads=True)
except Exception:
    _crash_fh = None


def _disable_win_quickedit():
    """Prevent accidental clicks in the Windows console from freezing stdout/stderr."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        k32 = ctypes.windll.kernel32
        handle = k32.GetStdHandle(-10)  # STD_INPUT_HANDLE
        mode = ctypes.c_uint32()
        if k32.GetConsoleMode(handle, ctypes.byref(mode)):
            ENABLE_QUICK_EDIT = 0x0040
            ENABLE_EXTENDED_FLAGS = 0x0080
            new_mode = (mode.value & ~ENABLE_QUICK_EDIT) | ENABLE_EXTENDED_FLAGS
            k32.SetConsoleMode(handle, new_mode)
    except Exception:
        pass


def cli(argv=None):
    p = argparse.ArgumentParser(
        prog=APP_NAME,
        description="Free offline AI clipper & studio (no upload, no watermark)",
    )
    p.add_argument("--studio", action="store_true", help="Launch the local ClipForge Studio UI")
    p.add_argument("--host", default="127.0.0.1", help="Studio server bind host (default: 127.0.0.1)")
    p.add_argument("--port", type=int, default=0, help="Studio server port (default: auto)")
    p.add_argument("--no-browser", action="store_true", help="Do not auto-open browser in studio mode")

    p.add_argument("--input", "-i", help="Input video file path or YouTube URL (CLI mode)")
    p.add_argument("--url", help="Public YouTube (or yt-dlp supported) video URL to import & clip")
    p.add_argument(
        "--cookies-from-browser", default="",
        choices=[b for b in YOUTUBE_COOKIE_BROWSERS],
        help="Optional browser for YouTube cookies (e.g. chrome, edge, firefox, brave)",
    )
    p.add_argument("--output", "-o", default="clips", help="Output folder (default: clips)")
    p.add_argument("--model", default="base", choices=["tiny", "base", "small", "medium"])
    p.add_argument("--language", default="auto", help="Spoken language code or 'auto' (default: auto)")
    p.add_argument("--topic", default="", help="Optional topic focus (e.g. 'pricing advice, funny moments')")
    p.add_argument("--clips", type=int, default=3, help="Max clips to export (1-15, default: 3)")
    p.add_argument("--min-len", type=float, default=15, help="Min clip length in seconds")
    p.add_argument("--max-len", type=float, default=45, help="Max clip length in seconds")
    p.add_argument("--range-start", type=float, default=None, help="Optional analyze start time (s)")
    p.add_argument("--range-end", type=float, default=None, help="Optional analyze end time (s)")

    p.add_argument("--aspect", default="9:16", choices=["9:16", "1:1", "16:9"],
                   help="Output aspect ratio (default: 9:16)")
    p.add_argument(
        "--reframe", default=None,
        choices=[
            "fit+blur", "fit-blur", "auto", "active-speaker",
            "split-screen", "screen-cam", "smart-crop", "center-crop", "original",
        ],
        help="Reframe mode (default: fit+blur)",
    )
    p.add_argument("--crop-offset", type=float, default=0.0,
                   help="Horizontal framing offset from -1.0 (left) to +1.0 (right)")
    p.add_argument("--cam-corner", default="bottom-right",
                   choices=["bottom-right", "bottom-left", "top-right", "top-left"],
                   help="Webcam corner for --reframe screen-cam")

    p.add_argument("--caption-style", default="bold", choices=CAPTION_STYLES,
                   help="Caption style preset (default: bold)")
    p.add_argument("--no-captions", action="store_true", help="Alias for --caption-style off")
    p.add_argument("--no-vertical", action="store_true", help="Alias for --reframe original")
    p.add_argument("--no-smart-crop", action="store_true",
                   help="Use center-crop instead of smart-crop when reframing by crop")
    p.add_argument("--no-vad", action="store_true", help="Disable Silero VAD silence pre-filter")

    p.add_argument("--remove-silences", action="store_true", help="Jump-cut dead-air silences")
    p.add_argument("--remove-fillers", action="store_true", help="Jump-cut filler words (um, uh, er)")
    p.add_argument("--punch-zoom", action="store_true", help="Add subtle dynamic punch-in zoom")
    p.add_argument("--hook-teaser", action="store_true", help="Prepend a 3s climax hook teaser")
    p.add_argument("--no-loudnorm", action="store_true", help="Disable -14 LUFS loudness leveling")
    p.add_argument("--quality", default="1080p", choices=["1080p", "720p"])
    p.add_argument("--no-srt", action="store_true", help="Skip exporting .srt subtitles")
    p.add_argument("--xml", action="store_true", help="Export Premiere / DaVinci .fcpxml timeline")
    p.add_argument("--no-caption-txt", action="store_true", help="Skip exporting social post caption .txt")

    a = p.parse_args(argv)
    _disable_win_quickedit()
    ensure_ssl_certs()

    src_input = a.url or a.input
    if a.studio or not src_input:
        from clipforge_server import start_studio
        return start_studio(host=a.host, port=a.port, open_browser=not a.no_browser)

    if a.reframe is not None:
        reframe = normalize_reframe(a.reframe)
    elif a.no_vertical:
        reframe = "original"
    elif a.no_smart_crop:
        reframe = "center-crop"
    else:
        reframe = "fit+blur"

    run_pipeline(
        src_input, a.output,
        model=a.model,
        clips=a.clips,
        min_len=a.min_len,
        max_len=a.max_len,
        captions=not a.no_captions,
        vertical=not a.no_vertical,
        smart_crop=not a.no_smart_crop,
        logf=lambda m: print(m, flush=True),
        use_vad=not a.no_vad,
        reframe=reframe,
        aspect=a.aspect,
        caption_style="off" if a.no_captions else a.caption_style,
        language=a.language,
        topic_prompt=a.topic,
        range_start=a.range_start,
        range_end=a.range_end,
        remove_silences=a.remove_silences,
        remove_fillers=a.remove_fillers,
        punch_zoom=a.punch_zoom,
        hook_teaser=a.hook_teaser,
        loudnorm=not a.no_loudnorm,
        quality=a.quality,
        export_srt=not a.no_srt,
        export_xml=a.xml,
        export_caption_txt=not a.no_caption_txt,
        cam_corner=a.cam_corner,
        crop_offset=a.crop_offset,
        cookies_from_browser=a.cookies_from_browser or None,
    )
    return 0


def gui():
    _disable_win_quickedit()
    from clipforge_server import start_studio
    return start_studio(host="127.0.0.1", port=0, open_browser=True)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        sys.exit(cli())
    sys.exit(gui())
