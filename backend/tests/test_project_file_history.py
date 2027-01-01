"""The file history API: which commits, names and contents a caller gets."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import project_file_history, projects
from app.core.errors import install_error_handlers
from app.core.security import AuthenticatedUser, require_viewer
from app.services.workspace_service import workspace
from support.repo import commit_all, git, init_repo, write_files

PRO = '{\n  "board": {},\n  "meta": {"version": 1},\n  "sheets": []\n}\n'
MOVED = "hw/a/a.kicad_pro"


class FileHistoryApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo"
        self.minute = 0
        init_repo(self.repo, {"LICENSE": "x\n"})
        self.rows: dict[str, dict] = {}
        self.hidden: set[str] = set()
        for name, found in (
            ("get_project_for_role", lambda key, _role: None if key in self.hidden else self.rows.get(key)),
            ("get_project_by_id", self.rows.get),
            ("get_projects_by_repo", lambda _repo: list(self.rows.values())),
            ("get_all_projects", lambda _role: [row for key, row in self.rows.items() if key not in self.hidden]),
        ):
            self.enterContext(patch.object(workspace, name, side_effect=found))
        app = FastAPI()
        install_error_handlers(app)
        for module in (projects, project_file_history):
            app.include_router(module.router, prefix="/api/projects")
        viewer = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")
        app.dependency_overrides[require_viewer] = lambda: viewer
        self.client = TestClient(app)

    def commit(self, files: dict[str, str] | None = None, *, move: dict[str, str] | None = None) -> str:
        for old, new in (move or {}).items():
            (self.repo / new).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / old).rename(self.repo / new)
        write_files(self.repo, files or {})
        self.minute += 1
        return commit_all(self.repo, "change", date=f"2026-01-01T00:{self.minute:02}:00Z")

    def register(self, project_id: str, directory: str, project_file: str) -> None:
        self.rows[project_id] = {
            "id": project_id, "repo_id": "r1", "name": project_id, "description": "", "last_modified": "",
            "path": str(self.repo / directory), "parent_repo_path": str(self.repo), "relative_path": directory,
            "project_file": project_file, "project_file_rel": project_file,
        }

    def get(self, route: str, project: str = "a", *, status: int = 200, **params):
        response = self.client.get(f"/api/projects/{project}/{route}", params=params)
        self.assertEqual(response.status_code, status, response.text)
        return response

    def names(self, path: str, **params) -> list[tuple[str, str]]:
        """Oldest first."""

        page = self.get("file-history", path=path, **params).json()
        return [(commit["full_hash"], commit["path"]) for commit in reversed(page["commits"])]

    def test_the_file_is_read_at_each_commit_under_the_name_it_had(self) -> None:
        self.register("a", "", "a.kicad_pro")
        first = self.commit({"a.kicad_pro": PRO, "docs/old.md": "one\ntwo\nthree\n"})
        self.commit({"other.md": "x\n"})
        second = self.commit(move={"docs/old.md": "manual/new.md"})
        self.assertEqual(self.names("manual/new.md"), [(first, "docs/old.md"), (second, "manual/new.md")])

        page = self.get("file-history", path="manual/new.md").json()
        self.assertEqual(
            page["links"], [{"commit": second, "old": "docs/old.md", "new": "manual/new.md", "reason": "renamed"}]
        )
        self.assertFalse(page["in_other_project"])
        content = self.get("file-history/content", path="manual/new.md", commit=first)
        self.assertEqual(content.text.split(), ["one", "two", "three"])
        self.assertIn("old.md", content.headers["content-disposition"])

    def test_a_commit_that_did_not_change_the_file_has_the_version_of_then(self) -> None:
        self.register("a", "", "a.kicad_pro")
        before = self.commit({"a.kicad_pro": PRO})
        self.commit({"docs/old.md": "one\ntwo\nthree\n"})
        release = self.commit({"b.md": "b\n"})
        self.commit({"docs/old.md": "one\ntwo\nthree\nfour\n"})
        self.commit(move={"docs/old.md": "new.md"})
        content = self.get("file-history/content", path="new.md", commit=release)
        self.assertEqual(content.text.split(), ["one", "two", "three"])
        self.assertIn("old.md", content.headers["content-disposition"])
        self.get("file-history/content", path="new.md", commit=before, status=404)
        self.get("file-history/content", path="new.md", commit="f" * 40, status=404)

    def test_a_deleted_file_has_a_history_and_no_content_at_its_deletion(self) -> None:
        self.register("a", "", "a.kicad_pro")
        first = self.commit({"a.kicad_pro": PRO, "a.md": "a\n"})
        (self.repo / "a.md").unlink()
        last = self.commit()
        commits = self.get("file-history", path="a.md").json()["commits"]
        self.assertEqual([(c["full_hash"], c["removed"]) for c in commits], [(last, True), (first, False)])
        self.get("file-history/content", path="a.md", commit=last, status=404)
        later = self.commit({"b.md": "b\n"})
        self.get("file-history/content", path="a.md", commit=later, status=404)

    def test_what_is_not_a_file_the_caller_sees_is_not_found(self) -> None:
        self.register("a", "hw/a", "a.kicad_pro")
        self.register("b", "hw/ab", "b.kicad_pro")
        self.hidden = {"b"}
        self.commit({MOVED: PRO, "hw/a/docs/x.md": "x\n", "hw/ab/b.kicad_pro": PRO, "hw/ab/x.md": "y\n"})
        for path in ("hw/ab/x.md", "hw/a/../ab/x.md", "../x", "C:/x", "hw/a/none.md", "none.md", "hw/a/docs", "hw/a", "hw", "hw/a/\0"):
            with self.subTest(path):
                self.get("file-history", path=path, status=404)
        self.get("file-history", path="hw/a/docs/x.md", ref="none", status=404)
        self.get("file-history", project="none", path="hw/a/docs/x.md", status=404)

    def test_a_commit_tells_the_schematics_that_are_not_part_of_the_design(self) -> None:
        self.register("a", "hw", "a.kicad_pro")
        sheet = '(kicad_sch (property "Sheetfile" "{}"))'
        first = self.commit({
            "hw/a.kicad_pro": PRO, "hw/a.kicad_sch": sheet.format("sheets/Power.kicad_sch"),
            "hw/sheets/power.kicad_sch": sheet.format("../adc.kicad_sch"), "hw/adc.kicad_sch": "(kicad_sch)",
            "hw/sim/filter.kicad_sch": sheet.format("stage.kicad_sch"), "hw/sim/stage.kicad_sch": "(kicad_sch)",
            "hw/readme.md": "x\n",
        })
        self.assertEqual(self.outside(first), ["hw/sim/filter.kicad_sch", "hw/sim/stage.kicad_sch"])

        reused = self.commit({"hw/adc.kicad_sch": sheet.format("sim/stage.kicad_sch"), "hw/sim/stage.kicad_sch": "(kicad_sch )"})
        self.assertEqual(self.outside(reused), [])
        (self.repo / "hw/sim/filter.kicad_sch").unlink()
        self.assertEqual(self.outside(self.commit()), [])

    def outside(self, commit: str) -> list[str]:
        return [file["path"] for file in self.get(f"commits/{commit}/summary").json()["files"] if file["outside_design"]]

    def test_a_project_without_a_root_schematic_has_none_outside_it(self) -> None:
        self.register("a", "", "a.kicad_pro")
        self.assertEqual(self.outside(self.commit({"a.kicad_pro": PRO, "sim.kicad_sch": "(kicad_sch)"})), [])

    def test_pages(self) -> None:
        self.register("a", "", "a.kicad_pro")
        shas = [self.commit({"a.kicad_pro": PRO, "a.md": f"{index}\n"}) for index in range(5)]
        page = self.get("file-history", path="a.md", limit=2, offset=2).json()
        self.assertEqual([c["full_hash"] for c in page["commits"]], [shas[2], shas[1]])
        self.assertEqual((page["total"], page["has_more"]), (5, True))
        self.assertEqual(len(self.names("a.md", ref=shas[1])), 2)

    def test_the_time_in_another_project_needs_access_to_it(self) -> None:
        self.register("a", "hw/a", "a.kicad_pro")
        self.register("b", "hw/b", "b.kicad_pro")
        body = "one\ntwo\nthree\n"
        first = self.commit({MOVED: PRO, "hw/b/b.kicad_pro": PRO + " ", "hw/b/plan.md": body})
        moved = self.commit(move={"hw/b/plan.md": "hw/a/plan.md"})
        everything = [(first, "hw/b/plan.md"), (moved, "hw/a/plan.md")]
        self.assertEqual(self.names("hw/a/plan.md"), everything)

        self.hidden.add("b")
        page = self.get("file-history", path="hw/a/plan.md")
        self.assertEqual([c["full_hash"] for c in page.json()["commits"]], [moved])
        self.assertTrue(page.json()["in_other_project"])
        self.assertNotIn("hw/b", page.text)
        self.get("file-history/content", path="hw/a/plan.md", commit=first, status=404)

        # Not in Prism: nobody was given access to it.
        self.hidden.clear()
        del self.rows["b"]
        self.assertEqual(self.names("hw/a/plan.md"), everything[1:])

    def test_a_hidden_project_inside_this_one_keeps_its_files(self) -> None:
        self.register("a", "", "a.kicad_pro")
        self.register("b", "sub", "b.kicad_pro")
        self.commit({"a.kicad_pro": PRO, "sub/b.kicad_pro": PRO + " ", "sub/x.md": "x\n"})
        self.assertEqual(len(self.names("sub/x.md")), 1)
        self.hidden.add("b")
        self.get("file-history", path="sub/x.md", status=404)

    def test_a_project_that_moved_keeps_its_own_past_and_not_its_neighbours(self) -> None:
        self.register("a", "hw/a", "a.kicad_pro")
        first = self.commit({
            "old/a.kicad_pro": PRO, "old/a.kicad_sch": "a\nb\nc\n", "old/notes.md": "x\ny\nz\n", "old/n.pdf": "1\n2\n",
            "old/b.kicad_pro": PRO + " ", "old/b.kicad_sch": "d\ne\nf\n", "old/c/c.kicad_pro": PRO + "  ",
            "old/c/c.md": "g\nh\n",
        })
        moved = self.commit(move={
            "old/a.kicad_pro": MOVED, "old/a.kicad_sch": "hw/a/a.kicad_sch", "old/notes.md": "hw/a/notes.md",
            "old/b.kicad_sch": "hw/a/b.kicad_sch",
        })
        for name in ("a.kicad_sch", "notes.md"):
            self.assertEqual(self.names(f"hw/a/{name}"), [(first, f"old/{name}"), (moved, f"hw/a/{name}")])
        self.assertEqual(self.names("hw/a/b.kicad_sch"), [(moved, "hw/a/b.kicad_sch")])

        # The same files in the project's own history.
        self.assertEqual(self.get(f"commits/{first}/summary").json()["files"], [])
        listed = self.get(f"commits/{first}/summary", ref="main").json()["files"]
        self.assertEqual(
            [file["path"] for file in listed], ["old/a.kicad_pro", "old/a.kicad_sch", "old/n.pdf", "old/notes.md"]
        )
        self.assertEqual(self.get(f"commits/{first}/file", path="old/n.pdf", ref="main").content.split(), [b"1", b"2"])
        self.get(f"commits/{first}/file", path="old/n.pdf", status=404)
        for path in ("old/b.kicad_sch", "old/c/c.md", "LICENSE"):
            self.get(f"commits/{first}/file", path=path, ref="main", status=404)
        self.assertEqual(
            self.get(f"commits/{moved}/summary", ref="main").json(), self.get(f"commits/{moved}/summary").json()
        )

    def test_each_commit_says_whether_the_project_can_be_opened(self) -> None:
        self.register("a", "", "a.kicad_pro")
        before = self.commit({"plan.md": "1\n"})
        old = self.commit({"old.kicad_pro": PRO, "plan.md": "2\n"})
        today = self.commit({"plan.md": "3\n"}, move={"old.kicad_pro": "a.kicad_pro"})
        commits = self.get("file-history", path="plan.md").json()["commits"]
        self.assertEqual(
            [(c["full_hash"], c["project_present"], c["earlier_project_file"]) for c in commits],
            [(today, True, None), (old, False, "old.kicad_pro"), (before, False, None)],
        )

    def test_documents_say_which_commit_changed_them_last(self) -> None:
        self.register("a", "hw/a", "a.kicad_pro")
        first = self.commit({MOVED: PRO, "hw/a/docs/x.md": "1\n", "hw/a/docs/sub/y è.md": "1\n"})
        second = self.commit({"hw/a/docs/x.md": "2\n"})
        self.commit({"hw/a/docs/gone.md": "1\n"})
        (self.repo / "hw/a/docs/gone.md").unlink()
        self.commit()
        (self.repo / "hw/a/docs/local.md").write_text("not in Git")

        def changed(**params) -> dict:
            return {
                item["path"]: (item["last_change"]["path"], item["last_change"]["full_hash"])
                for item in self.get("docs", **params).json() if item["last_change"]
            }

        x, y = "hw/a/docs/x.md", "hw/a/docs/sub/y è.md"
        self.assertEqual(changed(), {"x.md": (x, second), "sub/y è.md": (y, first)})
        self.assertEqual(changed(commit=first), {"x.md": (x, first), "sub/y è.md": (y, first)})
        self.assertEqual({item["path"] for item in self.get("docs").json()}, {"x.md", "sub", "sub/y è.md", "local.md"})

    def test_a_documentation_folder_elsewhere_in_the_repository_has_a_history(self) -> None:
        self.register("a", "hw/a", "a.kicad_pro")
        self.register("b", "", "b.kicad_pro")
        self.hidden.add("b")
        sha = self.commit({
            MOVED: PRO, "b.kicad_pro": PRO + " ", "manual/x.md": "1\n", "private.md": "1\n",
            "hw/a/.prism.json": '{"paths": {"documentation": "../../manual"}}',
        })
        self.assertEqual([item["last_change"]["path"] for item in self.get("docs").json()], ["manual/x.md"])
        self.assertEqual(self.names("manual/x.md"), [(sha, "manual/x.md")])
        self.get("file-history", path="private.md", status=404)

    def test_a_merge_that_brings_the_file_is_not_listed(self) -> None:
        self.register("a", "", "a.kicad_pro")
        self.commit({"a.kicad_pro": PRO})
        git(self.repo, "switch", "-qc", "feature")
        added = self.commit({"a.md": "a\n"})
        git(self.repo, "switch", "-q", "main")
        self.commit({"b.md": "b\n"})
        git(self.repo, "merge", "-q", "--no-ff", "-m", "merge", "feature", date="2026-01-01T00:30:00Z")
        self.assertEqual(self.names("a.md"), [(added, "a.md")])


if __name__ == "__main__":
    unittest.main()
