"""The history of one file, through renames, folder moves, merges and deletions.

``git log --follow`` keeps one name at a time, so it loses commits when a rename
happened on a branch, and it stops when a file was renamed and rewritten
together. Here every commit that touched a name is listed, and where the name
appears, Git is asked what it was called before in that one commit pair. When
Git has no answer, the best partner among the files deleted in the same commit
is taken and marked ``probable``: nothing in Git tells such a rename from an
unrelated deletion, so a caller must say it is a guess.

A history never changes for a given commit, so results are cached by commit.
"""

from __future__ import annotations

import difflib
import posixpath
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Literal, NamedTuple, Optional

from app.services.design_bundle.revision_key import RevisionKeyError, git
from app.services.git_read_cache_service import git_read_cache

#: ``renamed``: Git paired the two files. ``kicad5``: the KiCad 5 name of the
#: same file. ``restored``: deleted, then added again under the same name.
#: ``same_content``: a deleted file with the same bytes. ``probable``: a guess.
Reason = Literal["renamed", "kicad5", "restored", "same_content", "probable"]

#: Part of the cache key: raise it when the same commit would give another answer.
_VERSION = 2
_KICAD5_SUFFIX = {".kicad_pro": ".pro", ".kicad_sch": ".sch"}
_EMPTY_BLOB = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"
#: Git compares the content of at most this many deleted and added files in one commit.
RENAME_LIMIT = 3000
#: Above this many pairs, a new name takes its best partner without comparing the others' claims.
_MAX_PAIRS = 10_000


@dataclass(frozen=True)
class FileLink:
    """``new``, first seen in ``commit``, continues ``old``."""

    commit: str
    old: str
    new: str
    reason: Reason


@dataclass(frozen=True)
class FileLineage:
    #: ``(commit, the file's name in it)``, newest first, in ``git log`` order.
    commits: tuple[tuple[str, str], ...]
    links: tuple[FileLink, ...]
    #: Those of ``commits`` that deleted the file.
    removed: tuple[str, ...] = ()


class _Change(NamedTuple):
    status: str
    blob: str


class _Birth(NamedTuple):
    """``path`` is in ``commit`` and not in ``parent``."""

    commit: str
    parent: str
    path: str
    blob: str
    #: Another parent of a merge already had the name: only this side is missing it.
    side: bool


def file_lineage(repo: Path, repository_key: str, commit: str, path: str) -> FileLineage:
    """The history of ``path`` as of ``commit`` (a full SHA)."""

    parameters = {"path": path, "version": _VERSION}
    cached = git_read_cache.unwrap(git_read_cache.get("file_lineage", repository_key, commit, parameters))
    if isinstance(cached, dict):
        return FileLineage(
            tuple((sha, name) for sha, name in cached["commits"]),
            tuple(FileLink(*link) for link in cached["links"]),
            tuple(cached["removed"]),
        )
    lineage = read_file_lineage(repo, commit, path)
    git_read_cache.put(
        "file_lineage",
        repository_key,
        commit,
        parameters,
        {
            "commits": [list(entry) for entry in lineage.commits],
            "links": [[link.commit, link.old, link.new, link.reason] for link in lineage.links],
            "removed": list(lineage.removed),
        },
    )
    return lineage


def read_file_lineage(repo: Path, commit: str, path: str) -> FileLineage:
    """``file_lineage`` without the cache."""

    return _Walk(repo, commit).run(path)


def earlier_names(repo: Path, commit: str, path: str) -> dict[str, set[str]]:
    """The other names ``path`` had before ``commit``, each with the commits in which it had it.

    Guesses are left out. Not cached: the sets hold every commit, not only those that changed the file.
    """

    walk = _Walk(repo, commit, guess=False)
    walk.run(path)
    return {name: commits for name, commits in walk.visited.items() if name != path}


def renamed_files(repo: Path, old: str, new: str) -> dict[str, str]:
    """New name to old name, as Git pairs all the files of two commits."""

    fields = _git(
        repo, "diff-tree", "-r", "-z", "-M50%", f"-l{RENAME_LIMIT}", "--no-rename-empty",
        "--diff-filter=R", "--name-status", old, new,
    ).split("\0")
    return dict(zip(fields[2::3], fields[1::3]))


