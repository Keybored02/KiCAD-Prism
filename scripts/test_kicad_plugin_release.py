"""The version check and the download of the KiCad plugin's published zips."""

from __future__ import annotations

import contextlib
import hashlib
import io
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import kicad_plugin_release as release  # noqa: E402

ZIP = "kicad-prism-1.2.0-linux.zip"


class VersionCheckTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        patcher = mock.patch.object(release, "ROOT", self.root)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.git("init", "-q")
        self.commit({release.VERSION_FILE: 'VERSION = "0.9.9"\n', "tools/prism_agent/tray.py": "1", "README.md": "1"})

    def git(self, *args: str) -> None:
        identity = ("-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "core.autocrlf=false")
        subprocess.run(["git", *identity, *args], cwd=self.root, check=True)

    def commit(self, files: dict[str, str]) -> None:
        for name, content in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "change")

    def check(self) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = release.check("HEAD~1")
        return code, out.getvalue()

    def test_a_changed_agent_needs_a_new_version(self) -> None:
        self.commit({"tools/prism_agent/tray.py": "2"})
        code, out = self.check()
        self.assertEqual(code, 1)
        self.assertIn("still 0.9.9", out)
        self.assertIn("tools/prism_agent/tray.py", out)

    def test_a_newer_version_passes_and_an_older_one_does_not(self) -> None:
        self.commit({"tools/prism_agent/tray.py": "2", release.VERSION_FILE: 'VERSION = "0.10.0"\n'})
        self.assertEqual(self.check()[0], 0)
        self.commit({release.VERSION_FILE: 'VERSION = "0.9.10"\n'})
        self.assertEqual(self.check()[0], 1)

    def test_other_files_need_no_version(self) -> None:
        self.commit({"README.md": "2", "tools/tests/test_tray.py": "1"})
        self.assertEqual(self.check()[0], 0)


class FetchTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dest, self.cache = Path(folder.name) / "dest", Path(folder.name) / "cache"
        self.cache.mkdir()
        self.version = Path(folder.name) / "version.py"
        self.version.write_text('VERSION = "1.2.0"\n', encoding="utf-8")
        self.published = {release.CHECKSUMS: f"{hashlib.sha256(b'zip').hexdigest()}  {ZIP}\n".encode(), ZIP: b"zip"}

    def fetch(self, required: bool = False) -> int:
        def download(url: str) -> bytes:
            base, _, name = url.rpartition("/")
            self.assertEqual(base, f"{release.RELEASES}/kicad-plugin-v1.2.0")
            self.asked.append(name)
            if name not in self.published:
                raise urllib.error.URLError("not found")
            return self.published[name]

        self.asked: list[str] = []
        with mock.patch.object(release, "_download", download), contextlib.redirect_stdout(io.StringIO()), \
                contextlib.redirect_stderr(io.StringIO()):
            return release.fetch(self.dest, self.version, self.cache, required)

    def test_downloads_a_version_once(self) -> None:
        self.assertEqual(self.fetch(), 0)
        self.assertEqual((self.dest / ZIP).read_bytes(), b"zip")
        self.fetch()
        self.assertEqual(self.asked, [release.CHECKSUMS])

    def test_a_missing_version_stops_only_a_release(self) -> None:
        del self.published[ZIP]
        self.assertEqual(self.fetch(), 0)
        self.assertEqual(list(self.dest.iterdir()), [])
        self.assertEqual(self.fetch(required=True), 1)

    def test_refuses_a_file_that_is_not_the_published_one(self) -> None:
        self.published[ZIP] = b"other"
        with self.assertRaises(SystemExit):
            self.fetch()
        self.published[release.CHECKSUMS] = b"0  ../../etc/passwd\n"
        with self.assertRaises(SystemExit):
            self.fetch()
        self.assertFalse((self.dest / ZIP).exists())


if __name__ == "__main__":
    unittest.main()
