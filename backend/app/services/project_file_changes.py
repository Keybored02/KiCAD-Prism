"""What changed in a project's files since an earlier revision, and which files were deleted.

Both look at the folder that ``project_files`` lists, with the same rules on
who sees a file, and go on where the project was in another folder: a file that
only moved with the project did not change, and a file that was deleted before
the move is still the project's. Paths start from the top of the repository.
"""

from __future__ import annotations

import posixpath
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Literal, Optional

from app.core.roles import Role
from app.services import git_service, project_files, project_outputs, project_service
from app.services.design_bundle.revision_key import git
from app.services.earlier_location import location_at
from app.services.file_lineage import RENAME_LIMIT, name_after_kicad5, renamed_files
from app.services.git_read_cache_service import git_read_cache
from app.services.project_history_scope import is_within
from app.services.repository_access import RepositoryAccess, files_at

#: Part of the cache key: raise it when the same commit would give another answer.
_VERSION = 1


@dataclass(frozen=True)
class ChangedFile:
    #: A removed file has the name it had.
    path: str
    change: Literal["added", "modified", "renamed", "removed"]
    #: The other name of a renamed file, at the earlier revision.
    earlier_path: Optional[str] = None


@dataclass(frozen=True)
class FileChanges:
    since: str
    since_project_folder: str
    resolved_commit: str
    folder: str
    files: list[ChangedFile]


@dataclass(frozen=True)
class DeletedFiles:
    resolved_commit: str
    folder: str
    #: The last deleted first.
    files: list[str]


def changes_since(
    project: project_service.Project, since: str, commit: Optional[str], role: Role, around: Optional[str] = None
) -> FileChanges:
    """The files whose content or name is not the one of ``since``, also when that is on another branch."""

    now = project_files.visible_tree(project, commit, role, around)
    before = project_files.visible_tree(project, since, role, "")
    project_was_in = location_at(project, before.sha).relative_path
    was_in = project_was_in if now.folder == now.project_folder else now.folder

    def earlier_name(path: str) -> str:
        return posixpath.join(was_in, path[len(now.folder) + 1 :] if now.folder else path)

    same_place = {path: earlier_name(path) for path in now.blobs}
    here = set(same_place.values())
    added = [path for path, was in same_place.items() if was not in before.blobs]
    renames = renamed_files(now.repo, before.sha, now.sha) if added else {}
    converted = {name_after_kicad5(was): was for was in before.blobs if was not in here}
    renames |= {path: converted[same_place[path]] for path in added if same_place[path] in converted}
    changed = [
        ChangedFile(path, "modified")
        for path, was in same_place.items()
        if was in before.blobs and before.blobs[was] != now.blobs[path]
    ]
    renamed = {path: renames[path] for path in added if renames.get(path) in before.blobs}
    changed += [ChangedFile(path, "renamed", renamed[path]) if path in renamed else ChangedFile(path, "added") for path in added]
    kept = {*here, *renamed.values()}
    changed += [
        ChangedFile(path, "removed") for path in before.blobs if is_within(path, was_in) and path not in kept
    ]
    return FileChanges(before.sha, project_was_in, now.sha, now.folder, sorted(changed, key=lambda file: file.path))


def deleted_files(
    project: project_service.Project, commit: Optional[str], role: Role, around: Optional[str] = None
) -> DeletedFiles:
    """The files that some commit up to ``commit`` deleted, and that are not there under that name or a new one."""

    place = project_files.place_at(project, commit, around)
    own = place.folder == place.project_folder
    repo_path, history = project_outputs.history_context(project)
    #: The folder of the project in each commit in which it was elsewhere.
    was_in: dict[str, str] = {}
    if own:
        _sha, scope = git_service.project_history_at(repo_path, place.sha, history)
        folders = {sha: posixpath.dirname(name) for sha, name in scope.commits if name}
        was_in = {sha: folder for sha, folder in folders.items() if folder != place.folder}

    listed = files_at(place.repo, place.sha)
    hidden = _hidden(project, place, role)
    found = [
        path
        for path in _cached_deletions(place.repo, place.sha, place.folder, was_in)
        if path not in listed and not hidden(path)
    ]
    return DeletedFiles(place.sha, place.folder, found)


def _hidden(project: project_service.Project, place: project_files.Place, role: Role) -> Callable[[str], bool]:
    inside = project_files.hidden_from(project, role)
    outside: Optional[Callable[[str], bool]] = None

    def hidden(path: str) -> bool:
        nonlocal outside
        if is_within(path, place.project_folder):
            return inside(path)
        outside = outside or RepositoryAccess(project, role).hidden_ever(place.sha)
        return outside(path)

    return hidden


def _cached_deletions(repo: Path, sha: str, folder: str, was_in: dict[str, str]) -> list[str]:
    key = str(repo.resolve())
    parameters = {"version": _VERSION, "folder": folder, "earlier": sorted(set(was_in.values()))}
    cached = git_read_cache.unwrap(git_read_cache.get("project_files_deleted", key, sha, parameters))
    if isinstance(cached, list):
        return cached
    found = _deletions(repo, sha, folder, was_in)
    git_read_cache.put("project_files_deleted", key, sha, parameters, found)
    return found


def _deletions(repo: Path, sha: str, folder: str, was_in: dict[str, str]) -> list[str]:
    """Every file deleted in ``folder``, or in the project's folder of that commit.

    A rename in them is not one, nor is a KiCad 5 file that KiCad converted.
    """

    folders = {folder, *was_in.values()}
    scope = [":/"] if "" in folders else [f":(top,literal){each}" for each in sorted(folders)]
    log = git(
        repo, "-c", "log.showSignature=false",
        "log", "--topo-order", "-c", "-M50%", f"-l{RENAME_LIMIT}", "--diff-filter=D", "--name-only", "-z",
        # No path starts with a slash.
        "--format=/%H", sha, "--", *scope,
    ).decode("utf-8", "replace")
    found: dict[str, None] = {}
    commit = here = ""
    for field in log.split("\0"):
        field = field.lstrip("\n")
        if field.startswith("/"):
            commit = field[1:]
            here = was_in.get(commit, folder)
        elif field and (is_within(field, folder) or is_within(field, here)):
            converted = name_after_kicad5(field)
            if converted is None or converted not in files_at(repo, commit):
                found.setdefault(field)
    return list(found)


__all__ = ["ChangedFile", "DeletedFiles", "FileChanges", "changes_since", "deleted_files"]
