"""Standalone guides are part of every static release, outside the blog router."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("assemble_site", ROOT / "scripts/assemble.py")
assemble = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assemble)


class TravelReleaseTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.output = self.root / "dist-test"
        self.config = json.loads((ROOT / "site.json").read_text(encoding="utf-8"))
        self.policy = json.loads((ROOT / "scripts/developer-package-policy.json").read_text(encoding="utf-8"))
        self.inputs = (*assemble.TRAVEL_PAGES, "travel/filing.css")
        for name in (*self.inputs, "content/config/footer.html", "site.json"):
            self.write(name, (ROOT / name).read_bytes())
        icon = self.config["filing"]["publicSecurity"]["iconPath"]
        self.write("dist-test" + icon, (ROOT / "content/public" / icon.removeprefix("/blog/")).read_bytes())
        replacement = patch.object(assemble, "RELEASE", self.root)
        replacement.start()
        self.addCleanup(replacement.stop)

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def test_only_live_guides_render_with_original_interactions_and_filing(self):
        self.assertTrue(set(self.inputs).issubset(self.policy["files"]))
        self.write("travel/draft/index.html", b"unpublished")
        pages = assemble.assemble_travel(self.output, self.config)["pages"]
        self.assertEqual({row["path"] for row in pages}, set(assemble.TRAVEL_PAGES))
        self.assertFalse((self.output / "travel/draft").exists())
        self.assertEqual(assemble.verify_assets(self.output)["filing_pages_checked"], 2)
        for name in assemble.TRAVEL_PAGES:
            src = (self.root / name).read_bytes()
            result = (self.output / name).read_bytes()
            self.assertEqual(src, (ROOT / name).read_bytes())
            self.assertEqual(result.split(b"<script>")[1:], src.split(b"<script>")[1:])
            self.assertEqual(result.count(b'class="travel-filing"'), 1)
            self.assertEqual(result.count(b"<footer"), src.count(b"<footer") + int("zhuji" in name))
        hk = (self.output / "travel/hong-kong/index.html").read_bytes()
        self.assertIn(b'<meta name="robots" content="noindex,nofollow">', hk)

    def test_no_approved_records_leave_the_pages_unchanged(self):
        assemble.assemble_travel(self.output, {"filing": {}})
        for name in assemble.TRAVEL_PAGES:
            self.assertEqual((self.output / name).read_bytes(), (ROOT / name).read_bytes())

    def test_missing_or_preview_source_is_rejected(self):
        first = self.root / assemble.TRAVEL_PAGES[0]
        first.unlink()
        with self.assertRaisesRegex(ValueError, "Missing travel"):
            assemble.assemble_travel(self.output, self.config)
        self.write("travel/PREVIEW-ONLY.json", b"{}")
        with self.assertRaisesRegex(ValueError, "Preview-only"):
            assemble.assemble_travel(self.output, self.config)

    def test_stale_blog_fragment_blocks_release(self):
        self.write("content/config/footer.html", b"<div>stale</div>")
        assemble.assemble_travel(self.output, self.config)
        with self.assertRaisesRegex(ValueError, "filing link"):
            assemble.verify_assets(self.output)

    def test_missing_icon_blocks_release(self):
        assemble.assemble_travel(self.output, self.config)
        (self.output / "blog/images/filing/public-security.png").unlink()
        with self.assertRaisesRegex(ValueError, "Missing local asset"):
            assemble.verify_assets(self.output)


if __name__ == "__main__":
    unittest.main()
