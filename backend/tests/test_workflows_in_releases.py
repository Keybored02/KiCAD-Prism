"""Workflows inside a release: what a build asks for, what goes in the dossier, and what a failure leaves."""

from __future__ import annotations

import io
import json
import shutil
import sys
import tarfile
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.api import release_studio  # noqa: E402
from app.core.errors import Invalid, NotFound  # noqa: E402
from app.release_studio.config import technical_config_digest  # noqa: E402
from app.release_studio.config.errors import ConfigSchemaError  # noqa: E402
from app.release_studio.config.schema import validate_configuration_mapping  # noqa: E402
from app.services import release_studio_build_service as build_service  # noqa: E402
from app.services import release_studio_service  # noqa: E402
from app.services.job_runtime import JobCancelled, PermanentJobError  # noqa: E402
from app.services.kicad_tool_replay import ReplayTool  # noqa: E402
from app.services.output_runner.client import PROJECT_DIR, RunnerUnavailable  # noqa: E402
from app.services.output_runner.handover import Limits  # noqa: E402
from app.services.path_config_service import PathConfig  # noqa: E402
from app.services.workflows import release, store  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from release_studio_support import documents_stub, fixture_root  # noqa: E402
from support.postgres import requires_scratch_postgres  # noqa: E402
from test_workflow_runs import FakeWorkflow, JobCase, git, step, user, workflow  # noqa: E402
from tests import test_release_studio_replay_build as replayed  # noqa: E402


def chosen(definition, **fields: object) -> dict:
    return {
        "workflow": "wf-1",
        "version": 3,
        "definition": definition.model_dump(mode="json"),
        "options": {},
        "variants": [],
        "turned_off": [],
        "makes": [],
        "more_files": True,
        **fields,
    }


class VariantTests(unittest.TestCase):
    def test_a_release_without_a_variant_gives_the_commands_no_name(self) -> None:
        config = {"workflows": {"chosen": [chosen(workflow(step("one", "make a=1")))]}}
        for variant, expected in (("default", ""), ("", ""), ("Lite", "Lite")):
            with self.subTest(variant):
                self.assertEqual(release.included(config, variant)[0].variants, (expected,))


def unpacked(archive: bytes) -> dict[str, bytes]:
    with tarfile.open(fileobj=io.BytesIO(archive)) as opened:
        return {entry.name: opened.extractfile(entry).read() for entry in opened.getmembers()}


