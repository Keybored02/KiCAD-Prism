"""Running workflows: what a command gets, which files are kept, failures, trials, and the commit of the files."""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.errors import Conflict, Invalid, NotFound  # noqa: E402
from app.core.security import AuthenticatedUser  # noqa: E402
from app.services import kicad_libraries, path_config_service  # noqa: E402
from app.services.job_runtime import JobWaiting, PermanentJobError  # noqa: E402
from app.services.output_runner.client import (  # noqa: E402
    FILES_DIR,
    OUT_DIR,
    PROJECT_DIR,
    STEPS_DIR,
    RunnerUnavailable,
    Step,
    StepResult,
)
from app.services.path_config_service import PathConfig  # noqa: E402
from app.services.plugins import store as plugin_store  # noqa: E402
from app.services.workflows import jobs, output_folder, store  # noqa: E402
from app.services.workflows.builtin import Destination, Jobset  # noqa: E402
from app.services.workflows.definition import WorkflowDefinition, arguments, check  # noqa: E402
from app.services.workflows.run import WorkflowRun, _explained, changed_files, keep_pattern, safe_path  # noqa: E402
from app.services.workflows.source import Source, stage  # noqa: E402
from app.services.workspace_schema_migrations import WORKSPACE_LEDGER  # noqa: E402
from support.postgres import requires_scratch_postgres, scratch_schema, seed_job  # noqa: E402
from supply_api_helpers import request  # noqa: E402

BOARD = (
    '(kicad_pcb (version 20240108) (title_block (title "T") (rev "${REV}"))\n'
    '  (footprint "R" (model "${MY_LIB}/r.wrl") (model "${MY_LIB}/../secret.step") (model "/etc/passwd")))'
)


def step(step_id: str, command: str, *keep: tuple[str, str] | str, **fields: object) -> dict:
    kept = [{"files": one, "to": ""} if isinstance(one, str) else {"files": one[0], "to": one[1]} for one in keep]
    return {"id": step_id, "name": step_id.title(), "command": command, "keep": kept, **fields}


def workflow(*steps: dict, **fields: object) -> WorkflowDefinition:
    return check(WorkflowDefinition.model_validate({"schema": "prism.workflow/1", "name": "W", "steps": steps, **fields}))


