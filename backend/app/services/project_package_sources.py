"""The files of one commit, read from Git as a project package asks for them.

A package needs a few files of a repository that can hold hundreds of boards, and
knows which only as it reads the design. :class:`Sources` writes each batch it is
asked for to a folder, through ``design_bundle.materialize``: Git LFS files come
with their content, and a submodule is read at the commit it is recorded at.
"""

from __future__ import annotations

import logging
import posixpath
from pathlib import Path, PurePosixPath
from typing import Iterable, Mapping, Optional, Sequence

from app.services.design_bundle import materialize

logger = logging.getLogger(__name__)


class FileUnavailable(RuntimeError):
    """A file of the commit whose content is not on this server."""

    def __init__(self, path: str) -> None:
        super().__init__(path)
        self.path = path


class Sources:
    """``entries`` are a revision key's: every KiCad file, 3D model and submodule of the repository."""

    def __init__(self, repo: Path, entries: Iterable[Mapping[str, str]], folder: Path) -> None:
        self._repo = repo
        self._folder = folder
        self._batches = 0
        self._entries: dict[str, Mapping[str, str]] = {}
        self._submodules: dict[str, Mapping[str, str]] = {}
        self._by_folded: dict[str, list[str]] = {}
        self._files: dict[str, Path] = {}
        for entry in entries:
            if entry["kind"] == "gitlink":
                self._submodules[entry["path"]] = entry
            elif entry["kind"] in ("regular", "executable"):
                self._entries[entry["path"]] = entry
                self._know(entry["path"])

    def find(self, path: str) -> Optional[str]:
        """``path`` as the commit spells it: exactly, or its one match that differs only in letter case."""

        self._open_submodules(path)
        spelled = self._by_folded.get(path.casefold(), [])
        if path in spelled:
            return path
        return spelled[0] if len(spelled) == 1 else None

    def under(self, folder: str) -> list[str]:
        """Every known file below ``folder``, in order."""

        self._open_submodules(folder)
        prefix = f"{folder.casefold()}/"
        return sorted(path for folded, paths in self._by_folded.items() if folded.startswith(prefix) for path in paths)

    def beside(self, folder: str) -> list[str]:
        """The known files directly in ``folder``, in order. ``""`` is the top of the repository."""

        return sorted(path for path in self._entries if folder_of(path) == folder)

    def fetch(self, paths: Iterable[str]) -> None:
        """Make :meth:`read` and :meth:`file` work for ``paths``, which :meth:`find` or :meth:`under` gave."""

        wanted = [path for path in dict.fromkeys(paths) if path not in self._files and path in self._entries]
        if not wanted:
            return
        try:
            self._materialize([self._entries[path] for path in wanted])
        except materialize.SourceUnavailable as error:
            if len(wanted) == 1:
                logger.info("Not readable for a project package: %s", error)
                raise FileUnavailable(wanted[0]) from error
            for path in wanted:  # which one it was
                self.fetch([path])

    def file(self, path: str) -> Optional[Path]:
        return self._files.get(path)

    def read(self, path: str) -> str:
        file = self._files.get(path)
        if file is None:
            raise FileUnavailable(path)
        return file.read_bytes().decode("utf-8", "surrogateescape")

    def _know(self, path: str) -> None:
        self._by_folded.setdefault(path.casefold(), []).append(path)

    def _open_submodules(self, path: str) -> None:
        """Read the submodules that ``path`` is in, or that are in it."""

        for link in [link for link in self._submodules if _related(path.casefold(), link.casefold())]:
            entry = self._submodules.pop(link)
            try:
                written = self._materialize([entry])
            except materialize.SourceUnavailable as error:
                logger.info("Submodule not readable for a project package: %s", error)
                continue
            for found in written:
                self._know(found)

    def _materialize(self, entries: Sequence[Mapping[str, str]]) -> list[str]:
        destination = self._folder / str(self._batches)
        self._batches += 1
        materialize.materialize(self._repo, {"entries": entries, "config": {}}, destination)
        written = []
        for file in destination.rglob("*"):
            if file.is_file():
                path = file.relative_to(destination).as_posix()
                self._files[path] = file
                written.append(path)
        return written


def _related(path: str, folder: str) -> bool:
    return path == folder or path.startswith(f"{folder}/") or folder.startswith(f"{path}/")


def join(folder: str, path: str) -> Optional[str]:
    """``path`` from ``folder``, both in the repository, or ``None`` when it leads out of it."""

    joined = posixpath.normpath(posixpath.join(folder, path))
    if joined in (".", "..") or joined.startswith(("../", "/")):
        return None
    return joined


def folder_of(path: str) -> str:
    parent = PurePosixPath(path).parent.as_posix()
    return "" if parent == "." else parent


__all__ = ["FileUnavailable", "Sources", "folder_of", "join"]
