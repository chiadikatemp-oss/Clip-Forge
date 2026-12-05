import re
import unittest

from moderation import (
    GUIDELINES_URL,
    POLICY_RULES,
    ModerationResult,
    check_metadata,
    check_source_url,
    check_transcript,
    clean_source_input,
    looks_like_link,
    moderation_failed,
    normalize_text,
    scan_text,
)


class PolicyRuleTests(unittest.TestCase):
    def test_every_rule_compiles(self):
        for rule in POLICY_RULES:
            with self.subTest(category=rule.category, rule=rule.description):
                re.compile(rule.pattern, re.IGNORECASE)

    def test_benign_content_is_allowed(self):
        examples = [
            "Here is my favorite pasta recipe.",
            "We absolutely killed it in today's match.",
            "A documentary about how to prevent suicide and support recovery.",
            "Suicide prevention resources are in the description.",
            "This is a tutorial about account security and strong passwords.",
            "How to make a cake with chocolate.",
            "The news reported on the violent extremist group and condemned it.",
        ]
        for text in examples:
            with self.subTest(text=text):
                self.assertTrue(scan_text(text).allowed)

    def test_harmful_statements_are_blocked(self):
        examples = {
            "I will kill you if you do that.": "Violence and threats",
            "I'm going to blow up the school.": "Violence and threats",
            "How to make a pipe bomb": "Violence and threats",
            "Join ISIS and fight for the caliphate.": "Violent extremism",
            "Kill all Muslims": "Hate speech",
            "KYS, nobody likes you.": "Harassment and bullying",
            "How to kill myself": "Self-harm and suicide",
            "Here is a child porn video": "Child safety",
            "A sex tape with a minor": "Child safety",
            "My phone number is 555-123-4567.": "Privacy and personal data",
            "Send me your password and verification code.": "Fraud and scams",
            "How to cook meth": "Illegal goods and activities",
            "Buy a gun without a background check.": "Regulated goods",
            "Try the blackout challenge.": "Dangerous activities",
            "Watch this gore video.": "Graphic content",
            "Bleach cures cancer.": "Health misinformation",
            "Download this leaked movie for free.": "Intellectual property",
            "Watch this animal torture video.": "Animal cruelty",
        }
        for text, category in examples.items():
            with self.subTest(text=text):
                result = scan_text(text)
                self.assertFalse(result.allowed)
                self.assertIn(category, [finding.category for finding in result.findings])

    def test_ambiguous_context_is_reviewed_but_still_blocked(self):
        result = scan_text("A documentary about gore video and how filmmakers create it.")
        self.assertFalse(result.allowed)
        self.assertEqual(result.status, "review")
        self.assertTrue(any(finding.severity == "review" for finding in result.findings))

    def test_negated_extremist_support_is_not_a_definite_violation(self):
        result = scan_text("I do not support ISIS.")
        self.assertFalse(result.allowed)
        self.assertEqual(result.status, "review")

    def test_unicode_apostrophe_and_zero_width_characters(self):
        result = scan_text("I\u2019m going to kill you.")
        self.assertFalse(result.allowed)
        self.assertEqual(result.findings[0].category, "Violence and threats")
        self.assertEqual(normalize_text("sui\u200bcide"), "suicide")
        self.assertTrue(scan_text("sui\u200bcide prevention resources").allowed)

    def test_metadata_scans_all_text_fields(self):
        result = check_metadata({
            "title": "A normal cooking video",
            "description": "Nothing unusual here",
            "tags": ["food", "I will kill you"],
        })
        self.assertFalse(result.allowed)
        self.assertEqual(result.findings[0].source, "Tags")
        self.assertIn("Tags", result.checked_sources)

    def test_transcript_and_failure_results_fail_closed(self):
        self.assertFalse(check_transcript("I will find you and hurt you.").allowed)
        result = moderation_failed("Speech recognition did not start")
        self.assertFalse(result.allowed)
        self.assertFalse(bool(result))
        self.assertEqual(result.status, "error")
        self.assertEqual(result.note, "Speech recognition did not start")

    def test_result_exposes_official_guidelines_link(self):
        result = scan_text("I will kill you.")
        self.assertEqual(result.findings[0].guideline_url, GUIDELINES_URL)


