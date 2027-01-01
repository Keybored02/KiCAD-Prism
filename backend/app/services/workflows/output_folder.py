"""Put a run's files in the project's output folder, then commit and push only those.

A run on the branch that Prism has checked out writes in the checkout. For
another branch the commit is made beside it, and the checkout stays as it is.

The folder comes from the project's settings and the file names from a command,
so both are checked here again: a file such as ``.gitlab-ci.yml`` would make
the Git host run something.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path, PurePosixPath
from typing import Any

from app.services import project_revision, project_service
from app.services.git_remote_access import git_env
from app.services.workflows.run import safe_path

_NAME, _EMAIL = "KiCAD Prism", "prism@example.com"
AUTHOR = f"{_NAME} <{_EMAIL}>"
#: What Prism looks for in a project that doesn't say.
_DEFAULTS = {"design": "Design-Outputs", "manufacturing": "Manufacturing-Outputs", "renders": "assets/renders"}
_FROM_STDIN = ("--pathspec-from-file=-", "--pathspec-file-nul")
_SETTINGS = {"design": "designOutputs", "manufacturing": "manufacturingOutputs"}


class CannotSave(RuntimeError):
    """The files can't go in the project. The message is for the user."""


@dataclass(slots=True)
class Saved:
    message: str
    folder: str
    commit: str = ""
    pushed: bool = False
    notes: list[str] = field(default_factory=list)


def folders(config: Any) -> dict[str, str]:
    """The folder for each value of ``save_to``, as the project's settings write it."""

    return {
        key: str(getattr(config, _SETTINGS.get(key, ""), None) or default).replace("\\", "/")
        for key, default in _DEFAULTS.items()
    }


def folder_for(project: Any, save_to: str) -> str:
    """The folder of ``save_to``, from the project's, or ``CannotSave``."""

    chosen = folders(project_service.path_config_for(project))[save_to]
    parts = [part for part in PurePosixPath(chosen.removeprefix("./")).parts if part != "."]
    if chosen.startswith("/") or not parts or safe_path("/".join(parts)) != "/".join(parts):
        raise CannotSave(
            f"Files can't go in {chosen!r}. Choose a folder inside the project whose path has no part "
            "that starts with a dot, in the project's settings"
        )
    return "/".join(parts)


def checked_out(repo: Path) -> str:
    """The name of the branch in the checkout, or an empty string when it is on a commit."""

    return _git(repo, "symbolic-ref", "--quiet", "--short", "HEAD", ok=(0, 1)).strip()


def branch_ref(repo: Path, branch: str) -> str:
    """Where Prism has this branch: as the remote had it at the last sync, or else its own. Empty if it has neither."""

    for ref in (f"refs/remotes/origin/{branch}", f"refs/heads/{branch}"):
        if _git(repo, "show-ref", "--verify", "--", ref, ok=(0, 1, 128)):
            return ref
    return ""


def commit_files(project: Any, save_to: str, archive: Path, message: str, *, branch: str = "") -> Saved:
    """``branch`` is the one the files are for. Empty is the one in the checkout."""

    location = project_revision.locate(project)
    folder = folder_for(project, save_to)
    if branch and branch != checked_out(location.repo_root):
        return _commit_beside(location, folder, archive, message, branch)
    saved = Saved("", folder)
    repo, base = location.repo_root, location.checkout / folder
    with zipfile.ZipFile(archive) as packed:
        names = [name for name in packed.namelist() if safe_path(name) == name]
        paths = {name: (base / name).relative_to(repo).as_posix() for name in names}
        for path in paths.values():
            _refuse_links(repo, repo / path)
        _leave_ignored(partial(_git, repo), paths, saved)
        try:
            for name, path in paths.items():
                (repo / path).parent.mkdir(parents=True, exist_ok=True)
                with packed.open(name) as made, open(repo / path, "wb") as target:
                    shutil.copyfileobj(made, target)
            listed = list(paths.values())
            _git(repo, "add", *_FROM_STDIN, paths=listed)
            if not set(_git(repo, "diff", "--cached", "--name-only", "-z").split("\0")) & set(listed):
                saved.message = "The files were already in the project, nothing to commit"
                return saved
            author = (f"--author={AUTHOR}", f"--message={message}")
            _git(repo, "commit", "--quiet", "--only", *author, *_FROM_STDIN, paths=listed)
        except (OSError, CannotSave) as error:
            _undo(repo, list(paths.values()))
            raise CannotSave(f"The files couldn't be committed: {error}") from error
    saved.commit = _git(repo, "rev-parse", "HEAD").strip()
    committed = f"{_count(paths)} committed"
    try:
        _git(repo, "push", "--quiet", "origin", "HEAD")
        saved.pushed = True
        saved.message = f"{committed} to {folder} and pushed"
    except CannotSave as error:
        saved.message = f"{committed} to {folder}, but the push failed: {error}"
    return saved


