"""Documentation files are served from the folder the project's settings name, whatever it is called."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api import projects
from app.core.config import settings
from app.core.security import AuthenticatedUser, require_viewer
from app.main import app
from app.services import path_config_service, project_files, project_outputs, project_service
from app.services.path_config_service import PathConfig
from support.repo import commit_all, init_repo

URL = "/api/projects/p/docs/file"


class ProjectDocFileTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo"
        for name in ("board/manual/guide one.pdf", "board/manual/part/pin.png", "board/manual/report.html",
                     "board/images/top.png", "shared/note.pdf", "shared-other/secret.pdf"):
            (self.repo / name).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / name).write_text(f"old {name}")
        init_repo(self.repo)
        self.commit = commit_all(self.repo, "files")
        (self.repo / "board/images/top.png").write_text("new")
        self.project = SimpleNamespace(id="p", path=str(self.repo / "board"), parent_repo_path=str(self.repo))
        self.config = PathConfig(documentation="manual")
        self.lookup = self.enterContext(
            patch.object(projects, "get_project_for_role_or_404", return_value=self.project))
        self.enterContext(patch.object(project_outputs, "repo_context", lambda *_: (str(self.repo), "board")))
        self.enterContext(patch.object(project_files, "hidden_from", lambda *_: lambda _path: False))
        self.enterContext(patch.object(project_outputs, "path_config_at", lambda *_: self.config))
        self.enterContext(patch.object(project_service, "resolved_paths_for", lambda *_: (
            path_config_service.resolve_paths(self.project.path, self.config, repo_root=str(self.repo)))))
        self.enterContext(patch.object(settings, "SESSION_SECRET", "test-only-value"))
        self.enterContext(patch.dict(app.dependency_overrides, {
            require_viewer: lambda: AuthenticatedUser(email="v@example.com", name="V", role="viewer"),
        }))
        self.client = TestClient(app, follow_redirects=False)

    def get(self, path: str, commit: str | None = None, **headers: str):
        params = {"path": path, **({"commit": commit} if commit else {})}
        return self.client.get(URL, params=params, headers=headers)

    def test_a_file_comes_from_the_folder_the_settings_name(self) -> None:
        for path in ("guide one.pdf", "part/pin.png"):
            for commit in (None, self.commit):
                with self.subTest(path=path, commit=commit):
                    response = self.get(path, commit)
                    self.assertEqual((response.status_code, response.text), (200, f"old board/manual/{path}"))
        self.lookup.assert_called_with("p", "viewer")

    def test_a_document_shows_images_beside_its_folder(self) -> None:
        self.assertEqual(self.get("part/../../images/top.png").text, "new")
        self.assertEqual(self.get("../images/top.png", self.commit).text, "old board/images/top.png")

    def test_a_path_from_the_top_of_the_repository(self) -> None:
        self.assertEqual(self.get("/board/images/top.png").text, "new")
        self.assertEqual(self.get("/board/images/top.png", self.commit).text, "old board/images/top.png")
        for commit in (None, self.commit):
            with self.subTest(commit=commit):
                self.assertEqual(self.get("/shared/note.pdf", commit).status_code, 400)
        self.config = PathConfig(documentation="../shared")
        for commit in (None, self.commit):
            with self.subTest(commit=commit):
                self.assertEqual(self.get("/shared/note.pdf", commit).text, "old shared/note.pdf")
                self.assertEqual(self.get("/shared-other/secret.pdf", commit).status_code, 400)

    def test_a_folder_elsewhere_in_the_repository(self) -> None:
        self.config = PathConfig(documentation="../shared")
        for commit in (None, self.commit):
            with self.subTest(commit=commit):
                self.assertEqual(self.get("note.pdf", commit).text, "old shared/note.pdf")
                self.assertEqual(self.get("../shared-other/secret.pdf", commit).status_code, 400)
                self.assertEqual(self.get("missing.pdf", commit).status_code, 404)

    def test_nothing_outside_the_project_is_served(self) -> None:
        for path in ("../../shared/note.pdf", "../..", "/etc/passwd", "/../../etc/passwd", "//etc/passwd", "/", "part/../../../../outside.txt"):
            for commit in (None, self.commit):
                with self.subTest(path=path, commit=commit):
                    self.assertIn(self.get(path, commit).status_code, (400, 404))

    def test_a_page_opens_as_a_report(self) -> None:
        response = self.get("report.html", Accept="text/html")
        self.assertEqual(response.status_code, 307)
        self.assertTrue(response.headers["location"].endswith("/manual/report.html"))
        self.assertTrue(self.get("report.html").headers["content-security-policy"].startswith("sandbox "))

    def test_a_project_the_role_may_not_read_is_not_found(self) -> None:
        self.lookup.side_effect = HTTPException(status_code=404, detail="Project not found")
        self.assertEqual(self.get("guide one.pdf").status_code, 404)


if __name__ == "__main__":
    unittest.main()
