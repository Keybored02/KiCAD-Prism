"""The ERC and DRC rules of a project at a revision, as its files give them.

KiCad keeps the severities, the board constraints, the net classes and the pin
conflicts in the ``.kicad_pro``, and the custom rules in the ``.kicad_dru`` beside
it. This module only reads them, from git: nothing runs and no bundle is needed.
A rule the file does not name has KiCad's default, which is not guessed here.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Mapping

from app.services import project_revision
from app.services.design_bundle import effective_config, revision_key
from app.services.workspace_service import workspace

#: KiCad's pin types, in the order of the ``erc.pin_map`` matrix.
PIN_TYPES = (
    "Input", "Output", "Bidirectional", "Tri-state", "Passive", "Free", "Unspecified",
    "Power input", "Power output", "Open collector", "Open emitter", "Unconnected",
)
PIN_SEVERITIES = {1: "warning", 2: "error"}
CLASS_VALUES = (
    "clearance", "track_width", "via_diameter", "via_drill", "diff_pair_width", "diff_pair_gap",
)
#: Custom rules are text for a person to read; a longer file is cut.
MAX_CUSTOM_RULES = 200_000


def read(project: Any, commit: str) -> dict[str, Any]:
    """The rules of ``project`` at ``commit``, a full commit id."""

    row = workspace.get_project_by_id(str(project.id)) or {}
    repo = project_revision.locate(project).repo_root
    config = effective_config.key_at_commit(repo, effective_config.ProjectRef.from_row(row), commit).config or {}
    files = _Files(repo, commit)
    drc_file, drc = files.settings(config.get("board"), config.get("project_file"))
    erc_file, erc = files.settings(config.get("root_schematic"), config.get("project_file"))
    design = _mapping(_mapping(drc.get("board")).get("design_settings"))
    electrical = _mapping(erc.get("erc"))
    custom_file = str(Path(drc_file).with_suffix(".kicad_dru").as_posix()) if drc_file else None
    custom = files.text(custom_file)
    return {
        "commit": commit,
        "erc": {
            "file": erc_file,
            "severities": _severities(electrical),
            "pinConflicts": _pin_conflicts(electrical.get("pin_map")),
        },
        "drc": {
            "file": drc_file,
            "severities": _severities(design),
            "constraints": _constraints(design.get("rules")),
            "netClasses": _net_classes(_mapping(drc.get("net_settings"))),
            "customFile": custom_file if custom is not None else None,
            "customRules": custom[:MAX_CUSTOM_RULES] if custom is not None else None,
        },
    }


class _Files:
    """The repository's files at one commit."""

    def __init__(self, repo: Path, commit: str) -> None:
        self._repo = repo
        self._commit = commit

    def text(self, path: str | None) -> str | None:
        if not path:
            return None
        try:
            return revision_key.read_blob(self._repo, f"{self._commit}:{path}").decode("utf-8", errors="replace")
        except revision_key.RevisionKeyError:
            return None

    def settings(self, document: str | None, project_file: str | None) -> tuple[str | None, dict[str, Any]]:
        """The project file KiCad reads for ``document``: the one with its name, else the project's own."""

        named = str(Path(document).with_suffix(".kicad_pro").as_posix()) if document else None
        for path in dict.fromkeys((named, project_file)):
            text = self.text(path)
            if text is None:
                continue
            try:
                return path, _mapping(json.loads(text))
            except ValueError:
                return path, {}
        return None, {}


def _mapping(value: Any) -> dict[str, Any]:
    return dict(value) if isinstance(value, Mapping) else {}


def _severities(settings: Mapping[str, Any]) -> dict[str, str]:
    found = _mapping(settings.get("rule_severities"))
    return {str(rule): severity for rule, severity in sorted(found.items()) if isinstance(severity, str)}


def _constraints(value: Any) -> dict[str, float | bool]:
    """KiCad's board constraints by its own names: mm, a count, or on and off."""

    return {str(name): number for name, number in sorted(_mapping(value).items()) if isinstance(number, (int, float))}


def _pin_conflicts(value: Any) -> list[dict[str, Any]]:
    """The pairs of pin types that ERC reports when they meet."""

    rows = value if isinstance(value, list) else []
    found = []
    for first, row in enumerate(rows[: len(PIN_TYPES)]):
        for second, level in enumerate(row[: first + 1] if isinstance(row, list) else ()):
            severity = PIN_SEVERITIES.get(level) if isinstance(level, int) else None
            if severity:
                found.append({"pins": [PIN_TYPES[second], PIN_TYPES[first]], "severity": severity})
    return found


def _net_classes(settings: Mapping[str, Any]) -> list[dict[str, Any]]:
    classes = settings.get("classes")
    return [
        {"name": str(item.get("name") or ""), **{key: _number(item.get(key)) for key in CLASS_VALUES}}
        for item in (classes if isinstance(classes, list) else ())
        if isinstance(item, Mapping)
    ]


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None
