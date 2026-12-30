"""How often the sheet or board of a comment changed after the comment was written.

A comment keeps the commit that was shown and the sheet it is on, with the
sheet's name at that commit. The sheet can be renamed or moved later, so the
file of today is found through its history (``file_lineage``). A comment
without a commit, or on a commit outside the history of the revision, has no
answer.
"""

from __future__ import annotations

import posixpath
from dataclasses import dataclass
from functools import cached_property
from typing import Any, Iterable, Mapping, Optional

from app.core.errors import NotFound
from app.core.roles import Role
from app.services import git_service, project_outputs, project_service
from app.services.design_bundle.revision_key import git
from app.services.earlier_location import location_at
from app.services.project_file_history import CanSee, FileHistory, file_history

#: The name the viewer gives the first sheet, whatever its file is called.
_FIRST_SHEET = "root.kicad_sch"


@dataclass(frozen=True)
class FileChanges:
    comment_id: str
    #: The file at the revision, from the top of the repository.
    path: str
    #: How many commits changed it after the comment.
    changes: int


def project_file_at(project: project_service.Project, ref: Optional[str]) -> str:
    """The project's file at ``ref``, from the top of the repository, under the name it had there."""

    location = location_at(project, _resolve(project, ref))
    return posixpath.join(location.relative_path, location.anchor or "")


def changes_since_comments(
    project: project_service.Project,
    ref: Optional[str],
    comments: Iterable[Mapping[str, Any]],
    can_see: CanSee,
    role: Role,
) -> list[FileChanges]:
    """The comments whose sheet or board changed after them, up to ``ref``."""

    history = _DesignHistory(project, _resolve(project, ref), can_see, role)
    found: dict[tuple[str, str], Optional[tuple[str, int]]] = {}
    changed: list[FileChanges] = []
    for comment in comments:
        commit = str((comment.get("anchor") or {}).get("commit") or "")
        name = _file_name(comment)
        if not commit or not name:
            continue
        if (commit, name) not in found:
            found[commit, name] = history.changes_since(commit, name)
        answer = found[commit, name]
        if answer and answer[1]:
            changed.append(FileChanges(str(comment["id"]), *answer))
    return changed


def _resolve(project: project_service.Project, ref: Optional[str]) -> str:
    repo_path, _folder = project_outputs.repo_context(project)
    return git_service.resolve_commit_sha(repo_path, ref or "HEAD")


def _file_name(comment: Mapping[str, Any]) -> str:
    """The file from the project's folder; ``.kicad_pcb`` and ``.kicad_sch`` alone are the project's own.

    A sheet is recorded as ``<file>:<its place in the hierarchy>``. Old comments
    can have only that place, or a page number, which name no file.
    """

    if comment.get("context") == "PCB":
        return ".kicad_pcb"
    page = str((comment.get("location") or {}).get("page") or "").split(":", 1)[0]
    if page == _FIRST_SHEET:
        return ".kicad_sch"
    return page if page.endswith(".kicad_sch") else ""


def _in_project(project_file: str, name: str) -> str:
    if name.startswith("."):
        return posixpath.splitext(project_file)[0] + name
    return posixpath.normpath(posixpath.join(posixpath.dirname(project_file), name))


class _DesignHistory:
    """The histories of the files of a project's design at one commit."""

    def __init__(self, project: project_service.Project, sha: str, can_see: CanSee, role: Role) -> None:
        self._project = project
        self._sha = sha
        self._can_see = can_see
        self._role = role
        self._repo = project_outputs.project_location(project).repo_root
        self._histories: dict[str, Optional[FileHistory]] = {}
        self._ancestors: dict[str, frozenset[str]] = {}
        self._trees: dict[str, frozenset[str]] = {}

    def changes_since(self, commit: str, name: str) -> Optional[tuple[str, int]]:
        """Today's path of the file that was ``name`` at ``commit``, and how many commits changed it since."""

        before = self._ancestors_of(commit)
        if not before:
            return None
        same = _in_project(self._project_file, name)
        history = self._history(same)
        if history is not None and _name_in(history, before) != same:
            history = None
        if history is None or same not in self._files(self._sha):
            was = _in_project(project_file_at(self._project, commit), name)
            # Without another name, the file was deleted.
            history = self._renamed(was, commit, same, before) or history
        if history is None:
            return None
        return history.path, sum(sha not in before for sha, _name in history.commits)

    def _renamed(self, was: str, commit: str, same: str, before: frozenset[str]) -> Optional[FileHistory]:
        """The history of the file that was ``was`` at ``commit``, under another name now."""

        then, now = self._files(commit), self._files(self._sha)
        if was not in then:
            return None
        suffix = posixpath.splitext(was)[1]
        new = sorted((file for file in now - then if file.endswith(suffix)), key=lambda file: (file != same, file))
        for path in new:
            history = self._history(path)
            if history is not None and _name_in(history, before) == was:
                return history
        return None

    def _history(self, path: str) -> Optional[FileHistory]:
        if path not in self._histories:
            try:
                self._histories[path] = file_history(self._project, path, self._sha, self._can_see, self._role)
            except NotFound:
                self._histories[path] = None
        return self._histories[path]

    def _files(self, sha: str) -> frozenset[str]:
        if sha in self._trees:
            return self._trees[sha]
        listed = git(self._repo, "ls-tree", "-r", "-z", "--name-only", "--full-tree", sha)
        self._trees[sha] = frozenset(listed.decode("utf-8", "replace").split("\0")[:-1])
        return self._trees[sha]

    @cached_property
    def _project_file(self) -> str:
        return project_file_at(self._project, self._sha)

    @cached_property
    def _parents(self) -> dict[str, list[str]]:
        lines = git(self._repo, "rev-list", "--parents", self._sha).decode("ascii").splitlines()
        return {sha: parents for sha, *parents in map(str.split, lines)}

    def _ancestors_of(self, commit: str) -> frozenset[str]:
        """``commit`` and every commit before it; empty when it is not in the history of the revision."""

        if commit not in self._ancestors:
            seen: set[str] = set()
            waiting = [commit] if commit in self._parents else []
            while waiting:
                sha = waiting.pop()
                if sha not in seen:
                    seen.add(sha)
                    waiting += self._parents.get(sha, ())
            self._ancestors[commit] = frozenset(seen)
        return self._ancestors[commit]


def _name_in(history: FileHistory, commits: frozenset[str]) -> Optional[str]:
    """The file's name in the newest of ``commits`` that changed it; ``None`` when none did."""

    return next((name for sha, name in history.commits if sha in commits), None)


__all__ = ["FileChanges", "changes_since_comments", "project_file_at"]
