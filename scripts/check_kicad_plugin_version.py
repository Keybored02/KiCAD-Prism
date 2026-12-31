#!/usr/bin/env python3
"""Refuse a change to the KiCad plugin or its agent that keeps a released version.

    python scripts/check_kicad_plugin_version.py --since origin/dev

The plugin has its own version, apart from Prism's. A new one is what publishes the plugin
(``.github/workflows/build-plugin.yml``) and what makes KiCad offer the update. Several changes
can share a version until it is released.

Standard library only.
"""

from __future__ import annotations

import argparse
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION_FILE = "tools/kicad_plugin/version.py"
# What ends up in the package. build-plugin.yml lists the same paths.
SHIPPED = (
    "tools/kicad_plugin",
    "tools/prism_agent",
    "tools/agent_main.py",
    "tools/build_agent.py",
    "tools/package_plugin.py",
    "backend/app/services/kicad_noise_service.py",
)


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True, encoding="utf-8").stdout


def version_at(ref: str) -> str:
    match = re.search(r'^VERSION\s*=\s*"([^"]+)"', _git("show", f"{ref}:{VERSION_FILE}"), re.M)
    if not match:
        raise SystemExit(f"{VERSION_FILE} has no VERSION at {ref}")
    return match[1]


def _number(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", version))


def check(since: str, released: str, remote: str) -> int:
    changed = _git("diff", "--name-only", since, "HEAD", "--", *SHIPPED).split()
    version = version_at("HEAD")
    if not changed:
        print(f"KiCad plugin {version}: no change")
        return 0
    # main holds released code. A version can also be released from dev, with its own tag.
    out = _number(version) <= _number(version_at(released)) or bool(
        _git("ls-remote", "--tags", remote, f"refs/tags/kicad-plugin-v{version}").strip()
    )
    if not out:
        print(f"KiCad plugin {version}: not released yet")
        return 0
    print(f"::error::The KiCad plugin or its agent changed, but version {version} is released already. "
          f"Raise VERSION in {VERSION_FILE} and copy the file to tools/prism_agent/version.py. "
          "Without a new version nobody receives the change.")
    print("Changed files:", *changed, sep="\n  ")
    return 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--since", required=True, help="the commit or tag to compare with")
    parser.add_argument("--released", default="origin/main", help="the branch with released code")
    parser.add_argument("--remote", default="origin", help="where the release tags are")
    args = parser.parse_args()
    return check(args.since, args.released, args.remote)


if __name__ == "__main__":
    raise SystemExit(main())
