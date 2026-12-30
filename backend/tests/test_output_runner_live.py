"""Commands that try to get out of the output runner, against the real container.

Skipped unless ``PRISM_OUTPUT_RUNNER_LIVE=1``. Run it where the worker runs, so
that it also checks the volumes and limits of ``docker-compose.yml``:

    export COMPOSE_PROFILES=workflows
    docker compose up -d --no-deps --wait output-runner
    docker compose run --rm --no-deps -e PRISM_OUTPUT_RUNNER_LIVE=1 -v "$PWD/backend/tests:/app/tests:ro" \\
        prism-worker /app/venv/bin/python -m unittest -v tests.test_output_runner_live
"""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import time
import unittest
from functools import partial
from pathlib import Path

from app.services.output_runner.client import (
    FILES_DIR,
    PROJECT_DIR,
    STEPS_DIR,
    OutputRunner,
    Step,
    StepResult,
    Workflow,
)
from app.services.output_runner.handover import Limits
from app.services.plugins import in_runner, use
from app.services.plugins.resolve import System

BOARD = """(kicad_pcb (version 20240108) (generator "prism") (general (thickness 1.6)) (paper "A4")
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (gr_rect (start 0 0) (end 20 10) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts")))"""


@unittest.skipUnless(os.environ.get("PRISM_OUTPUT_RUNNER_LIVE") == "1", "needs the output-runner container")
class LiveTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.project = Path(folder.name)
        (self.project / "a.kicad_pcb").write_text(BOARD, encoding="utf-8")
        self.runner = OutputRunner(limits=Limits())
        deadline = time.monotonic() + 60
        while not self.runner.available() and time.monotonic() < deadline:
            time.sleep(0.2)

    def python(self, workflow: Workflow, name: str, code: str, **options: object) -> StepResult:
        return workflow.step(Step(name, ("/usr/bin/python3", "-c", code), **options))  # type: ignore[arg-type]

    def shell(self, workflow: Workflow, name: str, command: str, **options: object) -> StepResult:
        return workflow.step(Step(name, ("bash", "-c", command), **options))  # type: ignore[arg-type]

    def still_works(self, workflow: Workflow, name: str) -> None:
        result = self.shell(workflow, name, f'test -z "$(ls -A)" && cat {PROJECT_DIR}/a.kicad_pcb > copy')
        self.assertEqual((result.ok, result.files), (True, ("copy",)), result)

    def test_kicad_runs_and_a_later_step_packs_its_files(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            gerbers = workflow.step(Step("gerbers", (
                "kicad-cli", "pcb", "export", "gerbers", "--output", "./", f"{PROJECT_DIR}/a.kicad_pcb",
            )))
            self.assertTrue(gerbers.ok, gerbers)
            self.assertIn("a-Edge_Cuts.gm1", gerbers.files)
            archive = self.shell(workflow, "zip", f"python3 -m zipfile -c fab.zip {STEPS_DIR}/gerbers/*")
            self.assertEqual(archive.files, ("fab.zip",), archive)

    def test_there_is_nothing_to_reach(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            shown = self.shell(workflow, "env", "env; id -u; grep CapEff /proc/self/status; ls /in /runner /app/projects")
            for secret in ("PRISM_", "POSTGRES", "TOKEN", "SECRET"):
                self.assertNotIn(secret, shown.log)
            self.assertIn("\n65534\nCapEff:\t0000000000000000\n", shown.log)
            for name, code in {
                "network": "import socket; socket.create_connection(('1.1.1.1', 53), 3)",
                "names": "import socket; socket.getaddrinfo('postgres', 5432)",
                "root": "import os; os.setuid(0)",
                "image": "open('/app/x', 'w')",
                "project": f"open('{PROJECT_DIR}/a.kicad_pcb', 'a')",
                "orders": "open('/in/order.json', 'w')",
                "supervisor": "open('/proc/1/mem', 'rb')",
                "mount": "import ctypes, os; l = ctypes.CDLL(None, use_errno=True); "
                         "r = l.mount(b'none', b'/tmp', b'tmpfs', 0, None); assert r == 0",
                "docker": "import socket; socket.socket(socket.AF_UNIX).connect('/var/run/docker.sock')",
            }.items():
                with self.subTest(name):
                    result = self.python(workflow, name, code)
                    self.assertEqual((result.ok, result.reason), (False, "exit code 1"), result)
            self.still_works(workflow, "after")

    def test_a_step_cannot_change_an_earlier_one(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            first = self.shell(workflow, "first", "echo good > a")
            for command in ("echo bad > {}/first/a", "rm -rf {}/first", "ln -sf /etc/passwd {}/first/a"):
                self.assertFalse(self.shell(workflow, f"t{len(command)}", command.format(STEPS_DIR)).ok)
            self.assertEqual((first.folder / "a").read_text(), "good\n")

    def test_links_and_pipes_are_left_out(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            result = self.shell(
                workflow, "links", "ln -s /root/.ssh/id_ed25519 key; ln -s / root; ln -s /proc/1/environ e; mkfifo p; echo x > a"
            )
            self.assertEqual((result.files, len(result.notes)), (("a",), 4), result)

    def test_nothing_survives_its_step(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            left = self.shell(
                workflow, "left", "setsid nohup sh -c 'while true; do echo late >> /out/files/late; sleep .05; done' "
                "> /dev/null 2>&1 & disown; echo done > a"
            )
            self.assertTrue(left.ok, left)
            result = self.shell(workflow, "check", "sleep .5; ls /out/files; ls -d /proc/[0-9]* | wc -l")
            self.assertNotIn("late", result.log)
            self.assertLess(int(result.log.split()[-1]), 6, result.log)

    def test_a_step_that_takes_everything_fails_alone(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            for name, command, reason in (
                ("disk", "for i in $(seq 20); do head -c 90000000 /dev/zero > f$i; done; true", "the output folder is full"),
                ("memory", "python3 -c 'x = bytearray(6 << 30)'", "out of memory"),
                ("file", "exec head -c 200000000 /dev/zero > a", "a file passed 100 MB"),
                ("processes", "f() { f | f & }; f; sleep 60", "stopped after 3 s"),
                ("closed", "mkdir -p a/b; chmod 000 a; exit 1", "exit code 1"),
            ):
                with self.subTest(name):
                    result = self.shell(workflow, name, command, timeout=3 if name == "processes" else 60)
                    self.assertEqual((result.ok, result.reason), (False, reason), result.log[-500:])
                    self.still_works(workflow, f"after-{name}")

    def test_folders_nested_without_end_can_be_removed(self) -> None:
        # AppArmor, where Docker uses it, refuses names over 8 KB: about 4000 folders.
        code = "import os\nfor _ in range(3000):\n  os.mkdir('d'); os.chdir('d')\nos.chmod('..', 0)"
        with self.runner.workflow(self.project) as workflow:
            result = self.python(workflow, "deep", code)
            self.assertEqual((result.ok, result.reason), (False, "folders more than 32 deep"), result)
            self.still_works(workflow, "after")

    def test_a_command_that_attacks_the_runner_only_hurts_itself(self) -> None:
        forged = "import json, time; a = json.load(open('/out/alive.json')); " \
                 "json.dump({'boot': a['boot'], 'number': 0, 'ok': True}, open('/out/ended.json', 'w')); time.sleep(1)"
        with self.runner.workflow(self.project) as workflow:
            self.python(workflow, "forge", forged)
            self.still_works(workflow, "after-forge")
            for name, command in {
                "kill": "kill -TERM 1; sleep 30",
                "alive": "rm /out/alive.json; mkdir -p /out/alive.json/x /out/alive.json.tmp /out/ended.json/x; true",
                "stop": "kill -STOP 1; kill -KILL 1; exit 1",
            }.items():
                with self.subTest(name):
                    self.shell(workflow, name, command)
                    self.still_works(workflow, f"after-{name}")

    def test_the_next_workflow_gets_a_clean_container(self) -> None:
        with self.runner.workflow(self.project) as workflow:
            self.assertTrue(self.shell(workflow, "one", "echo x > /tmp/mark; echo x > /dev/shm/mark").ok)
        with self.runner.workflow(self.project) as workflow:
            self.assertFalse(self.shell(workflow, "one", "cat /tmp/mark").ok)
            self.assertFalse(self.shell(workflow, "two", "cat /dev/shm/mark").ok)

    def test_a_plugins_command_has_its_own_packages_only(self) -> None:
        scripts, plugins = self.project / "scripts", self.project / "plugins"
        scripts.mkdir()
        shutil.copyfile(in_runner.__file__, scripts / "in_runner.py")
        with self.runner.workflow(self.project, files=scripts) as workflow:
            look = workflow.step(Step("look", ("/usr/bin/python3", "-I", f"{FILES_DIR}/in_runner.py", "look")))
            system = System.of(json.loads((look.folder / "look.json").read_text(encoding="utf-8")))
        self.assertIn("wxpython", system.installed)
        (plugins / "bin").mkdir(parents=True)
        for name in ("one", "two"):
            site = plugins / name / "site"
            site.mkdir(parents=True)
            (site / "shared_lib.py").write_text(f"NAME = {name!r}")
            (site / f"{name}.py").write_text("import shared_lib, os\ndef main(): os.system('python3 -c \"import shared_lib; print(shared_lib.NAME)\"')")
            command = plugins / "bin" / name
            command.write_text(use.command("", name, name, f"{name}:main", system.python))
            command.chmod(0o755)
        with self.runner.workflow(self.project, plugins=partial(shutil.copytree, plugins)) as workflow:
            result = self.shell(workflow, "both", "one && two && ! python3 -c 'import shared_lib'", env=use.ENVIRONMENT)
            self.assertTrue(result.ok, result)
            self.assertTrue(result.log.startswith("one\ntwo\n"), result)
        with self.runner.workflow(self.project) as workflow:
            self.assertEqual(self.shell(workflow, "gone", "ls /in").log.split(), ["order.json", "project", "steps"])

    def test_many_short_workflows_do_not_wait_longer_and_longer(self) -> None:
        waits = []
        for _ in range(9):
            started = time.monotonic()
            with self.runner.workflow(self.project) as workflow:
                self.assertTrue(workflow.step(Step("one", ("true",))).ok)
            waits.append(round(time.monotonic() - started, 1))
        print("seconds for each short workflow:", waits)
        self.assertLess(max(waits), 16)


if __name__ == "__main__":
    unittest.main()
