"""A design's files as committed, for the viewer to draw while the design bundle is being built.

The bundle holds the same files, converted to the current KiCad format. From
KiCad 7 on that changes neither the drawing nor the identifiers that the rest
of the design data uses, so what is already on screen can stay when the bundle
is ready. An older file gets new identifiers, so it is not served from here.

An answer of ``None`` means that only the bundle can tell: the caller then gives
the usual pending answer.
"""

from __future__ import annotations

import json
import posixpath
import re
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any, Mapping, Optional

from app.services import project_revision
from app.services.design_bundle import jobs, kicad_steps
from app.services.design_bundle.revision_key import commit_listing
from app.services.file_service import CommitFile
from app.services.partial_clone import fetch_missing
from app.services.project_viewer_sources_bundle import (
    MAX_INLINE_SUBSHEET_CONTENT_BYTES,
    SHEET_SETTINGS,
    asset_url,
    project_relative,
    within_project,
)
from app.services.workspace_service import workspace

#: The first format version of KiCad 7, by the word a file starts with.
_KICAD_7 = {b"kicad_sch": 20230121, b"kicad_pcb": 20221018}
_FORMAT = re.compile(rb"\s*\((kicad_sch|kicad_pcb)\s+\(version\s+(\d+)\)")
_PROJECT_FOLDER = ("${KIPRJMOD}/", "$(KIPRJMOD)/")


def committed_sources(project_id: str, commit: Optional[str]) -> Optional[CommittedSources]:
    """The project's design at ``commit``, or at its default revision."""

    row = workspace.get_project_by_id(project_id)
    if not row:
        return None
    key = jobs.project_key(row, commit)
    if key.commit is None or key.config is None:
        return None
    return CommittedSources(project_revision.locate(row).repo_root, key.commit, key.config)


class CommittedSources:
    """The files of one design at one commit, read from Git."""

    def __init__(self, repo: Path, commit: str, config: Mapping[str, Any]) -> None:
        self._location = project_revision.ProjectLocation(repo, "")
        self._commit = commit
        self._config = config
        self._blobs = {
            entry.path.decode("utf-8", errors="surrogateescape"): entry.object_id
            for entry in commit_listing(repo, commit)[1]
            if entry.type == "blob" and entry.mode != "120000"
        }

    def schematic(self) -> Optional[CommitFile]:
        return self._document(self._config.get("root_schematic"))

    def pcb(self) -> Optional[CommitFile]:
        return self._document(self._config.get("board"))

    def subsheets(self, project_id: str, commit: Optional[str]) -> Optional[list[dict[str, str]]]:
        """The sheets below the root with their text, listed as the bundle lists them."""

        root = str(self._config.get("root_schematic") or "")
        project_dir = str(PurePosixPath(self._config["project_file"]).parent)
        schematics = {path for path in self._blobs if path.endswith(".kicad_sch")}
        beside = [path for path in schematics if PurePosixPath(path).is_relative_to(project_dir)]
        fetch_missing(self._location.repo_root, [self._blobs[path] for path in beside])
        contents: dict[str, bytes] = {}

        def read(path: str) -> str:
            contents[path] = self._read(path)
            return _text(contents[path])

        kicad_steps.sheets_below(root, project_dir, schematics, read)
        if root not in contents or not all(map(_is_kicad_7, contents.values())):
            return None
        sheets = {
            project_relative(self._config, path): content
            for path, content in contents.items()
            if path != root and within_project(self._config, path)
        }
        if sum(map(len, sheets.values())) > MAX_INLINE_SUBSHEET_CONTENT_BYTES:
            return None
        return [{**asset_url(project_id, commit, name), "content": _text(sheets[name])} for name in sorted(sheets)]

    def support_files(self) -> Optional[list[dict[str, str]]]:
        """The project file and its drawing sheet."""

        project_file = self._config["project_file"]
        text = _text(self._read(project_file))
        try:
            sheet = _drawing_sheet(json.loads(text))
        except (ValueError, AttributeError):
            return None
        files = [{"filename": posixpath.basename(project_file), "content": text}]
        if sheet:
            path = posixpath.normpath(posixpath.join(posixpath.dirname(project_file), sheet))
            if path not in self._blobs:
                return None
            content = self._read(path)
            if not content:
                return None
            files.append({"filename": project_relative(self._config, path), "content": _text(content)})
        return files

    def _document(self, path: Optional[str]) -> Optional[CommitFile]:
        if path not in self._blobs:
            return None
        content = self._read(path)
        if not _is_kicad_7(content):
            return None
        return CommitFile(posixpath.basename(path), path, str(self._location.repo_root), self._blobs[path], len(content))

    def _read(self, path: str) -> bytes:
        """The file's bytes, or none when a partial clone cannot get them from its remote."""

        return project_revision.read_file(self._location, self._commit, path) or b""


def _is_kicad_7(content: bytes) -> bool:
    """Whether a file is in the format of KiCad 7 or later. A Git LFS pointer is not."""

    found = _FORMAT.match(content)
    return found is not None and int(found[2]) >= _KICAD_7[found[1]]


def _drawing_sheet(settings: Mapping[str, Any]) -> str:
    """The drawing sheet as a path from the project's folder, or ``""`` for KiCad's own.

    A path outside the project, embedded or with another variable is not a file
    of the repository, and the bundle leaves it out too.
    """

    for section, field in SHEET_SETTINGS:
        value = (settings.get(section) or {}).get(field)
        if value:
            for folder in _PROJECT_FOLDER:
                value = value.removeprefix(folder)
            outside = "$" in value or "://" in value or posixpath.isabs(value) or PureWindowsPath(value).drive
            return "" if outside else value.replace("\\", "/")
    return ""


def _text(content: bytes) -> str:
    return content.decode("utf-8", errors="replace")
