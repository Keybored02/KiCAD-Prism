"""A project at one commit as a zip that opens in KiCad on another computer.

The package holds what the design names, not what its folder holds: the project
file, the board, every schematic reachable from the root one, the rules, the job
sets, the drawing sheets, and then the libraries and 3D models on request. Files
of the repository keep their place, so a ``${KIPRJMOD}/../libs`` path works
without a change. Only a file that comes from a library of this server, through a
path variable, gets a new place (``external/``) and a new path. With 3D models, the
parts the 3D tab draws come too, as a GLB next to the board: Prism's local preview
draws them, and has no libraries to find the models in.

Everything else is read at the commit, from Git. What cannot be included does not stop
the package: ``PACK.txt`` lists it. Only a missing file of the design itself does.
"""

from __future__ import annotations

import json
import logging
import os
import re
import tempfile
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import IO, Any, Iterable, Literal, Mapping, Optional, get_args

from app.core import errors
from app.release_studio.closure_models import unquote_token
from app.services import kicad_libraries, kicad_variables, project_revision, viewer_3d_bundle
from app.services.design_bundle.effective_config import ProjectRef, key_at_commit
from app.services.design_bundle.materialize import lfs_pointer
from app.services.design_bundle.revision_key import RevisionKeyError, git
from app.services.kicad_library_reader import iter_forms
from app.services.project_package_sources import FileUnavailable, Sources, folder_of, join

logger = logging.getLogger(__name__)

Contents = Literal["design", "libraries", "models"]
CONTENTS: tuple[Contents, ...] = get_args(Contents)

_CONTENTS_TEXT = {
    "design": "design only",
    "libraries": "design and libraries",
    "models": "design, libraries and 3D models",
}
_TABLES = {"sym-lib-table": "symbol library", "fp-lib-table": "footprint library"}
_VALUE = r'("(?:[^"\\]|\\.)*"|[^\s()"]+)'
_SHEET_FILE = re.compile(rf'\(property\s+"Sheet\s?file"\s+{_VALUE}')
_SIMULATION = re.compile(rf'\(property\s+"Sim\.Library"\s+{_VALUE}')
_SYMBOL = re.compile(r'\(lib_id\s+"([^":]+):')
_FOOTPRINT = re.compile(r'\((?:footprint|property\s+"Footprint")\s+"([^":]+):')
_MODEL = re.compile(rf"(\(model\s+){_VALUE}")
_URI = re.compile(rf"(\(uri\s+){_VALUE}")
#: Folders that come with KiCad, whatever its version: the other computer has its own.
_KICAD_FOLDER = re.compile(r"KICAD\d*_(SYMBOL|FOOTPRINT|TEMPLATE)_DIR|KISYSMOD")
_KICAD_MODELS = re.compile(r"KICAD\d*_3DMODEL_DIR|KISYS3DMOD")
_ELSEWHERE = re.compile(r"[/~]|[A-Za-z]:|file:", re.IGNORECASE)
#: What KiCad opens in place of a VRML model that is not there.
_STEP_SUFFIXES = (".step", ".stp", ".STEP", ".STP", ".stpz")
#: A package larger than this waits on disk while it is sent, not in memory.
_IN_MEMORY = 8 * 1024 * 1024


@dataclass
class Package:
    """The zip, at its start, and what to call it."""

    file: IO[bytes]
    size: int
    name: str
    commit: str


@dataclass(frozen=True)
class _Table:
    name: str
    type: str
    uri: str


@dataclass(frozen=True)
class _Place:
    """Where a path of the design leads: in the repository, or in a library of this server."""

    repository: Optional[str] = None
    outside: Optional[Path] = None
    #: The new path for the design, for a file of a library of this server.
    path: str = ""
    problem: str = ""


@dataclass
class _Contents:
    files: dict[str, Path | bytes] = field(default_factory=dict)
    missing: list[str] = field(default_factory=list)
    from_kicad: list[str] = field(default_factory=list)
    #: The path of the parts' GLB, when it is one of ``files``.
    parts: Optional[str] = None


