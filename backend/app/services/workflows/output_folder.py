"""Put a run's files in the project's output folder, then commit and push only those.

The folder comes from the project's settings and the file names from a command,
so both are checked here again: a file such as ``.gitlab-ci.yml`` would make
the Git host run something.
"""

from __future__ import annotations

import shutil
import subprocess
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

from app.services import project_revision, project_service
from app.services.git_remote_access import git_env
from app.services.workflows.run import safe_path

AUTHOR = "KiCAD Prism <prism@example.com>"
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


def commit_files(project: Any, save_to: str, archive: Path, message: str) -> Saved:
    location = project_revision.locate(project)
    folder = folder_for(project, save_to)
    saved = Saved("", folder)
    repo, base = location.repo_root, location.checkout / folder
    with zipfile.ZipFile(archive) as packed:
        names = [name for name in packed.namelist() if safe_path(name) == name]
        paths = {name: (base / name).relative_to(repo).as_posix() for name in names}
        for path in paths.values():
            _refuse_links(repo, repo / path)
        ignored = set(_git(repo, "check-ignore", "-z", "--stdin", paths=list(paths.values()), ok=(0, 1)).split("\0"))
        for name in [name for name, path in paths.items() if path in ignored]:
            saved.notes.append(f"{paths.pop(name)}: ignored by the repository's .gitignore, not committed")
        if not paths:
            raise CannotSave("The repository's .gitignore ignores all of the files")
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
    committed = f"{len(paths)} {'file' if len(paths) == 1 else 'files'} committed"
    try:
        _git(repo, "push", "--quiet", "origin", "HEAD")
        saved.pushed = True
        saved.message = f"{committed} to {folder} and pushed"
    except CannotSave as error:
        saved.message = f"{committed} to {folder}, but the push failed: {error}"
    return saved


def _git(repo: Path, *args: str, paths: list[str] | None = None, ok: tuple[int, ...] = (0,)) -> str:
    literal = () if args[0] == "check-ignore" else ("--literal-pathspecs",)  # It always is, and refuses the option.
    done = subprocess.run(
        ["git", *literal, "-C", str(repo), *args],
        input="\0".join(paths or ()).encode(),
        capture_output=True,
        env=git_env() if args[0] == "push" else None,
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