def _commit_beside(
    location: project_revision.ProjectLocation, folder: str, archive: Path, message: str, branch: str
) -> Saved:
    """Commit on top of a branch that isn't checked out, with an index and a folder made for it."""

    repo, saved = location.repo_root, Saved("", folder)
    ref = branch_ref(repo, branch)
    if not ref:
        raise CannotSave(f"Prism doesn't have the branch {branch} any more")
    parent = _git(repo, "rev-parse", "--verify", f"{ref}^{{commit}}").strip()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as made:
        tree = Path(made) / "tree"
        tree.mkdir()
        git = partial(
            _git,
            tree,
            environment={
                "GIT_DIR": _git(repo, "rev-parse", "--absolute-git-dir").strip(),
                "GIT_WORK_TREE": str(tree),
                "GIT_INDEX_FILE": str(Path(made) / "index"),
                "GIT_AUTHOR_NAME": _NAME,
                "GIT_AUTHOR_EMAIL": _EMAIL,
            },
        )
        git("read-tree", parent)
        entries = [entry.split("\t", 1) for entry in git("ls-files", "--stage", "-z").split("\0") if entry]
        links = {path for mode, path in entries if mode.startswith("120000")}
        # What to ignore is read from the folder. The attributes come from the index.
        rules = [path for _mode, path in entries if PurePosixPath(path).name == ".gitignore"]
        if rules:
            git("checkout-index", "-z", "--stdin", paths=rules)
        base = PurePosixPath(location.relative_path) / folder
        with zipfile.ZipFile(archive) as packed:
            paths = {name: (base / name).as_posix() for name in packed.namelist() if safe_path(name) == name}
            for path in paths.values():
                if link := links & {path, *map(str, PurePosixPath(path).parents)}:
                    raise CannotSave(f"{min(link)} is a link, so files can't go there")
            _leave_ignored(git, paths, saved)
            for name, path in paths.items():
                (tree / path).parent.mkdir(parents=True, exist_ok=True)
                with packed.open(name) as content, open(tree / path, "wb") as target:
                    shutil.copyfileobj(content, target)
        git("add", *_FROM_STDIN, paths=list(paths.values()))
        content = git("write-tree").strip()
        if content == _git(repo, "rev-parse", f"{parent}^{{tree}}").strip():
            saved.message = f"The files were already in {branch}, nothing to commit"
            return saved
        saved.commit = git("commit-tree", content, "-p", parent, "-m", message).strip()
    made_it = f"{_count(paths)} committed to {folder} on {branch}"
    local = ref.startswith("refs/heads/")
    if local:
        _git(repo, "update-ref", ref, saved.commit, parent)
    try:
        _git(repo, "push", "--quiet", "origin", f"{saved.commit}:refs/heads/{branch}")
    except CannotSave as error:
        if not local:
            raise CannotSave(f"The files couldn't be pushed to {branch}: {error}") from error
        saved.message = f"{made_it}, but the push failed: {error}"
        return saved
    saved.pushed = True
    saved.message = f"{made_it} and pushed"
    return saved


def _count(paths: Mapping[str, str]) -> str:
    return f"{len(paths)} {'file' if len(paths) == 1 else 'files'}"


def _leave_ignored(git: Any, paths: dict[str, str], saved: Saved) -> None:
    """Take the files that the repository ignores out of ``paths``, with a note for each."""

    ignored = set(git("check-ignore", "-z", "--stdin", paths=list(paths.values()), ok=(0, 1)).split("\0"))
    for name in [name for name, path in paths.items() if path in ignored]:
        saved.notes.append(f"{paths.pop(name)}: ignored by the repository's .gitignore, not committed")
    if not paths:
        raise CannotSave("The repository's .gitignore ignores all of the files")


def _git(
    repo: Path,
    *args: str,
    paths: list[str] | None = None,
    ok: tuple[int, ...] = (0,),
    environment: Mapping[str, str] | None = None,
) -> str:
    literal = () if args[0] == "check-ignore" else ("--literal-pathspecs",)  # It always is, and refuses the option.
    done = subprocess.run(
        ["git", *literal, "-C", str(repo), *args],
        input="\0".join(paths or ()).encode(),
        capture_output=True,
        env=git_env() if args[0] == "push" else {**os.environ, **environment} if environment else None,
        check=False,
    )
    if done.returncode not in ok:
        raise CannotSave(done.stderr.decode("utf-8", "replace").strip()[-500:] or f"git {args[0]} failed")
    return done.stdout.decode("utf-8", "replace")


def _refuse_links(repo: Path, path: Path) -> None:
    """A link in the repository could lead a file out of the output folder."""

    for part in (path, *path.parents):
        if part == repo:
            return
        if part.is_symlink():
            raise CannotSave(f"{part.relative_to(repo).as_posix()} is a link, so files can't go there")


def _undo(repo: Path, paths: list[str]) -> None:
    """Leave the checkout as the last commit has it, or the next sync would stop on these files."""

    try:
        _git(repo, "reset", "--quiet", *_FROM_STDIN, paths=paths)
        tracked = [path for path in _git(repo, "ls-files", "-z").split("\0") if path in set(paths)]
        for path in set(paths) - set(tracked):
            (repo / path).unlink(missing_ok=True)
        if tracked:
            _git(repo, "checkout", "--quiet", *_FROM_STDIN, paths=tracked)
    except (OSError, CannotSave):
        pass  # The first error is the one to report.
