"""The version the package claims is the version the code reports.

It used to be a command-line argument that only reached metadata.json, so a build could
produce a zip PCM listed as 0.5.0 whose plugin told itself, and the server, that it was
0.4.0. Nothing failed: the panel showed the old number and the update check compared
the wrong one.

So the version is read from the source, and the plugin and agent are required to agree
with each other before anything is built.
"""

import importlib.util
import json
import sys
import zipfile
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent.parent


def _load_packager():
    """Import package_plugin without importing the plugin package it lives beside."""
    spec = importlib.util.spec_from_file_location(
        "package_plugin", TOOLS / "package_plugin.py"
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def packager():
    return _load_packager()


def test_the_version_comes_from_the_plugin_source(packager):
    """Read rather than imported: kicad_plugin imports pcbnew, which only exists
    inside KiCad, and the packager cannot import it either. That is why it parses the
    constant out of the file instead."""
    import re

    def constant(path: Path) -> str:
        text = path.read_text(encoding="utf-8")
        return re.search(r'^VERSION\s*=\s*"([^"]+)"', text, re.M).group(1)

    resolved = packager.resolve_version()
    assert resolved == constant(TOOLS / "kicad_plugin" / "version.py")
    assert resolved == constant(TOOLS / "prism_agent" / "version.py")


def test_a_plugin_and_agent_that_disagree_fail_the_build(packager, tmp_path, monkeypatch):
    """The one a person actually makes: bump one, forget the other.

    Caught here rather than in a user's version check, where it looks like the update
    mechanism is broken instead of like a release that was assembled wrong.
    """
    plugin_src = tmp_path / "kicad_plugin"
    agent_src = tmp_path / "prism_agent"
    plugin_src.mkdir()
    agent_src.mkdir()
    (plugin_src / "version.py").write_text('VERSION = "0.5.0"\n', encoding="utf-8")
    (agent_src / "version.py").write_text('VERSION = "0.4.0"\n', encoding="utf-8")

    monkeypatch.setattr(packager, "PLUGIN_SRC", plugin_src)
    monkeypatch.setattr(packager, "TOOLS", tmp_path)

    with pytest.raises(SystemExit, match="version mismatch"):
        packager.resolve_version()


def test_a_missing_version_is_an_error_not_a_blank(packager, tmp_path, monkeypatch):
    """Shipping an empty version would be worse than failing to ship."""
    plugin_src = tmp_path / "kicad_plugin"
    plugin_src.mkdir()
    (plugin_src / "version.py").write_text("# no version here\n", encoding="utf-8")
    monkeypatch.setattr(packager, "PLUGIN_SRC", plugin_src)

    with pytest.raises(SystemExit, match="couldn't find VERSION"):
        packager.resolve_version()


@pytest.fixture
def packages(packager, tmp_path):
    """{file name: ZipFile} from one agent binary per platform."""
    for artifact, (_platform, name, _label) in packager.PLATFORMS.items():
        (tmp_path / "binaries" / artifact).mkdir(parents=True)
        (tmp_path / "binaries" / artifact / name).write_bytes(b"agent")
    out = [
        packager.build_package("1.2.3", tmp_path / "binaries", tmp_path / "dist", artifact, kicad_11)
        for artifact in packager.PLATFORMS
        for kicad_11 in (False, True)
    ]
    return {path.name: zipfile.ZipFile(path) for path in out}


def test_kicad_11_gets_only_the_agent_and_its_button(packager, packages):
    new = {name: zf for name, zf in packages.items() if "-kicad11-" in name}
    assert len(new) == len(packager.PLATFORMS)
    for name, zf in new.items():
        binary = "prism-agent.exe" if "windows" in name else "prism-agent"
        assert set(zf.namelist()) == {
            "metadata.json",
            "plugins/icon.png",
            "plugins/plugin.json",
            f"plugins/{binary}",
            "resources/icon.png",
        }
        plugin = json.loads(zf.read("plugins/plugin.json"))
        action = plugin["actions"][0]
        assert plugin["runtime"] == {"type": "exec"}
        assert (action["entrypoint"], action["args"]) == (binary, ["--window"])
        assert zf.getinfo(f"plugins/{binary}").external_attr >> 16 == 0o100755


def test_no_kicad_is_offered_both(packages):
    """KiCad picks a version by its number alone, so the two must never overlap."""
    for name, zf in packages.items():
        version = json.loads(zf.read("metadata.json"))["versions"][0]
        if "-kicad11-" in name:
            assert (version["kicad_version"], version["runtime"]) == ("10.99", "ipc")
        else:
            assert (version["kicad_version"], version["kicad_version_max"]) == ("8.0", "10.0")


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-v"]))
