"""Caption, timeline, layout, and real FFmpeg regression tests."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

import av
import clipforge
from rendering import (
    RenderOptions, build_ass, dimensions, export_fcpxml, export_srt,
    render_clip, render_timeline,
)


def word(start, end, text, hidden=False):
    return {"start": start, "end": end, "text": text, "hidden": hidden}


def project_with_words(words, duration=20):
    return {
        "source_file": "source.mp4", "source_name": "Fixture", "duration": duration,
        "transcript": [{"start": 0, "end": duration, "text": " ".join(w["text"] for w in words), "words": words}],
    }


class CaptionAndTimelineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def test_dimensions_are_even_and_match_requested_aspect(self):
        for aspect in ("9:16", "1:1", "16:9"):
            for resolution in (480, 720, 1080):
                width, height = dimensions(aspect, resolution)
                self.assertEqual(width % 2, 0)
                self.assertEqual(height % 2, 0)
                if aspect == "9:16":
                    self.assertEqual(width, resolution)
                    self.assertAlmostEqual(width / height, 9 / 16, places=3)
                elif aspect == "1:1":
                    self.assertEqual(width, height)
                else:
                    self.assertEqual(height, resolution)
                    self.assertAlmostEqual(width / height, 16 / 9, places=2)

    def test_every_caption_style_builds_valid_ass_and_hides_words(self):
        words = [word(0, 0.5, "Hello"), word(0.5, 1, "secret", True),
                 word(1, 1.5, "مرحبا"), word(1.5, 2, "world")]
        for style in ("bold", "box", "glow", "karaoke", "clean", "pop"):
            output = self.root / f"{style}.ass"
            count = build_ass(words, 0, 2, str(output), style,
                              {"caption_color": "#FFFFFF", "accent_color": "#FFD60A"}, 720, 1280)
            self.assertGreater(count, 0)
            text = output.read_text(encoding="utf-8")
            self.assertIn("[Script Info]", text)
            self.assertIn("Hello", text)
            self.assertIn("مرحبا", text)
            self.assertNotIn("secret", text)
            self.assertIn("Dialogue:", text)

    def test_srt_uses_final_timeline_and_skips_hidden_words(self):
        project = project_with_words([word(10, 11, "Hello"), word(12, 13, "hidden", True),
                                      word(14, 15, "world")], duration=20)
        clip = {"start": 10, "end": 20, "title": "Test"}
        options = RenderOptions(remove_silences=True)
        output = self.root / "clip.srt"
        export_srt(project, clip, str(output), options)
        text = output.read_text(encoding="utf-8")
        self.assertIn("Hello", text)
        self.assertIn("world", text)
        self.assertNotIn("hidden", text)
        self.assertIn("00:00:02,400", text)

    def test_pacing_and_hook_timeline_map_words_twice_without_losing_sync(self):
        project = project_with_words([word(i, i + 1, f"word{i}") for i in (0, 2, 4, 6)], duration=10)
        clip = {"start": 0, "end": 10, "title": "Test"}
        words, duration, segments = render_timeline(
            project, clip, RenderOptions(hook_teaser=True, remove_silences=True))
        self.assertAlmostEqual(duration, 7.72)
        self.assertEqual(len(segments), 5)  # one teaser plus four paced speech ranges
        self.assertAlmostEqual(segments[0][2], 0.0)
        self.assertAlmostEqual(segments[1][2], 3.0)
        self.assertGreater(len(words), 4)
        self.assertTrue(any(0 <= item["start"] < 3 for item in words))
        self.assertTrue(any(3 <= item["start"] < duration for item in words))

    def test_fcpxml_reflects_aspect_resolution_and_pacing_segments(self):
        source = self.root / "source.mp4"
        source.write_bytes(b"fixture")
        project = project_with_words([word(0, 1, "Hello"), word(3, 4, "world")], duration=10)
        project["_source_absolute"] = str(source)
        clip = {"start": 0, "end": 10, "title": "A <safe> title"}
        output = self.root / "clip.fcpxml"
        export_fcpxml(project, clip, str(output), str(source),
                      RenderOptions(aspect="1:1", resolution=720, remove_silences=True))
        root = ET.parse(output).getroot()
        self.assertEqual(root.find("resources/format").get("width"), "720")
        self.assertEqual(root.find("resources/format").get("height"), "720")
        clips = root.findall(".//asset-clip")
        self.assertEqual(len(clips), 2)
        self.assertEqual(clips[0].get("name"), "A <safe> title")

    def test_render_command_contains_manual_framing_captions_and_loudness(self):
        source = self.root / "source.mp4"
        source.write_bytes(b"fixture")
        project = project_with_words([word(0, 1, "Hello")], duration=5)
        project["_source_absolute"] = str(source)
        clip = {"start": 0, "end": 4, "title": "Test"}
        options = RenderOptions(aspect="1:1", reframe="center", framing_position=0.8,
                                caption_style="karaoke", loudness=True, punch_in=True)
        with patch("rendering.detect_face_centers", return_value=[]), \
                patch("rendering.subprocess.run") as run:
            run.return_value.returncode = 0
            run.return_value.stderr = ""
            self.assertTrue(render_clip(project, clip, str(self.root / "out.mp4"), options, preview=True, logf=lambda _: None))
        command = run.call_args.args[0]
        graph = command[command.index("-filter_complex") + 1]
        self.assertIn("iw*0.8000", graph)
        self.assertIn("ass='captions.ass'", graph)
        self.assertIn("loudnorm=I=-14", graph)
        self.assertIn("crop=480:480", graph)


class RealRendererSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        cls.source = cls.root / "source.mp4"
        try:
            ffmpeg = clipforge.get_ffmpeg()
            result = subprocess.run([
                ffmpeg, "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30:duration=8",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=8", "-c:v", "libx264",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(cls.source),
            ], capture_output=True, text=True, timeout=60)
        except Exception as exc:
            cls.temp.cleanup()
            raise unittest.SkipTest(f"FFmpeg fixture unavailable: {exc}")
        if result.returncode:
            cls.temp.cleanup()
            raise unittest.SkipTest("FFmpeg cannot create the synthetic fixture")

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_real_preview_with_captions_pacing_hook_and_loudness(self):
        words = [word(i, i + 0.7, text) for i, text in enumerate(
            ["A", "safe", "friendly", "video", "with", "clear", "speech"])]
        project = project_with_words(words, duration=8)
        project["_source_absolute"] = str(self.source)
        clip = {"id": "smoke", "start": 0, "end": 7, "title": "Smoke test"}
        options = RenderOptions(aspect="9:16", caption_style="karaoke", remove_silences=True,
                                remove_fillers=True, punch_in=True, hook_teaser=True,
                                framing_position=0.8, loudness=True)
        output = self.root / "preview.mp4"
        render_clip(project, clip, str(output), options, preview=True, logf=lambda _: None)
        self.assertTrue(output.is_file())
        self.assertGreater(output.stat().st_size, 1000)
        with av.open(str(output)) as container:
            self.assertGreater(container.duration / av.time_base, 5.5)
            video = next(stream for stream in container.streams if stream.type == "video")
            self.assertEqual((video.codec_context.width, video.codec_context.height), (480, 854))
            self.assertTrue(any(stream.type == "audio" for stream in container.streams))


if __name__ == "__main__":
    unittest.main()
