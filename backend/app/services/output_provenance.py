"""Which commit an output file comes from, and whether the design changed since.

A file is followed by its content: its commit is the one that gave the file the
bytes it has now. Moving the project's folder does not make its outputs look
new, and does not make them look out of date.

Git knows the commit that contains a file, not the design it was generated
from. A file regenerated with the same bytes stays with its first commit.

A commit's answer never changes, so results are cached by commit.
"""

from __future__ import annotations

import posixpath
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Iterator, Mapping, NamedTuple, Optional

from app.core import errors
from app.services import project_outputs, project_revision, project_service
from app.services.design_bundle.revision_key import git
from app.services.git_read_cache_service import git_read_cache
from app.services.workspace_service import workspace

#: Part of the cache key: raise it when the same commit would give another answer.
_VERSION = 1
_DESIGN_SUFFIXES = (".kicad_sch", ".kicad_pcb")


@dataclass(frozen=True)
class Scope:
    """What to read in a commit. Folders are from the top of the repository, ``""`` for the top."""

    outputs: str
    #: The project's folder and its ``.kicad_pro``, whose design the outputs are compared with.
    project: str
    anchor: str = ""
    #: Every output folder of the project: a board copied there is not the design.
    not_design: tuple[str, ...] = ()
    #: The folders of the repository's other projects. A file is not followed into them.
    others: tuple[str, ...] = ()


class _Change(NamedTuple):
    path: str
    old_blob: str
    blob: str


class _Commit(NamedTuple):
    sha: str
    parents: list[str]
    author: str
    date: str
    message: str
    changes: list[_Change]


def output_provenance(project: project_service.Project, output_type: str, commit: Optional[str]) -> dict[str, Any]:
    """The ``design`` or ``manufacturing`` output files at ``commit``, or in the working tree without one.

    The working tree is answered from ``HEAD``, without the files that differ from it.
    """

    location = project_outputs.project_location(project)
    config = project_outputs.path_config_at(project, commit)

    def in_repo(folder: str) -> str:
        return project_outputs.settings_path_in_repo(location.sub_path, folder)

    try:
        sha = project_revision.resolve_commit(location, commit or "HEAD")
    except project_revision.RevisionNotFound as error:
        raise errors.NotFound(f"Commit not found: {commit or 'HEAD'}") from error
    row = workspace.get_project_by_id(project.id) or {}
    rows = workspace.get_projects_by_repo(str(row["repo_id"])) if row.get("repo_id") else []
    folders = {str(other.get("relative_path") or "").strip("/") for other in rows if other.get("id") != project.id}
    scope = Scope(
        outputs=in_repo(project_outputs.output_dir_in(config, output_type)),
        project=location.relative_path,
        anchor=location.anchor or "",
        not_design=tuple(in_repo(folder) for folder in (config.designOutputs, config.manufacturingOutputs) if folder),
        others=tuple(sorted({"" if folder == "." else folder for folder in folders} - {location.relative_path})),
    )
    found = _cached(location.repo_root, sha, scope)
    if not commit:
        changed = _changed_in_worktree(location.repo_root, scope.outputs)
        found = {**found, "files": [file for file in found["files"] if _join(scope.outputs, file["path"]) not in changed]}
    return {"resolved_commit": sha, **found}


def _cached(repo: Path, sha: str, scope: Scope) -> dict[str, Any]:
    key = str(repo.resolve())
    parameters = {"version": _VERSION, **vars(scope)}
    cached = git_read_cache.unwrap(git_read_cache.get("output_provenance", key, sha, parameters))
    if isinstance(cached, dict):
        return cached
    found = read_provenance(repo, sha, scope)
    git_read_cache.put("output_provenance", key, sha, parameters, found)
    return found


def read_provenance(repo: Path, sha: str, scope: Scope) -> dict[str, Any]:
    """``{"files": [...], "commits": [...]}`` for the output files at ``sha``, without the cache."""

    tree = _tree(repo, sha)
    outputs = {path: blob for path, blob in tree.items() if _is_listed(path, scope.outputs)}
    if not outputs:
        return {"files": [], "commits": []}
    design = {path: tree[path] for path in _design_files(tree, scope)}
    # Children first.
    log = list(_log(repo, sha))
    origin = _origins(log, {**outputs, **design}, scope)
    if _text(git(repo, "rev-parse", "--is-shallow-repository")).strip() == "true":
        # The oldest commits of a shallow clone look as if they had added every file.
        first = {commit.sha for commit in log if not commit.parents}
        origin = {path: found for path, found in origin.items() if found not in first}
    changed_in = {origin[path] for path in design if path in origin}
    newest_first = sorted(log, key=lambda commit: datetime.fromisoformat(commit.date), reverse=True)
    design_commits = [commit.sha for commit in newest_first if commit.sha in changed_in]
    included = _included(log, design_commits)

    files = []
    for path in sorted(outputs):
        found = origin.get(path)
        missing = [each for each in design_commits if each not in included[found]] if found else []
        files.append({
            "path": path[len(scope.outputs) + 1:] if scope.outputs else path,
            "commit": found,
            "outdated_by": missing[0] if missing else None,
        })
    named = {file[field] for file in files for field in ("commit", "outdated_by")}
    return {
        "files": files,
        "commits": [
            {"hash": each.sha, "author": each.author, "date": each.date, "message": each.message}
            for each in newest_first if each.sha in named
        ],
    }


