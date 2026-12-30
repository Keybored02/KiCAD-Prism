"""The output runner without its container: the protocol, the limits, and what is taken from a step.

``test_output_runner_live.py`` runs in the real container and tries to get out of it.
"""

from __future__ import annotations

import errno
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

if sys.platform == "linux":
    from app.services.output_runner import supervisor
from app.services.output_runner.client import OutputRunner, RunnerUnavailable, Step
from app.services.output_runner.handover import DoesNotFit, Limits, copy_in, take

BACKEND = Path(__file__).resolve().parents[1]
MB = 1024 * 1024
#: Stands in for Docker: starts the runner again each time it ends.
RESTARTING = """
import sys
from pathlib import Path
from app.services.output_runner.supervisor import Supervisor
while True:
    Supervisor(Path(sys.argv[1]), Path(sys.argv[2])).serve()
"""


class Cancelled(Exception):
    pass


class StepTests(unittest.TestCase):
    def test_a_step_id_names_a_folder_and_nothing_else(self) -> None:
        for bad in ("", "..", "a/b/c", "a/", "a/..", "a/.b", "/etc", "A", "a.b", "x" * 65):
            with self.subTest(bad), self.assertRaises(ValueError):
                Step(bad, ("true",))
        with self.assertRaises(ValueError):
            Step("a", ())

    def test_without_the_container_it_says_so_at_once(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            runner = OutputRunner(Path(folder))
            self.assertFalse(runner.available())
            with self.assertRaises(RunnerUnavailable), runner.workflow(Path(folder)):
                self.fail("it ran")


@unittest.skipUnless(sys.platform == "linux", "the runner is a Linux container")
class TakeTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.made, self.kept = self.root / "made", self.root / "steps" / "one"
        self.made.mkdir()

    def test_only_plain_files_with_plain_names_are_taken(self) -> None:
        secret = self.root / "secret"
        secret.mkdir()
        (secret / "key").write_text("key")
        (self.made / "gerbers").mkdir()
        (self.made / "gerbers" / "a b.gbr").write_text("G04*")
        (self.made / "file-link").symlink_to(secret / "key")
        (self.made / "folder-link").symlink_to(secret)
        os.mkfifo(self.made / "pipe")
        (self.made / "back\\slash").write_text("x")
        (self.made / "two\nlines").write_text("x")
        (self.made / os.fsdecode(b"not-utf8-\xff")).write_text("x")

        taken = take(self.made, self.kept, Limits())

        self.assertEqual(taken.files, ["gerbers/a b.gbr"])
        self.assertEqual([p.name for p in self.kept.rglob("*") if p.is_file()], ["a b.gbr"])
        self.assertEqual(len(taken.notes), 6)
        "\n".join(taken.notes).encode("utf-8")

    def test_over_a_limit_nothing_is_kept(self) -> None:
        for name in ("a", "b", "c"):
            (self.made / name).write_bytes(bytes(MB))
        deep = self.made / "/".join("d" * 40)
        for limits, reason in (
            (Limits(file_bytes=MB - 1), "a is larger than 0 MB"),
            (Limits(step_bytes=2 * MB), "more than 2 MB of files"),
            (Limits(files=2), "more than 2 files"),
        ):
            with self.subTest(reason):
                with self.assertRaisesRegex(DoesNotFit, reason):
                    take(self.made, self.kept, limits)
                self.assertFalse(self.kept.exists())
        deep.mkdir(parents=True)
        with self.assertRaisesRegex(DoesNotFit, "deep"):
            take(self.made, self.kept, Limits())

    def test_a_step_never_replaces_the_files_of_another(self) -> None:
        (self.made / "a").write_text("first")
        take(self.made, self.kept, Limits())
        with self.assertRaises(FileExistsError):
            take(self.made, self.kept, Limits())
        self.assertEqual((self.kept / "a").read_text(), "first")

    def test_a_project_is_copied_without_following_links_or_taking_git(self) -> None:
        (self.root / "secret").write_text("key")
        (self.made / ".git").mkdir()
        (self.made / ".git" / "config").write_text("token")
        (self.made / "link").symlink_to(self.root / "secret")
        (self.made / "a.kicad_pcb").write_text("(kicad_pcb)")
        os.chmod(self.made / "a.kicad_pcb", 0o600)
        os.chmod(self.made, 0o700)

        copy_in(self.made, self.root / "in")

        self.assertEqual(sorted(p.name for p in (self.root / "in").iterdir()), ["a.kicad_pcb", "link"])
        self.assertTrue((self.root / "in" / "link").is_symlink())
        self.assertEqual((self.root / "in").stat().st_mode & 0o777, 0o755)
        self.assertEqual((self.root / "in" / "a.kicad_pcb").stat().st_mode & 0o777, 0o644)


@unittest.skipUnless(sys.platform == "linux", "the runner is a Linux container")
class WorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.project = self.root / "project"
        self.project.mkdir()
        (self.project / "a.kicad_pcb").write_text("board")
        for name in ("in", "out"):
            (self.root / name).mkdir()
        process = subprocess.Popen(
            [sys.executable, "-c", RESTARTING, str(self.root / "in"), str(self.root / "out")], cwd=BACKEND
        )
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        self.runner = OutputRunner(self.root, Limits(file_bytes=2 * MB, step_bytes=4 * MB, files=50))
        deadline = time.monotonic() + 20
        while not self.runner.available() and time.monotonic() < deadline:
            time.sleep(0.02)

    def shell(self, name: str, command: str, **options: object) -> Step:
        return Step(name, ("sh", "-c", command), **options)  # type: ignore[arg-type]

    def test_a_step_reads_the_files_of_an_earlier_one(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            one = workflow.step(self.shell("one", f"cp {self.root}/in/project/a.kicad_pcb b.txt; echo made b"))
            two = workflow.step(self.shell("two", f"cat {self.root}/in/steps/one/b.txt > c.txt; ls"))
            self.assertEqual((one.ok, one.files, one.log), (True, ("b.txt",), "made b\n"))
            self.assertEqual((two.files, two.log), (("c.txt",), "c.txt\n"))
            self.assertEqual((two.folder / "c.txt").read_text(), "board")
        self.assertFalse((self.root / "in" / "steps").exists())
        self.assertFalse((self.root / "in" / "project").exists())

    def test_an_argument_is_never_read_by_a_shell(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            result = workflow.step(Step("one", ("printf", "%s|", "a; touch b", "$HOME", "--output=x y")))
        self.assertEqual((result.log, result.files), ("a; touch b|$HOME|--output=x y|", ()))

    def test_what_a_command_does_to_the_messages_never_breaks_the_worker(self) -> None:
        out, secret = self.root / "out", self.root / "secret"
        secret.write_text("key")
        with self.runner.workflow(self.project) as workflow:
            for name, command in {
                "folder": f"rm {out}/alive.json; sleep 0.3; mkdir {out}/alive.json {out}/ended.json; sleep 1.5",
                "link": f"ln -sf {secret} {out}/alive.json; ln -s {secret} {out}/ended.json",
                "list": f"rm {out}/alive.json; echo '[1]' > {out}/ended.json; echo '[' > {out}/alive.json",
                "log": f"rm {out}/log.txt; ln -s {secret} {out}/log.txt",
            }.items():
                with self.subTest(name):
                    result = workflow.step(self.shell(name, command))
                    self.assertTrue(result.ok, result)
                    self.assertNotIn("key", result.log)

    def test_a_step_that_replaces_its_own_folder_fails(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            for name, command in {
                "link": f"cd /; rm -r {self.root}/out/files; ln -s {self.project} {self.root}/out/files",
                "gone": f"cd /; rm -r {self.root}/out/files",
            }.items():
                with self.subTest(name):
                    result = workflow.step(self.shell(name, command))
                    self.assertEqual((result.ok, result.reason), (False, "Prism couldn't read the step's files"))
            self.assertTrue((self.project / "a.kicad_pcb").exists())
            self.assertTrue(workflow.step(Step("last", ("true",))).ok)

    def test_without_room_for_the_next_order_the_step_fails(self) -> None:
        full = OSError(errno.ENOSPC, "No space left on device")
        with self.runner.workflow(self.project) as workflow:
            with mock.patch.object(self.runner, "order", side_effect=full):
                self.assertIn("no room", workflow.step(Step("one", ("true",))).reason)
            self.assertTrue(workflow.step(Step("two", ("true",))).ok)

    def test_plugins_are_written_in_the_runners_memory(self) -> None:
        def write(folder: Path) -> None:
            (folder / "bin").mkdir(parents=True)
            (folder / "bin" / "tool").write_text("a tool")

        def fill(folder: Path) -> None:
            write(folder)
            raise OSError(errno.ENOSPC, "No space left on device")

        with self.assertRaisesRegex(DoesNotFit, "the plugins don't fit"), self.runner.workflow(self.project, plugins=fill):
            self.fail("it started")
        self.assertFalse((self.root / "in" / "plugins").exists())
        with self.runner.workflow(self.project, plugins=write) as workflow:
            self.assertEqual(workflow.step(self.shell("one", f"cat {self.root}/in/plugins/bin/tool")).log, "a tool")

    def test_a_failure_leaves_no_files_and_the_next_step_runs(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            for step, reason in (
                (self.shell("code", "echo wrong; touch a; exit 3"), "exit code 3"),
                (Step("missing", ("no-such-tool",)), "no-such-tool: No such file or directory"),
                (self.shell("slow", "sleep 60", timeout=0.3), "stopped after 0.3 s"),
                (self.shell("signal", "kill -9 $$"), "ended by signal 9"),
                (self.shell("large", "exec head -c 3000000 /dev/zero > a"), "a file passed 2 MB"),
                (self.shell("many", "for i in $(seq 60); do touch $i; done"), "more than 50 files"),
            ):
                with self.subTest(step.id):
                    result = workflow.step(step)
                    self.assertEqual((result.ok, result.reason, result.files), (False, reason, ()))
            self.assertTrue(workflow.step(self.shell("last", "test -z \"$(ls -A)\"")).ok)

    def test_a_long_log_keeps_its_start_and_its_end(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            log = workflow.step(self.shell("one", "echo first; head -c 5000000 /dev/zero | tr '\\0' x; echo; echo last")).log
        self.assertTrue(log.startswith("first\n") and log.endswith("\nlast\n"))
        self.assertIn("bytes left out]", log)
        self.assertLess(len(log), 1100 * 1024)

    def test_in_a_copy_of_the_project_only_what_changed_is_kept(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            result = workflow.step(self.shell("one", "mkdir out; cp a.kicad_pcb out/b; echo x > new", in_project=True))
        self.assertEqual(result.files, ("new", "out/b"))
        self.assertEqual((self.project / "a.kicad_pcb").read_text(), "board")

    def test_cancelling_ends_the_step_and_the_next_workflow_starts_clean(self) -> None:
        asked = threading.Event()

        def cancel() -> None:
            if asked.is_set():
                raise Cancelled

        threading.Timer(1.0, asked.set).start()
        started = time.monotonic()
        with self.assertRaises(Cancelled), self.runner.workflow(self.project, cancel=cancel) as workflow:
            workflow.step(self.shell("one", "sleep 60"))
        self.assertLess(time.monotonic() - started, 5)
        with self.runner.workflow(self.project) as workflow:
            self.assertTrue(workflow.step(Step("one", ("true",))).ok)

    def test_a_workflow_left_by_a_dead_worker_is_stopped_first(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            workflow.step(Step("one", ("true",)))
            workflow._boot = ""  # As if this worker died: nobody says stop.
        with self.runner.workflow(self.project) as workflow:
            self.assertTrue(workflow.step(Step("one", ("true",))).ok)

    def test_the_second_workflow_waits_for_the_first(self) -> None:
        order: list[str] = []

        def second() -> None:
            with OutputRunner(self.root, self.runner.limits).workflow(self.project):
                order.append("second")

        with self.runner.workflow(self.project) as workflow:
            thread = threading.Thread(target=second)
            thread.start()
            workflow.step(self.shell("one", "sleep 1"))
            order.append("first")
        thread.join(timeout=20)
        self.assertEqual(order, ["first", "second"])


@unittest.skipUnless(sys.platform == "linux", "the runner is a Linux container")
class SupervisorTests(unittest.TestCase):
    def test_only_process_1_of_a_container_kills_every_process(self) -> None:
        process = mock.Mock(pid=4321)
        with mock.patch.object(supervisor.os, "kill") as kill, mock.patch.object(supervisor.os, "killpg") as killpg:
            supervisor._kill_all(process)
            kill.assert_not_called()
            killpg.assert_called_once_with(4321, supervisor.signal.SIGKILL)
            with (
                mock.patch.object(supervisor.os, "getpid", return_value=1),
                mock.patch.object(supervisor.os, "waitpid", side_effect=ChildProcessError),
            ):
                supervisor._kill_all(process)
            kill.assert_called_once_with(-1, supervisor.signal.SIGKILL)

    def test_it_waits_only_after_many_short_lives(self) -> None:
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(supervisor.time, "sleep") as sleep:
            outbox = Path(folder)
            for _ in range(supervisor.SHORT_LIVES_BEFORE_WAITING):
                supervisor.Supervisor(outbox, outbox)._leave()
            sleep.assert_not_called()
            supervisor.Supervisor(outbox, outbox)._leave()
            sleep.assert_called_once()

    def test_a_runner_can_start_over_what_a_command_put_in_its_way(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            outbox = Path(folder)
            (outbox / "alive.json" / "x").mkdir(parents=True)
            (outbox / "alive.json.tmp").mkdir()
            supervisor.Supervisor(outbox, outbox).announce()
            self.assertTrue((outbox / "alive.json").is_file())


if __name__ == "__main__":
    unittest.main()
