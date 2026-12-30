"""The commit an output file comes from, and whether the design changed since."""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import projects as projects_api
from app.core.errors import install_error_handlers
from app.core.security import AuthenticatedUser, require_viewer
from app.services import output_provenance
from app.services.output_provenance import Scope, read_provenance

VIEWER = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")
OUT = "Design-Outputs"


class Repository(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.repo = Path(folder.name).resolve() / "repo"
        self.repo.mkdir()
        self.clock = 1_700_000_000
        self.names: dict[str | None, str | None] = {None: None}
        self.git("init", "-q", "-b", "main")

    def git(self, *args: str) -> str:
        env = {**os.environ, "GIT_AUTHOR_DATE": f"{self.clock} +0000", "GIT_COMMITTER_DATE": f"{self.clock} +0000"}
        command = ["git", "-C", str(self.repo), "-c", "user.name=T", "-c", "user.email=t@example.com",
                   "-c", "core.autocrlf=false", *args]
        return subprocess.run(command, check=True, capture_output=True, text=True, encoding="utf-8", env=env).stdout.strip()

    def commit(self, name: str, files: dict[str, str] | None = None) -> None:
        """A commit known as ``name`` in the assertions."""
        self.clock += 60
        for path, content in (files or {}).items():
            target = self.repo / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8", newline="")
        self.git("add", "-A")
        self.git("commit", "-q", "--allow-empty", "-m", name)
        self.names[self.git("rev-parse", "HEAD")] = name

    def merge(self, name: str, branch: str, **files: str) -> None:
        self.clock += 60
        # A conflict is expected: the caller gives the content.
        subprocess.run(["git", "-C", str(self.repo), "-c", "user.name=T", "-c", "user.email=t@example.com",
                        "merge", "-q", "--no-commit", "--no-ff", branch], capture_output=True)
        self.commit(name, files)

    def origins(self, project: str = "", ref: str = "HEAD", **scope) -> dict[str, tuple[str | None, str | None]]:
        """Each output file with the names of its commit and of the design change it lacks."""
        folder = f"{project}/{OUT}" if project else OUT
        found = read_provenance(
            self.repo, self.git("rev-parse", ref),
            Scope(**{"outputs": folder, "project": project, "anchor": "a.kicad_pro", "not_design": (folder,), **scope}),
        )
        named = {file[key] for file in found["files"] for key in ("commit", "outdated_by")} - {None}
        self.assertEqual({commit["hash"] for commit in found["commits"]}, named)
        return {file["path"]: (self.names[file["commit"]], self.names[file["outdated_by"]]) for file in found["files"]}


class OutputProvenanceTests(Repository):
    def design(self, name: str, content: str, folder: str = "") -> None:
        self.commit(name, {f"{folder}a.kicad_pro": "{}", f"{folder}a.kicad_sch": "sch", f"{folder}a.kicad_pcb": content})

    def test_an_output_is_outdated_once_the_design_changes(self) -> None:
        self.design("design 1", "1")
        self.commit("outputs 1", {f"{OUT}/a.pdf": "1", f"{OUT}/sub/bom.csv": "1", f"{OUT}/.hidden": "1"})
        self.assertEqual(self.origins(), {"a.pdf": ("outputs 1", None), "sub/bom.csv": ("outputs 1", None)})

        self.commit("readme", {"README.md": "x", "a.kicad_prl": "x", "a.kicad_pro": "{ }"})
        self.assertEqual(self.origins()["a.pdf"], ("outputs 1", None))

        self.design("design 2", "2")
        self.commit("pdf only", {f"{OUT}/a.pdf": "2"})
        self.assertEqual(self.origins(), {"a.pdf": ("pdf only", None), "sub/bom.csv": ("outputs 1", "design 2")})
        # A revision knows nothing of what came later.
        self.assertEqual(self.origins(ref="HEAD~2"), {"a.pdf": ("outputs 1", None), "sub/bom.csv": ("outputs 1", None)})

    def test_design_and_outputs_in_one_commit_belong_together(self) -> None:
        self.commit("both", {"a.kicad_pro": "{}", "a.kicad_pcb": "1", f"{OUT}/a.pdf": "1"})
        self.assertEqual(self.origins(), {"a.pdf": ("both", None)})

    def test_a_design_put_back_as_it_was_is_a_change(self) -> None:
        self.design("design 1", "1")
        self.design("design 2", "2")
        self.commit("outputs", {f"{OUT}/a.pdf": "2"})
        self.design("back to 1", "1")
        self.assertEqual(self.origins(), {"a.pdf": ("outputs", "back to 1")})

    def test_moving_the_project_changes_nothing(self) -> None:
        self.design("design 1", "1", "old/")
        self.commit("outputs", {f"old/{OUT}/a.pdf": "1", f"old/{OUT}/b.pdf": "2"})
        self.design("design 2", "2", "old/")
        self.commit("fresh", {f"old/{OUT}/b.pdf": "3"})
        (self.repo / "new").mkdir()
        self.git("mv", "old", "new/board")
        self.commit("move")
        self.assertEqual(self.origins("new/board"), {"a.pdf": ("outputs", "design 2"), "b.pdf": ("fresh", None)})

    def test_two_files_that_swap_names_keep_their_commits(self) -> None:
        self.commit("one", {f"{OUT}/1.pdf": "one"})
        self.commit("two", {f"{OUT}/2.pdf": "two"})
        self.git("mv", f"{OUT}/1.pdf", f"{OUT}/t")
        self.git("mv", f"{OUT}/2.pdf", f"{OUT}/3.pdf")
        self.git("mv", f"{OUT}/t", f"{OUT}/2.pdf")
        self.commit("rename")
        self.assertEqual(self.origins(), {"2.pdf": ("one", None), "3.pdf": ("two", None)})

    def test_a_file_is_not_followed_into_another_project(self) -> None:
        self.commit("private", {"secret/b.kicad_pro": "{}", "secret/a.pdf": "x"})
        self.design("design", "1", "a/")
        (self.repo / "a" / OUT).mkdir()
        self.git("mv", "secret/a.pdf", f"a/{OUT}/a.pdf")
        self.commit("taken")
        self.assertEqual(self.origins("a"), {"a.pdf": ("private", "design")})
        self.assertEqual(self.origins("a", others=("secret",)), {"a.pdf": ("taken", None)})

    def test_merges(self) -> None:
        self.design("design 1", "1")
        self.commit("outputs 1", {f"{OUT}/a.pdf": "1", f"{OUT}/b.pdf": "1"})
        self.git("checkout", "-qb", "side")
        self.commit("side sheet", {"a.kicad_sch": "side"})
        self.commit("side outputs", {f"{OUT}/a.pdf": "side", f"{OUT}/c.pdf": "side"})
        self.git("checkout", "-q", "main")
        self.commit("main layout", {"a.kicad_pcb": "main"})
        self.commit("main outputs", {f"{OUT}/a.pdf": "main"})
        self.merge("merge", "side", **{f"{OUT}/a.pdf": "main"})
        self.assertEqual(self.origins(), {
            # Each was made without the change of the other branch.
            "a.pdf": ("main outputs", "side sheet"),
            "c.pdf": ("side outputs", "main layout"),
            # Both changed since: the newest is named.
            "b.pdf": ("outputs 1", "main layout"),
        })
        self.commit("after", {f"{OUT}/c.pdf": "after"})
        self.assertEqual(self.origins()["c.pdf"], ("after", None))

    def test_content_that_only_the_merge_has(self) -> None:
        self.design("design 1", "1")
        self.commit("outputs", {f"{OUT}/a.pdf": "1"})
        self.git("checkout", "-qb", "side")
        self.design("side", "side")
        self.git("checkout", "-q", "main")
        self.design("main", "main")
        self.merge("merge", "side", **{"a.kicad_pcb": "both", f"{OUT}/new.pdf": "1 2"})
        self.assertEqual(self.origins(), {"a.pdf": ("outputs", "merge"), "new.pdf": ("merge", None)})

    def test_only_the_project_s_own_design_counts(self) -> None:
        self.design("design", "1")
        self.commit("outputs", {f"{OUT}/a.pdf": "1"})
        self.commit("not this design", {
            "sim/filter.kicad_pro": "{}", "sim/deep/filter.kicad_sch": "1",
            "b.kicad_pro": "{}", "b.kicad_pcb": "1",
            f"{OUT}/copy/a.kicad_pcb": "1", "Fab/a.kicad_pcb": "1",
        })
        self.assertEqual(self.origins(not_design=(OUT, "Fab"))["a.pdf"], ("outputs", None))
        self.commit("a sheet", {"sheets/power.kicad_sch": "1"})
        self.assertEqual(self.origins(not_design=(OUT, "Fab"))["a.pdf"], ("outputs", "a sheet"))

    def test_the_output_folder_can_be_the_project_folder(self) -> None:
        self.commit("pdf", {"a.kicad_pro": "{}", "a.pdf": "1"})
        self.commit("design", {"a.kicad_pcb": "1"})
        self.assertEqual(self.origins(outputs="", not_design=("",))["a.pdf"], ("pdf", "design"))

    def test_names_that_git_or_a_pattern_could_misread(self) -> None:
        names = ("@at.pdf", ":colon.pdf", "a b[1].pdf", "caffè.pdf") if os.name != "nt" else ("@at.pdf", "a b[1].pdf", "caffè.pdf")
        self.commit("first", {f"{OUT}/{name}": name for name in names})
        self.assertEqual(self.origins(), {name: ("first", None) for name in names})

    def test_an_empty_folder_and_no_design(self) -> None:
        self.commit("start", {"README.md": "x"})
        self.assertEqual(self.origins(), {})
        self.commit("outputs", {f"{OUT}/a.pdf": "1"})
        self.assertEqual(self.origins(), {"a.pdf": ("outputs", None)})

    def test_the_oldest_commit_of_a_shallow_clone_is_not_named(self) -> None:
        self.design("design", "1")
        self.commit("old", {f"{OUT}/old.pdf": "1"})
        self.commit("edge")
        self.commit("new", {f"{OUT}/new.pdf": "1"})
        clone = self.repo.with_name("clone")
        subprocess.run(["git", "clone", "-q", "--depth=2", self.repo.as_uri(), str(clone)], check=True, capture_output=True)
        self.repo = clone
        self.assertEqual(self.origins(), {"old.pdf": (None, None), "new.pdf": ("new", None)})


class OutputProvenanceRouteTests(Repository):
    def setUp(self) -> None:
        super().setUp()
        self.commit("design", {"boards/a/a.kicad_pro": "{}", "boards/a/a.kicad_pcb": "1"})
        self.commit("outputs", {f"boards/a/{OUT}/a.pdf": "1", f"boards/a/{OUT}/b.pdf": "1"})
        checkout = self.repo / "boards" / "a"
        project = SimpleNamespace(
            id="p", path=str(checkout), project_file="a.kicad_pro", sub_path="boards/a", parent_repo_path=str(self.repo)
        )
        self.cache: dict[str, object] = {}
        rows = [{"id": "p", "repo_id": "r", "relative_path": "boards/a"}, {"id": "q", "repo_id": "r", "relative_path": "."}]
        for target, name, value in (
            (projects_api, "get_project_for_role_or_404", lambda *_: project),
            (output_provenance.workspace, "get_project_by_id", lambda _id: rows[0]),
            (output_provenance.workspace, "get_projects_by_repo", lambda _id: rows),
            (output_provenance.git_read_cache, "get", lambda *key: self.cache.get(str(key))),
            (output_provenance.git_read_cache, "put", lambda *entry: self.cache.update({str(entry[:-1]): entry[-1]})),
            (output_provenance.git_read_cache, "unwrap", lambda value: value),
        ):
            self.enterContext(patch.object(target, name, value))
        app = FastAPI()
        install_error_handlers(app)
        app.include_router(projects_api.router, prefix="/api/projects")
        app.dependency_overrides[require_viewer] = lambda: VIEWER
        self.client = TestClient(app)

    def get(self, **query: str):
        return self.client.get("/api/projects/p/output-provenance", params=query)

    def files(self, **query: str) -> dict[str, str | None]:
        response = self.get(**query)
        self.assertEqual(response.status_code, 200, response.text)
        return {file["path"]: self.names[file["commit"]] for file in response.json()["files"]}

    def test_a_revision_and_the_working_tree(self) -> None:
        head = self.git("rev-parse", "HEAD")
        everything = {"a.pdf": "outputs", "b.pdf": "outputs"}
        self.assertEqual(self.files(commit=head), everything)
        self.assertEqual(self.files(), everything)
        self.assertEqual(len(self.cache), 1)
        self.assertEqual(self.get(commit=head).json(), {
            "resolved_commit": head,
            "files": [{"path": name, "commit": head, "outdated_by": None} for name in everything],
            "commits": [{"hash": head, "author": "T", "date": self.git("log", "-1", "--format=%cI"), "message": "outputs"}],
        })
        self.assertEqual(len(self.cache), 1)

        (self.repo / "boards" / "a" / OUT / "b.pdf").write_text("not committed", encoding="utf-8")
        (self.repo / "boards" / "a" / OUT / "new.pdf").write_text("not committed", encoding="utf-8")
        self.assertEqual(self.files(), {"a.pdf": "outputs"})
        self.assertEqual(self.files(commit=head), everything)

    def test_what_cannot_be_answered(self) -> None:
        self.assertEqual(self.get(commit="f" * 40).status_code, 404)
        self.assertEqual(self.get(type="secrets").status_code, 400)


if __name__ == "__main__":
    unittest.main()
