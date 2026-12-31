"""A change to the KiCad plugin needs a version that is not released yet."""

from __future__ import annotations

import contextlib
import io
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import check_kicad_plugin_version as plugin  # noqa: E402

AGENT = "tools/prism_agent/tray.py"


class VersionCheckTests(unittest.TestCase):
    """``main`` has 0.9.9, and each test commits on ``dev``."""

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        patcher = mock.patch.object(plugin, "ROOT", self.root)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.git("init", "-q", "-b", "main")
        self.commit("0.9.9", {AGENT: "1", "README.md": "1"})
        self.git("switch", "-q", "-c", "dev")

    def git(self, *args: str) -> None:
        identity = ("-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "core.autocrlf=false")
        subprocess.run(["git", *identity, *args], cwd=self.root, check=True)

    def commit(self, version: str, files: dict[str, str]) -> None:
        for name, content in {plugin.VERSION_FILE: f'VERSION = "{version}"\n', **files}.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "change")

    def check(self) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = plugin.check("HEAD~1", "main", ".")
        return code, out.getvalue()

    def test_a_change_with_the_released_version_is_refused(self) -> None:
        self.commit("0.9.9", {AGENT: "2"})
        code, out = self.check()
        self.assertEqual(code, 1)
        self.assertIn("version 0.9.9 is released", out)
        self.assertIn(AGENT, out)

    def test_changes_share_a_version_until_it_is_released(self) -> None:
        self.commit("0.10.0", {AGENT: "2"})
        self.assertEqual(self.check()[0], 0)
        self.commit("0.10.0", {AGENT: "3"})
        self.assertEqual(self.check()[0], 0)
        self.git("tag", "kicad-plugin-v0.10.0")
        self.commit("0.10.0", {AGENT: "4"})
        self.assertEqual(self.check()[0], 1)

    def test_other_files_need_no_version(self) -> None:
        self.commit("0.9.9", {"README.md": "2", "tools/tests/test_tray.py": "1"})
        self.assertEqual(self.check()[0], 0)


if __name__ == "__main__":
    unittest.main()