@unittest.skipUnless(replayed.RECORDING.is_file(), "the synthetic build recording is not checked out")
@unittest.skipUnless(replayed.BUNDLE.is_file(), "the synthetic design bundle is not checked out")
class BuildTests(unittest.TestCase):
    """A whole build with kicad-cli replayed. The commands of the workflows are the only fake steps."""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))).resolve()
        repo = self.root / "repo"
        shutil.copytree(fixture_root("synthetic"), repo)
        git(repo, "init", "-q")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "start")
        self.commit = git(repo, "rev-parse", "HEAD")
        project = SimpleNamespace(id="project-1", path=str(repo), parent_repo_path=str(repo), project_file="synthetic.kicad_pro")
        paths = PathConfig(pcb="synthetic.kicad_pcb", schematic="synthetic.kicad_sch")
        self.runner = mock.Mock()
        self.runner.return_value.workflow = self.start
        self.fakes: list[FakeWorkflow] = []
        for target, name, value in (
            (release, "OutputRunner", self.runner),
            (release.project_service, "get_project_by_id", lambda _id: project),
            (release.project_service, "path_config_for", lambda _project: paths),
            (release.jobs, "check_variants", mock.Mock()),
            (store, "exported", lambda definition: {"workflow": definition, "contents": {}}),
        ):
            self.enterContext(mock.patch.object(target, name, value))
        self.enterContext(mock.patch.dict(replayed.CANDIDATE, {"commit_sha": self.commit}))

    @contextmanager
    def start(self, project: Path, *, files: Path, plugins: Path | None, cancel):
        self.project, self.plugins = project, plugins
        fake = FakeWorkflow(Path(tempfile.mkdtemp(dir=self.root)))
        self.fakes.append(fake)
        yield fake

    def build(self, *choices: dict, **config: object):
        config = {**config, **({"workflows": {"chosen": list(choices), "attempt": 1}} if choices else {})}
        folder = Path(tempfile.mkdtemp(dir=self.root))
        with mock.patch.dict(replayed.CONFIG, config), documents_stub():
            result, _tool, completed = replayed.run_build(folder, lambda roots: ReplayTool(replayed.RECORDING, roots))
        self.assertEqual(result["build"]["status"], "succeeded")
        self.dossier, self.warnings = result["dossier"], completed["warnings"]
        self.workflows = {job["id"]: job for job in result["pipeline"]["jobs"] if job["id"].startswith("workflow-")}
        return self.dossier

    def made(self) -> dict[str, bytes]:
        files = unpacked(self.dossier.dossier_bytes)
        return {path: content for path, content in files.items() if path.startswith("outputs/")}

    def test_files_go_in_the_dossier_as_they_are(self) -> None:
        definition = workflow(
            step(
                "panel",
                "make p.kicad_pcb='one two' r.odd=x v.svg='<svg />' top.png=z",
                ("*.kicad_pcb", "Panel/"),
                "*.svg",
                "*.png",
                ("r.odd", "again.odd"),
            ),
            step("again", "make r.odd=y", ("r.odd", "again.odd")),
        ).model_copy(update={"name": "Panel & co"})
        definition.steps[0].keep[0].domain = "bare_board"
        self.build(chosen(definition))
        members = {member.path: member for member in self.dossier.members if member.member_kind == "workflow_output"}
        self.assertEqual(
            {path: (member.media_type, member.domains, member.canonicalizer) for path, member in members.items()},
            {
                "outputs/Panel - co/Panel/p.kicad_pcb": ("application/octet-stream", ("bare_board",), "as_is"),
                "outputs/Panel - co/v.svg": ("image/svg+xml", ("documentation",), "as_is"),
                "outputs/Panel - co/top.png": ("image/png", ("documentation",), "as_is"),
                "outputs/Panel - co/again.odd": ("application/octet-stream", ("documentation",), "as_is"),
            },
        )
        self.assertEqual(
            self.made(),
            {
                "outputs/Panel - co/Panel/p.kicad_pcb": b"one two",
                "outputs/Panel - co/v.svg": b"<svg />",
                "outputs/Panel - co/top.png": b"z",
                "outputs/Panel - co/again.odd": b"x",
            },
        )
        (record,) = self.dossier.manifest["workflows"]
        self.assertEqual(
            (record["name"], record["version"], record["folder"], record["repeatable"]),
            ("Panel & co", 3, "outputs/Panel - co", "unknown"),
        )
        self.assertEqual([(one["name"], one["status"], one["files"]) for one in record["steps"]], [("Panel", "done", 4), ("Again", "done", 0)])
        self.assertEqual(self.workflows["workflow-1"]["status"], "success")

    def test_the_evidence_keeps_the_workflow_the_command_and_its_log(self) -> None:
        self.build(chosen(workflow(step("one", "make a=1 b=2 {revision} {date}", "a"))), revision="R7", release_date="2026-12-01")
        evidence = unpacked(self.dossier.evidence_bytes)
        saved = json.loads(evidence["raw/workflows/W/workflow.json"])
        self.assertEqual((saved["workflow"]["name"], saved["contents"]), ("W", {}))
        log = evidence["logs/workflow-1-1-one.log"].decode()
        self.assertIn("argv: make a=1 b=2 R7 2026-12-01", log)
        self.assertIn("b: not kept", log)
        self.assertNotIn("raw/outputs/W/a", evidence)
        steps = json.loads(evidence["build-evidence.json"])["steps"]
        self.assertEqual(steps["workflow-1-1-one"]["status"], "success")

    def test_a_build_uses_the_versions_of_plugins_it_was_asked_with(self) -> None:
        plugin = {"id": "kikit", "name": "KiKit", "version": "1.8.1", "digest": "d" * 64, "commands": {"kikit": "kikit.ui:cli"}}
        seen: list[tuple] = []

        def stage(plugins, folder: Path) -> Path | None:
            seen.append(tuple(plugins))
            return folder if plugins else None

        lock = [{**plugin, "files": [{"name": "numpy", "sha256": "e" * 64}]}]
        with mock.patch.multiple(release.plugins, stage=stage, locked=lambda _plugins: lock):
            self.build(chosen(workflow(step("one", "make a=1", "a")), plugins=[plugin]), chosen(workflow(step("two", "make b=1", "b"))))
        self.assertEqual(seen, [(plugin,), ()])
        self.assertEqual([order.env.get("PATH", "")[-15:] for fake in self.fakes for order in fake.orders], ["/in/plugins/bin", ""])
        first, second = self.dossier.manifest["workflows"]
        self.assertEqual(first["plugins"], [{"name": "KiKit", "version": "1.8.1", "digest": "d" * 64}])
        self.assertEqual(second["plugins"], [])
        evidence = unpacked(self.dossier.evidence_bytes)
        self.assertEqual(json.loads(evidence["raw/workflows/W/plugins.json"]), lock)
        self.assertNotIn("raw/workflows/W-2/plugins.json", evidence)

    def test_a_failure_leaves_the_build_and_the_other_files_alone(self) -> None:
        definition = workflow(
            step("one", "fail", "*"),
            step("two", "copy {steps.one}/a b", "*"),
            step("three", "make c=1", "*"),
            step("four", "make d=1", "*", optional=True),
        )
        self.build(chosen(definition, turned_off=["four"]), chosen(workflow(step("five", "make c=2", "*"))))
        self.assertEqual(self.made(), {"outputs/W/c": b"1", "outputs/W-2/c": b"2"})
        self.assertEqual(
            [warning for warning in self.warnings if warning.startswith("W: ")],
            ["W: One failed: exit code 1", "W: Two was skipped: it needs the files of One", "W: Four was turned off"],
        )
        self.assertEqual(
            [state["status"] for state in self.workflows["workflow-1"]["steps"]], ["failure", "skipped", "success", "skipped"]
        )
        evidence = unpacked(self.dossier.evidence_bytes)
        self.assertIn("it broke", evidence["logs/workflow-1-1-one.log"].decode())
        self.assertEqual(json.loads(evidence["build-evidence.json"])["workflows"], self.dossier.manifest["workflows"])

    def test_commands_read_the_files_that_are_released(self) -> None:
        definition = workflow(step("one", "copy {prism.positions} got.csv", "*"), step("two", "make a=1 {prism.gerbers}", "*"))
        self.build(chosen(definition))
        released = unpacked(self.dossier.dossier_bytes)
        self.assertEqual(self.made()["outputs/W/got.csv"], released["assembly/positions.csv"])
        given = self.fakes[0].root / "steps" / "_prism" / "gerbers"
        for path in given.iterdir():
            self.assertEqual(path.read_bytes(), released[f"fabrication/gerbers/{path.name}"])
        self.assertTrue(list(given.iterdir()))

    def test_a_release_has_one_set_of_each_file(self) -> None:
        fab = workflow(
            step("gerbers", "make top.gbr='G04 mine*' again={prism.gerbers}", ("*.gbr", "Gerbers/")),
            step("bom", "make 'b.csv=Parts,Count\nR1,1'", "*"),
        ).model_copy(update={"name": "Fab"})
        fab.steps[0].keep[0].replaces, fab.steps[1].keep[0].replaces = "gerbers", "bom"
        reader = workflow(step("one", "make a=1 {prism.gerbers}", "a"), step("two", "copy {prism.bom} got.csv", "*"))
        vendors = mock.patch.object(release, "resolve_vendor_ids", lambda _config: ("jlcpcb",))
        with vendors, mock.patch.object(build_service, "with_documents", wraps=build_service.with_documents) as documents:
            self.build(chosen(reader), chosen(fab, makes=["gerbers", "bom"]))
        released = unpacked(self.dossier.dossier_bytes)
        gerbers = [member for member in self.dossier.members if member.member_kind == "gerber"]
        self.assertEqual([(one.path, one.domains) for one in gerbers], [("fabrication/gerbers/top.gbr", ("bare_board",))])
        self.assertEqual(released["assembly/bom.csv"], b"Parts,Count\nR1,1\n")
        # The other workflow reads the same ones, although it was chosen first. So do the drawings.
        self.assertEqual(self.made(), {"outputs/W/a": b"1", "outputs/W/got.csv": b"Parts,Count\nR1,1\n"})
        self.assertEqual([path.name for path in (self.fakes[1].root / "steps/_prism/gerbers").iterdir()], ["top.gbr"])
        bom = next(output for output in documents.call_args.args[0] if output.step_id == "bom")
        self.assertEqual(bom.files[0].read_text(), "Parts,Count\nR1,1")
        self.assertIn("positions.csv", " ".join(released))
        read, made = self.dossier.manifest["workflows"]
        self.assertEqual((read["replaces"], read["not_in_packs"]), ([], {}))
        self.assertEqual((made["replaces"], made["not_in_packs"]), (["gerbers", "bom"], {"jlcpcb": ["bom"]}))
        self.assertEqual([one["files"] for one in made["steps"]], [1, 1])
        self.assertIn("The JLCPCB pack has Prism's own BOM, not the ones from Fab", self.warnings)
        self.assertIn(
            "The Gerbers are from Fab and the positions from Prism. Check that they have the same origin", self.warnings
        )

    def test_some_files_are_attached_on_their_own_too(self) -> None:
        one = step("one", "make fab.zip=z empty.zip= notes.txt=n", "*.zip", "*.txt")
        many = step("many", "make a.pdf=1 b.pdf=2 c.pdf=3", "*.pdf")
        one["keep"][0]["attach"] = many["keep"][0]["attach"] = True
        fab, documents = workflow(one), workflow(many).model_copy(update={"name": "Documents"})
        with mock.patch.object(release, "MAX_ATTACHED", 3):
            dossier = self.build(chosen(fab), chosen(documents))
        folder = dossier.manifest["workflows"][0]["folder"]
        self.assertEqual(
            [record["attached"] for record in dossier.manifest["workflows"]],
            [[f"{folder}/fab.zip"], ["outputs/Documents/a.pdf", "outputs/Documents/b.pdf"]],
        )
        self.assertIn("Documents: a release can have 3 attached files. 1 are only in its zip", self.warnings)
        self.assertIn(f"{folder}/empty.zip", self.made())

    def test_when_it_fails_the_release_has_prisms(self) -> None:
        self.build()
        before = {member.path: member.released_digest for member in self.dossier.members if member.member_kind == "gerber"}
        fab = workflow(step("one", "fail", "*"))
        fab.steps[0].keep[0].replaces = "gerbers"
        self.build(chosen(fab, makes=["gerbers"]))
        after = {member.path: member.released_digest for member in self.dossier.members if member.member_kind == "gerber"}
        self.assertEqual((after, self.made()), (before, {}))
        self.assertIn("W: One didn't work. The release has Prism's own Gerbers", self.warnings)
        self.assertEqual(self.dossier.manifest["workflows"][0]["replaces"], [])

    def test_the_project_is_the_one_released(self) -> None:
        self.build(chosen(workflow(step("one", "make {board} {project} {variant}", in_project=False), step("two", "make a=1", "a"))))
        self.assertTrue((self.project / "synthetic.kicad_pcb").is_file())
        self.assertEqual(self.fakes[0].orders[0].argv[1:], (f"{PROJECT_DIR}/synthetic.kicad_pcb", f"{PROJECT_DIR}/synthetic.kicad_pro"))

    def test_without_the_container_the_build_ends_and_says_why(self) -> None:
        self.runner.return_value.workflow = mock.Mock(side_effect=RunnerUnavailable("The output runner isn't running."))
        self.build(chosen(workflow(step("one", "make a=1", "*"), step("two", "make b=1", "*"))))
        self.assertEqual(self.made(), {})
        (warning,) = [warning for warning in self.warnings if warning.startswith("W: ")]
        self.assertIn("COMPOSE_PROFILES", warning)
        self.assertEqual([one["status"] for one in self.dossier.manifest["workflows"][0]["steps"]], ["failed", "failed"])
        self.assertEqual(self.workflows["workflow-1"]["status"], "failure")

    def test_an_unknown_variant_fails_only_its_workflow(self) -> None:
        release.jobs.check_variants.side_effect = [PermanentJobError("The project has no variant X", code="x"), None]
        one = workflow(step("one", "make a=1", "*"))
        self.build(chosen(one, variants=["X"]), chosen(one))
        self.assertEqual(self.made(), {"outputs/W-2/a": b"1"})
        self.assertIn("W: The project has no variant X", self.warnings)

    def test_the_files_have_a_limit_for_the_whole_release(self) -> None:
        with mock.patch.object(release, "configured_limits", lambda: Limits(step_bytes=5)):
            self.build(
                chosen(workflow(step("one", "make a=123", "*"))),
                chosen(workflow(step("one", "make a=123", "*"), step("two", "make b=1", "*"))),
            )
        self.assertEqual(list(self.made()), ["outputs/W/a"])
        self.assertIn("W: One failed: the release has no room left for files of workflows", self.warnings)

    def test_a_cancelled_job_stops(self) -> None:
        self.runner.return_value.workflow = mock.Mock(side_effect=JobCancelled("stop"))
        with mock.patch.object(build_service.attempts, "cancel_build") as cancelled, self.assertRaises(JobCancelled):
            self.build(chosen(workflow(step("one", "make a=1", "*"))))
        cancelled.assert_called_once()

    def test_a_build_without_workflows_says_nothing_of_them(self) -> None:
        self.build()
        self.assertNotIn("workflows", self.dossier.manifest)
        self.assertEqual(self.workflows, {})
        self.runner.assert_not_called()


