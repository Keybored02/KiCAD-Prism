"""An HTML page opened from the output folders or from a commit loads the files beside it."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urljoin

from fastapi.testclient import TestClient

from app.api import project_reports, projects
from app.core.config import settings
from app.core.security import AuthenticatedUser, require_viewer
from app.main import app
from app.services import project_files, project_outputs
from support.repo import commit_all, init_repo

BROWSER = {"Accept": "text/html,application/xhtml+xml,*/*;q=0.8"}


class HtmlPageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True)))
        self.root = self.repo / "hw"
        for name in ("hw/a.kicad_pro", "hw/Design-Outputs/r/index.html", "hw/Design-Outputs/r/a.css", "other/x.html"):
            (self.repo / name).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / name).write_text(f"old {name}")
        init_repo(self.repo)
        self.commit = commit_all(self.repo, "files")
        (self.root / "Design-Outputs/r/a.css").write_text("new")
        project = SimpleNamespace(id="p", path=str(self.root), parent_repo_path=str(self.repo), sub_path="hw")
        self.enterContext(patch.object(project_reports, "get_project_for_role_or_404", return_value=project))
        self.enterContext(patch.object(projects, "get_project_for_role_or_404", return_value=project))
        self.enterContext(patch.object(project_outputs, "repo_context", lambda *_: (str(self.repo), "hw")))
        self.enterContext(patch.object(project_files, "hidden_from", lambda *_: lambda _path: False))
        self.enterContext(patch.object(project_outputs, "output_dir", lambda *_: str(self.root / "Design-Outputs")))
        config = SimpleNamespace(designOutputs="Design-Outputs", manufacturingOutputs="Manufacturing-Outputs")
        self.enterContext(patch.object(project_outputs, "path_config_at", return_value=config))
        self.enterContext(patch.object(settings, "SESSION_SECRET", "test-only-value"))
        self.enterContext(patch.dict(app.dependency_overrides, {
            require_viewer: lambda: AuthenticatedUser(email="v@example.com", name="V", role="viewer"),
        }))
        self.client = TestClient(app, follow_redirects=False)

    def style(self, url: str) -> str:
        """The style sheet beside the page that ``url`` opens."""
        response = self.client.get(url, headers=BROWSER)
        self.assertEqual((response.status_code, response.headers["cache-control"]), (307, "no-store"), response.text)
        page = response.headers["location"]
        self.assertIn("sandbox", self.client.get(page).headers["content-security-policy"])
        return self.client.get(urljoin(page, "a.css")).text

    def test_from_the_output_folders(self) -> None:
        url = "/api/projects/p/download?type=design&inline=true&path=r/index.html"
        self.assertEqual(self.style(url), "new")
        self.assertEqual(self.style(f"{url}&commit={self.commit}"), "old hw/Design-Outputs/r/a.css")

    def test_from_a_commit(self) -> None:
        url = f"/api/projects/p/commits/{self.commit}/file?path=hw/Design-Outputs/r/index.html"
        self.assertEqual(self.style(url), "old hw/Design-Outputs/r/a.css")

    def test_a_page_outside_the_project_stays_closed(self) -> None:
        for path in ("other/x.html", "hw/../other/x.html"):
            response = self.client.get(f"/api/projects/p/commits/{self.commit}/file?path={path}", headers=BROWSER)
            self.assertEqual(response.status_code, 404)

    def test_a_download_and_an_api_client_get_the_file_itself(self) -> None:
        url = "/api/projects/p/download?type=design&path=r/index.html"
        saved = self.client.get(url, headers=BROWSER)
        self.assertEqual((saved.status_code, saved.headers["content-disposition"][:10]), (200, "attachment"))
        self.assertEqual(self.client.get(f"{url}&inline=true").text, "old hw/Design-Outputs/r/index.html")