def _git(repo: Path, *args: str) -> str:
    return git(repo, "-c", "core.quotepath=off", *args).decode("utf-8", "surrogateescape")


def former_names(repo: Path, repository_key: str, commit: str) -> dict[str, list[str]]:
    """The names that each file of ``commit`` had before, newest first, for all files at once.

    For a search: only what Git pairs in one pass over the history. ``file_lineage`` answers fully, for one file.
    """

    parameters = {"version": _VERSION}
    cached = git_read_cache.unwrap(git_read_cache.get("former_names", repository_key, commit, parameters))
    if isinstance(cached, dict):
        return cached
    names = read_former_names(repo, commit)
    git_read_cache.put("former_names", repository_key, commit, parameters, names)
    return names


def read_former_names(repo: Path, commit: str) -> dict[str, list[str]]:
    """``former_names`` without the cache."""

    def renames(similarity: str) -> str:
        return git(
            repo, "log", "--topo-order", "--no-merges", f"-M{similarity}", f"-l{RENAME_LIMIT}", "--diff-filter=R",
            "--name-status", "-z", "--format=", commit, "--", fetch_missing=False,
        ).decode("utf-8", "replace")

    try:
        output = renames("50%")
    except RevisionKeyError:
        # A partial clone lacks the content to compare. Files moved as they were need none.
        output = renames("100%")
    #: What each name of the past may be called at ``commit``, as of the rename being read.
    now: dict[str, list[str]] = {}
    former: dict[str, list[str]] = {}
    fields = iter(output.split("\0"))
    for status in fields:
        if not status.strip():
            continue
        old, new = next(fields), next(fields)
        names = now.get(new)
        if names is None:
            stem, suffix = posixpath.splitext(new)
            # The file of a KiCad 5 project goes on under the KiCad 6 name, which is not a rename for Git.
            migrated = [stem + name6 for name6, name5 in _KICAD5_SUFFIX.items() if name5 == suffix]
            names = [new, *(later for name in migrated for later in now.get(name, [name]))]
        now[old] = names
        for name in names:
            if name != old and old not in former.setdefault(name, []):
                former[name].append(old)
    return former


