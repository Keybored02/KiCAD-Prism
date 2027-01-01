"""Which commits are a project's history (issue #681).

A repository can hold several projects, and several can share a directory.
History filtered by directory alone listed a neighbour's commits as this
project's, and commits from before this project existed, which then could not
be opened or compared. A project's history is the commits that change a file in
its directory that no other project owns, from the commit that added its
project file onwards.

When that commit renamed or moved the project file, the history goes on under
the earlier name. The project cannot be opened there, so those commits carry
the name it had.

Ownership follows KiCad's rule, as ``path_config_service`` does: ``top.kicad_pro``
owns the ``top.*`` KiCad files beside it. A registered project in a
subdirectory owns that subdirectory.
"""

from __future__ import annotations

import posixpath
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

from app.services.file_lineage import earlier_names

#: The files a ``.kicad_pro`` owns by its stem.
OWNED_SUFFIXES = (".kicad_pro", ".kicad_prl", ".kicad_sch", ".kicad_pcb", ".kicad_dru")
#: The KiCad 5 files a ``.pro`` owns besides its board.
_KICAD5_SUFFIXES = (".pro", ".sch")


@dataclass(frozen=True)
class ProjectHistory:
    """What decides a project's history: its directory, its own file, and the
    directories of the registered projects inside it."""

    relative_path: str = ""
    anchor: Optional[str] = None
    nested: tuple[str, ...] = ()
    #: Only the commits that change this folder of the project, from the top of the repository.
    folder: str = ""


@dataclass(frozen=True)
class HistoryScope:
    """``git log`` arguments for a project's history at one commit."""

    pathspecs: tuple[str, ...] = ()
    #: Parents of the commit that added the project file: their ancestors are
    #: from before the project existed.
    before: tuple[str, ...] = ()
    #: Set when the project file had other names: the whole history, newest first,
    #: each commit with the project file's earlier name in it, or "".
    commits: tuple[tuple[str, str], ...] = ()
    #: The pathspecs of the project under each earlier name.
    earlier: Mapping[str, tuple[str, ...]] = field(default_factory=dict)

    def revs(self, sha: str) -> list[str]:
        return [sha, "--not", *self.before] if self.before else [sha]

    def moved_from(self, commit: str, directory: str) -> tuple[str, ...]:
        """The project's pathspecs at ``commit``, if it was in a folder outside ``directory`` then."""

        name = dict(self.commits).get(commit, "")
        return self.earlier[name] if name and not is_within(name, directory) else ()

    def key(self) -> str:
        return "\0".join([*self.pathspecs, "--not", *self.before])


def is_within(path: str, directory: str) -> bool:
    return not directory or path.startswith(f"{directory}/")


def _join(directory: str, name: str) -> str:
    return posixpath.join(directory, name) if directory else name


def _literal(path: str, *, exclude: bool = False) -> str:
    return f":({'exclude,' if exclude else ''}literal){path}"


def history_scope(repo: Any, sha: str, project: ProjectHistory) -> HistoryScope:
    """The scope of ``project``'s history at ``sha``; ``repo`` is a GitPython ``Repo``."""

    directory, anchor = _location(project)
    pathspecs: list[str] = []
    listed = project.folder or directory
    if listed or anchor or project.nested:
        pathspecs.append(_literal(listed) if listed else ":/")
        pathspecs += _sibling_exclusions(repo, sha, directory, anchor)
        pathspecs += [
            _literal(nested, exclude=True) for nested in sorted(project.nested) if not is_within(f"{listed}/", nested)
        ]
    return HistoryScope(tuple(pathspecs), _parents_of_first_add(repo, sha, anchor))


def _location(project: ProjectHistory) -> tuple[str, str]:
    """The project's directory and its project file, from the top of the repository."""

    directory = project.relative_path.strip("/")
    if directory == ".":
        directory = ""
    return directory, _join(directory, project.anchor) if project.anchor else ""


def project_file_of(project: ProjectHistory) -> str:
    """The project's own file, from the top of the repository; "" when none is recorded."""

    return _location(project)[1]