class ConfigurationTests(unittest.TestCase):
    def test_a_commit_can_not_choose_workflows(self) -> None:
        with self.assertRaisesRegex(ConfigSchemaError, "workflows"):
            validate_configuration_mapping({"workflows": {"chosen": []}}, source="release.yml")

    def test_what_a_workflow_does_changes_the_build(self) -> None:
        digests = {
            technical_config_digest({"workflows": {"chosen": [chosen(definition, **fields)], "attempt": attempt}})
            for definition, fields, attempt in (
                (workflow(step("one", "make a=1")), {}, 1),
                (workflow(step("one", "make a=1")), {}, 2),
                (workflow(step("one", "make a=2")), {}, 1),
                (workflow(step("one", "make a=1")), {"options": {"n": 1.5}}, 1),
                (workflow(step("one", "make a=1")), {"variants": ["X"]}, 1),
            )
        }
        self.assertEqual(len(digests), 5)


@requires_scratch_postgres("workflows in releases")
class RequestTests(JobCase):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(mock.patch.object(release_studio_service, "connect", self.db))
        self.enterContext(mock.patch.object(release_studio.PUBLISHER, "require_new_tag"))

    def ask(self, *choices: dict, role: str = "designer", **fields: object):
        body = {"commit_sha": "a" * 40, "board": "a.kicad_pcb", "schematic": "a.kicad_sch", **fields}
        if choices:
            body["workflows"] = list(choices)
        return release_studio._create_candidate("one", release_studio.CandidateRequest(**body), user(role))

    def queued(self) -> dict:
        return list(self.queue.rows.values())[-1]["payload"]

    def test_the_build_gets_the_workflow_as_it_is_now(self) -> None:
        options = {"n": {"type": "number", "label": "N", "default": 2}, "s": {"type": "switch", "label": "S", "value": "--s", "default": False}}
        saved = self.saved(step("one", "make {option.n}", optional=True), step("two", "make a=1", "a"), options=options)
        path = f"/workflow-definitions/{saved}"
        etag = store.get({"id": "one", "repo_id": "r"}, saved)["settings_etag"]
        answer = self.call("PUT", f"{path}/settings", {"options": {"n": 5, "s": True}}, headers={"If-Match": etag})
        self.assertEqual(answer.status, 200, answer.text)
        plugin = [{"id": "kikit", "version": "1.8.1", "digest": "d"}]
        with mock.patch.object(release.plugins, "used_by", lambda _definition: plugin):
            self.ask({"workflow": saved, "options": {"s": False}, "turned_off": ["one"], "variants": ["X", "X"]})
        (kept,) = self.queued()["workflows"]
        self.assertEqual(kept["plugins"], plugin)
        self.assertEqual(kept["definition"]["steps"][0]["command"], "make {option.n}")
        self.assertEqual((kept["version"], kept["turned_off"], kept["variants"]), (1, ["one"], ["X"]))
        self.assertEqual(kept["options"], {"n": 5, "s": False})

    def test_what_can_not_be_asked(self) -> None:
        saved = self.saved(step("one", "make a=1", "a"))
        fab = self.saved({**step("one", "make a=1"), "keep": [{"files": "a", "replaces": "gerbers"}]}, name="Fab")
        for choices, problem in (
            ([{"workflow": "design"}], "can't be in a release"),
            ([{"workflow": saved}, {"workflow": saved}], "only once"),
            ([{"workflow": "manufacturing"}], "Choose which files of the release Manufacturing Outputs makes"),
            (
                [{"workflow": "manufacturing", "makes": ["gerbers"]}, {"workflow": fab, "makes": ["gerbers"]}],
                "The Gerbers of the release can't be from both Manufacturing Outputs and Fab",
            ),
            ([{"workflow": fab, "makes": ["bom"]}], "Fab doesn't make the BOM"),
            ([{"workflow": fab, "makes": ["pdf"]}], "Input should be"),
            ([{"workflow": saved, "turned_off": ["one"]}], "can't be turned off"),
            ([{"workflow": saved, "options": {"x": 1}}], "no option x"),
            ([{"workflow": "wf-none"}], "not found"),
            ([{"workflow": saved, "argv": ["sh"]}], "Extra"),
        ):
            with self.subTest(problem), self.assertRaisesRegex((Invalid, NotFound, ValidationError), problem):
                self.ask(*choices)
        for role in ("viewer", "qa"):
            answer = self.call("POST", "/release-studio/candidates", {"commit_sha": "a" * 40}, role=role)
            self.assertEqual(answer.status, 403)
        self.assertEqual(self.queue.rows, {})

    def test_each_file_is_taken_from_the_one_chosen_for_it(self) -> None:
        fab = self.saved({**step("one", "make a=1"), "keep": [{"files": "a", "replaces": "bom"}]}, name="Fab")
        self.ask({"workflow": "manufacturing", "makes": ["drill", "gerbers"]}, {"workflow": fab, "makes": ["bom"], "more_files": False})
        kept = [(one["makes"], one["more_files"]) for one in self.queued()["workflows"]]
        # Prism's own never adds more files: the release has them already.
        self.assertEqual(kept, [(["gerbers", "drill"], False), (["bom"], False)])

    def test_a_request_without_workflows_is_as_before(self) -> None:
        self.ask()
        self.assertNotIn("workflows", self.queued())

    def test_trying_again_makes_another_build(self) -> None:
        config = {"workflows": {"chosen": [chosen(workflow(step("one", "make a=1")))]}}
        where = {"project_id": "one", "commit_sha": "a" * 40, "variant": ""}

        def build(status: str) -> str:
            numbered = release_studio_service.next_attempt(**where, config=config)
            candidate = release_studio_service.create_candidate(
                **where,
                repository_id="r",
                config_key="release",
                technical_config_digest=technical_config_digest(numbered),
                input_closure_digest="i",
                toolchain_digest="t",
                generator_build="g",
                hermetic=True,
            )
            with self.db() as conn:
                conn.execute(
                    "INSERT INTO ws_release_builds (id, candidate_id, fence, attempt, status) VALUES (%s, %s, 1, 1, %s)",
                    (f"b-{status}-{candidate['id']}-{len(made)}", candidate["id"], status),
                )
                conn.commit()
            made.append(numbered["workflows"]["attempt"])
            return candidate["id"]

        made: list[int] = []
        first, second, third = build("failed"), build("succeeded"), build("succeeded")
        self.assertEqual(made, [1, 1, 2])
        self.assertEqual(first, second)
        self.assertNotEqual(second, third)


if __name__ == "__main__":
    unittest.main()
