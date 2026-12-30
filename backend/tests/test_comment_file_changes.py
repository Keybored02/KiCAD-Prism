"""How often a comment's sheet or board changed since the comment was written."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import project_file_history
from app.core.errors import install_error_handlers
from app.core.security import AuthenticatedUser, require_viewer
from app.services.workspace_service import workspace
from support.repo import commit_all, git, init_repo, write_files

PRO = '{\n  "board": {},\n  "meta": {"version": 1},\n  "sheets": []\n}\n'
SHEET = "".join(f"(line {number})\n" for number in range(12))


class CommentFileChangesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo"
        self.minute = 0
        init_repo(self.repo, {"LICENSE": "x\n"})
        self.comments: list[dict] = []
        self.enterContext(patch.object(
            project_file_history.comments_store, "get_comments_file", lambda *_: {"comments": self.comments}
        ))
        self.row: dict = {}
        for name, found in (
            ("get_project_for_role", lambda *_: self.row),
            ("get_project_by_id", lambda _id: self.row),
            ("get_projects_by_repo", lambda _repo: [self.row]),
            ("get_all_projects", lambda _role: [self.row]),
        ):
            self.enterContext(patch.object(workspace, name, side_effect=found))
        app = FastAPI()
        install_error_handlers(app)
        app.include_router(project_file_history.router, prefix="/api/projects")
        app.dependency_overrides[require_viewer] = lambda: AuthenticatedUser(email="v@example.com", name="V", role="viewer")
        self.client = TestClient(app)

    def project(self, directory: str, name: str) -> None:
        self.row = {
            "id": "a", "repo_id": "r1", "name": "a", "description": "", "last_modified": "",
            "path": str(self.repo / directory), "parent_repo_path": str(self.repo), "relative_path": directory,
            "project_file": name, "project_file_rel": name,
        }

    def commit(self, files: dict[str, str] | None = None, *, move: dict[str, str] | None = None) -> str:
        for old, new in (move or {}).items():
            (self.repo / new).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / old).rename(self.repo / new)
        write_files(self.repo, files or {})
        self.minute += 1
        return commit_all(self.repo, "change", date=f"2026-01-01T00:{self.minute:02}:00Z")

    def comment(self, name: str, commit: str | None, page: str | None) -> None:
        self.comments.append({
            "id": name, "context": "PCB" if page is None else "SCH", "location": {"page": page}, "anchor": {"commit": commit},
        })

    def changes(self, ref: str | None = None) -> dict[str, tuple[str, int]]:
        answer = self.client.get("/api/projects/a/file-history/design", params={"ref": ref} if ref else {})
        self.assertEqual(answer.status_code, 200, answer.text)
        self.project_file = answer.json()["project_file"]
        return {each["comment_id"]: (each["path"], each["changes"]) for each in answer.json()["comments"]}

    def design(self, **changed: str) -> dict[str, str]:
        files = {"a.kicad_pro": PRO, "a.kicad_sch": SHEET, "a.kicad_pcb": "(board)\n" + SHEET, "sheets/power.kicad_sch": "(p)\n" + SHEET}
        return {f"hw/{name}": text for name, text in (files | changed).items()}

    def test_counts_the_commits_after_the_comment_on_its_own_file(self) -> None:
        self.project("hw", "a.kicad_pro")
        first = self.commit(self.design())
        self.comment("power", first, "sheets/power.kicad_sch:/1/2")
        self.comment("root", first, "root.kicad_sch")
        self.comment("board", first, None)
        self.assertEqual(self.changes(), {})
        second = self.commit({"hw/sheets/power.kicad_sch": "(p)\n(1)\n" + SHEET})
        self.comment("later", second, "sheets/power.kicad_sch:/1/2")
        self.commit({"hw/sheets/power.kicad_sch": "(p)\n(2)\n" + SHEET, "hw/a.kicad_pcb": "(board 2)\n" + SHEET})
        power = "hw/sheets/power.kicad_sch"
        self.assertEqual(self.changes(), {"power": (power, 2), "later": (power, 1), "board": ("hw/a.kicad_pcb", 1)})
        self.assertEqual(self.project_file, "hw/a.kicad_pro")
        # At an older revision, what came after it is not counted, nor is a comment from after it.
        self.assertEqual(self.changes(second), {"power": (power, 1)})

    def test_follows_a_renamed_sheet_and_a_moved_project(self) -> None:
        self.project("boards/b", "b.kicad_pro")
        first = self.commit(self.design())
        self.comment("power", first, "sheets/power.kicad_sch:/1/2")
        self.comment("root", first, "root.kicad_sch:/1")
        self.comment("board", first, None)
        self.commit(move={"hw/sheets/power.kicad_sch": "hw/sheets/supply.kicad_sch"})
        self.project("hw", "a.kicad_pro")
        self.assertEqual(self.changes(), {"power": ("hw/sheets/supply.kicad_sch", 1)})
        self.project("boards/b", "b.kicad_pro")
        self.commit(move={
            "hw/a.kicad_pro": "boards/b/b.kicad_pro", "hw/a.kicad_sch": "boards/b/b.kicad_sch",
            "hw/a.kicad_pcb": "boards/b/b.kicad_pcb", "hw/sheets/supply.kicad_sch": "boards/b/sheets/supply.kicad_sch",
        })
        self.assertEqual(self.changes(), {
            "power": ("boards/b/sheets/supply.kicad_sch", 2),
            "root": ("boards/b/b.kicad_sch", 1),
            "board": ("boards/b/b.kicad_pcb", 1),
        })
        self.changes(first)
        self.assertEqual(self.project_file, "hw/a.kicad_pro")

    def test_leaves_out_what_it_cannot_tell(self) -> None:
        self.project("hw", "a.kicad_pro")
        first = self.commit(self.design())
        git(self.repo, "checkout", "-q", "-b", "side")
        aside = self.commit(self.design(**{"a.kicad_sch": "(side)\n"}))
        git(self.repo, "checkout", "-q", "-")
        self.comment("no revision", None, "root.kicad_sch")
        self.comment("another branch", aside, "root.kicad_sch")
        self.comment("page number", first, "2")
        self.comment("never there", first, "sheets/other.kicad_sch")
        self.comment("outside", first, "../../x.kicad_sch")
        self.commit({"hw/a.kicad_sch": "(new)\n", "hw/sheets/other.kicad_sch": "(other)\n"})
        self.assertEqual(self.changes(), {})

    def test_a_deleted_sheet_changed(self) -> None:
        self.project("hw", "a.kicad_pro")
        self.comment("power", self.commit(self.design()), "sheets/power.kicad_sch")
        (self.repo / "hw/sheets/power.kicad_sch").unlink()
        self.commit()
        self.assertEqual(self.changes(), {"power": ("hw/sheets/power.kicad_sch", 1)})


if __name__ == "__main__":
    unittest.main()