def with_earlier_names(repo: Any, sha: str, project: ProjectHistory, scope: HistoryScope) -> HistoryScope:
    """``scope`` extended to the commits in which the project file had another name."""

    directory, anchor = _location(project)
    # A folder is not followed to where the project was before.
    names = earlier_names(Path(repo.working_dir), sha, anchor) if anchor and not project.folder else {}
    if not names:
        return scope

    def commits(*args: str) -> list[str]:
        return repo.git.execute(["git", "log", "--format=%H", *args]).split()

    others = other_project_files(repo, sha, {anchor, *names})
    found = dict.fromkeys(commits(*scope.revs(sha), "--", *scope.pathspecs), "")
    earlier = {}
    for name, held in names.items():
        earlier[name] = _earlier_pathspecs(name, directory, project.nested, others)
        for commit in commits("--full-history", "--no-merges", sha, "--", *earlier[name]):
            if commit in held:
                found.setdefault(commit, name)
        found.update({commit: name for commit in found if commit in held})
    history = tuple((commit, found[commit]) for commit in commits(sha) if commit in found)
    return HistoryScope(scope.pathspecs, scope.before, history, earlier)


def other_project_files(repo: Any, sha: str, own: set[str]) -> list[str]:
    """Every project file the repository ever had, except this project's."""

    added = repo.git.execute([
        "git", "log", "--full-history", "--no-renames", "--diff-filter=A", "--name-only", "--format=", "-z", sha,
        "--", "*.kicad_pro", "*.pro",
    ])
    return sorted(set(filter(None, added.split("\0"))) - own)


def _earlier_pathspecs(
    name: str, directory: str, nested: Sequence[str], others: Sequence[str]
) -> tuple[str, ...]:
    """The project's files while its project file was ``name``.

    Inside the directory the project has now, that is the same directory. Elsewhere
    it is the directory of ``name``, without the directories of other projects:
    a user may see this project and not those.
    """

    old_directory = posixpath.dirname(name)
    inside = is_within(name, directory)
    base = directory if inside else old_directory
    excluded = set(nested) if inside else set()
    stem = posixpath.splitext(name)[0]
    files = []
    for other in others:
        other_directory = posixpath.dirname(other)
        other_stem = posixpath.splitext(other)[0]
        if other_directory == old_directory:
            if other_stem != stem:
                files += [other_stem + suffix for suffix in (*OWNED_SUFFIXES, *_KICAD5_SUFFIXES)]
        elif not inside and (not base or other_directory.startswith(f"{base}/")):
            excluded.add(other_directory)
    top = [path for path in excluded if not any(path.startswith(f"{outer}/") for outer in excluded)]
    return (
        _literal(base) if base else ":/",
        *(_literal(path, exclude=True) for path in sorted({*files, *top})),
    )


def _sibling_exclusions(repo: Any, sha: str, directory: str, anchor: str) -> list[str]:
    if not anchor:
        return []
    listing = repo.git.execute(
        ["git", "ls-tree", "--name-only", sha, "--", f"{directory}/" if directory else "."]
    )
    exclusions = []
    for path in listing.splitlines():
        if not path.endswith(".kicad_pro") or path == anchor:
            continue
        stem = path[: -len(".kicad_pro")]
        exclusions += [_literal(stem + suffix, exclude=True) for suffix in OWNED_SUFFIXES]
    return exclusions


def _parents_of_first_add(repo: Any, sha: str, anchor: str) -> tuple[str, ...]:
    if not anchor:
        return ()
    added = repo.git.execute(
        ["git", "log", "--no-renames", "--diff-filter=A", "--format=%H", sha, "--", _literal(anchor)]
    ).split()
    if not added:
        return ()
    parents = repo.git.execute(["git", "rev-list", "--parents", "-n", "1", added[-1]]).split()[1:]
    return tuple(parents)


def project_history(directory: str, anchor: Optional[str], project_id: str, rows: Sequence[Any]) -> ProjectHistory:
    """``ProjectHistory`` for a project at ``directory``, given its repository's workspace rows."""

    def directory_of(row: Any) -> str:
        value = str(row.get("relative_path") or "").strip("/")
        return "" if value == "." else value

    nested = tuple(sorted({
        directory_of(row)
        for row in rows
        if row.get("id") != project_id
        and directory_of(row) not in ("", directory)
        and (not directory or directory_of(row).startswith(directory + "/"))
    }))
    return ProjectHistory(directory, anchor or None, nested)