class _Walk:
    def __init__(self, repo: Path, tip: str, *, guess: bool = True) -> None:
        self._repo = repo
        self._tip = tip
        self._guess = guess
        #: Every commit up to the tip with its parents, in ``git log`` order.
        self._parents: dict[str, list[str]] = {}
        for line in self._git("rev-list", "--parents", tip, "--").splitlines():
            sha, *parents = line.split()
            self._parents[sha] = parents
        self._changes: dict[str, dict[str, list[_Change]]] = {}
        #: Each name, with the commits that were read for it.
        self.visited: dict[str, set[str]] = {}
        self._names: dict[str, str] = {}
        self._links: dict[tuple[str, str, str], FileLink] = {}

    def run(self, path: str) -> FileLineage:
        todo = [(path, self._tip)]
        while todo:
            name, start = todo.pop()
            for birth in self._life(name, start):
                link = self._origin(birth)
                if link is None:
                    continue
                self._links.setdefault((link.commit, link.old, link.new), link)
                todo.append((link.old, birth.parent))
        order = {sha: index for index, sha in enumerate(self._parents)}
        commits = tuple((sha, self._names[sha]) for sha in sorted(self._names, key=order.__getitem__))
        return FileLineage(
            commits,
            tuple(sorted(self._links.values(), key=lambda link: (order[link.commit], link.new, link.old))),
            tuple(sha for sha, name in commits if any(c.status == "D" for c in self._changes_of(name)[sha])),
        )

    def _life(self, path: str, start: str) -> list[_Birth]:
        """List the commits that changed ``path``, from ``start`` back to where the name appears."""

        changes = self._changes_of(path)
        visited = self.visited.setdefault(path, set())
        births = []
        todo = [start]
        while todo:
            sha = todo.pop()
            if sha in visited:
                continue
            visited.add(sha)
            parents = self._parents[sha]
            found = changes.get(sha, [])
            added = [change for change in found if change.status == "A"]
            if not added:
                # A merge that equals one of its parents changed nothing itself.
                if found and len(found) >= len(parents):
                    self._names.setdefault(sha, path)
                todo += parents
                continue
            without = parents if len(added) >= len(parents) else self._without(parents, path)
            side = len(without) < len(parents)
            if not side:
                self._names.setdefault(sha, path)
            births += [_Birth(sha, parent, path, added[0].blob, side) for parent in without]
            todo += [parent for parent in parents if parent not in without]
        return births

    def _changes_of(self, path: str) -> dict[str, list[_Change]]:
        """Each commit that touched the file ``path``, with one change per parent it differs from."""

        if path not in self._changes:
            rows: dict[str, list[_Change]] = {}
            sha = ""
            fields = iter(self._git(
                "log", "--full-history", "-m", "--root", "--no-renames", "--raw", "--no-abbrev", "-z", "--format=@%H",
                self._tip, "--", f":(literal){path}",
            ).split("\0"))
            for text in fields:
                if text.startswith("@"):
                    sha = text[1:]
                elif text.strip():
                    _old_mode, _new_mode, _old_blob, blob, status = text.split()
                    # A folder matches too, with the files in it.
                    if next(fields) == path:
                        rows.setdefault(sha, []).append(_Change(status[0], blob))
            self._changes[path] = rows
        return self._changes[path]

    def _origin(self, birth: _Birth) -> Optional[FileLink]:
        """What the file was before ``birth``, from the surest evidence to the weakest."""

        def link(old: str, reason: Reason) -> FileLink:
            return FileLink(birth.commit, old, birth.path, reason)

        renames = renamed_files(self._repo, birth.parent, birth.commit)
        if birth.path in renames:
            return link(renames[birth.path], "renamed")
        stem, suffix = posixpath.splitext(birth.path)
        kicad5 = stem + _KICAD5_SUFFIX[suffix] if suffix in _KICAD5_SUFFIX else ""
        if kicad5 and not self._without([birth.parent], kicad5):
            return link(kicad5, "kicad5")
        if birth.side:
            return None
        deleted_in = self._last_deletion(birth)
        if deleted_in and birth.path not in renamed_files(self._repo, self._parents[deleted_in][0], deleted_in).values():
            return link(birth.path, "restored")
        same = self._deleted_with_same_content(birth)
        if same:
            return link(same, "same_content")
        if not self._guess or len(self._parents[birth.commit]) > 1:
            return None
        partner = self._best_partner(birth, renames)
        return link(partner, "probable") if partner else None

    def _without(self, commits: Iterable[str], path: str) -> list[str]:
        """The ``commits`` that do not hold ``path``."""

        return [
            sha for sha in commits
            if not self._git("ls-tree", "--name-only", "-z", "--full-tree", sha, "--", f":(literal){path}")
        ]

    def _last_deletion(self, birth: _Birth) -> Optional[str]:
        """The newest commit before ``birth`` that deleted the same name."""

        changes = self._changes_of(birth.path)
        seen = set()
        todo = [birth.parent]
        deletions = set()
        while todo:
            sha = todo.pop()
            if sha in seen:
                continue
            seen.add(sha)
            if any(change.status == "D" for change in changes.get(sha, [])):
                deletions.add(sha)
            else:
                todo += self._parents[sha]
        return next((sha for sha in self._parents if sha in deletions), None)

    def _deleted_with_same_content(self, birth: _Birth) -> Optional[str]:
        if birth.blob == _EMPTY_BLOB:
            return None
        # Not --find-object: a partial clone would download the content to answer.
        fields = self._git(
            "log", "--full-history", "--no-renames", "--diff-filter=D", "--raw", "--no-abbrev", "--format=", "-z",
            birth.parent, "--",
        ).split("\0")
        return next(
            (name for change, name in zip(fields[::2], fields[1::2])
             if change.split()[2] == birth.blob and name != birth.path),
            None,
        )

    def _best_partner(self, birth: _Birth, renames: dict[str, str]) -> Optional[str]:
        """The deleted file of the same kind that suits ``birth`` best; each goes to one new name."""

        fields = self._git(
            "diff-tree", "-r", "-z", "--no-renames", "--name-status", birth.parent, birth.commit
        ).split("\0")
        changed = list(zip(fields[::2], fields[1::2]))
        kind = _kind(birth.path)
        taken = set(renames.values())
        gone = [name for status, name in changed if status == "D" and name not in taken]
        new = [name for status, name in changed if status == "A" and name not in renames]
        moves = _Moves(gone, new)
        olds = [name for name in gone if _kind(name) == kind]
        news = [name for name in new if _kind(name) == kind]
        if len(olds) * len(news) > _MAX_PAIRS:
            news = [birth.path]
        pairs = sorted(((moves.score(old, name), old, name) for old in olds for name in news), reverse=True)
        used: set[str] = set()
        for _score, old, name in pairs:
            if old in used or name in used:
                continue
            if name == birth.path:
                return old
            used |= {old, name}
        return None

    def _git(self, *args: str) -> str:
        return _git(self._repo, *args)


