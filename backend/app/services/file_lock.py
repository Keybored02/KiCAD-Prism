"""An exclusive lock on an open file, on POSIX and Windows."""

from __future__ import annotations

import sys
import time
from contextlib import contextmanager
from typing import BinaryIO, Iterator

#: How often a waiting caller tries again on Windows, whose own wait gives up after ten seconds.
_RETRY_SECONDS = 0.05


@contextmanager
def exclusive_lock(handle: BinaryIO) -> Iterator[None]:
    """Hold the lock on ``handle``, waiting for any other thread or process that has it.

    Each caller opens the file for itself: the lock belongs to the handle.
    """

    if sys.platform == "win32":
        import msvcrt

        # Windows locks bytes from the current position. The byte need not exist.
        handle.seek(0)
        while True:
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except PermissionError:  # someone else has it
                time.sleep(_RETRY_SECONDS)
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        return

    import fcntl

    fcntl.flock(handle, fcntl.LOCK_EX)
    try:
        yield
    finally:
        fcntl.flock(handle, fcntl.LOCK_UN)
