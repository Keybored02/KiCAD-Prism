"""The plugins that someone installed in Prism and made files with, from ``tested.json``.

It is only advice. A plugin that isn't in the list may work as well, and nothing
is refused because of it. For the ones that are, Prism knows what their author's
page says and the package doesn't: which file is the command, which packages have
to be added, and that KiKit's command is in another package than its KiCad plugin.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from functools import cache
from pathlib import Path
from typing import Any

from app.services.plugins import store


@cache
def _listed() -> dict[str, dict[str, Any]]:
    listed = json.loads(Path(__file__).with_name("tested.json").read_text(encoding="utf-8"))
    return {
        one["identifier"]: {"kicad": listed["kicad"], "pypi": "", "extras": [], "starts": {}, "note": "", **one}
        for one in listed["plugins"]
    }


def of(identifier: str) -> dict[str, Any] | None:
    """What Prism knows of a plugin of KiCad's repository."""

    return _listed().get(identifier)


def of_source(source: Mapping[str, Any]) -> dict[str, Any] | None:
    """The same, from where it is installed."""

    if source["kind"] == "repository":
        return of(source["identifier"])
    if source["kind"] == "pypi":
        name = store.slug(source["package"])
        return next((one for one in _listed().values() if one["pypi"] and store.slug(one["pypi"]) == name), None)
    return None


def installed_as(identifier: str) -> str:
    """The id a plugin of a repository has in Prism."""

    known = of(identifier)
    return store.slug(known["pypi"] if known and known["pypi"] else identifier)


def best_source(source: Mapping[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    """Where to install it from to have its command, with the packages it needs and the commands to name."""

    known = of_source(source)
    if known is None:
        return dict(source), {}
    chosen = {"kind": "pypi", "package": known["pypi"]} if known["pypi"] else dict(source)
    return {**chosen, "extras": source.get("extras") or known["extras"]}, dict(known["starts"])