def name_after_kicad5(path: str) -> Optional[str]:
    """What a KiCad 5 file is called once KiCad has converted it, or ``None`` for another file."""

    stem, suffix = posixpath.splitext(path)
    return next((stem + new for new, old in _KICAD5_SUFFIX.items() if old == suffix), None)


def _kind(path: str) -> str:
    suffix = posixpath.splitext(path)[1].lower()
    return next((new for new, old in _KICAD5_SUFFIX.items() if old == suffix), suffix)


class _Moves:
    """How well two names fit, given everything else deleted and added in the commit."""

    def __init__(self, gone: Iterable[str], new: Iterable[str]) -> None:
        old_names: dict[str, set[str]] = {}
        for path in gone:
            old_names.setdefault(posixpath.basename(path), set()).add(posixpath.dirname(path))
        old_stems: dict[str, set[str]] = {}
        for path in gone:
            stem, suffix = posixpath.splitext(path)
            old_stems.setdefault(suffix, set()).add(stem)
        #: Files that kept their name while moving from one folder to another.
        self._folders: Counter[tuple[str, str]] = Counter()
        self._stems: dict[str, set[str]] = {}
        for path in new:
            folder, name = posixpath.split(path)
            for old in old_names.get(name, ()):
                self._folders[(old, folder)] += 1
            stem, suffix = posixpath.splitext(path)
            self._stems.setdefault(stem, set()).add(suffix)
        self._old_stems = old_stems

    def score(self, old: str, new: str) -> float:
        old_folder, old_name = posixpath.split(old)
        new_folder, new_name = posixpath.split(new)
        old_stem, new_stem = (posixpath.splitext(name)[0].lower() for name in (old_name, new_name))
        total = difflib.SequenceMatcher(None, old_stem, new_stem).ratio()
        if old_stem == new_stem:
            total += 1
        elif self._stem_moved(old, new):
            total += 1
        if old_folder == new_folder:
            total += 0.3
        elif self._folders[(old_folder, new_folder)] > (old_name == new_name):
            total += 0.5
        return total

    def _stem_moved(self, old: str, new: str) -> bool:
        """``board.kicad_pro`` became ``main.kicad_pro`` beside it, so ``board.kicad_pcb`` is ``main.kicad_pcb``."""

        old_stem, own_suffix = posixpath.splitext(old)
        new_stem = posixpath.splitext(new)[0]
        return any(
            old_stem in self._old_stems.get(suffix, ())
            for suffix in self._stems.get(new_stem, ())
            if suffix != own_suffix
        )


__all__ = [
    "FileLineage", "FileLink", "Reason", "earlier_names", "file_lineage", "former_names", "read_file_lineage",
    "read_former_names",
]
