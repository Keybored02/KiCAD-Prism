"""Which files of a repository, outside the folder of a project, a caller may see.

Prism decides who sees a project, not who sees a repository. A file belongs to
the closest folder around it that has a project, and is hidden with it:

- a project in Prism hides its folder from those who cannot see it, also at a
  commit in which it was in another folder;
- a project that is not in Prism is shown only to those who could import it,
  because nobody decided yet who may see it.

A file with no project around it, such as a shared library, is shown.
"""

from __future__ import annotations

import posixpath
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Iterable

from git import Repo

from app.core.roles import ROLE_ORDER, Role
from app.services import project_outputs, project_service
from app.services.design_bundle.revision_key import git
from app.services.earlier_location import location_at
from app.services.file_lineage import earlier_names
from app.services.project_history_scope import OWNED_SUFFIXES, other_project_files
from app.services.workspace_service import workspace

_KICAD_5 = (".sch", ".kicad_pcb", ".brd")
_OWNED = (*OWNED_SUFFIXES, ".pro", ".sch")

#: Whether the caller sees each project of a folder, by the name of its files without the suffix.
_Folders = dict[str, dict[str, bool]]


class RepositoryAccess:
    """What ``role`` may see of the repository of ``project``."""

    def __init__(self, project: project_service.Project, role: Role) -> None:
        self._repo = project_outputs.project_location(project).repo_root
        self._can_import = ROLE_ORDER[role] >= ROLE_ORDER["designer"]
        row = workspace.get_project_by_id(project.id) or {}
        rows = workspace.get_projects_by_repo(str(row["repo_id"])) if row.get("repo_id") else [row]
        seen = {each["id"] for each in workspace.get_all_projects(role)} | {project.id}
        #: Each project in Prism, with its file from the top of the repository and whether the caller sees it.
        self._projects = [(each, _file_of(each), each["id"] in seen) for each in rows if each]

    def hidden_at(self, sha: str) -> Callable[[str], bool]:
        """Whether a path of the commit ``sha``, a file or a folder, is hidden."""

        files = _files_at(self._repo, sha)

        def names(project: dict[str, Any], file: str) -> list[str]:
            if file in files:
                return []
            earlier = location_at(project, sha)
            return [posixpath.join(earlier.relative_path, earlier.anchor)] if earlier.anchor else []

        folders = self._folders(_project_files(files), names)

        def hidden(path: str) -> bool:
            folder = max((at for at in folders if _is_within(path, at)), key=len, default=None)
            if folder is None:
                return False
            projects = folders[folder]
            stem, suffix = posixpath.splitext(posixpath.basename(path))
            owned = posixpath.dirname(path) == folder and suffix in _OWNED
            return not any(projects.values()) or (owned and not projects.get(stem, True))

        return hidden

    def shows(self, sha: str, file: str) -> bool:
        """Whether ``file`` is in the commit ``sha`` and not hidden."""

        return file in _files_at(self._repo, sha) and not self.hidden_at(sha)(file)

    def hidden_history(self, sha: str, folder: str) -> tuple[str, ...]:
        """The paths in ``folder`` whose commits, up to ``sha``, are not the caller's to see."""

        ever = other_project_files(Repo(self._repo), sha, set())
        folders = self._folders(ever, lambda _project, file: _old_names(self._repo, sha, file))
        hidden: list[str] = []
        for at, projects in folders.items():
            if not _is_within(at, folder):
                continue
            if at != folder and not any(projects.values()):
                hidden.append(at)
            else:
                stems = [posixpath.join(at, stem) for stem, shown in projects.items() if not shown]
                hidden += [stem + suffix for stem in stems for suffix in _OWNED]
        return tuple(sorted(hidden))

    def _folders(
        self, project_files: Iterable[str], names: Callable[[dict[str, Any], str], Iterable[str]]
    ) -> _Folders:
        """The folders with a project, given their ``project_files`` and the other names that a project's file had."""

        found = set(project_files)
        shown: dict[str, bool] = {}
        for _project, file, seen in self._projects:
            shown[file] = shown.get(file, False) or seen
        others = found - set(shown)
        if others:
            for_others = self._can_import
            earlier: dict[str, bool] = {}
            for project, file, seen in self._projects:
                had = found.intersection(names(project, file))
                for name in had:
                    earlier[name] = earlier.get(name, True) and seen
                # One of the others may be this project under a name that Git does not connect to it.
                for_others = for_others and (seen or bool(had) or file in found)
            shown = {**dict.fromkeys(others, for_others), **earlier, **shown}
        folders: _Folders = {}
        for file, seen in shown.items():
            folder, name = posixpath.split(file)
            folders.setdefault(folder, {})[posixpath.splitext(name)[0]] = seen
        return folders


def _file_of(row: dict[str, Any]) -> str:
    """The project file of a project in Prism, from the top of the repository."""

    folder = str(row.get("relative_path") or "").strip("/")
    # Without a name, a name that no file has: the folder still has a project.
    name = posixpath.basename(str(row.get("project_file_rel") or "")) or "?"
    return posixpath.join("" if folder == "." else folder, name)


@lru_cache(maxsize=64)
def _files_at(repo: Path, sha: str) -> frozenset[str]:
    listed = git(repo, "ls-tree", "-r", "-z", "--name-only", "--full-tree", sha)
    return frozenset(listed.decode("utf-8", "replace").split("\0")[:-1])


@lru_cache(maxsize=512)
def _old_names(repo: Path, sha: str, file: str) -> tuple[str, ...]:
    return tuple(earlier_names(repo, sha, file))


def _project_files(files: frozenset[str]) -> list[str]:
    """The project files among ``files``. A ``.pro`` is one when it has a schematic or a board."""

    def is_project(file: str) -> bool:
        stem, suffix = posixpath.splitext(file)
        return suffix == ".kicad_pro" or (suffix == ".pro" and any(stem + each in files for each in _KICAD_5))

    return [file for file in files if is_project(file)]


def _is_within(path: str, folder: str) -> bool:
    return not folder or path == folder or path.startswith(f"{folder}/")


__all__ = ["RepositoryAccess"]