def build(row: Mapping[str, Any], title: str, commit: Optional[str], contents: Contents) -> Package:
    """The package of the project of a workspace ``row``, at ``commit`` or at its default branch."""

    location = project_revision.locate(row)
    repo = location.repo_root
    wanted = commit or project_revision.default_ref(row)
    try:
        sha = project_revision.resolve_commit(location, wanted)
    except project_revision.RevisionNotFound as error:
        raise errors.NotFound(f"Commit not found: {wanted}") from error
    try:
        key = key_at_commit(repo, ProjectRef.from_row(row), sha)
    except RevisionKeyError as error:
        raise errors.Conflict("The files of this commit cannot be read", code="commit_unreadable") from error
    if key.key is None or key.config is None:
        raise errors.NotFound("This commit does not have the project's .kicad_pro file", code="project_absent")

    with tempfile.TemporaryDirectory(prefix="prism-package-", ignore_cleanup_errors=True) as folder:
        sources = Sources(repo, key.key.entries, Path(folder))
        try:
            collected = _Collector(sources, key.config, contents).collect()
        except FileUnavailable as error:
            raise errors.Conflict(
                f"{error.path} is not on this server. If it is a Git LFS file, sync the project and try again.",
                code="file_unavailable",
            ) from error
        if contents == "models" and key.config.get("board"):
            _add_parts(collected, str(row["id"]), sha, str(key.config["board"]))
        return _write(repo, sha, title, key.config, contents, collected)


def _add_parts(collected: _Contents, project_id: str, sha: str, board: str) -> None:
    """Put the board's parts next to it, as the GLB the 3D tab draws."""

    path = f"{board.removesuffix('.kicad_pcb')}.glb"
    if path in collected.files:
        return
    try:
        file, problem = viewer_3d_bundle.parts_file(project_id, sha)
    except Exception:  # noqa: BLE001 - the design opens in KiCad without it
        logger.warning("project package: could not read the 3D parts of %s", project_id, exc_info=True)
        file, problem = None, "it could not be read on this server"
    if file is None:
        collected.missing.append(f"Parts in 3D for Prism's local preview, {path}: {problem}.")
        return
    collected.files[path] = file
    collected.parts = path


