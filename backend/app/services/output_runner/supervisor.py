"""Process 1 of the ``output-runner`` container: runs the steps of one workflow, then exits.

The container has no network, no credentials and no project folder, because a
step is a command that somebody typed. This file runs there on KiCad's own
Python, outside the backend's environment, so it uses the standard library only.

The two sides talk through files in two volumes, each written whole and renamed:

- ``/in``, read-only here: ``order.json`` (the next step, or stop), the project
  and the files of earlier steps;
- ``/out``: ``alive.json`` (a heartbeat naming this start of the container),
  ``ended.json``, ``log.txt`` and ``files/``, where the command starts.

A command runs as the same user as this process and can write anything in
``/out``. The worker's side, ``client.py``, therefore checks all it reads there.
Docker starts a new container after each workflow, so nothing stays behind.
"""

from __future__ import annotations

import contextlib
import ctypes
import json
import os
import resource
import select
import shutil
import signal
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any

ORDER, ALIVE, ENDED, LOG, FILES = "order.json", "alive.json", "ended.json", "log.txt", "files"

BEAT_SECONDS = 1.0
IDLE_POLL_SECONDS = 0.25
STEP_POLL_SECONDS = 0.05
LOG_HEAD_BYTES = LOG_TAIL_BYTES = 512 * 1024
#: Docker doubles the wait before a restart each time a container lived less than this.
DOCKER_SHORT_LIFE_SECONDS = 10.0
SHORT_LIVES_BEFORE_WAITING = 5

PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
PR_SET_DUMPABLE = 4


class Stopped(Exception):
    """The worker asked for the end, also in the middle of a step."""


class Log:
    """A command's output: its start as it arrives, and its end. The middle of a long one is dropped."""

    def __init__(self, path: Path) -> None:
        self._file = path.open("wb", buffering=0)
        self._room = LOG_HEAD_BYTES
        self._tail = bytearray()
        self._dropped = 0
        self.full = False

    def _put(self, data: bytes) -> None:
        try:
            self._file.write(data)
        except OSError:
            self.full = True

    def write(self, data: bytes) -> None:
        head, rest = data[: self._room], data[self._room :]
        if head:
            self._room -= len(head)
            self._put(head)
        self._tail += rest
        extra = len(self._tail) - LOG_TAIL_BYTES
        if extra > 0:
            del self._tail[:extra]
            self._dropped += extra

    def close(self) -> None:
        if self._dropped:
            self._put(f"\n[{self._dropped} bytes left out]\n".encode())
        if self._tail:
            self._put(bytes(self._tail))
        self._file.close()


def _remove(path: Path) -> None:
    """Remove what a command left, also folders it closed to itself or nested thousands deep.

    ``shutil.rmtree`` gives up on both, and a container that can't clean up would never start again.
    """

    if path.is_dir() and not path.is_symlink():
        subprocess.run(["chmod", "-R", "u+rwx", "--", str(path)], stderr=subprocess.DEVNULL, check=False)
    subprocess.run(["rm", "-rf", "--", str(path)], check=True)


def _write_json(path: Path, value: dict[str, Any]) -> None:
    temporary = path.with_name(path.name + ".tmp")
    for name in (temporary, path):
        if os.path.lexists(name) and (name == temporary or name.is_dir()):  # A command got there first.
            _remove(name)
    temporary.write_text(json.dumps(value), encoding="utf-8")
    os.replace(temporary, path)


def _out_of_memory_kills() -> int:
    """How many processes this container lost to its memory limit, from cgroup v2 or v1."""

    for name in ("memory.events", "memory/memory.oom_control"):
        try:
            lines = Path("/sys/fs/cgroup", name).read_text(encoding="ascii").splitlines()
        except OSError:
            continue
        return next((int(line.split()[1]) for line in lines if line.startswith("oom_kill ")), 0)
    return 0


def _set_dumpable(on: bool) -> None:
    """Off: other processes of the same user can't trace this one or read its memory."""

    ctypes.CDLL(None).prctl(PR_SET_DUMPABLE, int(on), 0, 0, 0)


