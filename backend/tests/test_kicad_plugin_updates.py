"""Getting new versions of the KiCad plugin from its releases."""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import settings  # noqa: E402
from app.services import kicad_plugin_updates as updates  # noqa: E402
from app.services.kicad_plugin_repository import archives, published_folder  # noqa: E402


class KiCadPluginUpdateTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for target, name, value in (
            (settings, "KICAD_PROJECTS_ROOT", folder.name),
            (settings, "PRISM_KICAD_PLUGIN_UPDATES", True),
            (updates, "_read", self.read),
        ):
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.releases: list[dict] = []
        self.files: dict[str, bytes] = {}
        self.asked: list[str] = []

    def read(self, url: str) -> bytes:
        self.asked.append(url)
        return json.dumps(self.releases).encode() if url == updates.RELEASES else self.files[url]

    def publish(self, tag: str, *names: str, **state: bool) -> None:
        contents = {name: f"{tag} {name}".encode() for name in names}
        contents["SHA256SUMS"] = "".join(
            f"{hashlib.sha256(content).hexdigest()}  {name}\n" for name, content in contents.items()
        ).encode()
        self.files.update({f"https://files/{tag}/{name}": content for name, content in contents.items()})
        self.releases.append({
            "tag_name": tag, "draft": False, "prerelease": False, **state,
            "assets": [{"name": name, "browser_download_url": f"https://files/{tag}/{name}"} for name in contents],
        })

    def test_the_newest_version_replaces_the_one_before(self) -> None:
        self.publish("kicad-plugin-v0.9.0", "kicad-prism-0.9.0-linux.zip")
        self.assertEqual(updates.check(), ["kicad-prism-0.9.0-linux.zip"])
        added = published_folder().parent / "kicad-prism-0.8.0-own.zip"
        added.write_bytes(b"own")

        self.publish("kicad-plugin-v0.10.0", "kicad-prism-0.10.0-linux.zip", "kicad-prism-0.10.0-windows.zip")
        updates.check()
        self.assertEqual(
            sorted(archives()), ["kicad-prism-0.10.0-linux.zip", "kicad-prism-0.10.0-windows.zip", added.name]
        )
        self.asked.clear()
        self.assertEqual(updates.check(), [])
        self.assertFalse([url for url in self.asked if url.endswith(".zip")])

    def test_other_releases_are_not_the_plugin(self) -> None:
        self.publish("v5.5.0-alpha", "kicad-prism-9.0.0-linux.zip")
        self.publish("kicad-plugin-v2.0.0", "kicad-prism-2.0.0-linux.zip", prerelease=True)
        self.publish("kicad-plugin-v3.0.0", "kicad-prism-3.0.0-linux.zip", draft=True)
        self.assertEqual(updates.check(), [])

    def test_a_bad_or_unfinished_release_leaves_the_version_before(self) -> None:
        self.publish("kicad-plugin-v1.0.0", "kicad-prism-1.0.0-linux.zip")
        updates.check()
        self.publish("kicad-plugin-v1.1.0", "kicad-prism-1.1.0-linux.zip", "kicad-prism-1.1.0-windows.zip")
        self.files["https://files/kicad-plugin-v1.1.0/kicad-prism-1.1.0-windows.zip"] = b"other"
        with self.assertRaises(ValueError):
            updates.check()
        self.assertEqual(list(archives()), ["kicad-prism-1.0.0-linux.zip"])

        assets = self.releases[-1]["assets"]
        for arrived in (assets[:2], assets[1:]):
            self.releases[-1]["assets"] = arrived
            self.assertEqual(updates.check(), [])
        self.assertEqual(list(archives()), ["kicad-prism-1.0.0-linux.zip"])

    def test_a_server_can_stay_offline(self) -> None:
        with patch.object(settings, "PRISM_KICAD_PLUGIN_UPDATES", False):
            self.assertEqual(updates.check(), [])
        self.assertEqual(self.asked, [])


if __name__ == "__main__":
    unittest.main()