def _origins(log: Iterable[_Commit], blobs: Mapping[str, str], scope: Scope) -> dict[str, str]:
    """The commit that gave each path its blob, back through moves that kept the content."""

    found: dict[str, str] = {}
    #: ``(name, blob)`` at this point of the log, and the paths it is now.
    looking: dict[tuple[str, str], list[str]] = defaultdict(list)
    for path, blob in blobs.items():
        looking[path, blob].append(path)
    for commit in log:
        # Where the content was before, for a file that moved. Git's own renames
        # miss the files that swap names, and need no more than this to pair the rest.
        left: dict[str, list[str]] = defaultdict(list)
        # A change without a new content is a file mode.
        changes = [change for change in commit.changes if change.blob != change.old_blob]
        for change in changes:
            if not _is_foreign(change.path, scope):
                left[change.old_blob].append(change.path)
        moved = []
        for change in changes:
            paths = looking.pop((change.path, change.blob), None)
            if not paths:
                continue
            if left.get(change.blob):
                name = posixpath.basename(change.path)
                before = min(left[change.blob], key=lambda path: posixpath.basename(path) != name)
                left[change.blob].remove(before)
                moved.append(((before, change.blob), paths))
            else:
                found.update(dict.fromkeys(paths, commit.sha))
        # After the whole commit, where two files can swap names.
        for key, paths in moved:
            looking[key] += paths
        if not looking:
            break
    return found


def _included(log: list[_Commit], targets: list[str]) -> dict[str, set[str]]:
    """Which ``targets`` each commit has in its history, itself included."""

    wanted = set(targets)
    included: dict[str, set[str]] = {}
    for commit in reversed(log):
        sets = [included[parent] for parent in commit.parents if parent in included]
        own = max(sets, key=len, default=set())
        if any(not each <= own for each in sets):
            own = set().union(*sets)
        # Shared with the parent unless this commit adds to it.
        included[commit.sha] = own | {commit.sha} if commit.sha in wanted else own
    return included


def _design_files(tree: Mapping[str, str], scope: Scope) -> list[str]:
    """The project's schematics and layouts, without those of another ``.kicad_pro``."""

    projects = [path for path in tree if path.endswith(".kicad_pro")]
    folders = {posixpath.dirname(path) for path in projects} - {scope.project}
    own = _join(scope.project, scope.anchor)
    siblings = {posixpath.splitext(path)[0] for path in projects if scope.anchor and path != own}
    # A folder of settings can name the project's own folder, or one around it.
    left_out = [folder for folder in scope.not_design if not _within(scope.project, folder)]

    def is_design(path: str) -> bool:
        if not path.endswith(_DESIGN_SUFFIXES) or not _within(path, scope.project):
            return False
        if posixpath.splitext(path)[0] in siblings or any(_within(path, folder) for folder in left_out):
            return False
        folder = posixpath.dirname(path)
        while folder != scope.project:
            if folder in folders:
                return False
            folder = posixpath.dirname(folder)
        return True

    return [path for path in tree if is_design(path)]


def _is_listed(path: str, folder: str) -> bool:
    """Whether the outputs list ``path``: in the folder, and not hidden."""

    if not _within(path, folder):
        return False
    inside = path[len(folder) + 1:] if folder else path
    return not any(part.startswith(".") for part in inside.split("/"))


def _is_foreign(path: str, scope: Scope) -> bool:
    return not _within(path, scope.project) and any(_within(path, folder) for folder in scope.others)


def _within(path: str, folder: str) -> bool:
    return not folder or path == folder or path.startswith(f"{folder}/")


def _join(folder: str, name: str) -> str:
    return posixpath.join(folder, name) if folder else name


def _tree(repo: Path, sha: str) -> dict[str, str]:
    tree = {}
    for entry in _text(git(repo, "ls-tree", "-r", "-z", "--full-tree", sha)).split("\0")[:-1]:
        meta, path = entry.split("\t", 1)
        _mode, kind, blob = meta.split()
        if kind == "blob":
            tree[path] = blob
    return tree


def _log(repo: Path, sha: str) -> Iterator[_Commit]:
    """Every commit up to ``sha``, children first, with the files that differ from all its parents."""

    fields = iter(_text(git(
        repo, "-c", "log.showRoot=true", "-c", "log.showSignature=false",
        "log", "--topo-order", "-c", "--raw", "--no-abbrev", "--no-renames", "-z",
        "--format=@%H%x00%P%x00%an%x00%cI%x00%s", sha, "--",
    )).split("\0"))
    commit: Optional[_Commit] = None
    for field in fields:
        field = field.lstrip("\n")
        if field.startswith("@"):
            if commit:
                yield commit
            commit = _Commit(field[1:], next(fields).split(), next(fields), next(fields), next(fields), [])
        elif field.startswith(":") and commit:
            # One mode and one blob for each parent, then those of the result.
            sides = len(field) - len(field.lstrip(":"))
            blobs = field.lstrip(":").split()[sides + 1 : -1]
            # A merge is listed with one blob for each parent: it moved nothing from a single one.
            commit.changes.append(_Change(next(fields), blobs[0] if sides == 1 else "", blobs[-1]))
    if commit:
        yield commit


def _changed_in_worktree(repo: Path, folder: str) -> set[str]:
    listed = _text(git(
        repo, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=no", "--",
        f":(top,literal){folder}" if folder else ":/",
    ))
    return {entry[3:] for entry in listed.split("\0") if entry}


def _text(output: bytes) -> str:
    # The answer is JSON: a name that is not UTF-8 cannot be sent as it is.
    return output.decode("utf-8", "replace")


__all__ = ["Scope", "output_provenance", "read_provenance"]
