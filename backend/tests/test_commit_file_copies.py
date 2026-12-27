"""Copies of committed files on disk, made by requests that arrive together."""

from __future__ import annotations

import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

from app.services import file_service
from support.repo import commit_all, git, init_repo, write_files

BOARD = "(kicad_pcb " + "x" * 2_000_000 + ")"


class CommitFileCopies(unittest.TestCase):
    def setUp(self) -> None:
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        state = mock.patch("app.services.job_runtime.job_state_root", return_value=self.root / "state")
        state.start()
        self.addCleanup(state.stop)

    def leftovers(self) -> list[str]:
        return [path.name for path in (self.root / "state").rglob(".*")]

    def test_requests_for_the_same_file_at_once_all_read_it(self) -> None:
        repo = self.root / "repo"
        init_repo(repo)
        write_files(repo, {"board.kicad_pcb": BOARD})
        commit_all(repo, "Add the board")
        blob = git(repo, "rev-parse", "HEAD:board.kicad_pcb").strip()
        board = file_service.CommitFile("board.kicad_pcb", "board.kicad_pcb", str(repo), blob, len(BOARD))
        together = threading.Barrier(8)

        def read(_: int) -> tuple[bytes, bytes]:
            together.wait()
            copy = board.cached_path()
            packed = file_service.gzip_copy(copy, blob)
            return copy.read_bytes(), packed.read_bytes()

        with ThreadPoolExecutor(8) as pool:
            answers = set(pool.map(read, range(8)))
        self.assertEqual(len(answers), 1)
        self.assertEqual(answers.pop()[0], BOARD.encode())
        self.assertEqual(self.leftovers(), [])

    def test_a_copy_being_read_stays_when_another_request_finishes_the_same_one(self) -> None:
        root = self.root / "state"
        root.mkdir()
        target, partial = root / "copy", root / ".copy.partial"
        target.write_bytes(b"same bytes")
        partial.write_bytes(b"same bytes")
        with target.open("rb") as reader:
            file_service._keep_copy(partial, target)
            self.assertEqual(reader.read(), b"same bytes")
        self.assertEqual(target.read_bytes(), b"same bytes")
        self.assertEqual(self.leftovers(), [])

    def test_a_copy_that_cannot_be_named_is_an_error(self) -> None:
        root = self.root / "state"
        root.mkdir()
        partial = root / ".copy.partial"
        partial.write_bytes(b"bytes")
        with mock.patch.object(Path, "rename", side_effect=PermissionError("denied")):
            with self.assertRaises(PermissionError):
                file_service._keep_copy(partial, root / "copy")
        self.assertEqual(self.leftovers(), [])


if __name__ == "__main__":
    unittest.main()
