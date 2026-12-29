"""The project at one commit, as a workflow's commands see it.

The whole repository is staged, because a project can use a library beside its
own folder. The 3D models a board takes from the server's KiCad libraries are
staged too: the output runner can't see those libraries.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.services import kicad_libraries, kicad_variables, path_config_service, project_revision, project_service
from app.services.design_bundle import revision_key
from app.services.design_bundle.materialize import SourceUnavailable, materialize
from app.services.job_runtime import PermanentJobError
from app.services.output_runner.client import PROJECT_DIR
from app.services.workflows import builtin

_LIBRARIES = ".prism-libraries"
#: KiCad reads the STEP file beside a VRML model when it exports a solid.
_MODEL_SUFFIXES = (".step", ".stp", ".stpz", ".wrl", ".wrz")
_MODEL = re.compile(r'\(model\s+"((?:[^"\\]|\\.)*)"')
_REVISION = re.compile(r'\(title_block\b.{0,4000}?\(rev\s+"((?:[^"\\]|\\.)*)"\)', re.DOTALL)
_TITLE_BLOCK_WITHIN = 200_000


@dataclass(frozen=True, slots=True)
class Source:
    root: Path
    #: The project's folder and files, from ``root``. Empty when it has none.
    relative: str
    board: str
    schematic: str
    project: str
    jobset: str
    destinations: builtin.Jobset | None
    #: ``{name}``, ``{revision}``, ``{date}`` and ``{commit}``.
    facts: Mapping[str, str]
    environment: Mapping[str, str]
    notes: tuple[str, ...] = ()


def stage(project: Any, commit: str, root: Path, *, board: str = "", schematic: str = "") -> Source:
    """Write the repository at ``commit`` to ``root`` and find the project's files in it.

    ``board`` and ``schematic`` are paths in the repository, for a release that chose its own.
    """

    location = project_revision.locate(project)
    notes = _write_tree(location.repo_root, commit, root)
    folder = root / location.relative_path
    if not folder.is_dir():
        raise PermanentJobError("The project isn't in this commit", code="project-not-in-commit")
    anchor = project_service.project_anchor(project)
    paths = path_config_service.resolve_paths(
        str(folder), project_service.path_config_for(project), anchor=anchor, repo_root=str(root)
    )
    project_file = folder / anchor if anchor and anchor.endswith(".kicad_pro") else None
    if project_file is None or not project_file.is_file():
        project_file = next(iter(sorted(folder.glob("*.kicad_pro"))), None)
    if project_file is None:
        raise PermanentJobError("The project has no .kicad_pro file in this commit", code="project-not-in-commit")

    def inside(path: str | Path | None) -> str:
        return Path(path).relative_to(root).as_posix() if path else ""

    paths.pcb = _chosen(root, folder, board) or paths.pcb
    paths.schematic = _chosen(root, folder, schematic) or paths.schematic
    if board and (beside := Path(paths.pcb).with_suffix(".kicad_pro")).is_file():
        project_file = beside
    text = _text_variables(project_file)
    return Source(
        root=root,
        relative=location.relative_path,
        board=inside(paths.pcb),
        schematic=inside(paths.schematic),
        project=inside(project_file),
        jobset=inside(paths.jobset_path),
        destinations=builtin.read_jobset(paths.jobset_path),
        facts={
            "name": project_file.stem,
            "revision": _revision((paths.pcb, paths.schematic), text),
            "date": _git(location.repo_root, "show", "-s", "--format=%cs", commit),
            "commit": commit[:7],
        },
        environment=_stage_models(root, paths.pcb, text),
        notes=notes,
    )


def _chosen(root: Path, folder: Path, wanted: str) -> str | None:
    """A file named from the repository, or from the project's folder as a release may do."""

    if not wanted:
        return None
    for start in (root, folder):
        path = (start / wanted).resolve()
        if path.is_relative_to(root.resolve()) and path.is_file():
            return str(root / path.relative_to(root.resolve()))
    raise PermanentJobError(f"{wanted} isn't in this commit", code="project-not-in-commit")


def _git(repo: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, check=True, text=True).stdout.strip()


def _write_tree(repo: Path, commit: str, root: Path) -> tuple[str, ...]:
    """Every file of the commit, with Git LFS and submodules. What a design doesn't need may be missing."""

    entries, notes = [], []
    for entry in revision_key.commit_listing(repo, commit)[1]:
        kind = revision_key.KIND_BY_MODE.get((entry.mode, entry.type), "")
        path = entry.path.decode("utf-8", "replace")
        if kind == "symlink" or not revision_key.is_repo_path(path):
            notes.append(f"{ascii(path)}: a link or a name Prism can't use, not staged")
            continue
        category = revision_key.category_of(entry.path.rsplit(b"/", 1)[-1], kind)
        # "model-3d" is the category that may be left out, here also right for a file that isn't part of the design.
        entries.append({"path": path, "object_id": entry.object_id, "kind": kind, "category": category or "model-3d"})
    try:
        written = materialize(repo, {"entries": entries, "config": {}}, root)
    except SourceUnavailable as error:
        raise PermanentJobError(f"The project's files aren't all here: {error}", code="source-unavailable") from error
    notes += [f"{path}: its Git LFS content isn't on the server, not staged" for path in written.unavailable_models]
    notes += [f"{path}: a submodule that isn't on the server, not staged" for path in written.unavailable_gitlinks]
    return tuple(notes)


def _text_variables(project_file: Path) -> dict[str, str]:
    try:
        return kicad_variables.project_text_variables(json.loads(project_file.read_text(encoding="utf-8")))
    except (OSError, ValueError, RecursionError):
        return {}


def _revision(documents: tuple[str | None, ...], text: Mapping[str, str]) -> str:
    """The title block's revision, from the board or else from the schematic."""

    for document in filter(None, documents):
        with open(document, encoding="utf-8", errors="replace") as opened:
            found = _REVISION.search(opened.read(_TITLE_BLOCK_WITHIN))
        if found and (value := kicad_variables.expand(found[1].replace("\\", ""), text, lambda _name: None)):
            return value.strip()
    return ""


def _stage_models(root: Path, board: str | None, text: Mapping[str, str]) -> dict[str, str]:
    """Copy the library models the board names. The variables that say where, for the runner's commands."""

    if board is None:
        return {}
    libraries, environment = kicad_libraries.current(), {}
    for path in set(_MODEL.findall(Path(board).read_text(encoding="utf-8", errors="replace"))):
        expanded = kicad_variables.expand(path, text, libraries.folder_of)
        if expanded is None or "${" in expanded:
            continue
        for name in kicad_variables.variables_in(path, text):
            folder = libraries.folder_of(name)
            model = Path(expanded.replace("\\", "/"))
            if folder is None or not kicad_variables.inside(str(model), (folder,)):
                continue
            environment[name] = f"{PROJECT_DIR}/{_LIBRARIES}/{name}"
            for suffix in {model.suffix, *_MODEL_SUFFIXES}:
                file = model.with_suffix(suffix)
                if kicad_variables.inside(str(file), (folder,)) and file.is_file():
                    target = root / _LIBRARIES / name / file.relative_to(folder)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(file, target)
    return environment
