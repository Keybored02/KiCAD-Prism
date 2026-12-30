"""A commit from before a rename or a move opens with the name the project had then."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.services.design_bundle import jobs
from support.repo import commit_all, git, init_repo, write_files

PRO = '{\n  "board": {},\n  "meta": {"version": 1},\n  "sheets": []\n}\n'


class EarlierNameTests(unittest.TestCase):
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

    def key(self, commit: str | None, directory: str, anchor: str, **settings: str):
        row = {
            "id": "p", "path": str(self.repo / directory), "parent_repo_path": str(self.repo),
            "relative_path": directory or ".", "project_file_rel": anchor, "path_settings": settings,
        }
        return jobs.project_key(row, commit)

    def design(self, name: str) -> dict[str, str]:
        return {f"{name}.kicad_pro": PRO, f"{name}.kicad_sch": "(kicad_sch)", f"{name}.kicad_pcb": "(kicad_pcb)"}

    def move(self, old: str, new: str) -> str:
        return self.commit(move={old + suffix: new + suffix for suffix in (".kicad_pro", ".kicad_sch", ".kicad_pcb")})

    def test_a_renamed_and_moved_project_is_read_where_it_was(self) -> None:
        first = self.commit(self.design("hw/old"))
        renamed = self.move("hw/old", "hw/new")
        moved = self.move("hw/new", "boards/new")
        for commit, name in ((first, "hw/old"), (renamed, "hw/new"), (moved, "boards/new"), (None, "boards/new")):
            key = self.key(commit, "boards", "new.kicad_pro")
            self.assertFalse(key.absent)
            self.assertEqual(
                [key.config[field] for field in ("project_file", "root_schematic", "board")],
                [name + suffix for suffix in (".kicad_pro", ".kicad_sch", ".kicad_pcb")],
            )

    def test_the_settings_of_the_time_are_used(self) -> None:
        first = self.commit({**self.design("hw/old"), "hw/.prism.json": '{"designOutputs": "fab"}'})
        self.move("hw/old", "boards/new")
        # Stored for today's names: only a file name goes when the name changed.
        key = self.key(first, "boards", "new.kicad_pro", schematic="new.kicad_sch", manufacturingOutputs="gerbers")
        self.assertEqual(key.config["root_schematic"], "hw/old.kicad_sch")
        self.assertEqual(key.config["excluded_dirs"], ["hw/fab", "hw/gerbers"])

    def test_a_commit_on_another_branch(self) -> None:
        self.commit(self.design("a"))
        git(self.repo, "checkout", "-qb", "side")
        early = self.commit({"a.kicad_sch": "(kicad_sch 1)"})
        self.move("a", "b")
        git(self.repo, "checkout", "-q", "main")
        self.assertEqual(self.key(early, "", "b.kicad_pro").config["project_file"], "a.kicad_pro")

    def test_the_project_stays_absent_where_it_had_no_name(self) -> None:
        before = self.commit({"readme.md": "x\n"})
        kicad5 = self.commit({"top.pro": "update=1\n", "top.sch": "a\n"})
        self.commit(self.design("top"))
        for commit in (before, kicad5):
            key = self.key(commit, "", "top.kicad_pro")
            self.assertTrue(key.absent)
            self.assertEqual(key.absent_project_file, "top.kicad_pro")

    def test_another_project_that_was_deleted_is_not_opened(self) -> None:
        old = self.commit({"old/old.kicad_pro": "1\n2\n3\n", "old/old.kicad_sch": "a\n"})
        git(self.repo, "rm", "-rq", "old")
        self.commit(self.design("new/new"))
        self.assertTrue(self.key(old, "new", "new.kicad_pro").absent)


if __name__ == "__main__":
    unittest.main()
