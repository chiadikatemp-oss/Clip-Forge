from contextlib import redirect_stderr
import io
import os
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

import clipforge
from moderation import ModerationBlocked
from source_loader import _clean_subtitle_text, _download_video_link, open_video_source, parse_subtitle_timing


class PipelineModerationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.video = os.path.join(self.temp.name, "safe_video.mp4")
        with open(self.video, "wb") as handle:
            handle.write(b"test video")
        self.outdir = os.path.join(self.temp.name, "clips")

    def _patch_media(self, transcript="A normal and friendly conversation.", transcribe_error=None):
        def transcribe(*_args, **_kwargs):
            if transcribe_error:
                raise transcribe_error
            return [{"start": 0.0, "end": 30.0, "text": transcript, "words": []}]

        return patch.multiple(
            clipforge,
            get_ffmpeg=lambda: "ffmpeg",
            probe=lambda _path: (30.0, 1080, 1920),
            _extract_audio=lambda _path, _ff, _wav: ([0.0], 16000),
            transcribe=transcribe,
        )

    def test_transcript_violation_blocks_before_output_or_render(self):
        with self._patch_media("I will kill you if you do that."), \
                patch.object(clipforge, "score_windows") as score, \
                patch.object(clipforge, "render_clip") as render:
            with self.assertRaises(ModerationBlocked) as raised:
                clipforge.run_pipeline(self.video, self.outdir, captions=False)
            self.assertEqual(raised.exception.result.findings[0].category, "Violence and threats")
            score.assert_not_called()
            render.assert_not_called()
            self.assertFalse(os.path.exists(self.outdir))

    def test_metadata_violation_blocks_before_probe_and_transcription(self):
        bad_video = os.path.join(self.temp.name, "I will kill you.mp4")
        with open(bad_video, "wb") as handle:
            handle.write(b"test video")
        with patch.object(clipforge, "get_ffmpeg", return_value="ffmpeg"), \
                patch.object(clipforge, "probe") as probe, \
                patch.object(clipforge, "transcribe") as transcribe:
            with self.assertRaises(ModerationBlocked):
                clipforge.run_pipeline(bad_video, self.outdir)
            probe.assert_not_called()
            transcribe.assert_not_called()
            self.assertFalse(os.path.exists(self.outdir))

    def test_unsafe_link_is_blocked_before_ffmpeg_or_download(self):
        for link in ("https://evil.example/video/123", "javascript:alert(1)"):
            with self.subTest(link=link), \
                    patch.object(clipforge, "get_ffmpeg") as ffmpeg, \
                    patch("source_loader._download_video_link") as download:
                with self.assertRaises(ModerationBlocked):
                    clipforge.run_pipeline(link, self.outdir)
                ffmpeg.assert_not_called()
                download.assert_not_called()
                self.assertFalse(os.path.exists(self.outdir))

    def test_unavailable_transcription_without_subtitles_fails_closed(self):
        with self._patch_media(transcribe_error=RuntimeError("model missing")), \
                patch.object(clipforge, "render_clip") as render:
            with self.assertRaises(ModerationBlocked) as raised:
                clipforge.run_pipeline(self.video, self.outdir)
            self.assertEqual(raised.exception.result.status, "error")
            render.assert_not_called()
            self.assertFalse(os.path.exists(self.outdir))

    def test_safe_subtitles_allow_energy_fallback(self):
        subtitle = os.path.splitext(self.video)[0] + ".srt"
        with open(subtitle, "w", encoding="utf-8") as handle:
            handle.write("1\n00:00:00,000 --> 00:00:05,000\nA safe and friendly video.\n")
        with self._patch_media(transcribe_error=RuntimeError("model missing")), \
                patch.object(clipforge, "_fallback_segments", return_value=[
                    {"start": 0.0, "end": 30.0, "text": "", "words": []}
                ]), \
                patch.object(clipforge, "score_windows", return_value=[
                    {"start": 0.0, "end": 30.0, "score": 1.0, "text": ""}
                ]), \
                patch.object(clipforge, "render_clip", return_value=True) as render:
            made = clipforge.run_pipeline(self.video, self.outdir, captions=False)
            self.assertEqual(len(made), 1)
            render.assert_called_once()
            self.assertTrue(os.path.isdir(self.outdir))

    def test_subtitle_violation_blocks_even_when_transcript_is_safe(self):
        subtitle = os.path.splitext(self.video)[0] + ".vtt"
        with open(subtitle, "w", encoding="utf-8") as handle:
            handle.write("WEBVTT\n\n00:00.000 --> 00:05.000\nI will kill you.\n")
        with self._patch_media("A safe conversation."), \
                patch.object(clipforge, "render_clip") as render:
            with self.assertRaises(ModerationBlocked):
                clipforge.run_pipeline(self.video, self.outdir)
            render.assert_not_called()
            self.assertFalse(os.path.exists(self.outdir))

    def test_safe_video_reaches_render_after_full_check(self):
        with self._patch_media(), \
                patch.object(clipforge, "score_windows", return_value=[
                    {"start": 0.0, "end": 30.0, "score": 1.0, "text": "A normal conversation."}
                ]), \
                patch.object(clipforge, "render_clip", return_value=True) as render:
            made = clipforge.run_pipeline(self.video, self.outdir, captions=False)
            self.assertEqual(len(made), 1)
            render.assert_called_once()
            self.assertTrue(os.path.isdir(self.outdir))

    def test_cli_reports_blocked_link_and_returns_nonzero(self):
        stderr = io.StringIO()
        with redirect_stderr(stderr):
            code = clipforge.cli(["--input", "https://evil.example/video/123"])
        self.assertEqual(code, 3)
        self.assertIn("CLIPPING BLOCKED", stderr.getvalue())
        self.assertIn("COMMUNITY GUIDELINES", stderr.getvalue())