class FakeWorkflow:
    """Knows three commands: ``make name=text …``, ``copy from to`` and ``fail``."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.orders: list[Step] = []
        self.serial = 0

    def give(self, step_id: str, folder: Path) -> StepResult:
        shutil.copytree(folder, self.root / "steps" / step_id)
        return StepResult(ok=True, folder=self.root / "steps" / step_id)

    def step(self, step: Step) -> StepResult:
        self.orders.append(step)
        if step.argv[0] == "fail":
            return StepResult(ok=False, reason="exit code 1", log="it broke")
        folder = self.root / "steps" / step.id
        folder.mkdir(parents=True)
        if step.argv[0] == "copy":
            source = self.root / "steps" / step.argv[1].removeprefix(f"{STEPS_DIR}/")
            (folder / step.argv[2]).write_bytes(source.read_bytes())
        for made in [word for word in step.argv[1:] if "=" in word] if step.argv[0] == "make" else ():
            name, _, text = made.partition("=")
            self.serial += 1
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_text(text.replace("SERIAL", str(self.serial)))
        files = sorted(path.relative_to(folder).as_posix() for path in folder.rglob("*") if path.is_file())
        return StepResult(ok=True, log="fine", elapsed_ms=5, folder=folder, files=tuple(files), notes=("l: a link",))


class RunTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True)))
        self.source = Source(
            root=self.folder,
            relative="boards/one",
            board="boards/one/a.kicad_pcb",
            schematic="",
            project="boards/one/a.kicad_pro",
            jobset="boards/one/o.kicad_jobset",
            destinations=Jobset("o.kicad_jobset", (Destination("id-1", "Fab", "**"),)),
            facts={"name": "a", "revision": "1/2", "date": "2026-12-29", "commit": "abc1234"},
            environment={"MY_LIB": "/lib"},
        )

    def run_it(self, definition: WorkflowDefinition, **options):
        out = Path(tempfile.mkdtemp(dir=self.folder))
        self.fake = FakeWorkflow(out)
        self.said: list[str] = []
        options.setdefault("options", {})
        return WorkflowRun(definition, self.source, self.fake, out / "kept", say=self.said.append, **options)()

    def test_a_file_belongs_to_the_first_row_that_keeps_it(self) -> None:
        one = step("one", "make G/a.gbr=1 G/a.txt=2 b=3")
        one["keep"] = [{"files": "G/*.gbr", "to": "G/", "replaces": "gerbers"}, {"files": "**"}]
        report = self.run_it(workflow(one))
        self.assertEqual([(file.path, file.replaces) for file in report.files], [("G/a.gbr", "gerbers"), ("G/a.txt", ""), ("b", "")])
        self.assertEqual(report.steps[0].notes, ["l: a link"])

    def test_the_other_files_are_kept_without_the_ones_for_a_release(self) -> None:
        one = step("one", "make b=3")
        one["keep"] = [{"files": "*.gbr", "replaces": "gerbers"}, {"files": "*"}]
        report = self.run_it(workflow(one))
        self.assertEqual([file.path for file in report.files], ["b"])
        self.assertIn("no file matches *.gbr", report.steps[0].notes)
        one["keep"].pop()
        self.assertEqual(self.run_it(workflow(one)).steps[0].reason, "no file matches *.gbr")

    def test_a_value_fills_one_argument_and_an_empty_one_goes_away(self) -> None:
        values = {"option.a": "x --y 'z", "option.b": "", "variant": ""}
        self.assertEqual(
            arguments("run {option.a} --k={option.a} {option.b} {option.b}{variant} '' {{board}} ${X} --v={option.b}", values),
            ["run", "x --y 'z", "--k=x --y 'z", "", "{board}", "${X}", "--v="],
        )

    def test_a_command_gets_the_files_of_the_project_and_of_earlier_steps(self) -> None:
        self.run_it(
            workflow(
                step("one", "make a=1 {board} {files} {out} {name} {revision} {date} {commit}"),
                step("two", "copy {steps.one}/a b", in_project=False),
                step("three", "make {project} {project_dir} {out} {steps.one}", in_project=True),
            )
        )
        project, copy = f"{PROJECT_DIR}/boards/one", f"{OUT_DIR}/boards/one"
        self.assertEqual(
            self.fake.orders[0].argv[2:],
            (f"{project}/a.kicad_pcb", FILES_DIR, OUT_DIR, "a", "1/2", "2026-12-29", "abc1234"),
        )
        self.assertEqual(self.fake.orders[1].argv[1], f"{STEPS_DIR}/one/a")
        self.assertEqual(self.fake.orders[2].argv[1:], (f"{copy}/a.kicad_pro", copy, copy, f"{STEPS_DIR}/one"))
        self.assertEqual((self.fake.orders[2].folder, self.fake.orders[0].folder), ("boards/one", ""))
        self.assertEqual(self.fake.orders[0].env, {"MY_LIB": "/lib"})

    def test_options_come_from_the_workflow_until_someone_chooses(self) -> None:
        options = {
            "n": {"type": "number", "label": "N", "default": 2},
            "s": {"type": "switch", "label": "S", "value": "--fast", "default": False},
        }
        definition = workflow(step("one", "make {option.n} {option.s}"), options=options)
        self.run_it(definition)
        self.assertEqual(self.fake.orders[0].argv, ("make", "2"))
        self.run_it(definition, options={"n": 3, "s": True})
        self.assertEqual(self.fake.orders[0].argv, ("make", "3", "--fast"))

    def test_only_named_files_are_kept_at_the_path_they_are_given(self) -> None:
        report = self.run_it(
            workflow(
                step("one", "make g/a.gbr=1 g/deep/b.gbr=2 x.zip=3 y.tmp=4", ("g/**", "gerbers/"), ("*.zip", "{name}-{revision}.zip"))
            )
        )
        self.assertEqual([file.path for file in report.files], ["gerbers/a.gbr", "gerbers/deep/b.gbr", "a-1-2.zip"])
        self.assertEqual((self.fake.root / "kept/gerbers/deep/b.gbr").read_text(), "2")
        self.assertEqual(report.steps[0].notes, ["l: a link", "y.tmp: not kept"])
        self.assertTrue(report.ok)

    def test_patterns(self) -> None:
        for files, path, rest in (
            ("*", "a", "a"),
            ("*", "a/b", None),
            ("**", "a/b", "a/b"),
            ("**/*.gbr", "a.gbr", "a.gbr"),
            ("Out/*/**", "Out/x/y", "x/y"),
            ("Out/fab.zip", "Out/fab.zip", "fab.zip"),
            ("a?.[x]", "ab.[x]", "ab.[x]"),
        ):
            with self.subTest(files=files, path=path):
                match = keep_pattern(files).fullmatch(path)
                self.assertEqual(match and match[1], rest)

    def test_names_that_could_harm_the_repository_are_left_out(self) -> None:
        for path in (".github/a", "a/.gitlab-ci.yml", "a/../b", "a\\b", "c:d", "x\ny", "/", ""):
            with self.subTest(path=path):
                self.assertEqual(safe_path(path), "")
        self.assertEqual(safe_path("a//b/"), "a/b")
        option = {"o": {"type": "text", "label": "O", "default": ".git"}}
        report = self.run_it(
            workflow(step("one", "make .hidden=1 a=2", "*", ("a", "{option.o}/a")), options=option)
        )
        self.assertEqual([file.path for file in report.files], ["a"])
        self.assertEqual(sum("can't go in the project" in note for note in report.steps[0].notes), 2)

    def test_the_second_file_with_a_name_is_left_out(self) -> None:
        report = self.run_it(
            workflow(step("one", "make a=1 c/d=1", "**"), step("two", "make A=2 C=2", "**"), step("three", "make a/b=3", "**"))
        )
        self.assertEqual([file.path for file in report.files], ["a", "c/d"])
        for one, path in ((report.steps[1], "A"), (report.steps[1], "C"), (report.steps[2], "a/b")):
            self.assertIn(f"{path}: left out, One already made it", one.notes)

    def test_a_failure_skips_only_the_steps_that_need_its_files(self) -> None:
        report = self.run_it(
            workflow(
                step("one", "fail", "*"),
                step("two", "copy {steps.one}/a b", "*"),
                step("three", "copy {steps.two}/b c", "*"),
                step("four", "make d=1", "*"),
                step("five", "make e=1", "*.zip"),
                step("six", "make f=1 {schematic}", "*"),
            )
        )
        self.assertEqual(
            [(one.status, one.reason) for one in report.steps],
            [
                ("failed", "exit code 1"),
                ("skipped", "it needs the files of One"),
                ("skipped", "it needs the files of Two"),
                ("done", ""),
                ("failed", "no file matches *.zip"),
                ("skipped", "the project has no schematic"),
            ],
        )
        self.assertEqual(([file.path for file in report.files], report.ok), (["d"], False))
        self.assertIn("it broke", self.said)

    def test_optional_steps_and_stopping_early(self) -> None:
        definition = workflow(step("one", "make a=1", "*", optional=True), step("two", "make b=1", "*"), step("three", "fail"))
        report = self.run_it(definition, turned_off=["one"], until="two")
        self.assertEqual([one.status for one in report.steps], ["off", "done"])
        self.assertTrue(report.ok)

    def test_every_step_is_shown_while_it_runs_and_after(self) -> None:
        seen: list[tuple[list[str], float]] = []
        definition = workflow(
            step("one", "make a=1 b=2", "a", runs="variant"), step("two", "fail"), step("three", "make c={steps.two}")
        )
        run = WorkflowRun(
            definition,
            self.source,
            FakeWorkflow(Path(tempfile.mkdtemp(dir=self.folder))),
            self.folder / "kept",
            options={},
            variants=("", "Lite"),
            progress=lambda _message, done: seen.append(([shown["status"] for shown in run.pipeline["jobs"][0]["steps"]], done)),
        )
        run()
        waiting = "queued"
        self.assertEqual(seen[0], (["in_progress", waiting, waiting, waiting], 0))
        self.assertEqual(seen[3], (["success", "success", waiting, waiting], 0.5))
        self.assertEqual(seen[-1], (["success", "success", "failure", "skipped"], 1))
        first, lite, failed, skipped = run.pipeline["jobs"][0]["steps"]
        self.assertEqual((first["name"], lite["name"]), ("One", "One (Lite)"))
        self.assertEqual(first["log"].splitlines()[:3], ["$ make a=1 b=2", "fine", "   a"])
        self.assertEqual((failed["message"], failed["log"]), ("exit code 1", "$ fail\nit broke"))
        self.assertEqual((first["elapsed_ms"], skipped["elapsed_ms"]), (5, None))

    def test_a_long_log_is_shown_without_its_middle(self) -> None:
        from app.services.workflows.run import _shortened

        log = "\n".join(["$ command", "the error", *("usage" for _ in range(100)), "the end"])
        shown = _shortened(log, 100)
        self.assertLessEqual(len(shown), 100)
        self.assertEqual(shown.splitlines()[:4], ["$ command", "the error", "…", "usage"])
        self.assertTrue(shown.endswith("the end"))
        self.assertEqual(_shortened(log, len(log)), log)

    def test_variants_have_a_folder_each(self) -> None:
        definition = workflow(
            step("bom", "make bom.csv={variant}", "*", runs="variant"),
            step("pos", "copy {steps.bom}/bom.csv pos.csv", ("pos.csv", "{variant}-pos.csv"), runs="variant"),
            step("zip", "make z=1 {steps.bom}", "z"),
        )
        report = self.run_it(definition, variants=["", "A/B", "A:B"])
        self.assertEqual(
            [file.path for file in report.files],
            ["bom.csv", "A-B/bom.csv", "A-B-2/bom.csv", "-pos.csv", "A-B-pos.csv", "z"],
        )
        self.assertIn("A-B-pos.csv: left out, Pos already made it", report.steps[5].notes)
        self.assertEqual(self.fake.orders[4].argv[1], f"{STEPS_DIR}/bom/A-B/bom.csv")
        self.assertEqual(self.fake.orders[6].argv[2], f"{STEPS_DIR}/bom")
        self.assertEqual([one.variant for one in report.steps], ["", "A/B", "A:B", "", "A/B", "A:B", ""])

    def test_a_command_that_ignores_the_variant_is_noticed(self) -> None:
        report = self.run_it(workflow(step("one", "make a=1", "*", runs="variant")), variants=["A", "B"])
        self.assertIn("the files are the same for every variant", report.steps[1].notes)

    def test_prism_makes_its_own_files_once_and_only_when_asked(self) -> None:
        definition = workflow(
            step("one", "make a=1 {prism.gerbers}", "*"),
            step("two", "make b=1 {prism.gerbers}", "*"),
            step("three", "make c=1 {prism.bom}", "*"),
        )
        report = self.run_it(definition)
        self.assertEqual([one.id for one in self.fake.orders], ["_prism/gerbers", "one", "two"])
        self.assertEqual(self.fake.orders[0].argv[:4], ("kicad-cli", "pcb", "export", "gerbers"))
        self.assertEqual(self.fake.orders[1].argv[2], f"{STEPS_DIR}/_prism/gerbers")
        self.assertEqual(report.steps[2].reason, "{prism.bom}: the project has no schematic")

    def test_a_missing_jobset_destination_is_named(self) -> None:
        def outcome(output: str) -> str:
            command = f"kicad-cli jobset run -f {{jobset}} --output {output} {{project}}"
            return self.run_it(workflow(step("one", command, in_project=True))).steps[0].reason

        self.assertEqual(outcome("gone"), "o.kicad_jobset has no destination gone")
        self.assertEqual((outcome("id-1"), outcome("Fab")), ("", ""))

    def test_files_beside_the_project_are_named_from_its_folder(self) -> None:
        report = self.run_it(
            workflow(step("one", "make boards/one/Out/a=1 boards/two/b=2", ("Out/**", "x/"), in_project=True))
        )
        self.assertEqual([file.path for file in report.files], ["x/a"])

    def test_two_runs_that_differ(self) -> None:
        definition = workflow(step("one", "make a=1 b=SERIAL", "*"))
        first = self.run_it(definition)
        self.assertEqual(changed_files(first, first), [])
        definition = workflow(step("one", "make a=1 c=2 b=SERIAL", "*"))
        self.assertEqual(changed_files(first, self.run_it(definition)), ["b", "c"])


def git(folder: Path, *args: str) -> str:
    identity = ("-c", "user.name=T", "-c", "user.email=t@example.org")
    done = subprocess.run(["git", *identity, "-C", str(folder), *args], capture_output=True, text=True, check=True)
    return done.stdout.strip()


class Repository:
    """A clone with a remote, and one project in ``boards/one``."""

    def __init__(self, root: Path) -> None:
        self.remote, self.clone = root / "remote.git", root / "clone"
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(self.remote)], check=True)
        subprocess.run(["git", "clone", "-q", str(self.remote), str(self.clone)], check=True, capture_output=True)
        for key, value in (("user.name", "T"), ("user.email", "t@example.org"), ("core.autocrlf", "false")):
            git(self.clone, "config", key, value)
        git(self.clone, "checkout", "-q", "-B", "main")
        self.folder = self.clone / "boards" / "one"
        self.write("a.kicad_pro", '{"text_variables": {"REV": "2.1"}}')
        self.write("a.kicad_pcb", BOARD)
        self.write("notes.bin", f"version https://git-lfs.github.com/spec/v1\noid sha256:{'0' * 64}\nsize 9\n")
        self.save("start")
        self.project = SimpleNamespace(
            id="one", path=str(self.folder), parent_repo_path=str(self.clone), project_file="a.kicad_pro", project_file_rel="a.kicad_pro"
        )

    def write(self, name: str, text: str) -> None:
        path = self.folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8", newline="\n")

    def save(self, message: str) -> str:
        git(self.clone, "add", "-A")
        git(self.clone, "commit", "-q", "-m", message)
        git(self.clone, "push", "-q", "origin", "main")
        return git(self.clone, "rev-parse", "HEAD")


class RepositoryCase(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))).resolve()
        self.repo = Repository(self.root)
        self.config = PathConfig(pcb="a.kicad_pcb", schematic="a.kicad_sch", jobset="Outputs.kicad_jobset")
        for target in ("source", "output_folder"):
            self.enterContext(
                mock.patch(f"app.services.workflows.{target}.project_service.path_config_for", lambda _project: self.config)
            )

    def archive(self, **files: str) -> Path:
        path = self.root / "files.zip"
        with zipfile.ZipFile(path, "w") as packed:
            for name, text in files.items():
                packed.writestr(name, text)
        return path

    def commit(self, files: dict[str, str], save_to: str = "manufacturing") -> output_folder.Saved:
        return output_folder.commit_files(self.repo.project, save_to, self.archive(**files), "Generated W outputs")

    def committed(self, where: Path | None = None) -> list[str]:
        return git(where or self.repo.clone, "show", "--name-only", "--format=", "main").splitlines()

    def other_branch(self, name: str = "next") -> str:
        """A branch of the remote with a commit that main doesn't have. The checkout stays on main."""

        clone = self.repo.clone
        git(clone, "checkout", "-q", "-b", name)
        self.repo.write("next.txt", "1")
        self.repo.write(".gitignore", "*.log\n")
        git(clone, "add", "-A")
        git(clone, "commit", "-q", "-m", "next")
        git(clone, "push", "-q", "origin", name)
        tip = git(clone, "rev-parse", "HEAD")
        git(clone, "checkout", "-q", "main")
        git(clone, "branch", "-q", "-D", name)
        return tip


