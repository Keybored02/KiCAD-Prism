"""The commits of a project that changed one of its folders."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

from app.api import projects
from app.services import git_service, project_revision
from app.services.project_history_scope import ProjectHistory
from support.repo import commit_all, init_repo, write_files


class ProjectFolderHistoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo"
        init_repo(self.repo, {"LICENSE": "x\n"})
        self.names: dict[str, str] = {}
        for minute, (name, files) in enumerate({
            "before the project": {"hw/case/lid.step": "0\n"},
            "add": {"hw/a.kicad_pro": "{}\n", "hw/case/lid.step": "1\n"},
            "board": {"hw/a.kicad_pcb": "1\n"},
            "lid": {"hw/case/lid.step": "2\n", "README.md": "x\n"},
            "nested": {"hw/sub/b.kicad_pro": "{ }\n", "hw/sub/notes/n.md": "1\n"},
            "similar name": {"hw/case-old/lid.step": "1\n"},
        }.items()):
            write_files(self.repo, files)
            self.names[commit_all(self.repo, name, date=f"2026-01-01T00:{minute:02}:00Z")] = name

    def commits(self, folder: str) -> list[str]:
        history = ProjectHistory("hw", "a.kicad_pro", ("hw/sub",), folder)
        etag, page = git_service.get_commits_page_with_head(str(self.repo), history=history)
        self.assertEqual(page["total"], len(page["commits"]))
        self.etags = {*getattr(self, "etags", ()), etag}
        return [self.names[commit["full_hash"]] for commit in page["commits"]]

    def test_only_the_commits_of_the_folder_since_the_project_exists(self) -> None:
        self.assertEqual(self.commits("hw/case"), ["lid", "add"])
        self.assertEqual(self.commits(""), ["similar name", "lid", "board", "add"])
        self.assertEqual(len(self.etags), 2)

    def test_the_folder_of_a_project_inside_this_one(self) -> None:
        self.assertEqual(self.commits("hw/sub"), ["nested"])
        self.assertEqual(self.commits("hw/sub/notes"), ["nested"])

    def test_a_folder_is_of_the_project_or_of_the_repository_around_it(self) -> None:
        location = project_revision.ProjectLocation(self.repo, "hw", "a.kicad_pro")
        self.enterContext(patch.object(projects.project_outputs, "project_location", lambda _project: location))
        self.enterContext(patch.object(
            projects.project_files, "hidden_from", lambda *_: lambda path: path.startswith("hw/sub")
        ))
        around = self.enterContext(patch.object(projects.project_files, "folder_history"))
        project, history = SimpleNamespace(id="p"), ProjectHistory("hw", "a.kicad_pro", ("hw/sub",))
        for folder in ("hw/case", "/hw/case/", "hw\\case", "hw/x/../case"):
            found = projects._history_of_folder(project, history, folder, None, "viewer")
            self.assertEqual((found.folder, found.relative_path), ("hw/case", "hw"))
        for folder in ("..", "../x", "hw/../../x", "hw/sub", "hw/sub/notes"):
            with self.subTest(folder=folder), self.assertRaises(HTTPException) as refused:
                projects._history_of_folder(project, history, folder, None, "viewer")
            self.assertEqual(refused.exception.status_code, 404)
        around.assert_not_called()
        for folder, path in (("docs", "docs"), ("hw-other", "hw-other"), ("hw/../docs", "docs")):
            projects._history_of_folder(project, history, folder, "main", "viewer")
            around.assert_called_with(project, "main", path, "viewer")


if __name__ == "__main__":
    unittest.main()
