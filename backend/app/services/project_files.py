"""Every file in a project's folder at a commit, and the commit that last changed each.

Only Git is read, never the working tree. A file belongs to the listing when it
is in the project's folder and not in the folder of another project that the
caller cannot see. The listing can also start from a folder around the
project's; ``repository_access`` tells what of it the caller may see.

What a commit holds never changes, so the listing is cached by commit. Who can
see it, and which Git LFS files this server has, are looked up on every request.
"""

from __future__ import annotations

import posixpath
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterator, Optional

from app.core import errors
from app.core.roles import Role
from app.services import project_outputs, project_revision, project_schematics, project_service
from app.services.design_bundle.materialize import lfs_pointer
from app.services.design_bundle.revision_key import git
from app.services.file_service import LFS_NOT_DOWNLOADED, LFS_POINTER_SIZES, CommitFile, LfsFile, lfs_stored_path
from app.services.git_read_cache_service import git_read_cache
from app.services.project_history_scope import OWNED_SUFFIXES, ProjectHistory
from app.services.repository_access import RepositoryAccess
from app.services.workspace_service import workspace

#: Part of the cache key: raise it when the same commit would give another answer.
_VERSION = 1
_KINDS = {"120000": "link", "160000": "submodule"}


@dataclass(frozen=True)
class Place:
    """The folder that is listed, at a commit."""

    repo: Path
    sha: str
    folder: str
    project_folder: str


@dataclass(frozen=True)
class VisibleTree(Place):
    #: What each file holds, by its path from the top of the repository.
    blobs: dict[str, str]


def list_files(
    project: project_service.Project, commit: Optional[str], role: Role, around: Optional[str] = None
) -> dict[str, Any]:
    """The project's files at ``commit``, or at ``HEAD``, with paths from the project's folder.

    ``around`` lists from there instead: a folder around the project's, or ``""`` for the repository.
    """

    place, listing = _visible_listing(project, commit, role, around)
    sha, folder = place.sha, place.folder
    git_dir = _git_dir(place.repo) if any(file["lfs"] for file in listing["files"]) else ""
    schematics = [file["path"] for file in listing["files"] if file["path"].endswith(".kicad_sch")]
    outside = project_schematics.outside_design(project.id, sha, schematics)
    files = [
        {
            "path": _inside(file["path"], folder),
            "kind": file["kind"],
            "size": file["size"],
            "commit": file["commit"],
            "available": file["kind"] == "file" and (not file["lfs"] or lfs_stored_path(git_dir, file["lfs"], file["size"]) is not None),
            "outside_design": file["path"] in outside,
        }
        for file in listing["files"]
    ]
    named = {file["commit"] for file in files}
    return {
        "resolved_commit": sha,
        "folder": folder,
        "project_folder": place.project_folder,
        "files": files,
        "commits": [each for each in listing["commits"] if each["hash"] in named],
    }


def read_file(
    project: project_service.Project, commit: Optional[str], path: str, role: Role, around: Optional[str] = None
) -> CommitFile:
    """One file of :func:`list_files`. Anything that is not listed is not found."""

    place, listing = _visible_listing(project, commit, role, around)
    wanted = posixpath.join(place.folder, path)
    file = next((each for each in listing["files"] if each["path"] == wanted and each["kind"] == "file"), None)
    if file is None:
        raise errors.NotFound("File not found")
    name = posixpath.basename(path)
    if not file["lfs"]:
        return CommitFile(name, path, str(place.repo), file["blob"], file["size"])
    stored = lfs_stored_path(_git_dir(place.repo), file["lfs"], file["size"])
    if stored is None:
        raise errors.NotFound(LFS_NOT_DOWNLOADED)
    return LfsFile(name, path, str(place.repo), file["lfs"], file["size"], stored)


def visible_tree(
    project: project_service.Project, commit: Optional[str], role: Role, around: Optional[str]
) -> VisibleTree:
    """The files of :func:`list_files`, without what takes the history to know."""

    place = place_at(project, commit, around)
    hidden = _hidden_at(project, role, place)
    blobs = {file["path"]: file["blob"] for file in _tree(place.repo, place.sha, place.folder) if not hidden(file["path"])}
    return VisibleTree(place.repo, place.sha, place.folder, place.project_folder, blobs)