class RepositoryTests(RepositoryCase):
    # -- the commit

    def test_only_the_files_of_the_workflow_are_committed_and_pushed(self) -> None:
        self.repo.write("a.kicad_pcb", "someone is editing this")
        self.repo.write("Manufacturing-Outputs/other.txt", "not ours")
        saved = self.commit({"g/a.gbr": "1", "[b].gbr": "2"})
        wanted = ["boards/one/Manufacturing-Outputs/[b].gbr", "boards/one/Manufacturing-Outputs/g/a.gbr"]
        self.assertEqual((self.committed(), self.committed(self.repo.remote)), (wanted, wanted))
        self.assertEqual((saved.pushed, saved.commit), (True, git(self.repo.clone, "rev-parse", "main")))
        self.assertEqual(git(self.repo.clone, "show", "-s", "--format=%an <%ae>"), output_folder.AUTHOR)
        self.assertEqual((self.repo.folder / "a.kicad_pcb").read_text(), "someone is editing this")

    def test_the_same_files_again_make_no_commit(self) -> None:
        self.commit({"a": "1"})
        head = git(self.repo.clone, "rev-parse", "HEAD")
        saved = self.commit({"a": "1"})
        self.assertEqual((saved.commit, saved.message), ("", "The files were already in the project, nothing to commit"))
        self.assertEqual(git(self.repo.clone, "rev-parse", "HEAD"), head)

    def test_where_files_can_not_go(self) -> None:
        for chosen in (".", "./", "..", "../x", ".github/workflows", "a/.x", "/etc", "a:b", "x/../.."):
            with self.subTest(folder=chosen):
                self.config.manufacturingOutputs = chosen
                with self.assertRaises(output_folder.CannotSave):
                    self.commit({"a": "1"})
        self.config.manufacturingOutputs = "./out/fab/"
        self.assertEqual(self.commit({"a": "1", ".gitlab-ci.yml": "x", "../b": "x"}).folder, "out/fab")
        self.assertEqual(self.committed(), ["boards/one/out/fab/a"])

    def test_design_files_do_not_go_with_the_manufacturing_ones(self) -> None:
        """A project whose only folder for files is the manufacturing one, with a CSV in it."""

        self.repo.write("Manufacturing-Outputs/bom.csv", "1")
        self.config = path_config_service.detect_paths(self.repo.project.path, "a.kicad_pro")
        self.assertIsNone(self.config.designOutputs)
        saved = self.commit({"outline.dxf": "x"}, "design")
        self.assertEqual((saved.folder, saved.message), ("Design-Outputs", "1 file committed to Design-Outputs and pushed"))

    def test_a_link_in_the_repository_is_not_followed(self) -> None:
        (self.root / "away").mkdir()
        try:
            (self.repo.folder / "Design-Outputs").symlink_to(self.root / "away", target_is_directory=True)
        except OSError:
            self.skipTest("this account can't create links")
        with self.assertRaisesRegex(output_folder.CannotSave, "is a link"):
            self.commit({"a": "1"}, "design")
        self.assertEqual(list((self.root / "away").iterdir()), [])

    def test_ignored_files_are_left_out(self) -> None:
        self.repo.write(".gitignore", "*.log\n")
        self.repo.save("ignore")
        saved = self.commit({"a": "1", "b.log": "x"})
        self.assertEqual(len(saved.notes), 1)
        self.assertEqual(self.committed(), ["boards/one/Manufacturing-Outputs/a"])
        with self.assertRaisesRegex(output_folder.CannotSave, "ignores all"):
            self.commit({"b.log": "x"})

    def test_a_failed_push_keeps_the_commit_and_says_so(self) -> None:
        git(self.repo.clone, "remote", "set-url", "origin", str(self.root / "gone"))
        saved = self.commit({"a": "1"})
        self.assertFalse(saved.pushed)
        self.assertIn("the push failed", saved.message)
        self.assertEqual(self.committed(), ["boards/one/Manufacturing-Outputs/a"])

    def test_a_failed_commit_leaves_the_checkout_as_it_was(self) -> None:
        self.commit({"a": "1"})
        hook = self.repo.clone / ".git" / "hooks" / "pre-commit"
        hook.write_text("#!/bin/sh\nexit 1\n", newline="\n")
        hook.chmod(0o755)
        with self.assertRaises(output_folder.CannotSave):
            self.commit({"a": "2", "b": "3"})
        self.assertEqual(git(self.repo.clone, "status", "--porcelain"), "")
        self.assertEqual((self.repo.folder / "Manufacturing-Outputs/a").read_text(), "1")

    # -- a branch that isn't checked out

    def on_branch(self, files: dict[str, str], branch: str = "next") -> output_folder.Saved:
        return output_folder.commit_files(self.repo.project, "manufacturing", self.archive(**files), "Generated", branch=branch)

    def test_files_go_on_another_branch_and_the_checkout_stays(self) -> None:
        tip, head = self.other_branch(), git(self.repo.clone, "rev-parse", "HEAD")
        self.repo.write("a.kicad_pcb", "someone is editing this")
        saved = self.on_branch({"g/a.gbr": "1", "[b].gbr": "2", "c.log": "x"})
        remote = self.repo.remote
        wanted = ["boards/one/Manufacturing-Outputs/[b].gbr", "boards/one/Manufacturing-Outputs/g/a.gbr"]
        self.assertEqual(git(remote, "show", "--name-only", "--format=", "next").splitlines(), wanted)
        self.assertEqual(git(remote, "show", "-s", "--format=%P %an <%ae>", "next"), f"{tip} {output_folder.AUTHOR}")
        self.assertEqual((saved.pushed, saved.commit), (True, git(remote, "rev-parse", "next")))
        self.assertEqual(saved.message, "2 files committed to Manufacturing-Outputs on next and pushed")
        self.assertEqual(len(saved.notes), 1)
        self.assertEqual(git(self.repo.clone, "rev-parse", "HEAD", "origin/next").split(), [head, saved.commit])
        self.assertEqual(git(self.repo.clone, "status", "--porcelain"), "M boards/one/a.kicad_pcb")
        again = self.on_branch({"g/a.gbr": "1"})
        self.assertEqual((again.commit, again.message), ("", "The files were already in next, nothing to commit"))

    def test_another_branch_that_moved_or_went_away(self) -> None:
        self.other_branch()
        other = self.root / "other"
        git(self.root, "clone", "-q", "-b", "next", str(self.repo.remote), str(other))
        git(other, "-c", "user.name=b", "-c", "user.email=b@x", "commit", "-q", "--allow-empty", "-m", "meanwhile")
        git(other, "push", "-q", "origin", "next")
        moved = git(self.repo.remote, "rev-parse", "next")
        with self.assertRaisesRegex(output_folder.CannotSave, "couldn't be pushed to next"):
            self.on_branch({"a": "1"})
        self.assertEqual(git(self.repo.remote, "rev-parse", "next"), moved)
        with self.assertRaisesRegex(output_folder.CannotSave, "doesn't have the branch gone"):
            self.on_branch({"a": "1"}, "gone")

    def test_a_link_on_another_branch_is_not_replaced(self) -> None:
        self.other_branch()
        clone = self.repo.clone
        blob = subprocess.run(["git", "-C", str(clone), "hash-object", "-w", "--stdin"], input=b"/away", capture_output=True, check=True)
        git(clone, "checkout", "-q", "-B", "next", "origin/next")
        link = f"120000,{blob.stdout.decode().strip()},boards/one/Manufacturing-Outputs"
        git(clone, "update-index", "--add", "--cacheinfo", link)
        git(clone, "commit", "-q", "-m", "link")
        git(clone, "push", "-q", "origin", "next")
        git(clone, "checkout", "-q", "-f", "main")
        with self.assertRaisesRegex(output_folder.CannotSave, "Manufacturing-Outputs is a link"):
            self.on_branch({"a": "1"})

    # -- the project at a commit

    def test_the_project_is_staged_as_it_was_at_the_commit(self) -> None:
        library = self.root / "library"
        library.mkdir()
        (library / "r.step").write_text("solid")
        (self.root / "secret.step").write_text("no")
        self.repo.write("../shared/lib.pretty/r.kicad_mod", "(footprint)")
        first = self.repo.save("library")
        self.repo.write("a.kicad_pcb", "(kicad_pcb)")
        self.repo.save("later")
        known = SimpleNamespace(folder_of=lambda name: library if name == "MY_LIB" else None)
        with mock.patch.object(kicad_libraries, "current", lambda: known):
            source = stage(self.repo.project, first, self.root / "staged")
        self.assertEqual((source.relative, source.board), ("boards/one", "boards/one/a.kicad_pcb"))
        self.assertEqual((source.project, source.schematic, source.jobset), ("boards/one/a.kicad_pro", "", ""))
        self.assertEqual((source.root / source.board).read_text(), BOARD)
        self.assertTrue((source.root / "boards/shared/lib.pretty/r.kicad_mod").is_file())
        self.assertEqual((source.facts["name"], source.facts["revision"], source.facts["commit"]), ("a", "2.1", first[:7]))
        self.assertRegex(source.facts["date"], r"\d{4}-\d\d-\d\d")
        # KiCad swaps the missing VRML model for the STEP one. Nothing outside the library is copied.
        self.assertEqual(source.environment, {"MY_LIB": f"{PROJECT_DIR}/.prism-libraries/MY_LIB"})
        staged = [path.name for path in (source.root / ".prism-libraries").rglob("*") if path.is_file()]
        self.assertEqual(staged, ["r.step"])
        self.assertEqual(source.notes, ("boards/one/notes.bin: its Git LFS content isn't on the server, not staged",))

    def test_a_design_file_that_is_not_here_stops_the_run(self) -> None:
        self.repo.write("a.kicad_pcb", f"version https://git-lfs.github.com/spec/v1\noid sha256:{'1' * 64}\nsize 9\n")
        with self.assertRaisesRegex(PermanentJobError, "aren't all here"):
            stage(self.repo.project, self.repo.save("pointer"), self.root / "staged")


