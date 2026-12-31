#!/usr/bin/env python3
"""The published versions of the KiCad plugin and its agent.

A push to ``dev`` that changes the plugin publishes it as ``kicad-plugin-v<version>``
(``.github/workflows/build-plugin.yml``), and the backend image takes that version with it, so every
Prism server can offer it to KiCad.

    python scripts/kicad_plugin_release.py check --since <ref>   # changed files need a new version
    python scripts/kicad_plugin_release.py fetch --dest <dir>    # the zips of this version, verified

Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION_FILE = "tools/kicad_plugin/version.py"
# What ends up in the zips. A change here reaches nobody without a new version.
SHIPPED = (
    "tools/kicad_plugin",
    "tools/prism_agent",
    "tools/agent_main.py",
    "tools/build_agent.py",
    "tools/package_plugin.py",
    "backend/app/services/kicad_noise_service.py",
)
RELEASES = "https://github.com/krishna-swaroop/KiCAD-Prism/releases/download"
CHECKSUMS = "SHA256SUMS"


def read_version(source: str) -> str:
    match = re.search(r'^VERSION\s*=\s*"([^"]+)"', source, re.M)
    if not match:
        raise SystemExit(f"{VERSION_FILE} has no VERSION")
    return match[1]


def _number(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", version))


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True, encoding="utf-8").stdout


def check(since: str) -> int:
    changed = _git("diff", "--name-only", since, "HEAD", "--", *SHIPPED).split()
    old = read_version(_git("show", f"{since}:{VERSION_FILE}"))
    new = read_version(_git("show", f"HEAD:{VERSION_FILE}"))
    if not changed or _number(new) > _number(old):
        print(f"KiCad plugin {new}: nothing to do" if not changed else f"KiCad plugin {old} -> {new}")
        return 0
    print(f"::error::The KiCad plugin or its agent changed, but the version is still {new}. "
          f"Raise VERSION in {VERSION_FILE} and copy the file to tools/prism_agent/version.py. "
          "Without a new version nobody receives the change.")
    print("Changed files:", *changed, sep="\n  ")
    return 1


def _download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "prism-kicad-plugin"})
    with urllib.request.urlopen(request, timeout=300) as response:
        return response.read()


def fetch(dest: Path, version_file: Path, cache: Path | None, required: bool) -> int:
    dest.mkdir(parents=True, exist_ok=True)
    version = read_version(version_file.read_text(encoding="utf-8"))
    release = f"{RELEASES}/kicad-plugin-v{version}"
    try:
        listed = [line.split() for line in _download(f"{release}/{CHECKSUMS}").decode().splitlines() if line.strip()]
        for digest, name in listed:
            if not re.fullmatch(r"kicad-prism-[\w.-]+\.zip", name):
                raise SystemExit(f"{CHECKSUMS} lists an unexpected file: {name}")
            kept = cache / name if cache else None
            if kept and kept.is_file() and hashlib.sha256(kept.read_bytes()).hexdigest() == digest:
                shutil.copyfile(kept, dest / name)
                continue
            content = _download(f"{release}/{name}")
            if hashlib.sha256(content).hexdigest() != digest:
                raise SystemExit(f"{name} does not match its checksum")
            (dest / name).write_bytes(content)
            if kept:
                kept.write_bytes(content)
    except OSError as error:
        # A version is published a few minutes after it lands on dev, and a fork has none of its own.
        print(f"KiCad plugin {version} is not available: {error}", file=sys.stderr)
        for partial in dest.glob("*.zip"):
            partial.unlink()
        return 1 if required else 0
    print(f"KiCad plugin {version}: {len(listed)} files")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    checking = commands.add_parser("check")
    checking.add_argument("--since", required=True, help="the commit or tag to compare with")
    fetching = commands.add_parser("fetch")
    fetching.add_argument("--dest", required=True, type=Path)
    fetching.add_argument("--version-file", type=Path, default=ROOT / VERSION_FILE)
    fetching.add_argument("--cache", type=Path, help="keep the zips here between runs")
    fetching.add_argument("--required", action="store_true", help="fail when the version is not published")
    args = parser.parse_args()
    if args.command == "check":
        return check(args.since)
    return fetch(args.dest, args.version_file, args.cache, args.required)


if __name__ == "__main__":
    raise SystemExit(main())