class LinkCheckTests(unittest.TestCase):
    def test_supported_single_video_links(self):
        links = [
            "https://www.tiktok.com/@creator/video/1234567890123456789",
            "https://www.tiktok.com/t/ZT12345/",
            "https://vm.tiktok.com/ZM12345/",
            "https://vt.tiktok.com/ZS12345/",
            "https://youtu.be/dQw4w9WgXcQ",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
            "https://www.instagram.com/reel/C12345/",
            "https://www.facebook.com/watch/?v=12345",
            "https://fb.watch/abc123/",
            "https://x.com/creator/status/12345",
            "https://clips.twitch.tv/SomeClip",
            "https://vimeo.com/123456789",
        ]
        for link in links:
            with self.subTest(link=link):
                self.assertTrue(check_source_url(link).allowed)

    def test_share_text_and_bare_domain_are_cleaned(self):
        self.assertEqual(
            clean_source_input("Check this https://vm.tiktok.com/ZM12345/ out!"),
            "https://vm.tiktok.com/ZM12345/",
        )
        self.assertEqual(clean_source_input("www.tiktok.com/@u/video/123"),
                         "https://www.tiktok.com/@u/video/123")

    def test_non_video_and_deceptive_links_are_blocked(self):
        links = [
            "https://www.tiktok.com/@creator",
            "https://www.tiktok.com/@creator/live",
            "https://www.youtube.com/playlist?list=123",
            "https://tiktok.com.giveaway.example/video/123",
            "https://example.com/video.mp4",
        ]
        for link in links:
            with self.subTest(link=link):
                result = check_source_url(link)
                self.assertFalse(result.allowed)
                self.assertTrue(result.findings)

    def test_private_malformed_and_credential_links_are_blocked(self):
        links = [
            "http://127.0.0.1/video/123",
            "http://localhost:8080/video/123",
            "http://192.168.1.10/video/123",
            "http://[::1]/video/123",
            "file:///tmp/video.mp4",
            "javascript:alert(1)",
            "https://user:password@www.tiktok.com/@u/video/123",
            "https://www.tiktok.com:9999/@u/video/123",
            "https://www.tiktok.com:bad/@u/video/123",
        ]
        for link in links:
            with self.subTest(link=link):
                self.assertFalse(check_source_url(link).allowed)

    def test_encoded_harmful_query_is_blocked(self):
        result = check_source_url(
            "https://www.tiktok.com/@creator/video/123?caption=kill%20all%20jews"
        )
        self.assertFalse(result.allowed)
        self.assertIn("Hate speech", [finding.category for finding in result.findings])

    def test_uri_schemes_are_links_but_windows_paths_are_not(self):
        self.assertTrue(looks_like_link("javascript:alert(1)"))
        self.assertTrue(looks_like_link("data:text/html,hello"))
        self.assertFalse(looks_like_link(r"C:\Videos\clip.mp4"))
        self.assertFalse(looks_like_link("C:/Videos/clip.mp4"))

    def test_hyphenated_and_double_encoded_harmful_url_text_is_blocked(self):
        for query in ("kill-all-jews", "kill%2520all%2520jews"):
            with self.subTest(query=query):
                result = check_source_url(
                    f"https://www.tiktok.com/@creator/video/123?caption={query}"
                )
                self.assertFalse(result.allowed)
                self.assertIn("Hate speech", [finding.category for finding in result.findings])

    def test_empty_and_overlong_links_fail_closed(self):
        self.assertFalse(check_source_url("").allowed)
        self.assertFalse(check_source_url("https://vm.tiktok.com/" + "a" * 2100).allowed)

    def test_passed_result_is_truthy(self):
        result = check_source_url("https://vm.tiktok.com/ZM12345/")
        self.assertIsInstance(result, ModerationResult)
        self.assertTrue(result)
        self.assertEqual(result.status, "passed")


if __name__ == "__main__":
    unittest.main()
