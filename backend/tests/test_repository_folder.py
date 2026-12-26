"""The link from a project to its folder on GitHub, GitLab, Gitea or Forgejo."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from fastapi import FastAPI

from app.api import project_properties
from app.core.errors import install_error_handlers
from app.services import repository_folder as links
from support.asgi import request
from support.repo import commit_all, git, init_repo

SHA = "a" * 40
GITEA = {"provider": "gitea", "instance_kind": "self-hosted", "base_url": "https://git.acme.test:8443"}


def project(**fields) -> SimpleNamespace:
    return SimpleNamespace(**{"origin_owner": None, "origin_url": None, "repo_url": None, **fields})


def link(url: str, *rows: dict, folder: str = "hw/boards/main/rev b", hosts: str = "") -> tuple[str, str | None]:
    remote = links.web_remote(project(repo_url=url))
    with mock.patch.object(links.settings, "PRISM_FORGE_HOSTS", hosts):
        server = links.server_of(remote, rows)
    return links.folder_url(remote, server, SHA, folder), server.name if server else None


class FolderAddress(unittest.TestCase):
    def test_each_public_server_has_its_own_form(self) -> None:
        folder = "hw/boards/main/rev%20b"
        for url, expected, name in (
            ("git@github.com:o/r.git", f"https://github.com/o/r/tree/{SHA}/{folder}", "GitHub"),
            ("https://gitlab.com/g/sub/r.git", f"https://gitlab.com/g/sub/r/-/tree/{SHA}/{folder}", "GitLab"),
            ("ssh://git@codeberg.org/o/r", f"https://codeberg.org/o/r/src/commit/{SHA}/{folder}", "Codeberg"),
        ):
            with self.subTest(url):
                self.assertEqual(link(url), (expected, name))

    def test_a_project_at_the_root_opens_the_whole_tree(self) -> None:
        self.assertEqual(link("https://github.com/o/r", folder="")[0], f"https://github.com/o/r/tree/{SHA}")

    def test_characters_with_a_meaning_in_a_url_are_escaped(self) -> None:
        self.assertTrue(link("https://github.com/o/r", folder="a#1/b?c")[0].endswith("/a%231/b%3Fc"))

    def test_a_connection_tells_the_kind_and_the_web_address_of_an_ssh_remote(self) -> None:
        self.assertEqual(
            link("ssh://git@git.acme.test:2222/o/r.git", GITEA, folder="b"),
            (f"https://git.acme.test:8443/o/r/src/commit/{SHA}/b", "Gitea"),
        )

    def test_the_api_part_of_a_connection_is_not_part_of_the_address(self) -> None:
        for provider, base, tree in (
            ("github", "https://ghe.acme.test/api/v3", "tree"),
            ("gitlab", "https://ghe.acme.test/api/v4/", "-/tree"),
        ):
            with self.subTest(provider):
                row = {"provider": provider, "instance_kind": "x", "base_url": base}
                self.assertEqual(link("git@ghe.acme.test:o/r.git", row, folder="b")[0],
                                 f"https://ghe.acme.test/o/r/{tree}/{SHA}/b")

    def test_an_http_remote_keeps_its_own_address_and_port(self) -> None:
        row = {**GITEA, "instance_kind": "forgejo", "base_url": "http://10.0.0.5:3000"}
        self.assertEqual(link("http://10.0.0.5:3000/o/r.git", row, folder="b"),
                         (f"http://10.0.0.5:3000/o/r/src/commit/{SHA}/b", "Forgejo"))

    def test_another_server_on_the_same_host_is_not_mistaken_for_it(self) -> None:
        self.assertEqual(link("https://git.acme.test/o/r.git", GITEA), ("https://git.acme.test/o/r", None))

    def test_a_registered_gitlab_is_known_without_a_connection(self) -> None:
        self.assertEqual(link("git@git.acme.test:g/r.git", folder="b", hosts="git.acme.test=gitlab"),
                         (f"https://git.acme.test/g/r/-/tree/{SHA}/b", "GitLab"))

    def test_an_unknown_server_opens_the_repository(self) -> None:
        self.assertEqual(link("git@gitlab.acme.test:o/r.git"), ("https://gitlab.acme.test/o/r", None))


class RemoteToOpen(unittest.TestCase):
    def test_a_local_import_uses_the_origin_of_its_repository(self) -> None:
        remote = links.web_remote(project(
            repo_url="C:/work/r", origin_url="git@github.com:o/r.git", origin_owner="external"))
        self.assertEqual(remote.host, "github.com")

    def test_no_page_for_a_folder_a_hosted_repository_or_a_url_with_a_token(self) -> None:
        for fields in (
            {"repo_url": "/srv/r"},
            {"repo_url": "https://github.com/o/r", "origin_owner": "prism"},
            {"repo_url": "https://user:secret@github.com/o/r"},
            {},
        ):
            with self.subTest(fields):
                self.assertIsNone(links.web_remote(project(**fields)))


class Route(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.first = init_repo(self.root, {"old/a.kicad_pro": "{}"})
        git(self.root, "mv", "old", "boards")
        self.second = commit_all(self.root, "Move")
        self.app = FastAPI()
        install_error_handlers(self.app)
        self.app.include_router(project_properties.router, prefix="/api/projects")
        self.project = project(
            id="p", path=str(self.root / "boards"), parent_repo_path=str(self.root),
            project_file=None, import_branch=None, repo_url="https://github.com/o/r.git")
        self.enterContext(mock.patch.object(
            project_properties, "get_project_for_role_or_404", side_effect=lambda *_: self.project))
        self.enterContext(mock.patch.object(links, "connections", return_value=[]))

    def read(self, query: str = ""):
        return request(self.app, "GET", f"/api/projects/p/repository-folder{query}", user="viewer")

    def test_the_default_revision_and_a_short_commit_become_full_commits(self) -> None:
        for query in ("", f"?ref={self.second[:10]}"):
            with self.subTest(query):
                answer = self.read(query)
                self.assertEqual(answer.status, 200, answer.text)
                self.assertEqual(answer.json, {
                    "url": f"https://github.com/o/r/tree/{self.second}/boards",
                    "server": "GitHub", "commit": self.second, "folder": "boards"})

    def test_a_commit_from_before_the_folder_existed_opens_the_repository_there(self) -> None:
        self.assertEqual(self.read(f"?ref={self.first}").json["url"], f"https://github.com/o/r/tree/{self.first}")

    def test_an_unknown_revision_is_not_found(self) -> None:
        self.assertEqual(self.read("?ref=nope").status, 404)

    def test_without_a_remote_there_is_nothing_to_open(self) -> None:
        self.project.repo_url = None
        self.assertEqual(self.read().json, {"url": None, "server": None, "commit": None, "folder": ""})


if __name__ == "__main__":
    unittest.main()