class SourceLoaderTests(unittest.TestCase):
    def test_invalid_link_never_starts_a_download(self):
        with patch("source_loader._download_video_link") as download:
            with self.assertRaises(ModerationBlocked):
                with open_video_source("https://www.tiktok.com/@profile"):
                    self.fail("A blocked link must not yield a source")
            download.assert_not_called()

    def test_subtitle_cleanup_removes_timestamps_and_markup(self):
        raw = "WEBVTT\nNOTE comment\n\n1\n00:00.000 --> 00:05.000\n<v Roger>Hello</v> there.\n"
        self.assertEqual(_clean_subtitle_text(raw), "Hello there.")

    def test_subtitle_timing_parser_produces_editable_word_timestamps(self):
        raw = ("WEBVTT\n\n00:00.000 --> 00:02.000\n<v Roger>Hello there</v>\n\n"
               "00:02.500 --> 00:04.000\nA safe video.\n")
        segments = parse_subtitle_timing(raw)
        self.assertEqual(len(segments), 2)
        self.assertEqual(segments[0]["text"], "Hello there")
        self.assertEqual([item["text"] for item in segments[0]["words"]], ["Hello", "there"])
        self.assertAlmostEqual(segments[0]["words"][1]["end"], 2.0)
        self.assertEqual(segments[1]["start"], 2.5)

    def test_downloader_uses_safe_options_and_returns_metadata(self):
        captured = {}

        class FakeYoutubeDL:
            def __init__(self, options):
                captured.update(options)

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def extract_info(self, _url, download):
                captured["download_requested"] = download
                video_path = captured["outtmpl"].replace("%(ext)s", "mp4")
                subtitle_path = os.path.join(os.path.dirname(video_path), "source.en.vtt")
                with open(video_path, "wb") as handle:
                    handle.write(b"video")
                with open(subtitle_path, "w", encoding="utf-8") as handle:
                    handle.write("WEBVTT\n\n00:00.000 --> 00:05.000\nHello there.\n")
                return {
                    "_type": "video",
                    "title": "A safe title",
                    "description": "A safe description",
                    "tags": ["safe"],
                    "categories": ["Education"],
                    "requested_downloads": [{"filepath": video_path}],
                    "requested_subtitles": {"en": [{"filepath": subtitle_path}]},
                    "webpage_url": "https://www.tiktok.com/@creator/video/123",
                }

        fake_module = types.SimpleNamespace(YoutubeDL=FakeYoutubeDL)
        with tempfile.TemporaryDirectory() as directory, \
                patch.dict(sys.modules, {"yt_dlp": fake_module}):
            path, metadata = _download_video_link(
                "https://vm.tiktok.com/ZM12345/", directory, "ffmpeg", lambda _msg: None
            )
            self.assertTrue(os.path.isfile(path))
            self.assertEqual(metadata["title"], "A safe title")
            self.assertEqual(metadata["subtitle"], "Hello there.")
            self.assertTrue(captured["noplaylist"])
            self.assertTrue(captured["download_requested"])
            self.assertFalse(captured["cachedir"])
            self.assertGreater(captured["max_filesize"], 0)

    def test_downloader_rejects_playlists(self):
        class FakeYoutubeDL:
            def __init__(self, _options):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def extract_info(self, _url, download):
                return {"_type": "playlist", "entries": []}

        fake_module = types.SimpleNamespace(YoutubeDL=FakeYoutubeDL)
        with tempfile.TemporaryDirectory() as directory, \
                patch.dict(sys.modules, {"yt_dlp": fake_module}):
            with self.assertRaisesRegex(RuntimeError, "single video"):
                _download_video_link("https://vm.tiktok.com/ZM12345/", directory, None,
                                     lambda _msg: None)

    def test_temporary_download_is_removed_after_use(self):
        def fake_download(_url, target, _ffmpeg, _log):
            path = os.path.join(target, "source.mp4")
            with open(path, "wb") as handle:
                handle.write(b"video")
            return path, {"title": "Safe video"}

        with patch("source_loader._download_video_link", side_effect=fake_download):
            with open_video_source("https://vm.tiktok.com/ZM12345/") as source:
                downloaded = source.path
                download_directory = os.path.dirname(downloaded)
                self.assertTrue(os.path.isfile(downloaded))
                self.assertTrue(source.is_link)
        self.assertFalse(os.path.exists(downloaded))
        self.assertFalse(os.path.exists(download_directory))


if __name__ == "__main__":
    unittest.main()
