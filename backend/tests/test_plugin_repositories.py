"""Repositories of KiCad's Plugin and Content Manager: reading them, searching, versions, and installing from one."""

from __future__ import annotations

import hashlib
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.errors import Invalid  # noqa: E402
from app.services.job_runtime import PermanentJobError  # noqa: E402
from app.services.plugins import online, repositories  # noqa: E402
from app.services.supply.http_client import HttpResponse  # noqa: E402
from app.services.workspace_migrations.m154_plugin_repositories import KICAD  # noqa: E402
from support.postgres import requires_scratch_postgres  # noqa: E402
from supply_api_helpers import request  # noqa: E402
from test_plugins import PluginCase, user, zipped  # noqa: E402

URL = KICAD[1]
LIST = "https://repository.kicad.org/packages.json"


def package(name: str, *versions: dict, **fields: object) -> dict:
    return {
        "identifier": f"org.example.{name.lower()}", "name": name, "description": f"What {name} does", "type": "plugin",
        "author": {"name": "Ada"}, "license": "MIT", "resources": {"homepage": "https://example.org"},
        "versions": list(versions) or [version("1.0")], **fields,
    }


def version(number: str, content: bytes = b"", **fields: object) -> dict:
    return {
        "version": number, "status": "stable", "kicad_version": "6.0", "download_url": f"https://files.example/tool-{number}.zip",
        "download_sha256": hashlib.sha256(content).hexdigest(), "download_size": len(content), **fields,
    }