class _Collector:
    def __init__(self, sources: Sources, config: Mapping[str, Any], contents: Contents) -> None:
        self._sources = sources
        self._contents = contents
        self._project_file = str(config["project_file"])
        self._folder = folder_of(self._project_file)
        self._board = config.get("board")
        self._root = config.get("root_schematic")
        self._libraries = kicad_libraries.current()
        self._out = _Contents()
        self._texts: dict[str, str] = {}
        self._variables: dict[str, str] = {}
        #: New paths by the path as the design writes it, for the board and the footprints.
        self._moved_models: dict[str, str] = {}
        external = "external"
        while sources.under(self._here(external)):
            external += "_"
        self._external = external

    def collect(self) -> _Contents:
        self._design()
        self._drawing_sheets()
        if self._contents == "design":
            self._out.missing.append("Libraries and 3D models: this download is the design only. KiCad reports them as missing.")
        else:
            self._library_tables()
            self._models()
        self._simulation_models()
        for path, text in self._texts.items():
            self._out.files[path] = text.encode("utf-8", "surrogateescape")
        return self._out

    # ---------------------------------------------------------------- design

    def _design(self) -> None:
        self._open([self._project_file])
        try:
            project = json.loads(self._texts[self._project_file])
        except ValueError:
            project = None
        self._project = project if isinstance(project, dict) else {}
        self._variables = kicad_variables.project_text_variables(self._project)

        rules = f"{self._project_file[: -len('.kicad_pro')]}.kicad_dru"
        beside = [path for path in (self._sources.find(rules),) if path]
        self._open([*([self._board] if self._board else []), *beside])
        self._schematics()
        self._open(path for path in self._sources.beside(self._folder) if path.lower().endswith(".kicad_jobset"))

    def _schematics(self) -> None:
        level = [self._root] if self._root else []
        while level:
            self._open(level)
            found: dict[str, None] = {}
            for sheet in level:
                for name in _values(_SHEET_FILE, self._texts[sheet]):
                    path = self._sheet(sheet, name)
                    if path is None:
                        self._out.missing.append(f"Schematic {name}, a sheet of {sheet}: not found in the repository.")
                    elif path not in self._texts:
                        found[path] = None
            level = list(found)

    def _sheet(self, parent: str, name: str) -> Optional[str]:
        """A sheet is named from the schematic it is in; old files name it from the project."""

        for folder in (folder_of(parent), self._folder):
            path = join(folder, name.replace("\\", "/"))
            found = self._sources.find(path) if path else None
            if found:
                return found
        return None

    def _drawing_sheets(self) -> None:
        for section in ("pcbnew", "schematic"):
            block = self._project.get(section)
            raw = block.get("page_layout_descr_file") if isinstance(block, dict) else None
            if not isinstance(raw, str) or not raw or raw.startswith("kicad-embed://"):
                continue
            place = self._place(raw)
            if self._take(place, f"Drawing sheet {raw}") and place.path:
                text = self._texts[self._project_file]
                self._texts[self._project_file] = text.replace(json.dumps(raw), json.dumps(place.path))

    def _simulation_models(self) -> None:
        names = {name for text in self._texts.values() for name in _values(_SIMULATION, text) if name}
        if names:
            self._out.missing.append(f"Simulation models: {_listed(names)}.")

    # ------------------------------------------------------------- libraries

    def _library_tables(self) -> None:
        texts = list(self._texts.values())
        used = {
            "sym-lib-table": {name for text in texts for name in _SYMBOL.findall(text)},
            "fp-lib-table": {name for text in texts for name in _FOOTPRINT.findall(text)},
        }
        for file_name, kind in _TABLES.items():
            table = self._sources.find(self._here(file_name))
            rows = []
            if table:
                self._open([table])
                rows = _rows(self._texts[table])
            moved = {}
            for row in rows:
                place = self._library(row, kind, row.name in used[file_name])
                if place and place.path:
                    moved[row.uri] = place.path
            if table and moved:
                self._texts[table] = _with_paths(_URI, self._texts[table], moved)
            others = used[file_name] - {row.name for row in rows}
            if others:
                kinds = kind.replace("library", "libraries").capitalize()
                self._out.from_kicad.append(f"{kinds}: {_listed(others)}.")

    def _library(self, row: _Table, kind: str, used: bool) -> Optional[_Place]:
        """Take the library of a table's row. One that the design does not use is taken only from the project's folder."""

        label = f"{kind.capitalize()} {row.name}"
        if row.type.casefold() == "table":
            self._out.missing.append(f"{label}: it is a table of other libraries.")
            return None
        if any(_KICAD_FOLDER.fullmatch(name) for name in kicad_variables.variables_in(row.uri, self._variables)):
            return None
        place = self._place(row.uri)
        if not used and not (place.repository and _is_in(place.repository, self._folder)):
            return None
        return place if self._take(place, label) else None

    # ---------------------------------------------------------------- models

    def _models(self) -> None:
        texts = [self._texts[self._board]] if self._board else []
        named = {path for text in texts for path in _values(_MODEL, text) if path and not path.startswith("kicad-embed://")}
        if self._contents != "models":
            if named:
                self._out.missing.append(f"3D models: {len(named)}. Download the project with 3D models to have them.")
            return
        from_kicad = []
        in_repository = []
        for raw in sorted(named):
            place = self._place(raw, model=True)
            variables = kicad_variables.variables_in(raw, self._variables)
            if place.problem and any(_KICAD_MODELS.fullmatch(name) for name in variables):
                from_kicad.append(raw)
            elif place.repository:
                in_repository.append((raw, place))
            elif self._take(place, f"3D model {raw}"):
                self._moved_models[raw] = place.path
        self._sources.fetch(place.repository for _raw, place in in_repository)
        for raw, place in in_repository:
            self._take(place, f"3D model {raw}")
        if from_kicad:
            self._out.from_kicad.append(f"3D models: {_listed(from_kicad)}.")
        if self._moved_models:
            self._move_models()

    def _move_models(self) -> None:
        for path, text in self._texts.items():
            if path.endswith(".kicad_pcb"):
                self._texts[path] = _with_paths(_MODEL, text, self._moved_models)
        for path, content in list(self._out.files.items()):
            if path.endswith(".kicad_mod"):
                text = (content if isinstance(content, bytes) else content.read_bytes()).decode("utf-8", "surrogateescape")
                moved = _with_paths(_MODEL, text, self._moved_models)
                if moved != text:
                    self._out.files[path] = moved.encode("utf-8", "surrogateescape")

    # ----------------------------------------------------------------- files

    def _here(self, path: str) -> str:
        return f"{self._folder}/{path}" if self._folder else path

    def _open(self, paths: Iterable[str]) -> None:
        """Take files of the design whose text is needed."""

        paths = list(paths)
        self._sources.fetch(paths)
        for path in paths:
            self._texts[path] = self._sources.read(path)

    def _take(self, place: _Place, label: str) -> bool:
        """Put what ``place`` leads to in the package, or say why it is not there."""

        problem = place.problem
        if place.repository:
            problem = self._take_repository(place.repository)
        elif place.outside:
            problem = self._take_outside(place.outside, place.path)
        if problem:
            self._out.missing.append(f"{label}: {problem}.")
        return not problem

    def _take_repository(self, path: str) -> str:
        found = self._sources.find(path)
        if found is None and path.lower().endswith(".wrl"):
            stem = path[:-4]
            found = next((step for suffix in _STEP_SUFFIXES if (step := self._sources.find(stem + suffix))), None)
        files = [found] if found else self._sources.under(path)
        if found and found.lower().endswith(".lib"):
            files += [path for path in (self._sources.find(f"{found[:-4]}.dcm"),) if path]
        if not files:
            return "not found in the repository"
        try:
            self._sources.fetch(files)
        except FileUnavailable as error:
            return f"{error.path} is a Git LFS file that is not on this server"
        for each in files:
            file = self._sources.file(each)
            if file is None:
                return "a Git LFS file that is not on this server"
            if each not in self._texts:
                self._out.files[each] = file
        return ""

    def _take_outside(self, source: Path, path: str) -> str:
        files = [source] if source.is_file() else sorted(source.glob("*.kicad_mod"))
        if source.suffix.lower() == ".lib" and source.with_suffix(".dcm").is_file():
            files.append(source.with_suffix(".dcm"))
        # ``path`` starts with ${KIPRJMOD}/, the project's folder.
        target = self._here(path.partition("/")[2])
        folder = source.parent.resolve()
        for file in files:
            content = file.read_bytes() if file.resolve().is_relative_to(folder) else None
            if content is None or lfs_pointer(content) is not None:
                return f"{file.name} cannot be read in the library of this server"
            name = target if file == source else f"{target if source.is_dir() else folder_of(target)}/{file.name}"
            self._out.files[name] = content
        return "" if files else "not found in the library of this server"

    def _place(self, raw: str, *, model: bool = False) -> _Place:
        written = raw.replace("\\", "/")
        names = sorted(kicad_variables.variables_in(written, self._variables))
        undefined = [name for name in names if self._libraries.folder_of(name) is None]
        if undefined:
            return _Place(problem=f"{', '.join(undefined)} is not defined on this server")
        expanded = kicad_variables.expand(written, self._variables, self._libraries.folder_of)
        if expanded is None:
            return _Place(problem="its path cannot be read")
        expanded = expanded.replace("\\", "/")
        if names:
            return self._outside_place(expanded, names, model)
        inside = expanded.removeprefix("${KIPRJMOD}/")
        if "${" in inside or "://" in inside:
            return _Place(problem="its path cannot be read")
        if _ELSEWHERE.match(inside):
            return _Place(problem="a path on one computer")
        path = join(self._folder, inside)
        return _Place(repository=path) if path else _Place(problem="outside the repository")

    def _outside_place(self, expanded: str, names: list[str], model: bool) -> _Place:
        for name in names:
            folder = self._libraries.folder_of(name)
            if folder is None or not kicad_variables.inside(expanded, [folder]):
                continue
            file = Path(expanded)
            if model and not file.is_file() and file.suffix.lower() == ".wrl":
                file = next((step for suffix in _STEP_SUFFIXES if (step := file.with_suffix(suffix)).is_file()), file)
            if not file.exists() or not kicad_variables.inside(str(file), [folder]):
                return _Place(problem=f"not in the library behind {name}")
            relative = Path(os.path.relpath(file, folder)).as_posix()
            return _Place(outside=file, path=f"${{KIPRJMOD}}/{self._external}/{name}/{relative}")
        return _Place(problem="outside the library of this server")


