"""Gerbers, drill files, BOM and positions of a release that a workflow makes.

They go where Prism's own would be, so a release has one set of each and every
reader finds it there: the viewer, the drawings, the supply check and a
manufacturer's pack. When the workflow's files can't be used, the release
keeps Prism's and a warning says why.
"""

from __future__ import annotations

import csv
import shutil
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

from app.release_studio.canonical import canonicalize
from app.release_studio.dossier import DossierError, canonicalizer_for
from app.release_studio.steps import STEP_CATALOGUE, WORKFLOW_SOURCE, StepOutput, StepSpec, gerber_manifest_gaps
from app.services import placement_service
from app.services.workflows.definition import WorkflowDefinition
from app.services.workflows.run import KeptFile, Report, title

#: The steps of a release a workflow can stand in for, as ``WorkflowKeep.replaces`` names them.
NAMES: Mapping[str, str] = {"gerbers": "Gerbers", "drill": "drill files", "bom": "BOM", "positions": "positions"}
_SPECS: Mapping[str, StepSpec] = {spec.step_id: spec for spec in STEP_CATALOGUE if spec.step_id in NAMES}
#: What the files of a set are: the one it needs first, then what may come with it.
_TYPES = {"gerbers": ("gerber", "gbrjob"), "drill": ("excellon",)}


class _Unusable(Exception):
    """Why a workflow's files can't be the release's."""


@dataclass(slots=True)
class Taken:
    #: The step outputs that replace Prism's, by step.
    outputs: dict[str, StepOutput] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    #: The workflow's files that are now the release's, and the ones that are in neither place.
    moved: set[str] = field(default_factory=set)
    left_out: set[str] = field(default_factory=set)


def replaced_by(definition: WorkflowDefinition, turned_off: Sequence[str]) -> list[str]:
    """What the workflow makes in place of a release's own files, in the order of ``NAMES``."""

    made = {keep.replaces for step in definition.steps if step.id not in turned_off for keep in step.keep}
    return [kind for kind in NAMES if kind in made]


def take(
    definition: WorkflowDefinition,
    report: Report,
    *,
    kinds: Sequence[str],
    more_files: bool,
    variant: str,
    made_by: str,
    version: int,
    folder: Path,
    output_root: Path,
) -> Taken:
    """Move the files of ``kinds`` from ``folder`` to where a release has them.

    ``variant`` is the release's. Files made for another one stay the workflow's.
    Without ``more_files`` nothing else is kept.
    """

    taken = Taken()
    for kind in kinds:
        files = [file for file in report.files if file.replaces == kind and file.variant in ("", variant)]
        try:
            _all_done(definition, report, kind, variant)
            contents = _contents(kind, files, folder)
        except _Unusable as problem:
            taken.warnings.append(f"{definition.name}: {problem}. The release has Prism's own {NAMES[kind]}")
            # Kept beside Prism's, they would be a second set.
            taken.left_out |= {file.path for file in files}
            continue
        taken.moved |= contents.used
        taken.outputs[kind] = _output(kind, contents.files, made_by, version, output_root)
    for file in report.files:
        # What Prism or another workflow makes for this release would be a second set.
        second = file.replaces and file.replaces not in kinds and file.variant in ("", variant)
        if file.path not in taken.moved and (second or not more_files):
            taken.left_out.add(file.path)
    for path in taken.moved | taken.left_out:
        (folder / path).unlink()
    return taken


def positions_of(output: StepOutput | None) -> list[placement_service.Part]:
    """The parts of a release's position file, or none when it hasn't one that can be read."""

    if output is None or not output.files:
        return []
    try:
        return placement_service.parse_positions(output.files[0].read_text(encoding="utf-8-sig"))[0]
    except (OSError, UnicodeDecodeError, placement_service.PlacementError):
        return []


def notes(outputs: Mapping[str, StepOutput], made: Mapping[str, str], vendors: Mapping[str, str]) -> list[str]:
    """What to check when some of these files are a workflow's (``made``, by kind) and others are Prism's."""

    said = []
    # A panel moves the board, so all three have to come from the same one.
    others: dict[str, list[str]] = {}
    for kind in ("drill", "positions"):
        output = outputs.get(kind)
        if output is not None and output.files and made.get(kind) != made.get("gerbers"):
            others.setdefault(made.get(kind, "Prism"), []).append(NAMES[kind])
    for maker, names in others.items():
        said.append(
            f"The Gerbers are from {made.get('gerbers', 'Prism')} and the {' and '.join(names)} from {maker}. "
            "Check that they have the same origin"
        )
    if "positions" in made:
        count = Counter(part.ref for part in positions_of(outputs.get("positions")))
        repeated = [ref for ref, times in count.items() if times > 1]
        if repeated:
            said.append(
                f"The positions from {made['positions']} have {repeated[0]} {count[repeated[0]]} times"
                + (f", and {len(repeated) - 1} more parts repeated" if len(repeated) > 1 else "")
                + ". Check that the manufacturer accepts a whole panel"
            )
    if "bom" in made:
        said += [f"The {vendor} pack has Prism's own BOM, not the one from {made['bom']}" for vendor in vendors.values()]
    return said