def _kill_all(process: subprocess.Popen[bytes]) -> None:
    """End the command and all it started."""

    if os.getpid() != 1:  # A test. Here -1 would mean every process of the user.
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait()
        return
    try:
        os.kill(-1, signal.SIGKILL)  # Also what left the command's group.
    except ProcessLookupError:
        pass
    process.wait()
    while True:
        try:
            os.waitpid(-1, 0)
        except ChildProcessError:
            return


def _states(root: Path) -> dict[Path, tuple[int, int]]:
    found = {}
    for folder, dirs, files in os.walk(root):
        for name in files + [name for name in dirs if Path(folder, name).is_symlink()]:
            info = os.lstat(Path(folder, name))
            found[Path(folder, name)] = (info.st_size, info.st_mtime_ns)
    return found


class Supervisor:
    def __init__(self, inbox: Path, outbox: Path) -> None:
        self.inbox, self.outbox = inbox, outbox
        self.boot = uuid.uuid4().hex
        self.started = time.monotonic()
        self.used = False
        self._beat_at = float("-inf")
        self._short_lives = self._previous_short_lives()

    # -- heartbeat and orders --------------------------------------------------

    def _previous_short_lives(self) -> int:
        try:
            before = json.loads((self.outbox / ALIVE).read_text(encoding="utf-8"))
            return int(before["short_lives"]) + 1
        except (OSError, ValueError, KeyError, TypeError):
            return 0

    def announce(self) -> None:
        """Say which start of the container this is, and whether a workflow already used it."""

        lived = time.monotonic() - self.started
        _write_json(self.outbox / ALIVE, {
            "boot": self.boot,
            "used": self.used,
            "short_lives": 0 if lived >= DOCKER_SHORT_LIFE_SECONDS else self._short_lives,
        })

    def beat(self) -> None:
        """Announce again, which also repairs what a command did to the file."""

        if time.monotonic() - self._beat_at < BEAT_SECONDS:
            return
        self._beat_at = time.monotonic()
        try:
            self.announce()
        except OSError:  # The command filled the folder. A new date takes no space.
            with contextlib.suppress(OSError):
                os.utime(self.outbox / ALIVE, follow_symlinks=False)

    def order(self) -> dict[str, Any]:
        """The worker's last order, if it is for this start of the container."""

        try:
            order = json.loads((self.inbox / ORDER).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return order if order.get("boot") == self.boot else {}

    def serve(self) -> None:
        for entry in self.outbox.iterdir():
            if entry.name != ALIVE:
                _remove(entry)
        self.announce()
        number = 0
        try:
            while True:
                order = self.order()
                if order.get("stop"):
                    return
                if order.get("number") == number:
                    if not self.used:
                        self.used = True
                        self.announce()
                    self._answer(number, self.run(order))
                    number += 1
                self.beat()
                time.sleep(STEP_POLL_SECONDS if self.used else IDLE_POLL_SECONDS)
        except Stopped:
            return
        finally:
            self._leave()

    def _leave(self) -> None:
        """Free the memory of ``/out``. After many short lives, wait once so that Docker's delay starts over."""

        for name in (FILES, LOG, ENDED):
            _remove(self.outbox / name)
        if self._short_lives >= SHORT_LIVES_BEFORE_WAITING:
            time.sleep(max(0.0, DOCKER_SHORT_LIFE_SECONDS + 0.5 - (time.monotonic() - self.started)))
        self.announce()

    def _answer(self, number: int, result: dict[str, Any]) -> None:
        answer = {"boot": self.boot, "number": number, **result}
        try:
            _write_json(self.outbox / ENDED, answer)
        except OSError:  # The command filled the folder.
            _remove(self.outbox / FILES)
            _write_json(self.outbox / ENDED, {**answer, "ok": False, "reason": "the output folder is full"})

    # -- one step ----------------------------------------------------------------

    def run(self, order: dict[str, Any]) -> dict[str, Any]:
        files = self.outbox / FILES
        for name in (FILES, LOG, ENDED):
            _remove(self.outbox / name)
        started = time.monotonic()
        copied: dict[Path, tuple[int, int]] = {}
        log = Log(self.outbox / LOG)
        reason = ""
        if order["in_project"]:
            try:
                shutil.copytree(self.inbox / "project", files, symlinks=True)
                copied = _states(files)
            except OSError:
                reason = "the project doesn't fit in the output folder"
        else:
            files.mkdir()
        reason = reason or self._command(order, files, log)
        if reason:
            _remove(files)
        for path, state in copied.items():
            # A jobset writes beside its project: only what it made or changed is an output.
            if not reason and path.exists(follow_symlinks=False):
                info = os.lstat(path)
                if (info.st_size, info.st_mtime_ns) == state:
                    path.unlink()
        log.close()
        if log.full and not reason:
            _remove(files)
            reason = "the output folder is full"
        return {"ok": not reason, "reason": reason, "ms": int((time.monotonic() - started) * 1000)}

    def _command(self, order: dict[str, Any], files: Path, log: Log) -> str:
        """Run the command. The reason it failed, or an empty string."""

        file_bytes = int(order["file_bytes"])

        def in_the_child() -> None:
            resource.setrlimit(resource.RLIMIT_FSIZE, (file_bytes, file_bytes))
            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
            _set_dumpable(True)  # Without it the next file belongs to root.
            try:
                # When memory runs out, the command goes and the supervisor stays.
                Path("/proc/self/oom_score_adj").write_text("1000", encoding="ascii")
            except OSError:
                pass

        kills = _out_of_memory_kills()
        environment = {"PATH": PATH, "HOME": "/tmp", "LANG": "C.UTF-8", "PYTHONDONTWRITEBYTECODE": "1", **order["env"]}
        argv = [str(part) for part in order["argv"]]
        try:
            process = subprocess.Popen(
                argv, cwd=files / order.get("folder", ""), env=environment, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, start_new_session=True, preexec_fn=in_the_child,
            )
        except (OSError, ValueError) as error:
            return f"{argv[0]}: {getattr(error, 'strerror', None) or 'not a command'}"
        try:
            in_time = self._follow(process, log, time.monotonic() + float(order["timeout"]))
        finally:
            _kill_all(process)
        self._read(process, log)
        if not in_time:
            return f"stopped after {order['timeout']} s"
        if process.returncode == 0:
            return ""
        if _out_of_memory_kills() > kills:
            return "out of memory"
        if process.returncode == -signal.SIGXFSZ:
            return f"a file passed {file_bytes // 1024**2} MB"
        if process.returncode < 0:
            return f"ended by signal {-process.returncode}"
        return f"exit code {process.returncode}"

    def _follow(self, process: subprocess.Popen[bytes], log: Log, deadline: float) -> bool:
        """Wait for the command. False when its time is over."""

        assert process.stdout is not None
        os.set_blocking(process.stdout.fileno(), False)
        listening = True
        while process.poll() is None:
            if time.monotonic() > deadline:
                return False
            if self.order().get("stop"):
                raise Stopped
            self.beat()
            if listening and select.select([process.stdout], [], [], STEP_POLL_SECONDS)[0]:
                listening = self._read(process, log)
            elif not listening:
                time.sleep(STEP_POLL_SECONDS)
        return True

    @staticmethod
    def _read(process: subprocess.Popen[bytes], log: Log) -> bool:
        """Take the output that is ready. False when the command closed it."""

        assert process.stdout is not None
        for _ in range(64):  # A command that never stops printing doesn't stop the clock.
            try:
                chunk = os.read(process.stdout.fileno(), 65536)
            except BlockingIOError:
                return True
            if not chunk:
                return False
            log.write(chunk)
        return True


def main() -> None:
    _set_dumpable(False)
    signal.signal(signal.SIGTERM, lambda *_: os._exit(0))
    Supervisor(Path("/in"), Path("/out")).serve()


if __name__ == "__main__":
    main()