# -------------------------------------------------------------------- text


def _values(pattern: re.Pattern[str], text: str) -> list[str]:
    return [unquote_token(match.group(match.lastindex or 0)) for match in pattern.finditer(text)]


def _rows(table: str) -> list[_Table]:
    rows = []
    for form in iter_forms(table, "lib"):
        fields = {key: unquote_token(value) for key, value in re.findall(rf"\((name|type|uri)\s+{_VALUE}\)", form)}
        if fields.get("name") and fields.get("uri") and "(disabled)" not in form:
            rows.append(_Table(fields["name"], fields.get("type", ""), fields["uri"]))
    return rows


def _with_paths(pattern: re.Pattern[str], text: str, paths: Mapping[str, str]) -> str:
    def replace(match: re.Match[str]) -> str:
        path = paths.get(unquote_token(match.group(2)))
        return match.group(0) if path is None else f"{match.group(1)}{json.dumps(path, ensure_ascii=False)}"

    return pattern.sub(replace, text)


def _listed(names: Iterable[str]) -> str:
    return ", ".join(sorted(names, key=str.casefold))


def _is_in(path: str, folder: str) -> bool:
    return not folder or path.startswith(f"{folder}/")


# --------------------------------------------------------------------- zip


def _write(
    repo: Path, sha: str, title: str, config: Mapping[str, Any], contents: Contents, collected: _Contents
) -> Package:
    committed, subject = git(repo, "log", "-1", "--format=%ct%x00%s", sha).decode("utf-8", "replace").strip().split("\0", 1)
    date = datetime.fromtimestamp(int(committed), timezone.utc)
    # A zip cannot hold a date before 1980.
    stamp = max(date, datetime(1980, 1, 1, tzinfo=timezone.utc)).timetuple()[:6]
    name = f"{re.sub(r'[^A-Za-z0-9._-]+', '-', title).strip('-.') or 'project'}-{sha[:7]}"
    top = _common_folder(collected.files)

    def inside(path: str) -> str:
        return path[len(top) + 1 :] if top else path

    spool = tempfile.SpooledTemporaryFile(max_size=_IN_MEMORY)
    try:
        with zipfile.ZipFile(spool, "w", zipfile.ZIP_DEFLATED) as archive:
            note = _note(
                title, sha, date, subject, inside(str(config["project_file"])), contents, collected,
                parts=inside(collected.parts) if collected.parts else None,
            )
            archive.writestr(_entry(f"{name}/PACK.txt", stamp), note)
            for path in sorted(collected.files):
                content = collected.files[path]
                data = content if isinstance(content, bytes) else content.read_bytes()
                archive.writestr(_entry(f"{name}/{inside(path)}", stamp), data)
        size = spool.tell()
        spool.seek(0)
    except BaseException:
        spool.close()
        raise
    return Package(spool, size, f"{name}.zip", sha)


