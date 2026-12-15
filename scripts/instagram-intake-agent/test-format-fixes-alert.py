"""Synthetic tests for format-fixes-alert.py."""
import importlib.util
from pathlib import Path
import re
import unittest

MOD_PATH = Path(__file__).resolve().with_name("format-fixes-alert.py")
spec = importlib.util.spec_from_file_location("format_fixes_alert", MOD_PATH)
assert spec and spec.loader
formatter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(formatter)

UUID_RE = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I)
URL_RE = re.compile(r"https?://", re.I)


class FormatFixesAlertTest(unittest.TestCase):
    def assertCleanOutput(self, text: str) -> None:
        lines = text.splitlines()
        self.assertLessEqual(len(lines), 7, f"Too many lines ({len(lines)}):\n{text}")
        self.assertLessEqual(len(text), 1500)
        self.assertIsNone(UUID_RE.search(text), f"UUID leaked:\n{text}")
        self.assertIsNone(URL_RE.search(text), f"URL leaked:\n{text}")
        self.assertTrue(lines[0].startswith("⚠️ *BA Eventos daily intake queued "))
        self.assertTrue(lines[-1].startswith("Fixes file: "))

    def test_single_fix_uses_singular_and_strips_ids(self):
        lines = [
            "FIX: preview 11111111-1111-4111-8111-111111111111 rejects https://example.com/shows/1: Official page does not name the show. Blocks 1 event.",
        ]
        out = formatter.format_fixes(lines, "/tmp/2026-12-09.fixes.md")
        self.assertCleanOutput(out)
        self.assertIn("queued 1 fix for Hermes* (1 event held). {triage}", out)
        self.assertIn("Ticket & venue pages (1, 1 event held):", out)

    def test_groups_repeated_http_403_and_all_six_categories_within_line_budget(self):
        lines = [
            'collect coverage: @example_missing returned not_found ("Profile does not exist"). Affected event count unknown.',
            "collect coverage: @alpha_room and @beta_room were uncovered and remain due. Affected event count unknown.",
            'preview official_page: "Official page could not be read" (browser HTTP 403) at https://publico.alternativateatral.com/entradas1-a. Blocks 2 events.',
            'preview official_page: "Official page could not be read" (browser HTTP 403) at https://publico.alternativateatral.com/entradas2-b. Blocks 3 events.',
            'preview official_page for Synthetic Room 22222222-2222-4222-8222-222222222222: generic title. Blocks 5 events.',
            'commit linked Show A 33333333-3333-4333-8333-333333333333 to Show B 44444444-4444-4444-8444-444444444444; CLI has no unlink. Blocks 1 event.',
            'preview Show C 55555555-5555-4555-8555-555555555555: "Start time must appear in the cited excerpt". Blocks 1 event.',
            'venue 123 Sample Club 66666666-6666-4666-8666-666666666666: "target venue has a different numbered address". Blocks 2 events.',
            "bun run instagram:intake collect exited 0 silently during resume. Events blocked: 1.",
        ]
        out = formatter.format_fixes(lines, "/tmp/synthetic.fixes.md")
        self.assertCleanOutput(out)
        self.assertIn("queued 9 fixes for Hermes* (15+ events held). {triage}", out)
        self.assertIn("Alternativa Teatral (5)", out)
        self.assertIn("Synthetic Room (5)", out)

    def test_stress_35_fixes_stays_under_7_lines(self):
        lines = [
            f"preview official_page for Venue {i} 77777777-7777-4777-8777-{i:012d}: https://example.org/{i} HTTP 403. Blocks 1 event."
            for i in range(30)
        ] + [
            "venue Sample A 88888888-8888-4888-8888-888888888888: ambiguous match. Blocks 2 events.",
            "venue Sample B 99999999-9999-4999-8999-999999999999: barrio mismatch. Blocks 1 event.",
            "collect source ghost_handle: not_found: Profile does not exist.",
            "preview Show X: Start time must appear in the cited excerpt. Blocks 1 event.",
            "preview Show Y: Possible catalog duplicate. Blocks 1 event.",
        ]
        out = formatter.format_fixes(lines, "/tmp/stress.fixes.md")
        self.assertCleanOutput(out)
        self.assertIn("queued 35 fixes for Hermes* (35 events held). {triage}", out)


if __name__ == "__main__":
    unittest.main()
