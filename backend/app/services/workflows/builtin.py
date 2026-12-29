"""The three workflows every project has: Design, Manufacturing and Render.

With a jobset, each one runs the destination Prism has always run. Without it,
or without that destination, it has one step for each file, with the settings
Release Studio uses. A project changes them like any other workflow.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from typing import Any

from app.release_studio.jobset import WORKFLOW_OUTPUT_IDS
from app.services.workflows.definition import MAX_TIMEOUT_SECONDS, WorkflowDefinition, WorkflowKeep, WorkflowStep

_MAX_JOBSET_BYTES = 5 * 1024 * 1024
_DESTINATION_ID = re.compile(r"[0-9A-Za-z-]{1,64}")
_TEXT_VARIABLE = re.compile(r"\$\{[^}]*\}")


@dataclass(frozen=True, slots=True)
class Destination:
    id: str
    name: str
    #: What it writes, as ``WorkflowKeep.files`` says it.
    files: str


@dataclass(frozen=True, slots=True)
class Jobset:
    file: str
    destinations: tuple[Destination, ...]


@dataclass(frozen=True, slots=True)
class _Builtin:
    name: str
    description: str
    save_to: str
    domain: str
    steps: tuple[WorkflowStep, ...]


def _step(step_id: str, name: str, command: str, files: str, to: str, domain: str, **fields: Any) -> WorkflowStep:
    return WorkflowStep(
        id=step_id,
        name=name,
        command=f"kicad-cli {command}",
        keep=[WorkflowKeep(files=files, to=to, domain=domain)],
        timeout_seconds=MAX_TIMEOUT_SECONDS,
        **fields,
    )


def _render(side: str, name: str) -> WorkflowStep:
    return _step(
        side,
        name,
        f"pcb render --side {side} --perspective --width 3840 --height 2160 --output {{out}}/{side}.png {{board}}",
        f"{side}.png",
        f"{name.replace(' ', '-')}.png",
        "documentation",
    )


BUILTINS: Mapping[str, _Builtin] = MappingProxyType(
    {
        "design": _Builtin(
            "Design Outputs",
            "Schematics, netlists and BOMs",
            "design",
            "documentation",
            (
                _step(
                    "schematic",
                    "Schematic PDF",
                    "sch export pdf --output {out}/schematic.pdf {schematic}",
                    "schematic.pdf",
                    "{name}-schematic.pdf",
                    "documentation",
                ),
                _step(
                    "bom",
                    "BOM",
                    "sch export bom --output {out}/bom.csv {schematic}",
                    "bom.csv",
                    "{name}-bom.csv",
                    "assembly",
                ),
                _step(
                    "netlist",
                    "Netlist",
                    "sch export netlist --output {out}/netlist.net {schematic}",
                    "netlist.net",
                    "{name}.net",
                    "documentation",
                ),
                _step(
                    "layout",
                    "Layout PDF",
                    "pcb export pdf --mode-multipage --layers '*.Cu,*.SilkS' --common-layers Edge.Cuts "
                    "--output {out}/layout.pdf {board}",
                    "layout.pdf",
                    "Layout/{name}-layout.pdf",
                    "documentation",
                ),
                _step(
                    "model",
                    "3D model",
                    "pcb export step --subst-models --output {out}/board.step {board}",
                    "board.step",
                    "3DModel/{name}.step",
                    "documentation",
                ),
            ),
        ),
        "manufacturing": _Builtin(
            "Manufacturing Outputs",
            "Gerbers, drill files and part positions",
            "manufacturing",
            "bare_board",
            (
                _step(
                    "gerbers", "Gerbers", "pcb export gerbers --output {out}/ {board}", "*", "Gerbers/", "bare_board"
                ),
                _step(
                    "drill",
                    "Drill files",
                    "pcb export drill --format excellon --excellon-units mm --output {out}/ {board}",
                    "*",
                    "Drill/",
                    "bare_board",
                ),
                _step(
                    "odb",
                    "ODB++",
                    "pcb export odb --output {out}/odb.zip {board}",
                    "odb.zip",
                    "{name}-odb.zip",
                    "bare_board",
                ),
                _step(
                    "ipcd356",
                    "IPC-D-356 netlist",
                    "pcb export ipcd356 --output {out}/netlist.ipc {board}",
                    "netlist.ipc",
                    "{name}.ipc",
                    "bare_board",
                ),
                _step(
                    "positions",
                    "Positions",
                    "pcb export pos --format csv --units mm --side both --output {out}/positions.csv {board}",
                    "positions.csv",
                    "XY-Data/{name}-all-pos.csv",
                    "assembly",
                ),
                _step(
                    "bom",
                    "BOM",
                    "sch export bom --output {out}/bom.csv {schematic}",
                    "bom.csv",
                    "BOM/{name}-BoM.csv",
                    "assembly",
                ),
                _step(
                    "schematic",
                    "Schematic PDF",
                    "sch export pdf --output {out}/schematic.pdf {schematic}",
                    "schematic.pdf",
                    "{name}-schematic.pdf",
                    "documentation",
                ),
                _step(
                    "drc",
                    "DRC",
                    "pcb drc --format json --severity-all --schematic-parity --output {out}/drc.json {board}",
                    "drc.json",
                    "DRC/{name}.json",
                    "bare_board",
                ),
            ),
        ),
        "render": _Builtin(
            "3D Renders",
            "Ray-traced images of the board",
            "renders",
            "documentation",
            (
                _render("top", "Top View"),
                _render("bottom", "Bottom View"),
            ),
        ),
    }
)


def read_jobset(path: str | Path | None) -> Jobset | None:
    """The jobset's destinations, or None when the project has none Prism can read."""

    if not path:
        return None
    file = Path(path)
    try:
        if file.stat().st_size > _MAX_JOBSET_BYTES:
            return None
        outputs = json.loads(file.read_text(encoding="utf-8"))["outputs"]
        found = tuple(_destination(output) for output in outputs if _DESTINATION_ID.fullmatch(str(output.get("id"))))
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return None
    return Jobset(file.name, found)