def _entry(path: str, stamp: tuple[int, ...]) -> zipfile.ZipInfo:
    entry = zipfile.ZipInfo(path, stamp)  # type: ignore[arg-type]
    entry.compress_type = zipfile.ZIP_DEFLATED
    entry.external_attr = 0o644 << 16
    return entry


def _common_folder(paths: Iterable[str]) -> str:
    """The deepest folder that holds every file: the project's own, unless the design uses files around it."""

    common: Optional[list[str]] = None
    for path in paths:
        parts = path.split("/")[:-1]
        if common is None:
            common = parts
        while common != parts[: len(common)]:
            common.pop()
    return "/".join(common or [])


def _note(
    title: str, sha: str, date: datetime, subject: str, project_file: str, contents: Contents, collected: _Contents,
    *, parts: Optional[str],
) -> str:
    lines = [
        title,
        "",
        f"Open: {project_file}",
        f"Commit: {sha}",
        f"Commit date: {date:%Y-%m-%d %H:%M} UTC",
        f"Commit message: {subject}",
        f"Contents: {_CONTENTS_TEXT[contents]}",
        "",
        "This is the design as committed. It is not a release.",
        "Outputs, documents and other files of the repository are not in this zip.",
    ]
    if parts:
        lines += ["", f"{parts}: the parts in 3D, made by Prism. Its local preview draws them; KiCad does not need the file."]
    for heading, items in (
        ("Not included", collected.missing),
        ("Used, but not in the project's libraries. Most come with KiCad", collected.from_kicad),
    ):
        if items:
            lines += ["", f"{heading}:", *(f"- {item}" for item in dict.fromkeys(items))]
    return "\n".join(lines) + "\n"


__all__ = ["CONTENTS", "Contents", "Package", "build"]
