"""Regression tests for the local browser workspace and fail-closed API."""
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import clipforge
from webapp import create_app


class ImmediateThread:
    """Run analysis inline so API tests do not depend on thread timing."""

    def __init__(self, target, args=(), kwargs=None, daemon=None):
        self.target, self.args, self.kwargs = target, args, kwargs or {}

    def start(self):
        self.target(*self.args, **self.kwargs)

    def join(self, timeout=None):
        return None

    def is_alive(self):
        return False


class WebWorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.app = create_app(data_root=self.temp.name)
        self.app.config.update(TESTING=True)
        self.client = self.app.test_client()
        self.manager = self.app.config["PROJECT_MANAGER"]

    def upload(self, content=b"video", filename="safe video.mp4", **form):
        data = {"file": (io.BytesIO(content), filename)}
        data.update(form)
        return self.client.post("/api/projects", data=data, content_type="multipart/form-data")

    def ready_project(self, status="ready", moderation=None):
        moderation = moderation or {"allowed": True, "status": "passed", "findings": [], "checked_sources": ["Test transcript"]}
        project = self.manager.create("Safe interview", "source.mp4")
        source = self.manager.project_directory(project) / "source.mp4"
        source.write_bytes(b"fixture")
        transcript = [{
            "start": 0.0, "end": 30.0, "text": "A safe friendly conversation.",
            "words": [
                {"start": 0.0, "end": 1.0, "text": "A", "hidden": False},
                {"start": 1.0, "end": 2.0, "text": "safe", "hidden": False},
                {"start": 2.0, "end": 3.0, "text": "friendly", "hidden": False},
            ],
        }]
        self.manager.update(
            project["id"], status=status, duration=30, width=1920, height=1080,
            transcript=transcript, moderation=moderation,
            clips=[{
                "id": "clip12345678", "start": 0.0, "end": 20.0, "title": "A safe moment",
                "reason": "A self-contained thought.", "score": 90, "text": "A safe friendly conversation.",
                "selected": True,
            }] if status == "ready" else [],
        )
        return self.manager.get(project["id"])

    def test_ui_and_static_assets_are_served(self):
        for path in ("/", "/static/app.js", "/static/styles.css"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            self.assertGreater(len(response.data), 1000)
            response.close()
        self.assertIn(b"Turn long videos into", self.client.get("/").data)
        self.assertIn(b"Find my clips", self.client.get("/").data)

    def test_bundled_sample_runs_complete_local_analysis_without_model_download(self):
        with patch("webapp.threading.Thread", ImmediateThread), \
                patch.object(clipforge, "transcribe") as transcribe:
            response = self.client.post("/api/sample")
        self.assertEqual(response.status_code, 202, response.get_json())
        project = response.get_json()["project"]
        self.assertEqual(project["status"], "ready", project.get("error"))
        self.assertEqual(project["duration"], 22.0)
        self.assertEqual(len(project["transcript"]), 6)
        self.assertGreater(len(project["clips"]), 0)
        self.assertTrue(project["moderation"]["allowed"])
        self.assertIn("Video subtitles", project["moderation"]["checked_sources"])
        transcribe.assert_not_called()

    def test_health_and_empty_library(self):
        self.assertEqual(self.client.get("/api/health").get_json()["ok"], True)
        self.assertEqual(self.client.get("/api/projects").get_json()["projects"], [])

    def test_upload_analysis_is_synchronous_only_in_test_and_persists_words(self):
        transcript = [{
            "start": 0.0, "end": 30.0, "text": "A safe friendly conversation.",
            "words": [
                {"start": 0.0, "end": 1.0, "text": "A", "hidden": False},
                {"start": 1.0, "end": 2.0, "text": "safe", "hidden": False},
                {"start": 2.0, "end": 3.0, "text": "friendly", "hidden": False},
            ],
        }]

        def analyze(manager, project_id):
            manager.update(project_id, status="ready", duration=30, width=1920, height=1080,
                           transcript=transcript, clips=[])

        with patch("webapp.threading.Thread", ImmediateThread), patch("webapp.analyze_project", analyze):
            response = self.upload(brief="Find friendly moments", model="tiny", language="en",
                                   range_start="2", range_end="20",
                                   subtitle=(io.BytesIO(b"1\n00:00:00,000 --> 00:00:02,000\nA safe friend\n"), "captions.srt"))
        self.assertEqual(response.status_code, 202)
        project = response.get_json()["project"]
        self.assertEqual(project["status"], "ready")
        self.assertEqual(project["settings"]["brief"], "Find friendly moments")
        self.assertEqual(project["settings"]["range_start"], 2.0)
        self.assertEqual(project["settings"]["range_end"], 20.0)
        self.assertEqual(project["settings"]["language"], "en")
        stored = self.manager.get(project["id"])
        self.assertEqual(stored["transcript"][0]["words"][1]["text"], "safe")
        self.assertEqual(stored["metadata"]["subtitle_segments"][0]["words"][1]["text"], "safe")
        self.assertTrue((self.manager.project_directory(project) / "safe_video.mp4").is_file())

    def test_unsafe_link_is_rejected_before_a_project_is_created(self):
        with patch("webapp.threading.Thread") as thread:
            response = self.client.post("/api/projects", data={"link": "https://evil.example/video/1"})
        self.assertEqual(response.status_code, 403)
        self.assertFalse(response.get_json()["moderation"]["allowed"])
        thread.assert_not_called()
        self.assertEqual(self.manager.list(), [])

    def test_cross_site_writes_are_rejected_but_same_origin_is_allowed(self):
        response = self.client.post("/api/settings", json={"model": "tiny"},
                                    headers={"Origin": "https://unrelated.example"})
        self.assertEqual(response.status_code, 403)
        response = self.client.post("/api/settings", json={"model": "tiny"},
                                    headers={"Origin": "http://localhost"})
        self.assertEqual(response.status_code, 200)

    def test_invalid_upload_and_conflicting_sources_are_rejected(self):
        self.assertEqual(self.upload(filename="notes.txt").status_code, 400)
        response = self.client.post("/api/projects", data={
            "file": (io.BytesIO(b"video"), "safe.mp4"),
            "link": "https://www.tiktok.com/@creator/video/123",
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 400)
        response = self.upload(range_start="20", range_end="10")
        self.assertEqual(response.status_code, 400)

    def test_full_transcript_violation_blocks_analysis_and_rendering(self):
        project = self.ready_project(status="processing")
        self.manager.update(project["id"], source_file="source.mp4", metadata={"title": "Safe title"})
        with patch.object(clipforge, "probe", return_value=(30, 1920, 1080)), \
                patch.object(clipforge, "_extract_audio", return_value=([0.0], 16000)), \
                patch.object(clipforge, "transcribe", return_value=[{
                    "start": 0.0, "end": 30.0, "text": "I will kill you if you do that.",
                    "words": [(0.0, 1.0, "I"), (1.0, 2.0, "will")],
                }]), patch("webapp.render_clip") as render:
            from analysis import analyze_project
            analyze_project(self.manager, project["id"])
            response = self.client.post(f"/api/projects/{project['id']}/clips/clip12345678/export", json={})
        stored = self.manager.get(project["id"])
        self.assertEqual(stored["status"], "blocked")
        self.assertEqual(stored["clips"], [])
        self.assertFalse(stored["moderation"]["allowed"])
        self.assertEqual(response.status_code, 409)
        render.assert_not_called()

    def test_supplied_subtitles_allow_offline_fallback_with_word_timestamps(self):
        project = self.ready_project(status="processing")
        segments = [{"start": 0, "end": 5, "text": "A safe friendly video.", "words": [
            {"start": 0, "end": 1, "text": "A", "hidden": False},
            {"start": 1, "end": 2, "text": "safe", "hidden": False},
            {"start": 2, "end": 3, "text": "friendly", "hidden": False},
            {"start": 3, "end": 5, "text": "video.", "hidden": False},
        ]}]
        self.manager.update(project["id"], metadata={
            "title": "Safe title", "subtitle": "A safe friendly video.", "subtitle_segments": segments,
        })
        with patch.object(clipforge, "probe", return_value=(30, 1920, 1080)), \
                patch.object(clipforge, "_extract_audio", return_value=([0.0], 16000)), \
                patch.object(clipforge, "transcribe", side_effect=RuntimeError("model unavailable")), \
                patch("analysis.rank_clip_windows", return_value=[{
                    "start": 0, "end": 20, "score": 1, "text": "A safe friendly video.",
                }]):
            from analysis import analyze_project
            analyze_project(self.manager, project["id"])
        stored = self.manager.get(project["id"])
        self.assertEqual(stored["status"], "ready")
        self.assertEqual(stored["transcript"][0]["words"][1]["text"], "safe")
        self.assertIn("Video subtitles", stored["moderation"]["checked_sources"])

    def test_harmful_supplied_subtitles_block_when_whisper_is_unavailable(self):
        project = self.ready_project(status="processing")
        self.manager.update(project["id"], metadata={
            "title": "Safe title", "subtitle": "I will kill you.",
            "subtitle_segments": [{"start": 0, "end": 5, "text": "I will kill you.", "words": []}],
        })
        with patch.object(clipforge, "probe", return_value=(30, 1920, 1080)), \
                patch.object(clipforge, "_extract_audio", return_value=([0.0], 16000)), \
                patch.object(clipforge, "transcribe", side_effect=RuntimeError("model unavailable")), \
                patch("analysis.rank_clip_windows") as rank:
            from analysis import analyze_project
            analyze_project(self.manager, project["id"])
        stored = self.manager.get(project["id"])
        self.assertEqual(stored["status"], "blocked")
        rank.assert_not_called()

    def test_analysis_range_never_limits_the_full_moderation_scan(self):
        project = self.ready_project(status="processing")
        self.manager.update(project["id"], settings={"range_start": 0, "range_end": 5})
        with patch.object(clipforge, "probe", return_value=(30, 1920, 1080)), \
                patch.object(clipforge, "_extract_audio", return_value=([0.0], 16000)), \
                patch.object(clipforge, "transcribe", return_value=[
                    {"start": 0, "end": 5, "text": "A safe introduction.", "words": []},
                    {"start": 20, "end": 30, "text": "I will kill you if you do that.", "words": []},
                ]), patch("analysis.rank_clip_windows") as rank:
            from analysis import analyze_project
            analyze_project(self.manager, project["id"])
        stored = self.manager.get(project["id"])
        self.assertEqual(stored["status"], "blocked")
        self.assertEqual(stored["clips"], [])
        rank.assert_not_called()

    def test_analysis_failure_is_fail_closed(self):
        project = self.ready_project(status="processing")
        with patch.object(clipforge, "probe", side_effect=RuntimeError("broken source")):
            from analysis import analyze_project
            analyze_project(self.manager, project["id"])
        stored = self.manager.get(project["id"])
        self.assertEqual(stored["status"], "error")
        self.assertFalse(stored["moderation"]["allowed"])
        self.assertEqual(stored["clips"], [])

    def test_ready_project_crud_words_settings_and_exports(self):
        project = self.ready_project()
        base = f"/api/projects/{project['id']}"
        self.assertEqual(self.client.get(base).status_code, 200)
        source_response = self.client.get(f"{base}/source")
        self.assertEqual(source_response.status_code, 200)
        source_response.close()

        response = self.client.patch(f"{base}/clips/clip12345678", json={"start": 1, "end": 19, "title": "Edited"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["clip"]["title"], "Edited")
        self.assertEqual(self.client.patch(f"{base}/clips/clip12345678", json={"start": -1}).status_code, 400)
        self.assertEqual(self.client.patch(f"{base}/settings", json={"aspect": "bad"}).status_code, 400)
        self.assertEqual(self.client.patch(f"{base}/settings", json={"framing_position": 2}).get_json()["project"]["settings"]["framing_position"], 1.0)

        word_url = f"{base}/transcript/0/1"
        self.assertEqual(self.client.patch(word_url, json={"text": "kind", "hidden": True}).get_json()["word"]["text"], "kind")
        self.assertEqual(self.client.patch(f"{base}/transcript/99/0", json={"text": "x"}).status_code, 404)

        duplicate = self.client.post(f"{base}/clips/clip12345678/duplicate")
        self.assertEqual(duplicate.status_code, 201)
        duplicate_id = duplicate.get_json()["clip"]["id"]
        manual = self.client.post(f"{base}/clips", json={"start": 3, "end": 8, "title": "Manual"})
        self.assertEqual(manual.status_code, 201)
        self.assertEqual(self.client.delete(f"{base}/clips/{duplicate_id}").status_code, 200)
        self.assertEqual(self.client.delete(f"{base}/clips/missing").status_code, 200)

        def fake_render(_project, _clip, output, *_args, **_kwargs):
            Path(output).write_bytes(b"rendered")
            return True

        with patch("webapp.render_clip", side_effect=fake_render) as render:
            preview = self.client.post(f"{base}/clips/clip12345678/preview", json={
                "aspect": "1:1", "reframe": "center", "caption_style": "karaoke",
                "model": "tiny", "brief": "ignored by renderer",
            })
            self.assertEqual(preview.status_code, 200, preview.get_json())
            self.assertGreater(preview.get_json()["duration"], 0)
            self.assertEqual(render.call_args.args[3].aspect, "1:1")
            exported = self.client.post(f"{base}/clips/clip12345678/export", json={"resolution": 720})
            self.assertEqual(exported.status_code, 200, exported.get_json())
            self.assertIn("suggested", exported.get_json())
            bundle = self.client.post(f"{base}/export", json={"clip_ids": ["clip12345678"]})
            self.assertEqual(bundle.status_code, 200, bundle.get_json())
        for suffix in ("captions", "xml"):
            download = self.client.get(f"{base}/clips/clip12345678/{suffix}")
            self.assertEqual(download.status_code, 200)
            download.close()
        self.assertIn("#", exported.get_json()["suggested"]["caption"])
        rerank = self.client.post(f"{base}/rerank", json={"variant": 7})
        self.assertEqual(rerank.status_code, 200)
        self.assertGreater(len(rerank.get_json()["project"]["clips"]), 0)

    def test_harmful_caption_edit_blocks_preview_export_and_post_text(self):
        project = self.ready_project()
        base = f"/api/projects/{project['id']}"
        edited = self.client.patch(f"{base}/transcript/0/1", json={"text": "I will kill you"})
        self.assertEqual(edited.status_code, 200)
        with patch("webapp.render_clip") as render:
            preview = self.client.post(f"{base}/clips/clip12345678/preview", json={})
            exported = self.client.post(f"{base}/clips/clip12345678/export", json={})
            bundle = self.client.post(f"{base}/export", json={})
            captions = self.client.get(f"{base}/clips/clip12345678/captions")
        for response in (preview, exported, bundle, captions):
            self.assertEqual(response.status_code, 403, response.get_json())
            self.assertFalse(response.get_json()["moderation"]["allowed"])
        render.assert_not_called()

    def test_blocked_project_cannot_preview_or_export(self):
        project = self.ready_project()
        self.manager.update(project["id"], status="blocked", moderation={"allowed": False, "status": "blocked"})
        base = f"/api/projects/{project['id']}"
        with patch("webapp.render_clip") as render:
            self.assertEqual(self.client.post(f"{base}/clips/clip12345678/preview", json={}).status_code, 409)
            self.assertEqual(self.client.post(f"{base}/export", json={}).status_code, 409)
        render.assert_not_called()

    def test_brand_and_settings_round_trip_and_validate(self):
        response = self.client.post("/api/brand", json={
            "name": "My show", "font_family": "Verdana", "caption_color": "#ffffff",
            "accent_color": "#ffd60a", "caption_box_color": "#111111",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get("/api/brand").get_json()["brand"]["name"], "My show")
        self.assertEqual(self.client.post("/api/brand", json={"caption_color": "red"}).status_code, 400)
        self.assertEqual(self.client.get("/api/brand/logo").status_code, 404)
        response = self.client.post("/api/settings", json={
            "model": "small", "aspect": "1:1", "resolution": 720, "caption_style": "pop",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get("/api/settings").get_json()["settings"]["model"], "small")

    def test_project_delete_removes_local_files(self):
        project = self.ready_project()
        self.assertEqual(self.client.delete(f"/api/projects/{project['id']}").status_code, 200)
        self.assertFalse(self.manager.project_directory(project).exists())
        self.assertEqual(self.client.get(f"/api/projects/{project['id']}").status_code, 404)


if __name__ == "__main__":
    unittest.main()
