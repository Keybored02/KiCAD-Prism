"""The repository KiCad installs the Prism plugin from."""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from starlette.requests import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.api import plugin  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.services import kicad_plugin_repository as repository  # noqa: E402

AGENTS = {
    "windows": "KiCad/10.0.4 (Windows 11 (build 26100), 64-bit edition;64 bit;64-bit) KiCad/Dec  1 2026 10:00:00",
    "linux": "KiCad/8.0.9-8.0.9-0~ubuntu24.04.1 (Linux 6.8.0-45-generic x86_64;64 bit;64-bit) KiCad/Dec",
    "mac": "KiCad/10.0.4 (macOS Version 15.1 (Build 24B83);64 bit;ARM 64-bit) KiCad/Dec",
    "intel mac": "KiCad/(10.0.4) (macOS Version 13.6 (Build 22G120);64 bit;64-bit) KiCad/Dec",
    "nightly": "KiCad/10.99.0-1234-gabcdef (Windows 11 (build 26100), 64-bit edition;64 bit;64-bit) KiCad/Dec",
}


class KiCadPluginRepositoryTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for name, value in (("KICAD_PROJECTS_ROOT", folder.name), ("PUBLIC_BASE_URL", "https://prism.example")):
            patcher = patch.object(settings, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.folder = Path(folder.name) / ".kicad-prism" / "kicad-plugin"
        self.image = Path(folder.name) / "image"
        included = patch.object(repository, "_FROM_IMAGE", self.image)
        included.start()
        self.addCleanup(included.stop)

    def put(self, label: str, system: str, version: str = "0.6.0", **more: str) -> Path:
        self.folder.mkdir(parents=True, exist_ok=True)
        archive = self.folder / f"kicad-prism-{version}-{label}.zip"
        described = {"version": version, "status": "stable", "kicad_version": "8.0", "platforms": [system], **more}
        with zipfile.ZipFile(archive, "w") as zipped:
            zipped.writestr("metadata.json", json.dumps({
                "$schema": "https://go.kicad.org/pcm/schemas/v1", "identifier": "app.prism", "name": "Prism", "versions": [described],
            }))
            zipped.writestr("plugins/prism-agent", label)
        return archive

    def request(self, user_agent: str = "") -> Request:
        return Request({"type": "http", "headers": [(b"user-agent", user_agent.encode())]})

    def offered(self, user_agent: str) -> list[str]:
        return [
            version["download_url"].rsplit("-", 1)[-1] if "macos" not in version["download_url"] else version["download_url"][-15:]
            for package in plugin.plugin_packages(self.request(user_agent))["packages"]
            for version in package["versions"]
        ]

    def test_each_kicad_sees_the_file_made_for_it(self) -> None:
        for label, system in (("windows", "windows"), ("linux", "linux"), ("macos-arm64", "macos"), ("macos-intel", "macos")):
            self.put(label, system, kicad_version_max="10.0")
        self.put("windows-kicad11", "windows", kicad_version="10.99")

        self.assertEqual(self.offered(AGENTS["windows"]), ["windows.zip"])
        self.assertEqual(self.offered(AGENTS["linux"]), ["linux.zip"])
        self.assertEqual(self.offered(AGENTS["mac"]), ["macos-arm64.zip"])
        self.assertEqual(self.offered(AGENTS["intel mac"]), ["macos-intel.zip"])
        self.assertEqual(self.offered(AGENTS["nightly"]), ["kicad11.zip"])
        self.assertEqual(len(self.offered("curl/8.5")), 5)

    def test_a_listed_version_carries_what_kicad_checks(self) -> None:
        archive = self.put("windows", "windows")
        (package,) = plugin.plugin_packages(self.request(AGENTS["windows"]))["packages"]
        (version,) = package["versions"]
        self.assertEqual(version["download_sha256"], hashlib.sha256(archive.read_bytes()).hexdigest())
        self.assertEqual(version["download_size"], archive.stat().st_size)
        self.assertEqual(version["download_url"], f"https://prism.example/api/plugin/packages/{archive.name}")
        self.assertEqual(Path(plugin.plugin_package(archive.name).path), archive)

    def test_older_versions_stay_and_the_list_date_moves(self) -> None:
        self.put("windows", "windows", version="0.5.0")
        first = repository.changed_at()
        self.put("windows", "windows")
        (package,) = plugin.plugin_packages(self.request(AGENTS["windows"]))["packages"]
        self.assertEqual([version["version"] for version in package["versions"]], ["0.5.0", "0.6.0"])
        self.assertGreaterEqual(plugin.plugin_repository(self.request())["packages"]["update_timestamp"], first)

    def test_a_server_without_the_plugin_gives_no_address(self) -> None:
        self.assertEqual(plugin.plugin_version(self.request())["repository_url"], "")
        self.assertEqual(plugin.plugin_packages(self.request(AGENTS["windows"])), {"packages": []})
        self.put("windows", "windows")
        self.assertEqual(
            plugin.plugin_version(self.request())["repository_url"], "https://prism.example/api/plugin/repository.json"
        )

    def test_the_image_brings_a_version_and_the_operator_can_add_or_replace(self) -> None:
        self.image.mkdir()
        included = self.put("windows", "windows").rename(self.image / "kicad-prism-0.6.0-windows.zip")
        self.assertEqual(Path(plugin.plugin_package(included.name).path), included)
        self.assertNotEqual(plugin.plugin_version(self.request())["repository_url"], "")

        self.put("windows", "windows", version="0.7.0")
        replaced = self.put("windows", "windows")
        (package,) = plugin.plugin_packages(self.request(AGENTS["windows"]))["packages"]
        self.assertEqual([version["version"] for version in package["versions"]], ["0.6.0", "0.7.0"])
        self.assertEqual(Path(plugin.plugin_package(included.name).path), replaced)

    def test_other_files_are_neither_listed_nor_served(self) -> None:
        self.put("windows", "windows")
        (self.folder / "broken.zip").write_bytes(b"not a zip")
        (self.folder.parent / "secret.zip").write_bytes(b"secret")
        self.assertEqual(self.offered(AGENTS["windows"]), ["windows.zip"])
        for name in ("../secret.zip", "secret.zip", "..\\secret.zip"):
            with self.assertRaises(HTTPException) as refused:
                plugin.plugin_package(name)
            self.assertEqual(refused.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
