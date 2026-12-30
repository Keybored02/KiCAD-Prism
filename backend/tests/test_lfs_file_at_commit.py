"""A Git LFS file read at a commit is the file, not its pointer."""

from __future__ import annotations

import hashlib
import subprocess
import tempfile
import unittest
from pathlib import Path

from fastapi import HTTPException

from app.services import file_service

BODY = b"ISO-10303-21;" * 300
OID = hashlib.sha256(BODY).hexdigest()
POINTER = f"version https://git-lfs.github.com/spec/v1\noid sha256:{OID}\nsize {len(BODY)}\n"


class LfsFileAtCommitTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.repo = Path(folder.name).resolve() / "repo"
        (self.repo / "docs").mkdir(parents=True)
        (self.repo / "docs/case.step").write_text(POINTER, encoding="utf-8", newline="")
        (self.repo / "docs/notes.txt").write_text("n" * len(POINTER), encoding="utf-8", newline="")
        for args in (("init", "-q"), ("add", "-A"), ("commit", "-q", "-m", "add")):
            subprocess.run(
                ["git", "-C", str(self.repo), "-c", "user.name=T", "-c", "user.email=t@example.com",
                 "-c", "core.autocrlf=false", *args], check=True, capture_output=True,
            )

    def store(self, content: bytes) -> None:
        path = self.repo / ".git/lfs/objects" / OID[:2] / OID[2:4] / OID
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)

    def read(self, name: str) -> file_service.CommitFile:
        return file_service.read_file_from_commit(str(self.repo), "HEAD", name, relative_prefix="docs")

    def test_the_file_comes_from_the_store(self) -> None:
        self.store(BODY)
        file = self.read("case.step")
        self.assertEqual((file.name, file.size, file.blob_sha), ("case.step", len(BODY), OID))
        self.assertEqual(file.content, BODY)
        self.assertEqual(file.cached_path().read_bytes(), BODY)

    def test_a_file_that_was_not_downloaded_is_refused(self) -> None:
        for content in (None, BODY[:10]):
            with self.subTest(content=content):
                if content is not None:
                    self.store(content)
                with self.assertRaises(HTTPException) as refused:
                    self.read("case.step")
                self.assertEqual(refused.exception.status_code, 404)
                self.assertIn("Git LFS", str(refused.exception.detail))

    def test_the_listing_gives_the_size_of_the_file(self) -> None:
        listed = file_service.get_files_from_commit(str(self.repo), "HEAD", "docs")
        self.assertEqual({file.name: file.size for file in listed}, {"case.step": len(BODY), "notes.txt": len(POINTER)})
        self.assertEqual(self.read("notes.txt").content, b"n" * len(POINTER))


if __name__ == "__main__":
    unittest.main()
