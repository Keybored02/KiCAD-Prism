"""The daily look for newer versions of the installed plugins."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.plugins import online, repositories, store, updates, use  # noqa: E402
from support.postgres import requires_scratch_postgres  # noqa: E402
from test_plugin_repositories import RepositoryTests, package, version  # noqa: E402
from test_plugins import PluginCase, wheel, zipped  # noqa: E402


@requires_scratch_postgres("plugin updates")
class UpdateTests(PluginCase):
    publish, repo = RepositoryTests.publish, RepositoryTests.repo

    def setUp(self) -> None:
        super().setUp()
        for module in (repositories, updates):
            self.enterContext(mock.patch.object(module, "connect", self.connect))

    def found(self) -> dict[str, str]:
        return {one["id"]: one["update"] for one in self.call("GET").json}

    def a_day_later(self) -> int:
        with self.connect() as conn:
            conn.execute("UPDATE ws_plugins SET checked_at = checked_at - interval '25 hours'")
        return updates.check()

    def release(self, tag: str, **fields: object) -> None:
        self.internet.releases.insert(0, {"tag_name": tag, "published_at": "", "assets": [], "draft": False, "prerelease": False, **fields})

    def test_once_a_day_and_nothing_is_installed(self) -> None:
        self.install("one")
        self.assertEqual(updates.check(), 1)
        self.internet.wheel("one", "1.1")
        self.assertEqual((updates.check(), self.found()), (0, {"one": ""}))
        self.internet.asked.clear()
        self.assertEqual((self.a_day_later(), self.found()), (1, {"one": "1.1"}))
        self.assertEqual(self.internet.asked, [f"{online.PYPI}/simple/one/"])
        self.assertEqual((self.queue, self.call("GET", "/one").json["plugin"]["version"]), ([], "1.0"))

    def test_only_a_stable_version_that_works_here(self) -> None:
        self.install("one")
        self.internet.wheel("one", "2.0rc1")
        self.internet.put("one", "one-3.0-py3-none-any.whl", wheel("one", "3.0"), **{"requires-python": ">=3.99"})
        self.internet.put("one", "one-1.2-py3-none-any.whl", wheel("one", "1.2"), yanked=True)
        self.assertEqual(self.call("POST", "/check").json[0]["update"], "")
        self.internet.wheel("one", "1.0.1")
        self.assertEqual(self.call("POST", "/check").json[0]["update"], "1.0.1")

    def test_a_pinned_plugin_is_left_alone(self) -> None:
        one = self.install("one")
        self.internet.wheel("one", "1.1")
        updates.check()
        pinned = self.call("PATCH", "/one", {"pinned": True}, etag=one["etag"]).json
        self.assertEqual((pinned["update"], self.a_day_later()), ("", 0))
        self.internet.wheel("one", "1.2")
        self.call("PATCH", "/one", {"pinned": False}, etag=pinned["etag"])
        self.assertEqual((updates.check(), self.found()), (1, {"one": "1.2"}))

    def test_after_the_update_and_after_going_back(self) -> None:
        self.install("one")
        self.internet.wheel("one", "1.1", files={"one.py": ""}, scripts="one = one:main")
        updates.check()
        self.call("POST", "/one/install", {"version": "1.1"})
        self.work()
        now = self.call("GET", "/one").json
        self.assertEqual(now["plugin"]["update"], "")
        back = self.call("POST", f"/one/versions/{now['versions'][1]['digest']}/use", etag=now["plugin"]["etag"])
        self.assertEqual(back.json["update"], "1.1")

    def test_a_source_that_does_not_answer(self) -> None:
        self.install("one")
        self.install("two")
        self.internet.wheel("one", "1.1")
        updates.check()
        listed = self.internet.lists.pop("one")
        self.internet.wheel("two", "1.5")
        self.a_day_later()
        one, two = self.call("GET").json
        self.assertEqual((one["update"], one["check_error"], two["update"]), ("1.1", "there is no package one", "1.5"))
        self.internet.lists["one"] = listed
        self.assertEqual(self.call("POST", "/check").json[0]["check_error"], "")

    def test_a_release_on_github(self) -> None:
        content = wheel("tool", "1.0", scripts="tool = tool:main", files={"tool.py": ""})
        self.internet.files["https://files.example/tool-1.0-py3-none-any.whl"] = content
        asset = {"name": "tool-1.0-py3-none-any.whl", "browser_download_url": "https://files.example/tool-1.0-py3-none-any.whl", "size": len(content)}
        self.release("v1.0", assets=[asset])
        added = self.call("POST", "", {"source": {"kind": "github", "repository": "o/tool"}})
        self.assertEqual(added.status, 202, added.text)
        self.work()
        self.release("v1.1")
        self.release("v2.0", prerelease=True)
        updates.check()
        self.assertEqual(self.found(), {"o-tool": "1.1"})

    def test_a_repository_is_read_again_only_when_asked_or_old(self) -> None:
        def tool(number: str) -> bytes:
            about = f'{{"identifier": "org.example.tool", "name": "Tool", "type": "plugin", "versions": [{{"version": "{number}"}}]}}'
            return zipped({"metadata.json": about, "plugins/tool.py": "if __name__ == '__main__': pass"})

        first = tool("1.0")
        self.internet.files["https://files.example/tool-1.0.zip"] = first
        self.publish(package("Tool", version("1.0", first)))
        source = {"kind": "repository", "repository": "https://repository.kicad.org/repository.json", "identifier": "org.example.tool"}
        self.repo("GET", "/plugins")
        self.call("POST", "", {"source": source})
        self.work()
        self.publish(package("Tool", version("1.0", first), version("1.1"), version("2.0", kicad_version="10.99"), version("3.0", status="testing")))
        updates.check()
        self.assertEqual(self.found(), {"org-example-tool": ""})
        self.assertEqual(self.call("POST", "/check").json[0]["update"], "1.1")

    def test_another_kicad(self) -> None:
        self.install("one")
        with self.connect() as conn:
            conn.execute("UPDATE ws_plugin_versions SET about = jsonb_set(about, '{kicad}', '[\"9.0\", \"10.99\"]')")
        self.assertEqual(self.call("GET").json[0]["problem"], "")
        with mock.patch.object(use, "worker_kicad_version", lambda: "11.0.1"):
            self.assertEqual(self.call("GET").json[0]["problem"], "It is for KiCad 9.0 to 10.99, and this server has 11.0.1")

    def test_an_uploaded_or_removed_plugin_is_not_looked_for(self) -> None:
        self.upload("tool-1.0-py3-none-any.whl", wheel("tool", "1.0", files={"tool.py": ""}))
        self.work()
        one = self.install("one")
        self.call("DELETE", "/one", etag=one["etag"])
        self.assertEqual(updates.check(now=True), 0)
        self.assertEqual([one["id"] for one in store.listing()], ["tool"])


class LaterTests(unittest.TestCase):
    def test_versions_and_tags(self) -> None:
        for version_, than, expected in (
            ("1.10", "1.9", True), ("1.0", "1.0.0", False), ("1.0", "2.0rc1", False), ("", "1.0", False),
            ("nightly-2", "nightly-1", True), ("nightly-1", "nightly-1", False), ("", "nightly-1", False),
        ):
            with self.subTest(version_, than=than):
                self.assertEqual(online.later(version_, than), expected)


if __name__ == "__main__":
    unittest.main()
