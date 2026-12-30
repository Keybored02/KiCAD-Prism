"""Which of a repository's tags are listed for one of its boards."""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.services import git_service
from app.services.git_service import PublishedTags


class BoardReleaseTagTests(unittest.TestCase):
    """Boards in ``psu/`` and ``io [old]/``; the names check that a folder is not read as a pattern."""

    PSU, IO = "psu", "io [old]"

    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.repo = Path(folder.name) / "repo"
        self.repo.mkdir()
        self.clock = 1_700_000_000
        self.enterContext(patch.object(git_service.git_read_cache, "get", return_value=None))
        self.enterContext(patch.object(git_service.git_read_cache, "put"))
        self.git("init", "-q", "-b", "main")

    def git(self, *args: str) -> str:
        env = {**os.environ, "GIT_AUTHOR_DATE": f"{self.clock} +0000", "GIT_COMMITTER_DATE": f"{self.clock} +0000"}
        command = ["git", "-C", str(self.repo), "-c", "user.name=T", "-c", "user.email=t@example.com", *args]
        return subprocess.run(command, check=True, capture_output=True, text=True, env=env).stdout.strip()

    def commit(self, tag: str | None, *paths: str) -> str:
        self.clock += 60
        for path in paths:
            target = self.repo / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(str(self.clock), encoding="utf-8")
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", tag or "change")
        if tag:
            self.git("tag", tag)
        return self.git("rev-parse", "HEAD")

    def tags(self, folder: str | None, published: PublishedTags = PublishedTags(), ref: str | None = None) -> list[str]:
        rows = (
            git_service.get_releases_filtered(str(self.repo), folder, ref, published=published)
            if folder
            else git_service.get_releases(str(self.repo), ref, published=published)
        )
        return [row["tag"] for row in rows]

    def two_boards(self) -> None:
        self.commit("start", "README.md")
        self.commit("psu-1", "psu/psu.kicad_pro", "psu/psu.kicad_pcb")
        self.commit("io-1", f"{self.IO}/io.kicad_pro", f"{self.IO}/io.kicad_pcb")

    def test_a_tag_of_the_whole_repository_is_listed_for_each_board(self) -> None:
        self.two_boards()
        self.commit("readme", "README.md")
        self.commit("nothing-changed")
        self.commit("shared", "lib/shared.kicad_sym")
        whole = ["shared", "nothing-changed", "readme"]
        # "start" is older than both boards.
        self.assertEqual(self.tags(self.PSU), [*whole, "psu-1"])
        self.assertEqual(self.tags(self.IO), [*whole, "io-1"])

    def test_a_tag_on_another_board_is_not_listed(self) -> None:
        self.two_boards()
        self.commit("io-2", f"{self.IO}/io.kicad_pcb", "README.md")
        self.commit("both", f"{self.IO}/io.kicad_pcb", "psu/psu.kicad_pcb")
        self.assertEqual(self.tags(self.PSU), ["both", "psu-1"])

    def test_a_board_deleted_since_still_owns_its_tags(self) -> None:
        self.two_boards()
        self.git("rm", "-rq", self.IO)
        self.commit(None)
        self.assertEqual(self.tags(self.PSU), ["psu-1"])

    def test_a_board_at_the_root_owns_its_design_files_only(self) -> None:
        self.two_boards()
        self.commit("main-1", "main.kicad_pro", "main.kicad_pcb")
        self.commit("readme", "README.md")
        self.assertEqual(self.tags(self.PSU), ["readme", "psu-1"])

    def test_a_board_without_a_project_file_owns_its_tags(self) -> None:
        self.two_boards()
        self.commit("layout-only", "adapter/adapter.kicad_pcb")
        self.assertEqual(self.tags(self.PSU), ["psu-1"])

    def test_a_published_tag_is_listed_for_its_board_and_not_for_the_others(self) -> None:
        self.two_boards()
        sha = self.commit("psu-v1", "README.md")
        on_io = self.commit("psu-v2", f"{self.IO}/io.kicad_pcb")
        own = {"psu-v1": sha, "psu-v2": on_io}
        self.assertEqual(self.tags(self.PSU, PublishedTags(own)), ["psu-v2", "psu-v1", "psu-1"])
        # The commit of psu-v2 did change this board, so it stays, as a Git tag.
        self.assertEqual(self.tags(self.IO, PublishedTags({}, frozenset(own))), ["psu-v2", "io-1"])

    def test_a_published_tag_is_listed_before_it_is_fetched(self) -> None:
        self.two_boards()
        sha = self.commit(None, "README.md")
        self.git("checkout", "-q", "-b", "other", "HEAD~1")
        other = self.commit(None, "psu/psu.kicad_pcb")
        self.git("checkout", "-q", "main")
        published = PublishedTags({"psu-v1": sha, "psu-other": other, "gone": "f" * 40})

        for folder in (self.PSU, None):
            with self.subTest(folder=folder):
                self.assertEqual(self.tags(folder, published)[:2], ["psu-other", "psu-v1"])
                # A branch lists the releases it contains.
                self.assertEqual(self.tags(folder, published, "main")[0], "psu-v1")
                self.assertNotIn("psu-other", self.tags(folder, published, "main"))
        row = git_service.get_releases_filtered(str(self.repo), self.PSU, published=published)[1]
        self.assertEqual((row["full_hash"], row["message"]), (sha, "change"))

        self.git("tag", "psu-v1", sha)
        self.assertEqual(self.tags(self.PSU, published).count("psu-v1"), 1)

    def test_a_published_tag_that_moved_is_listed_like_any_other(self) -> None:
        self.two_boards()
        old = self.commit(None, "README.md")
        self.commit("on-io", f"{self.IO}/io.kicad_pcb")
        self.commit("on-readme", "README.md")
        self.assertEqual(self.tags(self.PSU, PublishedTags({"on-io": old, "on-readme": old})), ["on-readme", "psu-1"])

    def test_the_answer_is_kept_for_these_published_tags_only(self) -> None:
        self.two_boards()
        sha = self.commit(None, "README.md")
        self.tags(self.PSU)
        self.tags(self.PSU, PublishedTags({"v1": sha}))
        self.tags(self.PSU, PublishedTags({}, frozenset({"v1"})))
        keys = [str(call.args[3]) for call in git_service.git_read_cache.put.call_args_list]
        self.assertEqual(len(set(keys)), 3)


if __name__ == "__main__":
    unittest.main()
