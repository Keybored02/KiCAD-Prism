"""The three workflows every project has: Design, Manufacturing and Render.

With a jobset, each one runs the destination Prism has always run. Without it,
or without that destination, it has one step for each file, with the settings
Release Studio uses. A project changes them like any other workflow.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from itertools import takewhile
from pathlib import Path
from types import MappingProxyType
from typing import Any

from app.release_studio.jobset import WORKFLOW_OUTPUT_IDS
from app.services.workflows.definition import MAX_TIMEOUT_SECONDS, WorkflowDefinition, WorkflowKeep, WorkflowStep

_MAX_JOBSET_BYTES = 5 * 1024 * 1024
_DESTINATION_ID = re.compile(r"[0-9A-Za-z-]{1,64}")
_TEXT_VARIABLE = re.compile(r"\$\{[^}]*\}")
#: A path that can also be a folder of the project: no ``..``, and nothing that starts with a dot.
_PLAIN_PATH = re.compile(r"(?!.{100})(?:(?!\.)[\w .()+*-]+/)*(?!\.)[\w .()+*-]+", re.ASCII)


@dataclass(frozen=True, slots=True)
class Destination:
    id: str
    name: str
    #: What it writes, as ``WorkflowKeep.files`` says it.
    files: str
    #: The Gerbers, drill files, BOM and positions among them.
    sources: tuple[WorkflowKeep, ...] = ()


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


def _step(
    step_id: str, name: str, command: str, files: str, to: str, domain: str, *, replaces: str = "", **fields: Any
) -> WorkflowStep:
    return WorkflowStep(
        id=step_id,
        name=name,
        command=f"kicad-cli {command}",
        keep=[WorkflowKeep(files=files, to=to, domain=domain, replaces=replaces)],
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
                    "gerbers",
                    "Gerbers",
                    "pcb export gerbers --output {out}/ {board}",
                    "*",
                    "Gerbers/",
                    "bare_board",
                    replaces="gerbers",
                ),
                _step(
                    "drill",
                    "Drill files",
                    "pcb export drill --format excellon --excellon-units mm --output {out}/ {board}",
                    "*",
                    "Drill/",
                    "bare_board",
                    replaces="drill",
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
                    replaces="positions",
                ),
                _step(
                    "bom",
                    "BOM",
                    "sch export bom --output {out}/bom.csv {schematic}",
                    "bom.csv",
                    "BOM/{name}-BoM.csv",
                    "assembly",
                    replaces="bom",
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
        content = json.loads(file.read_text(encoding="utf-8"))
        jobs = {str(job["id"]): job for job in content.get("jobs") or [] if isinstance(job.get("settings"), dict)}
        found = tuple(
            _destination(output, jobs)
            for output in content["outputs"]
            if _DESTINATION_ID.fullmatch(str(output.get("id")))
        )
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return None
    return Jobset(file.name, found)


def _path(text: Any) -> str:
    return _TEXT_VARIABLE.sub("*", str(text or "").replace("\\", "/")).removeprefix("./")


def _destination(output: Mapping[str, Any], jobs: Mapping[str, Mapping[str, Any]]) -> Destination:
    settings = output.get("settings")
    path = _path(settings.get("output_path")).strip("/") if isinstance(settings, dict) else ""
    if not path or path == "." or ".." in path.split("/") or len(path) > 200 or re.search(r"[{}:]", path):
        path = ""  # The project's own folder, or one this can't describe: keep every new file.
    files = path if path and output.get("type") == "archive" else f"{path}/**" if path else "**"
    chosen = [jobs[job] for job in output.get("only") or jobs if job in jobs]
    return Destination(
        output["id"],
        str(output.get("description") or "")[:120] or output["id"],
        files,
        _sources(files, chosen) if files.endswith("/**") else (),
    )


def _sources(files: str, jobs: Sequence[Mapping[str, Any]]) -> tuple[WorkflowKeep, ...]:
    """Where a destination's jobs write the files a release needs.

    One that can't be told from its job's settings is left out, as is one made by two jobs.
    """

    found = []
    # The files with a name of their own come first: Gerbers and drill files are often in one folder.
    for job_type, replaces, domain, names in (
        ("sch_export_bom", "bom", "assembly", _bom_file),
        ("pcb_export_pos", "positions", "assembly", _position_files),
        ("pcb_export_drill", "drill", "bare_board", _drill_files),
        ("pcb_export_gerbers", "gerbers", "bare_board", _gerber_files),
    ):
        wanted = [job["settings"] for job in jobs if job.get("type") == job_type]
        name = names(wanted[0]) if len(wanted) == 1 else ""
        if not name or not _PLAIN_PATH.fullmatch(name):
            continue
        pattern = f"{files.removesuffix('**')}{name}"
        above = _fixed_folders(pattern)[len(_fixed_folders(files)) :]
        to = "".join(f"{part}/" for part in above)
        found.append(WorkflowKeep(files=pattern, to=to, domain=domain, replaces=replaces))
    return tuple(found)


def _fixed_folders(files: str) -> list[str]:
    return list(takewhile(lambda part: "*" not in part, files.split("/")[:-1]))


def _bom_file(settings: Mapping[str, Any]) -> str:
    name = _path(settings.get("output_filename"))
    return name if name.lower().endswith(".csv") else ""


def _position_files(settings: Mapping[str, Any]) -> str:
    name = _path(settings.get("output_filename"))
    # In a folder, KiCad 10 calls them "-top-pos" and "-bottom-pos", without an extension.
    return f"{name}*-pos*" if settings.get("format") == "csv" and (not name or name.endswith("/")) else ""


def _drill_files(settings: Mapping[str, Any]) -> str:
    return f"{_folder(settings)}*.drl" if settings.get("format") == "excellon" else ""


def _gerber_files(settings: Mapping[str, Any]) -> str:
    return f"{_folder(settings)}*"


def _folder(settings: Mapping[str, Any]) -> str:
    # KiCad gives the two jobs a different name for the same setting.
    folder = _path(settings.get("output_dir") or settings.get("output_filename")).strip("/")
    return f"{folder}/" if folder and folder != "." else ""


def default(kind: str, jobset: Jobset | None) -> WorkflowDefinition:
    """Prism's own version of a workflow, for a project with this jobset."""

    wanted = WORKFLOW_OUTPUT_IDS[kind]
    destination = next((found for found in jobset.destinations if found.id == wanted), None) if jobset else None
    if destination is None:
        return separate_steps(kind)
    builtin = BUILTINS[kind]
    step = _step(
        "jobset",
        "KiCad jobset",
        f"jobset run -f {{jobset}} --output {destination.id} {{project}}",
        destination.files,
        "",
        builtin.domain,
        in_project=True,
    )
    # A file belongs to the first row that keeps it.
    sources = destination.sources if kind == "manufacturing" else ()
    return _definition(builtin, [step.model_copy(update={"keep": [*sources, *step.keep]})])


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
