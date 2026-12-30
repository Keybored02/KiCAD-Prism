"""The file lock excludes other threads and other processes, on every platform."""

from __future__ import annotations

import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

from app.services.file_lock import exclusive_lock

BACKEND = Path(__file__).resolve().parents[1]

# Takes the lock, says so, and holds it until its input closes.
_HOLDER = """
import sys
from app.services.file_lock import exclusive_lock
with open(sys.argv[1], "a+b") as handle, exclusive_lock(handle):
    print("locked", flush=True)
    sys.stdin.read()
"""


class FileLockTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / ".lock"

    def _waiter(self) -> tuple[threading.Thread, threading.Event]:
        acquired = threading.Event()

        def take() -> None:
            with open(self.path, "a+b") as handle, exclusive_lock(handle):
                acquired.set()

        thread = threading.Thread(target=take, daemon=True)
        thread.start()
        return thread, acquired

    def test_another_thread_waits_for_the_lock(self) -> None:
        with open(self.path, "a+b") as handle, exclusive_lock(handle):
            thread, acquired = self._waiter()
            self.assertFalse(acquired.wait(0.3))
        self.assertTrue(acquired.wait(10))
        thread.join(10)

    def test_another_process_holds_the_lock(self) -> None:
        holder = subprocess.Popen(
            [sys.executable, "-c", _HOLDER, str(self.path)],
            cwd=BACKEND, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        )
        self.addCleanup(holder.wait)
        self.addCleanup(holder.kill)
        assert holder.stdout is not None and holder.stdin is not None
        self.addCleanup(holder.stdout.close)
        self.assertEqual(holder.stdout.readline().strip(), "locked")
        thread, acquired = self._waiter()
        self.assertFalse(acquired.wait(0.3))
        holder.stdin.close()
        self.assertTrue(acquired.wait(10))
        thread.join(10)

    def test_an_error_inside_releases_the_lock(self) -> None:
        with self.assertRaises(RuntimeError):
            with open(self.path, "a+b") as handle, exclusive_lock(handle):
                raise RuntimeError("stop")
        thread, acquired = self._waiter()
        self.assertTrue(acquired.wait(10))
        thread.join(10)


if __name__ == "__main__":
    unittest.main()
