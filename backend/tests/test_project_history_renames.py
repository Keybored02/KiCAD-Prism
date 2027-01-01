"""A project's History goes on through renames and moves of its project file, and no further."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.services import git_service
from app.services.project_history_scope import ProjectHistory
from support.repo import commit_all, git, init_repo, write_files

PRO = '{\n  "board": {},\n  "meta": {"version": 1},\n  "sheets": []\n}\n'


class ProjectHistoryRenameTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo"
        self.minute = 0
        init_repo(self.repo, {"LICENSE": "x\n"})

    def commit(self, files: dict[str, str] | None = None, *, move: dict[str, str] | None = None) -> str:
        for old, new in (move or {}).items():
            (self.repo / new).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / old).rename(self.repo / new)
        write_files(self.repo, files or {})
        self.minute += 1
        return commit_all(self.repo, "change", date=f"2026-01-01T00:{self.minute:02}:00Z")

    def page(self, history: ProjectHistory, **options) -> dict:
        _etag, page = git_service.get_commits_page_with_head(str(self.repo), history=history, **options)
        return page

    def history(self, directory: str, anchor: str, nested: tuple[str, ...] = ()) -> list[tuple[str, str | None]]:
        """Oldest first: each commit, with the project's earlier name in it."""

        page = self.page(ProjectHistory(directory, anchor, nested))
        self.assertEqual(page["total"], len(page["commits"]))
        return [(c["full_hash"], c["earlier_project_file"]) for c in reversed(page["commits"])]

    def test_a_rename_does_not_end_the_history(self) -> None:
        first = self.commit({"old.kicad_pro": PRO, "old.kicad_sch": "a\n"})
        second = self.commit({"old.kicad_sch": "b\n"})
        renamed = self.commit(move={"old.kicad_pro": "new.kicad_pro", "old.kicad_sch": "new.kicad_sch"})
        last = self.commit({"new.kicad_sch": "c\n"})
        old = "old.kicad_pro"
        self.assertEqual(self.history("", "new.kicad_pro"),
                         [(first, old), (second, old), (renamed, None), (last, None)])

    def test_the_page_with_a_commit(self) -> None:
        self.commit({"old.kicad_pro": PRO})
        commits = [self.commit({"old.kicad_sch": f"{step}\n"}) for step in range(4)]
        self.commit({"LICENSE": "y\n"})
        plain = ProjectHistory("", "old.kicad_pro")
        page = self.page(plain, limit=2, containing=commits[1])
        self.assertEqual((page["offset"], [c["full_hash"] for c in page["commits"]]), (2, [commits[2], commits[1]]))
        self.assertEqual(self.page(plain, limit=2, containing="0" * 40)["offset"], 0)
        self.commit(move={"old.kicad_pro": "new.kicad_pro", "old.kicad_sch": "new.kicad_sch"})
        page = self.page(ProjectHistory("", "new.kicad_pro"), limit=2, containing=commits[0])
        self.assertIn(commits[0], [c["full_hash"] for c in page["commits"]])

    def test_the_folder_the_project_was_in(self) -> None:
        self.commit({"hw/a.kicad_pro": PRO})
        self.commit(move={"hw/a.kicad_pro": "hw/b.kicad_pro"})
        self.commit(move={"hw/b.kicad_pro": "b.kicad_pro"})
        page = self.page(ProjectHistory("", "b.kicad_pro"))
        self.assertEqual([c["project_folder"] for c in page["commits"]], ["", "hw", "hw"])

    def test_the_kicad_5_history_is_kept(self) -> None:
        first = self.commit({"top.pro": "update=1\n", "top.sch": "a\n"})
        second = self.commit({"top.sch": "b\n"})
        migrated = self.commit({"top.kicad_pro": PRO, "top.kicad_sch": "c\n"})
        self.assertEqual(self.history("", "top.kicad_pro"), [(first, "top.pro"), (second, "top.pro"), (migrated, None)])
        flags = {c["full_hash"]: c["kicad_changes"] for c in self.page(ProjectHistory("", "top.kicad_pro"))["commits"]}
        self.assertEqual(flags[first], {"sch": 1, "pcb": 0, "pro": 1, "other": 0})

    def test_a_move_to_another_folder_leaves_out_the_projects_that_were_beside_it(self) -> None:
        self.commit({"docs/readme.md": "x\n"})
        first = self.commit({"hw/a.kicad_pro": PRO, "hw/a.kicad_sch": "a\n"})
        self.commit({"hw/b.kicad_pro": PRO + " ", "hw/b.kicad_sch": "b\n"})
        self.commit({"hw/sub/c.kicad_pro": PRO + "  ", "hw/sub/c.kicad_sch": "c\n", "hw/sub/secret.md": "x\n"})
        shared = self.commit({"hw/lib/part.kicad_sym": "x\n"})
        moved = self.commit(move={"hw/a.kicad_pro": "boards/a/a.kicad_pro", "hw/a.kicad_sch": "boards/a/a.kicad_sch"})
        old = "hw/a.kicad_pro"
        self.assertEqual(self.history("boards/a", "a.kicad_pro"), [(first, old), (shared, old), (moved, None)])

    def test_a_deleted_project_is_not_the_past_of_a_new_one(self) -> None:
        self.commit({"old/old.kicad_pro": "1\n2\n3\n", "old/old.kicad_sch": "a\n"})
        git(self.repo, "rm", "-rq", "old")
        added = self.commit({"new/new.kicad_pro": PRO})
        self.assertEqual(self.history("new", "new.kicad_pro"), [(added, None)])

    def test_a_rename_on_a_branch_keeps_the_edits_made_on_the_other(self) -> None:
        first = self.commit({"a.kicad_pro": PRO, "a.kicad_sch": "a\n"})
        git(self.repo, "switch", "-qc", "feature")
        renamed = self.commit(move={"a.kicad_pro": "b.kicad_pro"})
        git(self.repo, "switch", "-q", "main")
        edited = self.commit({"a.kicad_sch": "b\n"})
        git(self.repo, "merge", "-q", "--no-ff", "-m", "merge", "feature", date="2026-01-01T00:30:00Z")
        found = dict(self.history("", "b.kicad_pro"))
        self.assertEqual({sha: found[sha] for sha in (first, renamed, edited)},
                         {first: "a.kicad_pro", renamed: None, edited: "a.kicad_pro"})

    def test_the_pages_join_up(self) -> None:
        for index in range(5):
            self.commit({"old.kicad_pro": PRO, "old.kicad_sch": f"{index}\n"})
        self.commit(move={"old.kicad_pro": "new.kicad_pro"})
        self.commit({"old.kicad_sch": "after\n"})
        history = ProjectHistory("", "new.kicad_pro")
        whole = [c["full_hash"] for c in self.page(history)["commits"]]
        self.assertEqual(len(whole), 7)
        paged: list[str] = []
        for offset in range(0, 8, 3):
            page = self.page(history, limit=3, offset=offset, include_total=False)
            self.assertIsNone(page["total"])
            self.assertEqual(page["has_more"], offset + 3 < 7)
            paged += [c["full_hash"] for c in page["commits"]]
        self.assertEqual(paged, whole)

    def test_the_history_since_the_rename_is_shown_when_the_rest_cannot_be_read(self) -> None:
        self.commit({"old.kicad_pro": PRO})
        renamed = self.commit(move={"old.kicad_pro": "new.kicad_pro"})
        error = git_service.RevisionKeyError("git-failed", "no such object")
        with (
            patch.object(git_service, "with_earlier_names", side_effect=error),
            self.assertLogs(git_service.logger, "ERROR"),
        ):
            self.assertEqual(self.history("", "new.kicad_pro"), [(renamed, None)])


if __name__ == "__main__":
    unittest.main()