def user(role: str, auth_type: str = "session") -> AuthenticatedUser:
    return AuthenticatedUser(email=f"{role}@example.org", name=role, role=role, auth_type=auth_type, scopes=["*"])


class FakeJobs:
    def __init__(self) -> None:
        self.rows: dict[str, dict] = {}
        self.artifacts: dict[str, dict] = {}

    def enqueue(self, kind: str, payload: dict, **options) -> dict:
        active = [row for row in self.rows.values() if row["artifact_key"] == options["artifact_key"]]
        if active and active[0]["status"] == "queued":
            return active[0]
        job_id = f"job-{len(self.rows)}"
        self.rows[job_id] = {"job_id": job_id, "kind": kind, "payload": payload, "status": "queued", **options}
        return self.rows[job_id]

    def get(self, job_id: str) -> dict | None:
        return self.rows.get(job_id)

    def get_artifact_for_job(self, job_id: str) -> dict | None:
        return self.artifacts.get(job_id)


class JobCase(RepositoryCase):
    """Routes, policy, database and Git are real. The queue and the container are not."""

    def setUp(self) -> None:
        super().setUp()
        import app.main as main
        from app.api import _helpers

        self.app = main.app
        scratch = scratch_schema(self, "workflow_runs", ledgers=(WORKSPACE_LEDGER,))
        self.db, self.queue = scratch.connection, FakeJobs()
        row = {**vars(self.repo.project), "name": "one", "repo_id": "r"}
        with self.db() as conn:
            conn.execute(
                "INSERT INTO ws_repositories (id, name, url, clone_path, cloned_at) VALUES ('r', 'r', 'r', 'r', now())"
            )
            conn.execute(
                "INSERT INTO ws_projects (id, repo_id, name, relative_path, registered_at, last_modified)"
                " VALUES ('one', 'r', 'one', 'one', now(), now())"
            )
        fake_runner = mock.Mock()
        fake_runner.return_value.workflow = self.runner
        for target, name, value in (
            (store, "connect", self.db),
            (jobs, "connect", self.db),
            (plugin_store, "connect", self.db),
            (jobs, "jobs", self.queue),
            (jobs, "OutputRunner", fake_runner),
            (jobs.job_artifacts, "prepare_file", self.keep_archive),
            (jobs.job_artifacts, "store", SimpleNamespace(contains=lambda path: Path(path))),
            (jobs.workspace, "get_project_by_id", lambda _id: row),
            (jobs.project_service, "get_project_by_id", lambda _id: self.repo.project),
            (_helpers, "_project_row", lambda project_id, _role: row if project_id == "one" else None),
        ):
            self.enterContext(mock.patch.object(target, name, value))
        self.enterContext(mock.patch("app.services.job_service.jobs", self.queue))

    @contextmanager
    def runner(self, root: Path, *, files: Path, plugins: Path | None, cancel):
        self.plugins = plugins
        self.uploaded = sorted(path.name for path in files.iterdir())
        yield FakeWorkflow(Path(tempfile.mkdtemp(dir=self.root)))

    def keep_archive(self, _context, source: Path, **_options):
        self.packed = source
        return SimpleNamespace(object_path=str(source))

    def call(self, method: str, path: str, body=None, role: str = "designer", **options):
        caller = options.pop("caller", None) or user(role)
        return request(self.app, method, f"/api/projects/one{path}", user=caller, body=body, **options)

    def execute(self, job_id: str) -> dict:
        """What the worker does with a queued job."""

        row = self.queue.rows[job_id]
        staging = Path(tempfile.mkdtemp(dir=self.root))
        context = SimpleNamespace(
            payload=row["payload"], job=row, job_id=job_id, staging_dir=staging, progress=mock.Mock(), check_cancelled=mock.Mock()
        )
        with mock.patch("builtins.print"):
            result = {kind.name: kind for kind in jobs.JOB_KINDS}[row["kind"]].handler(context)
        row.update(status="completed", result_metadata=dict(result.details), message=result.message)
        if result.artifact:
            self.queue.artifacts[job_id] = vars(result.artifact)
        return row["result_metadata"]

    def saved(self, *steps: dict, **fields: object) -> str:
        definition = workflow(*steps, **fields).model_dump(mode="json")
        return self.call("POST", "/workflow-definitions", definition).json["id"]

    def start(self, workflow_id: str, **body: object) -> str:
        response = self.call("POST", "/workflows", {"type": workflow_id, **body})
        self.assertEqual(response.status, 200, response.text)
        return response.json["job_id"]


