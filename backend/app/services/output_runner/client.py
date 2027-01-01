"""The worker's side of the output runner: hands out one step at a time and takes its files.

    runner = OutputRunner()
    with runner.workflow(staged_project, cancel=context.check_cancelled) as workflow:
        panel = workflow.step(Step("panel", ("python3", f"{FILES_DIR}/panel.py", f"{PROJECT_DIR}/a.kicad_pcb")))
        if panel.ok:
            workflow.step(Step("gerbers", ("kicad-cli", ..., f"{STEPS_DIR}/panel/panel.kicad_pcb")))

One workflow runs at a time. The files of a finished step are in ``result.folder``
until the ``with`` ends, and later steps read them there without being able to
change them. A step that fails is a result, not an exception.

``supervisor.py`` is the other side and describes the files they exchange. What
it writes can come from a command instead, so here it is only ever data: read
up to a size, never through a link.
"""

from __future__ import annotations

import errno
import json
import os
import re
import shutil
import time
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.core.config import settings
from app.services.output_runner.handover import DoesNotFit, Limits, copy_in, open_plain, take

#: Where Compose mounts the two volumes in the worker.
DEFAULT_ROOT = Path("/runner")
#: The same folders as a command sees them.
PROJECT_DIR, FILES_DIR, STEPS_DIR, OUT_DIR = "/in/project", "/in/files", "/in/steps", "/out/files"
#: The plugins of a workflow, and the path that finds their commands after the system's own.
PLUGINS_DIR = "/in/plugins"
COMMANDS_PATH = f"/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:{PLUGINS_DIR}/bin"

DEFAULT_TIMEOUT_SECONDS = 120
#: Without a heartbeat for this long the runner is gone.
SILENCE_SECONDS = 15.0
#: Docker can wait up to a minute before it starts a container again.
START_SECONDS = 90.0
#: For the runner's own work around a command, such as copying a project.
GRACE_SECONDS = 60.0
POLL_SECONDS = 0.05
QUEUE_POLL_SECONDS = 0.5
_LOG_BYTES = 1100 * 1024
_ANSWER_BYTES = 64 * 1024

#: A name, or a name and a folder in it for one of several runs of the same step.
_STEP_ID = re.compile(r"[a-z0-9_][a-z0-9_-]{0,63}(/[A-Za-z0-9_][A-Za-z0-9 ._-]{0,127})?")

CancelCheck = Callable[[], None]


class RunnerUnavailable(RuntimeError):
    """The container isn't running. It belongs to an optional Compose profile."""