def place_at(project: project_service.Project, commit: Optional[str], around: Optional[str]) -> Place:
    """What to list. A commit that is not there, or a folder that is not around the project, is not found."""

    location = project_outputs.project_location(project)
    own = location.relative_path
    folder = own if around is None else around.strip("/")
    if not _is_within(own, folder):
        raise errors.NotFound("Folder not found")
    try:
        sha = project_revision.resolve_commit(location, commit or "HEAD")
    except project_revision.RevisionNotFound as error:
        raise errors.NotFound(f"Commit not found: {commit or 'HEAD'}") from error
    return Place(location.repo_root, sha, folder, own)


def _visible_listing(
    project: project_service.Project, commit: Optional[str], role: Role, around: Optional[str]
) -> tuple[Place, dict[str, Any]]:
    place = place_at(project, commit, around)
    listing = _cached(place.repo, place.sha, place.folder)
    hidden = _hidden_at(project, role, place)
    return place, {**listing, "files": [file for file in listing["files"] if not hidden(file["path"])]}


def _hidden_at(project: project_service.Project, role: Role, place: Place) -> Callable[[str], bool]:
    own = place.project_folder
    inside = hidden_from(project, role)
    if place.folder == own:
        return inside
    outside = RepositoryAccess(project, role).hidden_at(place.sha)
    return lambda path: inside(path) if _is_within(path, own) else outside(path)


def folder_history(
    project: project_service.Project, commit: Optional[str], folder: str, role: Role
) -> ProjectHistory:
    """What to list as the commits of ``folder``, which is not in the project's folder.

    It is not found unless the caller sees a file in it at ``commit``.
    """

    place, listing = _visible_listing(project, commit, role, "")
    if not any(file["path"].startswith(f"{folder}/") for file in listing["files"]):
        raise errors.NotFound("Folder not found")
    return ProjectHistory(folder, nested=RepositoryAccess(project, role).hidden_history(place.sha, folder))


def hidden_from(project: project_service.Project, role: Role) -> Callable[[str], bool]:
    """Whether a path in the project's folder belongs to another project, which ``role`` cannot see.

    Paths are from the top of the repository.
    """

    folder = project_outputs.project_location(project).relative_path
    row = workspace.get_project_by_id(project.id) or {}
    rows = workspace.get_projects_by_repo(str(row["repo_id"])) if row.get("repo_id") else []
    others = [(_folder_of(other), other) for other in rows if other["id"] != project.id]
    others = [(at, other) for at, other in others if _is_within(at, folder)]
    if not others:
        return lambda path: False
    seen = {each["id"] for each in workspace.get_all_projects(role)}
    # A folder with several projects is shown when one of them can be seen.
    nested = {at: False for at, _other in others if at != folder}
    # In the same folder, a project owns the KiCad files that have its name.
    siblings = set()
    for at, other in others:
        if at != folder:
            nested[at] = nested[at] or other["id"] in seen
        elif other["id"] not in seen:
            siblings.add(posixpath.splitext(posixpath.basename(other.get("project_file_rel") or ""))[0])

    def hidden(path: str) -> bool:
        closest = max((at for at in nested if _is_within(path, at)), key=len, default=None)
        if closest is not None:
            return not nested[closest]
        stem, suffix = posixpath.splitext(_inside(path, folder))
        return suffix in OWNED_SUFFIXES and stem in siblings

    return hidden


def _cached(repo: Path, sha: str, folder: str) -> dict[str, Any]:
    key = str(repo.resolve())
    parameters = {"version": _VERSION, "folder": folder}
    cached = git_read_cache.unwrap(git_read_cache.get("project_files", key, sha, parameters))
    if isinstance(cached, dict):
        return cached
    found = read_listing(repo, sha, folder)
    git_read_cache.put("project_files", key, sha, parameters, found)
    return found


