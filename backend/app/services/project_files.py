"""Every file in a project's folder at a commit, and the commit that last changed each.

Only Git is read, never the working tree. A file belongs to the listing when it
is in the project's folder and not in the folder of another project that the
caller cannot see.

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
from app.services import project_outputs, project_revision, project_service
from app.services.design_bundle.materialize import lfs_pointer
from app.services.design_bundle.revision_key import git
from app.services.file_service import CommitFile
from app.services.git_read_cache_service import git_read_cache
from app.services.project_history_scope import OWNED_SUFFIXES
from app.services.workspace_service import workspace

#: Part of the cache key: raise it when the same commit would give another answer.
_VERSION = 1
_KINDS = {"120000": "link", "160000": "submodule"}
#: An LFS pointer is a short text file.
_POINTER_SIZES = range(100, 1025)


@dataclass(frozen=True)
class _LfsFile(CommitFile):
    """A file of a commit that Git LFS keeps outside the repository's objects."""

    stored: Path

    @property
    def content(self) -> bytes:
        return self.stored.read_bytes()

    def cached_path(self) -> Path:
        return self.stored


def list_files(project: project_service.Project, commit: Optional[str], role: Role) -> dict[str, Any]:
    """The project's files at ``commit``, or at ``HEAD``, with paths from the project's folder."""

    location, sha, listing = _visible_listing(project, commit, role)
    store = _lfs_store(location.repo_root) if any(file["lfs"] for file in listing["files"]) else None
    folder = location.relative_path
    files = [
        {
            "path": _inside(file["path"], folder),
            "kind": file["kind"],
            "size": file["size"],
            "commit": file["commit"],
            "available": file["kind"] == "file" and (not file["lfs"] or _stored(store, file) is not None),
        }
        for file in listing["files"]
    ]
    named = {file["commit"] for file in files}
    return {
        "resolved_commit": sha,
        "folder": folder,
        "files": files,
        "commits": [each for each in listing["commits"] if each["hash"] in named],
    }


def read_file(project: project_service.Project, commit: Optional[str], path: str, role: Role) -> CommitFile:
    """One file of :func:`list_files`. Anything that is not listed is not found."""

    location, _sha, listing = _visible_listing(project, commit, role)
    wanted = posixpath.join(location.relative_path, path)
    file = next((each for each in listing["files"] if each["path"] == wanted and each["kind"] == "file"), None)
    if file is None:
        raise errors.NotFound("File not found")
    name = posixpath.basename(path)
    if not file["lfs"]:
        return CommitFile(name, path, str(location.repo_root), file["blob"], file["size"])
    stored = _stored(_lfs_store(location.repo_root), file)
    if stored is None:
        raise errors.NotFound("This file is stored in Git LFS and has not been downloaded to the server.")
    return _LfsFile(name, path, str(location.repo_root), file["lfs"], file["size"], stored)


def _visible_listing(
    project: project_service.Project, commit: Optional[str], role: Role
) -> tuple[project_revision.ProjectLocation, str, dict[str, Any]]:
    location = project_outputs.project_location(project)
    try:
        sha = project_revision.resolve_commit(location, commit or "HEAD")
    except project_revision.RevisionNotFound as error:
        raise errors.NotFound(f"Commit not found: {commit or 'HEAD'}") from error
    listing = _cached(location.repo_root, sha, location.relative_path)
    hidden = hidden_from(project, role)
    return location, sha, {**listing, "files": [file for file in listing["files"] if not hidden(file["path"])]}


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
    pointers = _pointers(repo, [file["blob"] for file in files if file["kind"] == "file" and file["size"] in _POINTER_SIZES])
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
    for entry in _text(git(repo, "ls-tree", "-r", "-l", "-z", "--full-tree", sha, *scope)).split("\0")[:-1]:
        meta, path = entry.split("\t", 1)
        mode, _type, blob, size = meta.split()
        yield {
            "path": path,
            "kind": _KINDS.get(mode, "file"),
            "blob": blob,
            "size": int(size) if size != "-" else None,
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


def _lfs_store(repo: Path) -> Path:
    common = _text(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")).strip()
    return Path(common) / "lfs" / "objects"


def _stored(store: Optional[Path], file: dict[str, Any]) -> Optional[Path]:
    """The file in the LFS store, when it is there and complete."""

    if store is None:
        return None
    oid = file["lfs"]
    path = store / oid[:2] / oid[2:4] / oid
    try:
        return path if path.stat().st_size == file["size"] else None
    except OSError:
        return None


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


__all__ = ["hidden_from", "list_files", "read_file", "read_listing"]