@dataclass(slots=True)
class _Contents:
    #: Name in the release's folder, and content.
    files: dict[str, bytes]
    #: The paths these come from.
    used: set[str]


def _all_done(definition: WorkflowDefinition, report: Report, kind: str, variant: str) -> None:
    """Every step that makes a part of the set worked, for the release's variant."""

    for step in definition.steps:
        if not any(keep.replaces == kind for keep in step.keep):
            continue
        ran = [one for one in report.steps if one.id == step.id and one.variant in ("", variant)]
        if not ran:
            raise _Unusable(f"{step.name} didn't run for the variant of the release")
        if wrong := next((one for one in ran if one.status not in ("done", "off")), None):
            raise _Unusable(f"{title(step, wrong.variant)} didn't work")


def _contents(kind: str, files: Sequence[KeptFile], folder: Path) -> _Contents:
    if kind in _TYPES:
        return _set_of(kind, files, folder)
    # The positions of a jobset have no extension.
    tables = [file for file in files if Path(file.path).suffix.lower() in (".csv", "")]
    if not tables:
        raise _Unusable(f"the {NAMES[kind]} must be a CSV file")
    if kind == "bom" and len(tables) > 1:
        raise _Unusable("it made more than one BOM")
    try:
        table = _joined([(folder / file.path).read_bytes().decode("utf-8-sig") for file in tables])
        if kind == "positions":
            placement_service.parse_positions(table)
    except UnicodeDecodeError:
        raise _Unusable(f"the {NAMES[kind]} must be UTF-8 text") from None
    except (placement_service.PlacementError, csv.Error) as error:
        raise _Unusable(f"the {NAMES[kind]} can't be read: {error}") from None
    return _Contents({Path(_SPECS[kind].output_name).name: table.encode()}, {file.path for file in tables})


def _set_of(kind: str, files: Sequence[KeptFile], folder: Path) -> _Contents:
    """The Gerbers or drill files among ``files``. Anything else, like a drill map, stays the workflow's."""

    found = _Contents({}, set())
    types = set()
    for file in files:
        name = Path(file.path).name
        try:
            canonicalizer = canonicalizer_for(name, "")
        except DossierError:
            continue
        if canonicalizer not in _TYPES[kind]:
            continue
        if name in found.files:
            raise _Unusable(f"it made two files named {name}")
        content = (folder / file.path).read_bytes()
        try:
            canonicalize(canonicalizer, content)
        except Exception:  # noqa: BLE001 - whatever is wrong with it, a fab can't read it either
            raise _Unusable(f"{name} can't be read") from None
        found.files[name] = content
        found.used.add(file.path)
        types.add(canonicalizer)
    if _TYPES[kind][0] not in types:
        raise _Unusable(f"none of its files are {NAMES[kind]}")
    if kind == "gerbers":
        _listed, missing = gerber_manifest_gaps([folder / path for path in sorted(found.used)])
        if missing:
            raise _Unusable(f"its job file lists {', '.join(missing)}, which it didn't make")
    return found


def _joined(tables: Sequence[str]) -> str:
    """One table. KiCad's jobset writes the positions of each side to a file of its own."""

    rows = [[line for line in text.splitlines() if line.strip()] for text in tables]
    if not all(rows):
        raise _Unusable("a CSV file is empty")
    if any(table[0] != rows[0][0] for table in rows):
        raise _Unusable("its CSV files have different columns")
    if len(tables) == 1:
        return tables[0]
    return "\n".join([rows[0][0], *(line for table in rows for line in table[1:])]) + "\n"


def _output(kind: str, files: Mapping[str, bytes], made_by: str, version: int, output_root: Path) -> StepOutput:
    """The release's step, with the workflow's files in place of Prism's."""

    spec = _SPECS[kind]
    place = output_root / spec.output_name
    folder = place if spec.output_kind == "dir" else place.parent
    if spec.output_kind == "dir":
        shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    for name, content in files.items():
        (folder / name).write_bytes(content)
    return StepOutput(
        step_id=kind,
        step_type=WORKFLOW_SOURCE,
        normalized_argv=("prism", "workflow", made_by, str(version)),
        returncode=0,
        files=tuple(folder / name for name in sorted(files)),
        root=output_root,
        spec=spec,
        stdout=f"Made by the workflow {made_by}. The logs of its steps are beside this one.",
    )