def read_listing(repo: Path, sha: str, folder: str) -> dict[str, Any]:
    """``{"files": [...], "commits": [...]}`` in ``folder`` at ``sha``, with paths from the top of the repository."""

    files = list(_tree(repo, sha, folder))
    if not files:
        return {"files": [], "commits": []}
    pointers = _pointers(repo, [file["blob"] for file in files if file["kind"] == "file" and file["size"] in LFS_POINTER_SIZES])
    for file in files:
        file["lfs"], file["size"] = pointers.get(file["blob"], (None, file["size"]))

    # A shallow clone's oldest commits look as if they had added every file.
    shallow = _text(git(repo, "rev-parse", "--is-shallow-repository")).strip() == "true"
    looking = {(file["path"], file["blob"]): file for file in files}
    commits = []
    # Newest first: the first commit that gave a path its content is the last that changed it.
    for commit, parents, changes in _log(repo, sha, folder):
        found = [file for change in changes if (file := looking.pop(change, None))]
        if found and (parents or not shallow):
            commits.append(commit)
            for file in found:
                file["commit"] = commit["hash"]
        if not looking:
            break
    return {"files": files, "commits": commits}


def _tree(repo: Path, sha: str, folder: str) -> Iterator[dict[str, Any]]:
    scope = ("--", f"{folder}/") if folder else ()
    # A partial clone lacks files of older commits: git says BAD for the size of one, which would take a download each.
    listed = git(repo, "ls-tree", "-r", "-l", "-z", "--full-tree", sha, *scope, fetch_missing=False)
    for entry in _text(listed).split("\0")[:-1]:
        meta, path = entry.split("\t", 1)
        mode, _type, blob, size = meta.split()
        yield {
            "path": path,
            "kind": _KINDS.get(mode, "file"),
            "blob": blob,
            "size": int(size) if size.isdigit() else None,
            "commit": None,
        }


def _pointers(repo: Path, blobs: list[str]) -> dict[str, tuple[str, int]]:
    """The LFS object and the real size of each of ``blobs`` that is an LFS pointer."""

    blobs = list(dict.fromkeys(blobs))
    if not blobs:
        return {}
    output = git(repo, "cat-file", "--batch", stdin="".join(f"{blob}\n" for blob in blobs).encode("ascii"))
    found = {}
    start = 0
    for blob in blobs:
        header = output.index(b"\n", start)
        end = header + 1 + int(output[start:header].split()[2])
        pointer = lfs_pointer(output[header + 1 : end])
        if pointer:
            found[blob] = pointer
        start = end + 1
    return found


def _log(repo: Path, sha: str, folder: str) -> Iterator[tuple[dict[str, str], list[str], list[tuple[str, str]]]]:
    """Each commit that changed ``folder``, children first: the commit, its parents, and ``(path, blob)`` changes.

    A merge changes only the files that differ from all its parents.
    """

    fields = iter(_text(git(
        repo, "-c", "log.showRoot=true", "-c", "log.showSignature=false",
        "log", "--topo-order", "-c", "--raw", "--no-abbrev", "--no-renames", "-z",
        "--format=@%H%x00%P%x00%an%x00%cI%x00%s", sha, "--", f":(top,literal){folder}" if folder else ":/",
    )).split("\0"))
    current = None
    for field in fields:
        field = field.lstrip("\n")
        if field.startswith("@"):
            if current:
                yield current
            parents = next(fields).split()
            current = ({"hash": field[1:], "author": next(fields), "date": next(fields), "message": next(fields)}, parents, [])
        elif field.startswith(":") and current:
            # The modes, then the blobs: one for each parent, then the result. The status is last.
            current[2].append((next(fields), field.split()[-2]))
    if current:
        yield current


def _git_dir(repo: Path) -> str:
    return _text(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")).strip()


def _folder_of(row: dict[str, Any]) -> str:
    folder = str(row.get("relative_path") or "").strip("/")
    return "" if folder == "." else folder


def _is_within(path: str, folder: str) -> bool:
    return not folder or path == folder or path.startswith(f"{folder}/")


def _inside(path: str, folder: str) -> str:
    return path[len(folder) + 1 :] if folder else path


def _text(output: bytes) -> str:
    # The answer is JSON: a name that is not UTF-8 cannot be sent as it is.
    return output.decode("utf-8", "replace")


__all__ = [
    "Place", "VisibleTree", "folder_history", "hidden_from", "list_files", "place_at", "read_file", "read_listing",
    "visible_tree",
]
