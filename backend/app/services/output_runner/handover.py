"""Files between the worker and the output runner, copied without trusting either side's names.

``copy_in`` puts a project where commands can read it. ``take`` collects what a
command made. A command can leave links to anywhere, pipes that never answer and
names that break an archive, and this code runs in the worker, which can read
every project: so nothing is opened through a link, and only plain files with
plain names are taken.
"""

from __future__ import annotations

import errno
import os
import shutil
import stat
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import BinaryIO

MAX_DEPTH = 32
_MB = 1024 * 1024
_CHUNK = _MB
# Windows has none of these. The runner is a Linux container.
_NO_FOLLOW = getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
_FOLDER = getattr(os, "O_DIRECTORY", 0)


class DoesNotFit(RuntimeError):
    """Files that Prism doesn't take: too many, too large or unreadable. The message is for the user."""


@dataclass(frozen=True, slots=True)
class Limits:
    """What one step may leave."""

    file_bytes: int = 100 * _MB
    step_bytes: int = 200 * _MB
    files: int = 2000


@dataclass(slots=True)
class Taken:
    #: Paths from the step's folder, with ``/``, in order.
    files: list[str] = field(default_factory=list)
    #: What was left out, and why.
    notes: list[str] = field(default_factory=list)


def open_plain(path: Path | str, *, folder: int | None = None) -> BinaryIO:
    """Open a plain file, relative to an open folder if given. ``OSError`` for a link, a pipe or anything else."""

    handle = os.open(path, os.O_RDONLY | _NO_FOLLOW, dir_fd=folder)
    if not stat.S_ISREG(os.fstat(handle).st_mode):
        os.close(handle)
        raise OSError(errno.EINVAL, "not a plain file", str(path))
    return os.fdopen(handle, "rb")


def copy_in(source: Path, target: Path) -> None:
    """Copy a folder for commands to read. Links stay links, and ``.git`` stays out: it can hold credentials."""

    try:
        for folder, dirs, files in os.walk(source):
            here = target / Path(folder).relative_to(source)
            here.mkdir(mode=0o755, parents=True, exist_ok=True)
            here.chmod(0o755)
            dirs[:] = sorted(name for name in dirs if name != ".git")
            for name in files + dirs:
                path = Path(folder, name)
                if path.is_symlink():
                    os.symlink(os.readlink(path), here / name)
                elif name in files and name != ".git":
                    shutil.copyfile(path, here / name)
                    (here / name).chmod(0o755 if path.stat().st_mode & stat.S_IXUSR else 0o644)
    except OSError as error:
        if error.errno == errno.ENOSPC:
            raise DoesNotFit("the project doesn't fit in the runner's memory") from error
        raise


def _scan(folder: int, prefix: str, depth: int, taken: Taken) -> Iterator[tuple[str, str, int]]:
    """The plain files under an open folder: path, name, and the open folder that holds it."""

    with os.scandir(folder) as entries:
        found = sorted(entries, key=lambda entry: entry.name)
    for entry in found:
        path = prefix + entry.name
        if not entry.name.isprintable() or "\\" in entry.name:
            taken.notes.append(f"{ascii(path)}: a name Prism can't use, left out")
        elif entry.is_symlink():
            taken.notes.append(f"{path}: a link, left out")
        elif entry.is_dir(follow_symlinks=False):
            if depth == MAX_DEPTH:
                raise DoesNotFit(f"folders more than {MAX_DEPTH} deep")
            inner = os.open(entry.name, os.O_RDONLY | _FOLDER | _NO_FOLLOW, dir_fd=folder)
            try:
                yield from _scan(inner, path + "/", depth + 1, taken)
            finally:
                os.close(inner)
        elif entry.is_file(follow_symlinks=False):
            yield path, entry.name, folder
        else:
            taken.notes.append(f"{path}: not a file, left out")


def take(source: Path, target: Path, limits: Limits) -> Taken:
    """Copy a step's plain files to ``target``. Over a limit nothing is kept and ``DoesNotFit`` says which."""

    taken = Taken()
    target.mkdir(mode=0o755, parents=True)
    root = -1
    try:
        root = os.open(source, os.O_RDONLY | _FOLDER | _NO_FOLLOW)
        room = limits.step_bytes
        for path, name, folder in _scan(root, "", 0, taken):
            if len(taken.files) == limits.files:
                raise DoesNotFit(f"more than {limits.files} files")
            room -= _copy(open_plain(name, folder=folder), target / path, path, room, limits)
            taken.files.append(path)
    except OSError as error:
        shutil.rmtree(target, ignore_errors=True)
        if error.errno == errno.ENOSPC:
            raise DoesNotFit("no room left in the runner's memory for this step's files") from error
        raise DoesNotFit("Prism couldn't read the step's files") from error
    except DoesNotFit:
        shutil.rmtree(target, ignore_errors=True)
        raise
    finally:
        if root >= 0:
            os.close(root)
    return taken


def _copy(source: BinaryIO, target: Path, path: str, room: int, limits: Limits) -> int:
    """Copy one open file and return its size. It is counted as it is read, so it can't grow past the limit."""

    size = 0
    with source:
        target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        with target.open("wb") as copy:
            while chunk := source.read(_CHUNK):
                size += len(chunk)
                if size > limits.file_bytes:
                    raise DoesNotFit(f"{path} is larger than {limits.file_bytes // _MB} MB")
                if size > room:
                    raise DoesNotFit(f"more than {limits.step_bytes // _MB} MB of files")
                copy.write(chunk)
        target.chmod(0o644)
    return size
