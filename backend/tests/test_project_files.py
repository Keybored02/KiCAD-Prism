"""Every file of a project at a commit, who can see it, and its last commit."""

from __future__ import annotations

import hashlib
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import project_files as api
from app.core.errors import install_error_handlers
from app.core.security import AuthenticatedUser, require_viewer
from app.services import project_files, project_revision

VIEWER = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")
BOARD = "hw/main"


class ProjectFilesTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.repo = Path(folder.name).resolve() / "repo"
        self.repo.mkdir()
        self.clock = 1_700_000_000
        self.git("init", "-q", "-b", "main")
        #: The repository's projects, and the ids the viewer can see.
        self.rows = [self.row("main", BOARD, "main.kicad_pro")]
        self.seen = {"main"}

        workspace = SimpleNamespace(
            get_project_by_id=lambda _id: self.rows[0],
            get_projects_by_repo=lambda _repo: self.rows,
            get_all_projects=lambda _role: [row for row in self.rows if row["id"] in self.seen],
        )
        cache = SimpleNamespace(get=lambda *_args: None, put=lambda *_args: None, unwrap=lambda value: value)
        location = project_revision.ProjectLocation(self.repo, BOARD, "main.kicad_pro")
        for target, name, value in (
            (project_files, "workspace", workspace),
            (project_files, "git_read_cache", cache),
            (project_files.project_outputs, "project_location", lambda _project: location),
            (project_files.project_schematics, "outside_design", self.outside_design),
            (api, "get_project_for_role_or_404", lambda project_id, _role: SimpleNamespace(id=project_id)),
        ):
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        app = FastAPI()
        install_error_handlers(app)
        app.include_router(api.router, prefix="/api/projects")
        app.dependency_overrides[require_viewer] = lambda: VIEWER
        self.client = TestClient(app)

    @staticmethod
    def outside_design(_project_id: str, _commit: str, paths: list[str]) -> set[str]:
        return {path for path in paths if "/sim/" in path}

    @staticmethod
    def row(project_id: str, folder: str, file: str) -> dict[str, str]:
        return {"id": project_id, "repo_id": "repo", "relative_path": folder, "project_file_rel": file}

    def git(self, *args: str, stdin: str | None = None) -> str:
        env = {**os.environ, "GIT_AUTHOR_DATE": f"{self.clock} +0000", "GIT_COMMITTER_DATE": f"{self.clock} +0000"}
        command = ["git", "-C", str(self.repo), "-c", "user.name=T", "-c", "user.email=t@example.com",
                   "-c", "core.autocrlf=false", *args]
        return subprocess.run(
            command, check=True, capture_output=True, text=True, encoding="utf-8", env=env, input=stdin
        ).stdout.strip()

    def commit(self, message: str, files: dict[str, str] | None = None) -> str:
        self.clock += 60
        for path, content in (files or {}).items():
            target = self.repo / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8", newline="")
            self.git("add", path)
        self.git("commit", "-q", "--allow-empty", "-m", message)
        return self.git("rev-parse", "HEAD")

    def listing(self, **params: str) -> dict:
        response = self.client.get("/api/projects/main/project-files", params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def last_changed(self, **params: str) -> dict[str, str | None]:
        """Each file with the message of its commit."""
        found = self.listing(**params)
        messages = {commit["hash"]: commit["message"] for commit in found["commits"]}
        self.assertEqual(set(messages), {file["commit"] for file in found["files"]} - {None})
        return {file["path"]: messages.get(file["commit"]) for file in found["files"]}

    def content(self, path: str, **params: str):
        return self.client.get("/api/projects/main/project-files/content", params={"path": path, **params})

    def test_lists_the_whole_folder_with_the_last_commit_of_each_file(self) -> None:
        first = self.commit("add", {
            f"{BOARD}/main.kicad_pro": "{}", f"{BOARD}/case/lid.step": "lid", f"{BOARD}/.gitignore": "x",
            "README.md": "top", "hw/main-old/a.txt": "a neighbour",
        })
        second = self.commit("lid", {f"{BOARD}/case/lid.step": "lid 2"})
        self.commit("elsewhere", {"README.md": "top 2"})

        found = self.listing()
        self.assertEqual(found["folder"], BOARD)
        self.assertEqual(found["resolved_commit"], self.git("rev-parse", "HEAD"))
        self.assertEqual([commit["hash"] for commit in found["commits"]], [second, first])
        self.assertEqual(
            {file["path"]: (file["commit"], file["size"], file["kind"], file["available"]) for file in found["files"]},
            {
                ".gitignore": (first, 1, "file", True),
                "case/lid.step": (second, 5, "file", True),
                "main.kicad_pro": (first, 2, "file", True),
            },
        )
        self.assertEqual(self.last_changed(commit=first)["case/lid.step"], "add")
        self.assertEqual(self.content("case/lid.step").text, "lid 2")
        self.assertEqual(self.content("case/lid.step", commit=first).text, "lid")

    def test_the_last_commit_is_the_one_whose_content_a_merge_kept(self) -> None:
        self.commit("add", {f"{BOARD}/a.txt": "1", f"{BOARD}/b.txt": "1"})
        self.git("checkout", "-q", "-b", "side")
        self.commit("side", {f"{BOARD}/a.txt": "side", f"{BOARD}/b.txt": "side"})
        self.git("checkout", "-q", "main")
        self.commit("main", {f"{BOARD}/a.txt": "main"})
        self.git("merge", "-q", "--no-commit", "-X", "ours", "side")
        self.commit("merge")
        self.assertEqual(self.last_changed(), {"a.txt": "main", "b.txt": "side"})

    def test_a_file_outside_the_project_is_not_found(self) -> None:
        self.commit("add", {f"{BOARD}/main.kicad_pro": "{}", "README.md": "top", "hw/other/x.txt": "x"})
        for path in ("../../README.md", "../other/x.txt", "/README.md", "README.md", "..\\other\\x.txt",
                     "case/../main.kicad_pro", "case", ".", "missing.txt"):
            with self.subTest(path=path):
                self.assertEqual(self.content(path).status_code, 404)
        self.assertEqual(self.content("main.kicad_pro", commit="nothing").status_code, 404)
        self.assertEqual(self.client.get("/api/projects/main/project-files?commit=--all").status_code, 404)

    def test_the_files_of_a_project_the_caller_cannot_see_are_left_out(self) -> None:
        self.rows += [
            self.row("nested", f"{BOARD}/nested", "nested.kicad_pro"),
            self.row("sibling", BOARD, "sibling.kicad_pro"),
        ]
        self.commit("add", {
            f"{BOARD}/{name}": "x" for name in
            ("main.kicad_pcb", "sibling.kicad_pcb", "sibling.txt", "nested/nested.kicad_pcb", "nested/deep/a.txt")
        })
        self.assertEqual(list(self.last_changed()), ["main.kicad_pcb", "sibling.txt"])
        self.assertEqual(self.content("nested/deep/a.txt").status_code, 404)
        self.assertEqual(self.content("sibling.kicad_pcb").status_code, 404)

        self.seen |= {"nested", "sibling"}
        self.assertEqual(len(self.listing()["files"]), 5)
        self.assertEqual(self.content("nested/deep/a.txt").text, "x")

    def test_a_git_lfs_file_is_never_served_as_its_pointer(self) -> None:
        body = "ISO-10303-21;" * 200
        oid = hashlib.sha256(body.encode()).hexdigest()
        pointer = f"version https://git-lfs.github.com/spec/v1\noid sha256:{oid}\nsize {len(body)}\n"
        self.commit("add", {f"{BOARD}/case.step": pointer})

        [file] = self.listing()["files"]
        self.assertEqual((file["size"], file["available"]), (len(body), False))
        missing = self.content("case.step")
        self.assertEqual(missing.status_code, 404)
        self.assertIn("Git LFS", missing.json()["detail"])

        stored = self.repo / ".git/lfs/objects" / oid[:2] / oid[2:4] / oid
        stored.parent.mkdir(parents=True)
        stored.write_text(body, encoding="utf-8")
        self.assertTrue(self.listing()["files"][0]["available"])
        self.assertEqual(self.content("case.step").text, body)

    def test_links_and_submodules_are_listed_without_content(self) -> None:
        self.commit("add", {f"{BOARD}/main.kicad_pro": "{}"})
        target = self.git("hash-object", "-w", "--stdin", stdin="../../secret")
        self.git("update-index", "--add", "--cacheinfo", f"120000,{target},{BOARD}/link.txt")
        self.git("update-index", "--add", "--cacheinfo", f"160000,{self.git('rev-parse', 'HEAD')},{BOARD}/lib")
        self.commit("links")
        found = {file["path"]: (file["kind"], file["available"]) for file in self.listing()["files"]}
        self.assertEqual(found["link.txt"], ("link", False))
        self.assertEqual(found["lib"], ("submodule", False))
        self.assertEqual(self.last_changed()["lib"], "links")
        self.assertEqual(self.content("link.txt").status_code, 404)
        self.assertEqual(self.content("lib").status_code, 404)

    def test_a_shallow_clone_does_not_name_its_oldest_commit(self) -> None:
        self.commit("old", {f"{BOARD}/a.txt": "1", f"{BOARD}/b.txt": "1"})
        self.commit("middle", {f"{BOARD}/a.txt": "2"})
        self.commit("new", {f"{BOARD}/b.txt": "2"})
        shallow = self.repo.parent / "shallow"
        self.git("clone", "-q", "--depth", "2", self.repo.as_uri(), str(shallow))
        found = project_files.read_listing(shallow, self.git("rev-parse", "HEAD"), BOARD)
        self.assertEqual([commit["message"] for commit in found["commits"]], ["new"])
        self.assertEqual([file["commit"] is None for file in found["files"]], [True, False])

    def test_a_partial_clone_lists_the_files_it_has_no_content_of(self) -> None:
        old = self.commit("add", {f"{BOARD}/main.kicad_pro": "{}", f"{BOARD}/notes.txt": "first"})
        self.commit("change", {f"{BOARD}/notes.txt": "second one"})
        self.git("config", "uploadpack.allowFilter", "true")
        clone = self.repo.parent / "clone"
        self.git("clone", "-q", "--filter=blob:none", self.repo.as_uri(), str(clone))
        subprocess.run(["git", "-C", str(clone), "remote", "set-url", "origin", "file:///nowhere"], check=True)
        found = project_files.read_listing(clone, old, BOARD)["files"]
        self.assertEqual(
            {file["path"]: (file["size"], file["commit"]) for file in found},
            {f"{BOARD}/main.kicad_pro": (2, old), f"{BOARD}/notes.txt": (None, old)},
        )

    def test_a_schematic_that_is_not_a_sheet_of_the_design(self) -> None:
        self.commit("add", {f"{BOARD}/main.kicad_sch": "a", f"{BOARD}/sim/filter.kicad_sch": "b", f"{BOARD}/sim/n.cir": "c"})
        found = {file["path"]: file["outside_design"] for file in self.listing()["files"]}
        self.assertEqual(found, {"main.kicad_sch": False, "sim/filter.kicad_sch": True, "sim/n.cir": False})


if __name__ == "__main__":
    unittest.main()