def _destination(output: Mapping[str, Any]) -> Destination:
    settings = output.get("settings")
    path = str(settings.get("output_path") or "") if isinstance(settings, dict) else ""
    path = _TEXT_VARIABLE.sub("*", path.replace("\\", "/")).removeprefix("./").strip("/")
    if not path or path == "." or ".." in path.split("/") or len(path) > 200 or re.search(r"[{}:]", path):
        path = ""  # The project's own folder, or one this can't describe: keep every new file.
    files = path if path and output.get("type") == "archive" else f"{path}/**" if path else "**"
    return Destination(output["id"], str(output.get("description") or "")[:120] or output["id"], files)


def default(kind: str, jobset: Jobset | None) -> WorkflowDefinition:
    """Prism's own version of a workflow, for a project with this jobset."""

    wanted = WORKFLOW_OUTPUT_IDS[kind]
    destination = next((found for found in jobset.destinations if found.id == wanted), None) if jobset else None
    if destination is None:
        return separate_steps(kind)
    builtin = BUILTINS[kind]
    return _definition(
        builtin,
        [
            _step(
                "jobset",
                "KiCad jobset",
                f"jobset run -f {{jobset}} --output {destination.id} {{project}}",
                destination.files,
                "",
                builtin.domain,
                in_project=True,
            ),
        ],
    )


def prism_step(name: str) -> WorkflowStep:
    """The step that makes ``{prism.…}`` when no release has made it."""

    wanted = name.removeprefix("prism.")
    return next(step for step in BUILTINS["manufacturing"].steps if step.id == wanted)


def prism_file(name: str) -> str:
    """The file ``{prism.…}`` names, or an empty string when it names a folder."""

    made = prism_step(name).keep[0].files
    return "" if made == "*" else made


def separate_steps(kind: str) -> WorkflowDefinition:
    return _definition(BUILTINS[kind], list(BUILTINS[kind].steps))


def _definition(builtin: _Builtin, steps: list[WorkflowStep]) -> WorkflowDefinition:
    return WorkflowDefinition(name=builtin.name, description=builtin.description, save_to=builtin.save_to, steps=steps)
