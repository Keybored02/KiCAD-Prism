"""One project file's history, as far back as the caller may see it.

``file_lineage`` lists every commit that changed a file, under all the names it
had. Some of those names can be outside the project's folder. A file that came
from another project shows that part only to a caller who can see that project;
for anyone else it is left out, and the answer says so.
"""

from __future__ import annotations

import posixpath
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
from typing import Callable, Iterable, Optional

from git import Repo

from app.core.errors import NotFound
from app.services import file_service, git_service, project_outputs, project_service
from app.services.file_lineage import FileLineage, FileLink, file_lineage
from app.services.project_history_scope import OWNED_SUFFIXES, is_within, other_project_files
from app.services.workspace_service import workspace

#: Whether the caller can see a project, by id.
CanSee = Callable[[str], bool]


@dataclass(frozen=True)
class FileHistory:
    path: str
    resolved_ref_sha: str
    #: ``(commit, the file's name in it)``, newest first.
    commits: tuple[tuple[str, str], ...]
    links: tuple[FileLink, ...]
    removed: frozenset[str]
    #: Part of the history is left out: the file was in a project the caller cannot see.
    in_other_project: bool


def file_history(project: project_service.Project, path: str, ref: Optional[str], can_see: CanSee) -> FileHistory:
    """The history at ``ref`` of ``path``, a file of the project, from the top of the repository."""

    repo_path, history = project_outputs.history_context(project)
    name = posixpath.normpath(path.replace("\\", "/")).lstrip("/")
    sha, scope = git_service.project_history_at(repo_path, ref, history)
    owners = _Owners(project, Path(repo_path), sha, history.relative_path, tuple(scope.earlier), can_see)
    if "\0" in name or not is_within(name, history.relative_path) or owners.hides(name):
        raise NotFound("File not found")
    lineage = file_lineage(Path(repo_path), str(Path(repo_path).resolve()), sha, name)
    if not lineage.commits:
        raise NotFound("File not found")
    return _visible(name, sha, lineage, owners)


def read_file(
    project: project_service.Project, path: str, commit: str, ref: Optional[str], can_see: CanSee
) -> file_service.CommitFile:
    """The file ``path`` as it was in ``commit``, one of its history, under the name it had there."""

    history = file_history(project, path, ref, can_see)
    repo_path, _sub_path = project_outputs.repo_context(project)
    sha = git_service.resolve_commit_sha(repo_path, commit)
    name = dict(history.commits).get(sha)
    if name is None:
        raise NotFound("The file did not change in this commit")
    return file_service.read_file_from_commit(repo_path, sha, name, not_found_detail="File not found")


def _visible(name: str, sha: str, lineage: FileLineage, owners: _Owners) -> FileHistory:
    names = {entry for _sha, entry in lineage.commits} | {link.old for link in lineage.links}
    hidden = {entry for entry in names if owners.hides(entry)}
    return FileHistory(
        name,
        sha,
        tuple(entry for entry in lineage.commits if entry[1] not in hidden),
        tuple(link for link in lineage.links if not {link.old, link.new} & hidden),
        frozenset(lineage.removed),
        bool(hidden),
    )


class _Owners:
    """Which project a file belonged to: the one whose folder is the closest around it."""

    def __init__(
        self, project: project_service.Project, repo: Path, sha: str, directory: str, earlier: tuple[str, ...],
        can_see: CanSee,
    ) -> None:
        self._project_id = project.id
        self._repo = repo
        self._sha = sha
        self._directory = directory
        self._earlier = earlier
        self._can_see = can_see

    def hides(self, name: str) -> bool:
        if is_within(name, self._directory):
            # Only a registered project inside this one takes files away from it.
            folder = _closest(name, (folder for folder in self._registered if is_within(folder, self._directory)))
            return folder not in (None, self._directory) and not self._shown(folder)
        own = {posixpath.dirname(earlier) for earlier in self._earlier}
        folder = _closest(name, (*own, *self._registered, *self._project_files))
        if folder is None or self._shown(folder):
            return False
        return folder not in own or self._is_neighbour(name, folder)

    def _is_neighbour(self, name: str, folder: str) -> bool:
        """Whether another project in the same folder owned ``name``, as ``top.kicad_pro`` owns ``top.*``."""

        stem, suffix = posixpath.splitext(name)
        stems = {posixpath.splitext(file)[0] for file in self._project_files.get(folder, ())}
        own = {posixpath.splitext(earlier)[0] for earlier in self._earlier}
        return suffix in (*OWNED_SUFFIXES, ".pro", ".sch") and stem in stems - own

    def _shown(self, folder: Optional[str]) -> bool:
        return any(self._can_see(project_id) for project_id in self._registered.get(folder or "", ()))

    @cached_property
    def _registered(self) -> dict[str, list[str]]:
        """The other projects of the repository in Prism, by folder."""

        row = workspace.get_project_by_id(self._project_id) or {}
        rows = workspace.get_projects_by_repo(str(row["repo_id"])) if row.get("repo_id") else []
        found: dict[str, list[str]] = {}
        for other in rows:
            if other["id"] != self._project_id:
                folder = str(other.get("relative_path") or "").strip("/")
                found.setdefault("" if folder == "." else folder, []).append(str(other["id"]))
        return found

    @cached_property
    def _project_files(self) -> dict[str, list[str]]:
        """Every project file the repository ever had, by folder, except this project's earlier ones."""

        found: dict[str, list[str]] = {}
        for file in other_project_files(Repo(self._repo), self._sha, set(self._earlier)):
            found.setdefault(posixpath.dirname(file), []).append(file)
        return found


def _closest(name: str, folders: Iterable[str]) -> Optional[str]:
    return max((folder for folder in folders if is_within(name, folder)), key=len, default=None)


__all__ = ["CanSee", "FileHistory", "file_history", "read_file"]