@requires_scratch_postgres("plugin repositories")
class RepositoryTests(PluginCase):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(mock.patch.object(repositories, "connect", self.connect))
        self.publish(package("Panel"), package("Theme", type="colortheme"), {"type": "plugin"}, "junk")

    def publish(self, *packages: object, url: str = URL, name: str = "Example", **listed: object) -> None:
        content = json.dumps({"packages": packages}).encode()
        address = LIST if url == URL else url + ".list"
        digest = hashlib.sha256(content).hexdigest()
        self.internet.files[address] = content
        about = {"name": name, "packages": {"url": address, "sha256": digest, **listed}}
        self.internet.files[url] = json.dumps(about).encode()

    def repo(self, method: str, path: str = "", body=None, role: str = "admin"):
        path, _, query = path.partition("?")
        return request(self.app, method, f"/api/settings/plugin-repositories{path}", user=user(role), body=body, query=query)

    def found(self, search: str = "") -> list[tuple[str, str, str]]:
        answer = self.repo("GET", f"/plugins?search={search}")
        self.assertEqual(answer.status, 200, answer.text)
        return [(one["name"], one["version"], one["problem"]) for one in answer.json]

    def test_kicads_own_is_there_and_is_read_when_someone_looks(self) -> None:
        (kicad,) = self.repo("GET").json
        self.assertEqual((kicad["url"], kicad["checked_at"], kicad["plugins"]), (URL, None, 0))
        self.assertEqual(self.found(), [("Panel", "1.0", "")])
        asked = len(self.internet.asked)
        self.found()
        self.assertEqual(len(self.internet.asked), asked)
        self.publish(package("Panel"), package("Bom", description="Parts"))
        with self.connect() as conn:
            conn.execute("UPDATE ws_plugin_repositories SET checked_at = now() - interval '2 days'")
        self.assertEqual([name for name, *_ in self.found()], ["Bom", "Panel"])
        self.assertEqual([name for name, *_ in self.found("parts%20ada")], ["Bom"])
        self.assertEqual(self.found("parts%20panel"), [])

    def test_the_version_that_works_here(self) -> None:
        self.publish(
            package("A", version("1.0"), version("1.10"), version("1.9"), version("2.0", status="testing")),
            package("B", version("1.0", kicad_version_max="10.0"), version("2.0", kicad_version="10.99")),
            package("C", version("3.0", platforms=["windows"])),
            package("D", version("1.0", kicad_version_max="9.0")),
            package("E", version("1.0", runtime="ipc")),
            package("F", version("9.0"), version("1.0", version_epoch=1)),
        )
        self.assertEqual(
            self.found(),
            [
                ("A", "1.10", ""), ("B", "1.0", ""), ("C", "3.0", "Not for Linux, which this server uses"),
                ("D", "1.0", "For KiCad 6.0 to 9.0"), ("E", "1.0", ""), ("F", "1.0", ""),
            ],
        )
        source = {"kind": "repository", "repository": URL, "identifier": "org.example.a"}
        self.assertEqual([one["version"] for one in repositories.releases(source)], ["2.0", "1.10", "1.9", "1.0"])
        self.assertEqual(repositories.file_of(source, "2.0").version, "2.0")
        # What an author says of KiCad or Linux is shown, and doesn't stop anyone.
        for name in ("c", "d", "e"):
            self.assertTrue(repositories.file_of({**source, "identifier": f"org.example.{name}"}, "").version)
        for name, wanted, problem in (("a", "7", "no version 7"), ("x", "", "no plugin")):
            with self.subTest(name), self.assertRaisesRegex(Invalid, problem):
                repositories.file_of({**source, "identifier": f"org.example.{name}"}, wanted)

    def test_a_reading_that_fails_keeps_the_list(self) -> None:
        self.found()
        (kicad,) = self.repo("GET").json
        self.publish(package("Other"), sha256="0" * 64)
        after = self.repo("POST", f"/{kicad['id']}/refresh").json
        self.assertEqual(after["error"], "The list of packages isn't the one the repository announces. Try again later")
        self.assertEqual(self.found(), [("Panel", "1.0", "")])
        self.publish(package("Other"))
        self.assertEqual(self.repo("POST", f"/{kicad['id']}/refresh").json["error"], "")
        self.assertEqual(self.found(), [("Other", "1.0", "")])
        del self.internet.files[LIST]
        self.assertEqual(self.repo("POST", f"/{kicad['id']}/refresh").json["error"], "")  # The hash is the same: not read again.

    def test_another_repository(self) -> None:
        url = "https://kicad.example.org/repository.json"
        self.publish(package("Mine"), url=url, name="Team")
        added = self.repo("POST", "", {"url": url})
        self.assertEqual((added.status, added.json["name"], added.json["plugins"]), (201, "Team", 1), added.text)
        self.assertEqual(self.repo("POST", "", {"url": url}).json["code"], "already_added")
        self.assertEqual([name for name, *_ in self.found()], ["Mine", "Panel"])
        self.assertEqual([one["name"] for one in self.repo("GET", f"/plugins?repository={added.json['id']}").json], ["Mine"])
        self.assertEqual(self.repo("DELETE", f"/{added.json['id']}").status, 204)
        self.assertEqual(self.repo("DELETE", f"/{added.json['id']}").status, 404)
        for bad, reason in {
            b"text": "isn't a repository", b'{"name": "x"}': "isn't a repository", b"[]": "isn't a repository",
            b'{"name": "x", "packages": {"url": "http://x/y"}}': "isn't a repository",
        }.items():
            self.internet.files[url] = bad
            with self.subTest(bad):
                self.assertIn(reason, self.repo("POST", "", {"url": url}).json["detail"])
        for address in ("http://example.org/repository.json", "https://user:pw@example.org/r.json", "file:///etc/passwd"):
            self.assertEqual(self.repo("POST", "", {"url": address}).status, 422, address)

    def test_a_plugin_is_installed_and_updated_from_its_repository(self) -> None:
        def tool(number: str) -> bytes:
            about = {"identifier": "org.example.tool", "name": "Tool", "type": "plugin", "versions": [{"version": number}]}
            return zipped({"metadata.json": json.dumps(about), "plugins/tool.py": "if __name__ == '__main__': pass"})

        first, second = tool("1.0"), tool("2.0")
        self.internet.files["https://files.example/tool-1.0.zip"] = first
        self.publish(package("Tool", version("1.0", first)))
        source = {"kind": "repository", "repository": URL, "identifier": "org.example.tool"}
        self.found()
        added = self.call("POST", "", {"source": source})
        self.assertEqual((added.status, added.json["id"], added.json["name"]), (202, "org-example-tool", "Tool"), added.text)
        self.work()
        self.assertEqual(self.found(), [("Tool", "1.0", "")])
        self.assertEqual(self.repo("GET", "/plugins").json[0]["plugin"], "org-example-tool")
        self.publish(package("Tool", version("1.0", first), version("2.0", second), version("3.0", kicad_version_max="9.0")))
        self.repo("POST", f"/{self.repo('GET').json[0]['id']}/refresh")
        listed = [(one["version"], one["problem"]) for one in self.call("GET", "/org-example-tool/releases").json]
        self.assertEqual(listed, [("3.0", "For KiCad 6.0 to 9.0"), ("2.0", ""), ("1.0", "")])
        self.internet.files["https://files.example/tool-2.0.zip"] = first
        self.call("POST", "/org-example-tool/install", {})
        with self.assertRaisesRegex(PermanentJobError, "isn't the announced file"):
            self.work()
        self.internet.files["https://files.example/tool-2.0.zip"] = second
        self.call("POST", "/org-example-tool/install", {})
        self.work()
        self.assertEqual(self.call("GET", "/org-example-tool").json["plugin"]["version"], "2.0")
        self.assertEqual(self.call("POST", "", {"source": {**source, "identifier": "org.example.none"}}).status, 422)
        self.repo("DELETE", f"/{self.repo('GET').json[0]['id']}")
        self.assertIn("isn't in the list anymore", self.call("GET", "/org-example-tool/releases").json["detail"])

    def test_a_plugin_whose_command_is_somewhere_else(self) -> None:
        kikit = {**package("KiKit", version("1.6.0")), "identifier": "com.github.yaqwsx.kikit"}
        known = {**package("Pdf", version("2.0")), "identifier": "com.gitlab.dennevi.Board2Pdf"}
        self.publish(package("Any"), kikit, known)
        listed = self.repo("GET", "/plugins").json
        self.assertEqual([(one["name"], one["plugin"], bool(one["tested"])) for one in listed], [
            ("KiKit", "kikit", True), ("Pdf", "com-gitlab-dennevi-board2pdf", True), ("Any", "org-example-any", False),
        ])
        self.internet.wheel("kikit", "1.8.1")
        source = {"kind": "repository", "repository": URL, "identifier": "com.github.yaqwsx.kikit"}
        added = self.call("POST", "", {"source": source, "version": "1.6.0"})
        self.assertEqual((added.status, added.json["id"]), (202, "kikit"), added.text)
        self.assertEqual(added.json["source"], {"kind": "pypi", "package": "KiKit", "extras": ["setuptools<81"]})
        self.assertEqual(self.queue[-1][0]["version"], "")
        added = self.call("POST", "", {"source": {**source, "identifier": "com.gitlab.dennevi.Board2Pdf"}}).json
        self.assertEqual(added["starts"], {"board2pdf": "com_gitlab_dennevi_Board2Pdf/cli.py"})

    def test_only_administrators(self) -> None:
        paths = (("GET", ""), ("POST", ""), ("GET", "/plugins"), ("POST", "/1/refresh"), ("DELETE", "/1"))
        for method, path in paths:
            for role in ("viewer", "designer"):
                with self.subTest(method=method, path=path, role=role):
                    self.assertEqual(self.repo(method, path, {"url": URL} if (method, path) == ("POST", "") else None, role).status, 403)


class PrivateAddressTests(unittest.TestCase):
    def test_only_the_repositorys_own_host_may_be_private(self) -> None:
        asked: list[tuple] = []

        class Client:
            def __init__(self, _allowed, *, private_hosts=(), **_options) -> None:
                self.private = tuple(private_hosts)

            def request(self, _method, url, **_options) -> HttpResponse:
                asked.append((url, self.private))
                return HttpResponse(200, {}, b"{}")

            def close(self) -> None: ...

        with mock.patch.object(online, "SafeHttpClient", Client):
            online.read("https://kicad.lan/r.json", "it", ("kicad.lan",))
            online.read("https://pypi.org/x", "it")
        self.assertEqual(asked, [("https://kicad.lan/r.json", ("kicad.lan",)), ("https://pypi.org/x", ())])
        self.assertEqual(repositories.private_hosts({"kind": "repository", "repository": "https://kicad.lan/r.json"}), ("kicad.lan",))
        self.assertEqual(repositories.private_hosts({"kind": "pypi", "package": "x"}), ())


if __name__ == "__main__":
    unittest.main()