class ExplainedTests(unittest.TestCase):
    def test_a_command_the_container_does_not_have(self) -> None:
        help_ = "An administrator can add it in Settings > Plugins"
        for reason, command, said in (
            ("kikit: No such file or directory", "kikit", f"kikit isn't installed. {help_}"),
            ("exit code 127", "sh", f"exit code 127: a command isn't installed. {help_}"),
            ("/in/files/a.sh: No such file or directory", "/in/files/a.sh", "/in/files/a.sh: No such file or directory"),
            ("exit code 1", "kikit", "exit code 1"),
            ("", "kikit", ""),
        ):
            with self.subTest(reason):
                self.assertEqual(_explained(reason, command), said)


@requires_scratch_postgres("workflow runs")
class JobTests(JobCase):
    def test_a_run_commits_its_files(self) -> None:
        run = self.start(self.saved(step("one", "make a.txt=1", ("*", "x/"))), author="Ada")
        details = self.execute(run)
        self.assertEqual((details["ok"], details["file_count"], details["name"]), (True, 1, "W"))
        self.assertEqual(self.queue.rows[details["commit_job_id"]]["locks"], [{"key": "repository:r", "mode": "write"}])
        self.assertEqual(self.queue.rows[run]["locks"], [])
        self.assertTrue(self.execute(details["commit_job_id"])["pushed"])
        self.assertEqual(self.committed(self.repo.remote), ["boards/one/Manufacturing-Outputs/x/a.txt"])
        subject = git(self.repo.clone, "show", "-s", "--format=%s")
        self.assertEqual(subject, f"Generated W outputs from {details['commit'][:7]} by Ada")

    def test_the_commit_waits_for_its_run(self) -> None:
        details = self.execute(run := self.start(self.saved(step("one", "make a=1", "*"))))
        self.queue.rows[run]["status"] = "running"
        with self.assertRaises(JobWaiting):
            self.execute(details["commit_job_id"])
        self.queue.rows[run]["status"] = "failed"
        with self.assertRaisesRegex(PermanentJobError, "aren't there anymore"):
            self.execute(details["commit_job_id"])

    def test_a_failed_step_commits_nothing_until_someone_asks(self) -> None:
        head = git(self.repo.clone, "rev-parse", "HEAD")
        run = self.start(self.saved(step("one", "make a=1", "*"), step("two", "fail")))
        self.assertEqual(self.call("POST", f"/workflow-runs/{run}/commit").status, 409)
        details = self.execute(run)
        self.assertEqual((details["ok"], details["commit_job_id"]), (False, None))
        self.assertIn("steps didn't work: Two. Nothing was committed", self.queue.rows[run]["message"])
        self.assertEqual(zipfile.ZipFile(self.packed).namelist(), ["a"])
        self.assertEqual(git(self.repo.clone, "rev-parse", "HEAD"), head)
        self.execute(self.call("POST", f"/workflow-runs/{run}/commit").json["job_id"])
        self.assertEqual(self.committed(), ["boards/one/Manufacturing-Outputs/a"])

    def test_settings_and_the_request_choose_options_and_what_happens_to_the_files(self) -> None:
        options = {"o": {"type": "text", "label": "O", "default": "w"}, "p": {"type": "text", "label": "P", "default": "w"}}
        saved = self.saved(step("one", "make a={option.o}{option.p}", "*"), options=options)
        view = store.get(vars(self.repo.project), saved)
        body = {"options": {"o": "project", "p": "project"}, "after_run": "download"}
        path = f"/workflow-definitions/{saved}/settings"
        self.assertEqual(self.call("PUT", path, body, headers={"If-Match": view["settings_etag"]}).status, 200)
        details = self.execute(self.start(saved, options={"p": "run"}))
        self.assertEqual((zipfile.ZipFile(self.packed).read("a"), details["commit_job_id"]), (b"projectrun", None))
        self.assertIsNotNone(self.execute(self.start(saved, after_run="commit"))["commit_job_id"])
        self.assertEqual(self.call("POST", "/workflows", {"type": saved, "options": {"x": 1}}).status, 422)
        self.assertEqual(self.call("POST", "/workflows", {"type": saved, "turned_off": ["one"]}).status, 422)

    def test_a_run_on_another_branch_or_an_older_commit(self) -> None:
        first = git(self.repo.clone, "rev-parse", "HEAD")
        tip = self.other_branch()
        saved = self.saved(step("one", "make a=1", "*"))
        details = self.execute(self.start(saved, branch="next"))
        self.assertEqual((details["branch"], details["commit"]), ("next", tip))
        self.assertIn("on next and pushed", self.execute(details["commit_job_id"]) and self.queue.rows[details["commit_job_id"]]["message"])
        self.assertEqual(git(self.repo.clone, "rev-parse", "HEAD"), first)
        # The latest one of the checkout's branch, named or not.
        for body in ({}, {"branch": "main"}, {"commit": first}):
            with self.subTest(**body):
                details = self.execute(self.start(saved, **body))
                self.assertEqual((details["branch"], details["commit"]), ("main", first))
                self.assertIsNotNone(details["commit_job_id"])
        run = self.start(saved, branch="next", commit=first)
        details = self.execute(run)
        self.assertEqual((details["branch"], details["commit"], details["commit_job_id"]), ("next", first, None))
        self.assertEqual(self.call("POST", f"/workflow-runs/{run}/commit").status, 200)
        self.assertIsNotNone(self.execute(self.start(saved, commit=tip, after_run="commit"))["commit_job_id"])
        for body in ({"branch": "gone"}, {"branch": "--all"}, {"commit": "gone"}):
            with self.subTest(**body):
                self.assertEqual(self.call("POST", "/workflows", {"type": saved, **body}).status, 404)

    def test_a_trial_runs_an_unsaved_workflow_and_never_commits(self) -> None:
        definition = workflow(step("one", "make a=1 b=SERIAL", "*"), step("two", "fail")).model_dump(mode="json")
        body = {"definition": definition, "until": "one", "twice": True, "commit": "main"}
        run = self.call("POST", "/workflow-definitions/try", body).json["job_id"]
        details = self.execute(run)
        self.assertEqual((details["trial"], details["changes"], details["commit_job_id"]), (True, [], None))
        self.assertEqual(len(details["steps"]), 1)
        refused = self.call("POST", f"/workflow-runs/{run}/commit")
        self.assertEqual((refused.status, "trial" in refused.text), (409, True))
        for wrong, status in (({"commit": "gone"}, 404), ({"until": "x"}, 422), ({"definition": {}}, 422)):
            with self.subTest(**wrong):
                self.assertEqual(self.call("POST", "/workflow-definitions/try", {**body, **wrong}).status, status)

    def test_who_may_run_try_and_commit(self) -> None:
        saved = self.saved(step("one", "make a=1", "*"))
        trial = {"definition": workflow(step("one", "make a=1")).model_dump(mode="json")}
        routes = (("/workflows", {"type": saved}), ("/workflow-runs/x/commit", None), ("/workflow-definitions/try", trial))
        for role, expected in (("viewer", {403}), ("qa", {403}), ("designer", {200, 404})):
            with self.subTest(role=role):
                self.assertEqual({self.call("POST", path, body, role).status for path, body in routes}, expected)
        # Trying a workflow is writing one, so it follows the same setting, and an agent can't.
        self.assertEqual(self.call("POST", *routes[2], caller=user("admin", "mcp")).status, 403)
        store.set_only_admins_write(True, by="a")
        self.assertEqual([self.call("POST", *route).status for route in (routes[0], routes[2])], [200, 403])

    def test_the_first_three_keep_their_job_until_someone_changes_them(self) -> None:
        jobset = Path(__file__).resolve().parents[2] / "fixtures" / "release-studio" / "Outputs.kicad_jobset"
        with mock.patch.object(jobs.project_service, "start_workflow_job", return_value="old") as before:
            with mock.patch.object(store.project_service, "resolved_paths_for", lambda _project: mock.Mock(jobset_path=jobset)):
                self.assertEqual(self.start("render"), "old")
                self.assertNotEqual(self.start("render", after_run="download"), "old")
                self.assertNotEqual(self.start("render", branch="main"), "old")
            # Without a jobset that job only failed.
            self.assertNotEqual(self.start("render"), "old")
        self.assertEqual(before.call_count, 1)
        self.assertEqual(self.call("POST", "/workflows", {"type": "nothing"}).status, 404)

    def test_without_the_container_the_run_says_what_to_do(self) -> None:
        run = self.start(self.saved(step("one", "make a=1")))
        with (
            mock.patch.object(jobs, "OutputRunner", side_effect=RunnerUnavailable("The output runner isn't running.")),
            self.assertRaisesRegex(PermanentJobError, "COMPOSE_PROFILES") as caught,
        ):
            self.execute(run)
        self.assertEqual(caught.exception.code, "output-runner-off")

    def test_a_variant_the_project_does_not_have(self) -> None:
        run = self.start(self.saved(step("one", "make a=1", runs="variant")), variants=["", "Lite"])
        for names, error in ((["Full"], PermanentJobError), (["Full", "Lite"], None)):
            catalog = {"variants": [{"name": name} for name in names]}
            with self.subTest(names=names), mock.patch.object(jobs, "discover_variant_catalog", return_value=catalog):
                if error:
                    with self.assertRaisesRegex(error, "no variant Lite"):
                        self.execute(run)
                else:
                    self.assertTrue(self.execute(run)["ok"])

    def test_a_project_renamed_meanwhile_stops_the_job(self) -> None:
        run = self.start(self.saved(step("one", "make a=1")))
        self.queue.rows[run]["payload"]["project_file_rel"] = "other.kicad_pro"
        with self.assertRaisesRegex(PermanentJobError, "changed after"):
            self.execute(run)

    def test_files_uploaded_with_the_workflow_reach_the_runner(self) -> None:
        kept = store.add_file("preset.json", b"{}")
        files = [{"name": kept["name"], "sha256": kept["sha256"]}]
        self.execute(self.start(self.saved(step("one", "make a=1"), files=files)))
        self.assertEqual(self.uploaded, ["preset.json"])
        missing = {"definition": workflow(step("one", "make a=1"), files=[{"name": "x", "sha256": "0" * 64}]).model_dump(mode="json")}
        self.assertEqual(self.call("POST", "/workflow-definitions/try", missing).status, 422)

    def test_a_run_of_another_project_or_kind_can_not_be_committed(self) -> None:
        for row in ({"kind": "design_compare", "project_id": "one"}, {"kind": jobs.RUN, "project_id": "two"}):
            self.queue.rows["x"] = {"payload": {}, "artifact_key": "", "status": "completed", **row}
            with self.subTest(**row), self.assertRaises(NotFound):
                jobs.commit_run({"id": "one"}, "x", by="a", author="a")
        self.queue.rows["x"] = {"kind": jobs.RUN, "project_id": "one", "payload": {}, "status": "completed", "artifact_key": ""}
        with self.assertRaises(Conflict):
            jobs.commit_run({"id": "one"}, "x", by="a", author="a")
        with self.assertRaises(Invalid):
            jobs.start({"id": "one"}, workflow(step("one", "x")), turned_off=["one"], by="a", author="a")

    def test_the_last_run_of_each_workflow_is_listed(self) -> None:
        from datetime import datetime, timedelta, timezone

        from psycopg.types.json import Jsonb

        def seed(conn, job_id: str, days: float, payload: dict, kind: str = jobs.RUN, project: str = "one") -> None:
            created = datetime.now(timezone.utc) - timedelta(days=days)
            seed_job(conn, job_id, kind, "completed", project_id=project, payload=Jsonb(payload), created_at=created)

        with self.db() as conn:
            seed(conn, "w-old", 2, {"workflow": "w"})
            seed(conn, "w-new", 1, {"workflow": "w"})
            seed(conn, "w-trial", 0, {"workflow": "w", "trial": True})
            seed(conn, "gone", 8, {"workflow": "x"})
            seed(conn, "elsewhere", 0, {"workflow": "y"}, project="two")
            seed(conn, "compare", 0, {"workflow": "z"}, "design_compare")
            seed(conn, "first-three", 0.5, {"workflow_type": "design"}, "kicad_workflow")
        listed = self.call("GET", "/workflow-runs", role="viewer")
        self.assertEqual(
            [(row["job_id"], row["workflow"]) for row in listed.json], [("first-three", "design"), ("w-new", "w")]
        )

    def test_old_files_are_forgotten_after_a_week(self) -> None:
        with self.db() as conn:
            seed_job(conn, "j", jobs.RUN, "completed")
            for name, kind, days in (("old", jobs.RUN, 8), ("new", jobs.RUN, 6), ("other", "design_compare", 8)):
                conn.execute(
                    "INSERT INTO ws_artifacts (id, kind, artifact_key, digest, object_path, size_bytes, source_job_id,"
                    " source_fence, created_at) VALUES (%s, %s, %s, 'd', 'p', 1, 'j', 1, now() - make_interval(days => %s))",
                    (name, kind, name, days),
                )
        self.assertEqual(jobs.forget_old_files(), 1)
        with self.db() as conn:
            self.assertEqual({row["id"] for row in conn.execute("SELECT id FROM ws_artifacts")}, {"new", "other"})


if __name__ == "__main__":
    unittest.main()