@dataclass(frozen=True, slots=True)
class Step:
    """One command, already split into arguments. It starts in ``OUT_DIR``."""

    id: str
    argv: tuple[str, ...]
    timeout: float = DEFAULT_TIMEOUT_SECONDS
    #: Start in a copy of the project, for commands that write next to it. Unchanged files aren't kept.
    in_project: bool = False
    #: With ``in_project``, the folder of the copy to start in.
    folder: str = ""
    env: Mapping[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not _STEP_ID.fullmatch(self.id):  # It names a folder.
            raise ValueError(f"not a step id: {self.id!r}")
        if not self.argv:
            raise ValueError(f"step {self.id} has no command")


@dataclass(frozen=True, slots=True)
class StepResult:
    ok: bool
    #: Why it failed, for the user.
    reason: str = ""
    log: str = ""
    elapsed_ms: int = 0
    folder: Path = Path()
    files: tuple[str, ...] = ()
    #: What the command left that was not taken.
    notes: tuple[str, ...] = ()


def _read(path: Path, limit: int) -> bytes:
    """The start of a plain file, or nothing."""

    try:
        with open_plain(path) as source:
            return source.read(limit)
    except OSError:
        return b""


def _read_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(_read(path, _ANSWER_BYTES))
    except (ValueError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


def configured_limits() -> Limits:
    return Limits(
        file_bytes=settings.PRISM_OUTPUT_FILE_MAX_MB * 1024**2,
        step_bytes=settings.PRISM_OUTPUT_STEP_MAX_MB * 1024**2,
        files=settings.PRISM_OUTPUT_STEP_MAX_FILES,
    )


class OutputRunner:
    def __init__(self, root: Path = DEFAULT_ROOT, limits: Limits | None = None) -> None:
        self.inbox, self.outbox = root / "in", root / "out"
        self.limits = limits or configured_limits()

    # -- what the container says --------------------------------------------------

    def silence(self) -> float:
        """Seconds since the last heartbeat."""

        try:
            return time.time() - os.lstat(self.outbox / "alive.json").st_mtime
        except OSError:
            return float("inf")

    def available(self) -> bool:
        """Whether the container runs, or did until a moment ago: it starts again after each workflow."""

        return self.silence() < START_SECONDS

    def boot(self) -> tuple[str, bool]:
        """Which start of the container answers, and whether a workflow already used it."""

        alive = _read_json(self.outbox / "alive.json")
        return str(alive.get("boot") or ""), alive.get("used") is not False

    def order(self, order: Mapping[str, Any]) -> None:
        temporary = self.inbox / "order.json.tmp"
        temporary.write_text(json.dumps(order), encoding="utf-8")
        temporary.chmod(0o644)
        os.replace(temporary, self.inbox / "order.json")

    # -- one workflow at a time -----------------------------------------------------

    @contextmanager
    def _turn(self, cancel: CancelCheck) -> Iterator[None]:
        """Wait for the workflows before this one. The lock ends with the process that holds it."""

        import fcntl  # Not on Windows, where Prism has no runner.

        with open(self.inbox / ".lock", "a+b") as handle:
            while True:
                cancel()
                try:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    time.sleep(QUEUE_POLL_SECONDS)
            yield

    def _clear(self) -> None:
        for name in ("project", "files", "plugins", "steps"):
            shutil.rmtree(self.inbox / name, ignore_errors=True)

    def _write(self, plugins: Callable[[Path], object]) -> None:
        try:
            plugins(self.inbox / "plugins")
        except OSError as error:
            if error.errno == errno.ENOSPC:
                raise DoesNotFit("the plugins don't fit in the runner's memory") from error
            raise

    def _clean_start(self, cancel: CancelCheck) -> str:
        """The name of a start of the container that no workflow used."""

        deadline = time.monotonic() + START_SECONDS
        while time.monotonic() < deadline:
            cancel()
            boot, used = self.boot()
            if boot and self.silence() < SILENCE_SECONDS:
                if not used:
                    return boot
                self.order({"boot": boot, "stop": True})  # Left by a worker that died.
            time.sleep(POLL_SECONDS)
        raise RunnerUnavailable("The output runner didn't start.")

    @contextmanager
    def workflow(
        self,
        project: Path,
        *,
        files: Path | None = None,
        plugins: Callable[[Path], object] | None = None,
        cancel: CancelCheck | None = None,
    ) -> Iterator["Workflow"]:
        """Run the steps of one workflow on ``project``, a staged copy. ``files`` came with the workflow,
        and ``plugins`` writes the ones it uses (``plugins/use.py``) in the folder it gets.

        Raises ``RunnerUnavailable``, ``DoesNotFit`` for the project and the plugins, and what ``cancel`` raises.
        """

        cancel = cancel or (lambda: None)
        if not self.available():
            raise RunnerUnavailable("The output runner isn't running.")
        with self._turn(cancel):
            running = Workflow(self, cancel)
            try:
                self._clear()
                (self.inbox / "steps").mkdir(mode=0o755)
                copy_in(project, self.inbox / "project")
                if files is not None:
                    copy_in(files, self.inbox / "files")
                if plugins is not None:
                    self._write(plugins)
                yield running
            finally:
                self._clear()
                running.stop()


class Workflow:
    """The steps of one workflow. Made by ``OutputRunner.workflow``."""

    def __init__(self, runner: OutputRunner, cancel: CancelCheck) -> None:
        self._runner = runner
        self._cancel = cancel
        self._boot = ""
        self._number = 0

    def stop(self) -> None:
        """End what is running. The container starts again, clean."""

        if self._boot:
            self._runner.order({"boot": self._boot, "stop": True})
            self._boot = ""

    def give(self, step_id: str, folder: Path) -> StepResult:
        """Files that Prism has already, for the next steps to read like those of an earlier one."""

        target = self._runner.inbox / "steps" / step_id
        try:
            copy_in(folder, target)
        except DoesNotFit:
            shutil.rmtree(target, ignore_errors=True)
            return StepResult(ok=False, reason="no room left in the runner's memory for these files")
        return StepResult(ok=True, folder=target)

    def step(self, step: Step) -> StepResult:
        runner = self._runner
        if not self._boot:  # The first step, or the container ended during the last one.
            self._boot, self._number = runner._clean_start(self._cancel), 0
        order = {
            "boot": self._boot,
            "number": self._number,
            "argv": list(step.argv),
            "timeout": step.timeout,
            "in_project": step.in_project,
            "folder": step.folder,
            "file_bytes": runner.limits.file_bytes,
            "env": dict(step.env),
        }
        try:
            runner.order(order)
        except OSError as error:
            if error.errno != errno.ENOSPC:
                raise
            return StepResult(ok=False, reason="the files of the earlier steps left no room in the runner's memory")
        answer = self._answer(time.monotonic() + step.timeout + GRACE_SECONDS)
        if answer is None:
            self.stop()
            return StepResult(ok=False, reason="the runner stopped during this step")
        self._number += 1
        result = {
            "log": _read(runner.outbox / "log.txt", _LOG_BYTES).decode("utf-8", errors="replace"),
            "elapsed_ms": answer["ms"] if isinstance(answer.get("ms"), int) else 0,
        }
        if answer.get("ok") is not True:
            return StepResult(ok=False, reason=str(answer.get("reason") or "failed")[:300], **result)
        folder = runner.inbox / "steps" / step.id
        try:
            taken = take(runner.outbox / "files", folder, runner.limits)
        except DoesNotFit as error:
            return StepResult(ok=False, reason=str(error), **result)
        return StepResult(ok=True, folder=folder, files=tuple(taken.files), notes=tuple(taken.notes), **result)

    def _answer(self, deadline: float) -> dict[str, Any] | None:
        """What the runner said about the current step, or None when it is gone."""

        runner = self._runner
        heard = time.monotonic()
        while (now := time.monotonic()) < deadline and now - heard < SILENCE_SECONDS:
            heard = max(heard, now - runner.silence())  # The command can take the heartbeat away for a moment.
            self._cancel()
            answer = _read_json(runner.outbox / "ended.json")
            if answer.get("boot") == self._boot and answer.get("number") == self._number:
                return answer
            boot, _used = runner.boot()
            if boot and boot != self._boot:
                break
            time.sleep(POLL_SECONDS)
        return None
