"""The routes that take the path of a file refuse one of a project the caller cannot see."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import project_reports, projects as api
from app.core.errors import install_error_handlers
from app.core.security import AuthenticatedUser, require_viewer
from app.services import project_files, project_revision, report_links

VIEWER = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")


class HiddenProjectFilesTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.repo = Path(folder.name).resolve() / "repo"
        for name in ("hw/README.md", "hw/nested/secret.txt", "hw/nested/report.html"):
            (self.repo / name).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / name).write_text(name, encoding="utf-8")
        for args in (("init", "-q"), ("add", "-A"), ("commit", "-q", "-m", "add")):
            subprocess.run(
                ["git", "-C", str(self.repo), "-c", "user.name=T", "-c", "user.email=t@example.com", *args],
                check=True, capture_output=True,
            )
        rows = [
            {"id": "main", "repo_id": "repo", "relative_path": "hw", "project_file_rel": "main.kicad_pro"},
            {"id": "nested", "repo_id": "repo", "relative_path": "hw/nested", "project_file_rel": "n.kicad_pro"},
        ]
        self.seen = [rows[0]]
        self.nested = rows[1]
        project = SimpleNamespace(id="main", path=str(self.repo / "hw"))
        location = project_revision.ProjectLocation(self.repo, "hw", "main.kicad_pro")
        workspace = SimpleNamespace(
            get_project_by_id=lambda _id: rows[0],
            get_projects_by_repo=lambda _repo: rows,
            get_all_projects=lambda _role: self.seen,
        )
        for target, name, value in (
            (project_files, "workspace", workspace),
            (project_files.project_outputs, "project_location", lambda _project: location),
            (api, "get_project_for_role_or_404", lambda _id, _role: project),
            (project_reports, "get_project_for_role_or_404", lambda _id, _role: project),
            (report_links.settings, "SESSION_SECRET", "test"),
        ):
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        app = FastAPI()
        install_error_handlers(app)
        app.include_router(api.router, prefix="/api/projects")
        app.include_router(project_reports.router)
        app.dependency_overrides[require_viewer] = lambda: VIEWER
        self.client = TestClient(app)

    def answers(self) -> dict[str, int]:
        page = report_links.report_url("main", "nested/report.html", commit=None, role="viewer")
        addresses = {
            "asset": "/api/projects/main/asset/nested/secret.txt",
            "asset at a commit": "/api/projects/main/asset/nested/secret.txt?commit=HEAD",
            "commit file": "/api/projects/main/commits/HEAD/file?path=hw/nested/secret.txt",
            "commit file, indirect": "/api/projects/main/commits/HEAD/file?path=hw/x/../nested/secret.txt",
            "report": page,
            "own asset": "/api/projects/main/asset/README.md",
            "own asset at a commit": "/api/projects/main/asset/README.md?commit=HEAD",
            "own commit file": "/api/projects/main/commits/HEAD/file?path=hw/README.md",
        }
        return {name: self.client.get(str(address)).status_code for name, address in addresses.items()}

    def test_files_of_a_hidden_project_are_not_found(self) -> None:
        answers = self.answers()
        self.assertEqual({name for name, status in answers.items() if status == 200},
                         {"own asset", "own asset at a commit", "own commit file"})
        self.assertEqual(set(answers.values()), {200, 404})

    def test_files_of_a_visible_project_are_served(self) -> None:
        self.seen.append(self.nested)
        self.assertEqual(set(self.answers().values()), {200})

    def test_a_link_into_a_hidden_project_is_not_followed(self) -> None:
        try:
            (self.repo / "hw/link.txt").symlink_to(self.repo / "hw/nested/secret.txt")
        except OSError:
            self.skipTest("links need a permission on Windows")
        self.assertEqual(self.client.get("/api/projects/main/asset/link.txt").status_code, 404)


if __name__ == "__main__":
    unittest.main()
