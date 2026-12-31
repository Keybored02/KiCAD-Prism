"""Workflows written in Prism: the checks on save, Prism's own three, who may do what, versions, sharing and files."""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.api import workflow_definitions as api  # noqa: E402
from app.core.errors import Conflict, Invalid, NotFound, StaleVersion  # noqa: E402
from app.core.security import AuthenticatedUser  # noqa: E402
from app.services.plugins import store as plugins  # noqa: E402
from app.services.workflows import builtin, store  # noqa: E402
from app.services.workflows.definition import (  # noqa: E402
    TextOption,
    WorkflowDefinition,
    check,
    check_values,
    placeholders,
    usable_values,
)
from app.services.workspace_schema_migrations import WORKSPACE_LEDGER  # noqa: E402
from support.postgres import requires_scratch_postgres, scratch_schema  # noqa: E402
from supply_api_helpers import request  # noqa: E402

JOBSET = Path(__file__).resolve().parents[2] / "fixtures" / "release-studio" / "Outputs.kicad_jobset"

PANEL = {
    "schema": "prism.workflow/1",
    "name": "Panel for the fab",
    "save_to": "manufacturing",
    "options": {
        "copies": {"type": "number", "label": "Copies", "minimum": 1, "maximum": 10, "default": 2},
        "cuts": {
            "type": "choice",
            "label": "Cuts",
            "default": "vcuts",
            "choices": [{"label": "V-cut", "value": "vcuts"}, {"label": "Mouse bites", "value": "mousebites"}],
        },
        "tracks": {"type": "switch", "label": "No tracks", "value": "--no-tracks"},
    },
    "steps": [
        {
            "id": "panel",
            "name": "Panel",
            "command": "kikit panelize --cuts {option.cuts} {option.tracks} {board} {out}/panel.kicad_pcb",
            "keep": [{"files": "panel.kicad_pcb", "to": "panel/", "domain": "bare_board"}],
        },
        {
            "id": "gerbers",
            "name": "Panel Gerbers",
            "command": "kicad-cli pcb export gerbers --output {out}/ {steps.panel}/panel.kicad_pcb",
            "keep": [{"files": "*", "to": "panel/gerbers/"}, {"files": "*.gbrjob", "to": "acme-{revision}.gbrjob"}],
        },
    ],
}


def workflow(**fields: object) -> WorkflowDefinition:
    return WorkflowDefinition.model_validate({**PANEL, **fields})


def command(text: str, **fields: object) -> WorkflowDefinition:
    return workflow(steps=[{"id": "one", "name": "One", "command": text, **fields}])


class DefinitionTests(unittest.TestCase):
    def refused(self, definition: WorkflowDefinition, text: str, **extra: str) -> None:
        with self.assertRaises(Invalid) as caught:
            check(definition)
        self.assertIn(text, str(caught.exception))
        self.assertEqual({**caught.exception.extra, **extra}, caught.exception.extra)

    def test_a_chain_is_accepted_and_survives_the_round_trip(self) -> None:
        saved = check(workflow(name="  Panel for the fab ")).model_dump(mode="json")
        self.assertEqual((saved["schema"], saved["name"]), ("prism.workflow/1", "Panel for the fab"))
        self.assertEqual(saved["options"]["copies"]["default"], 2)
        self.assertEqual(check(WorkflowDefinition.model_validate(saved)).model_dump(mode="json"), saved)

    def test_placeholders_leave_kicad_shell_and_json_text_alone(self) -> None:
        text = """run ${REVISION} {board} {{print}} '{"a": {"b": 1}}' {a,b} '{print $1}' {steps.x-1}/f"""
        self.assertEqual(placeholders(text), ["board", "steps.x-1"])

    def test_commands_that_can_not_run_are_refused_and_point_at_their_step(self) -> None:
        for text, reason in {
            "kikit {bord}": "{bord} is unknown. To write it as it is, use {{bord}}",
            "cp {steps.two}/a {out}": "{steps.two} isn't an earlier step",
            "cp {steps.one}/a {out}": "{steps.one} isn't an earlier step",
            "run {option.gone}": "{option.gone} is unknown",
            "run 'open": "never closed",
            "   ": "the command is empty",
            "''": "",
        }.items():
            with self.subTest(command=text):
                if reason:
                    self.refused(command(text), reason, step="one", field="command")
                else:
                    check(command(text))

    def test_files_that_replace_prisms_are_not_attached_on_their_own(self) -> None:
        keep = {"files": "*.gbr", "replaces": "gerbers", "attach": True}
        self.refused(command("run", keep=[keep]), "can't be attached on its own", step="one", field="keep")
        check(command("run", keep=[{**keep, "replaces": ""}]))

    def test_files_are_kept_only_inside_the_output_folder(self) -> None:
        for to in (
            "../up/",
            "/etc/x",
            "a//b",
            ".github/workflows/",
            "a/.gitlab-ci.yml",
            "a\\b",
            "C:x",
            "a/../b",
            "a/ /b",
            "x\n",
        ):
            with self.subTest(to=to):
                self.refused(command("run", keep=[{"files": "*", "to": to}]), "", step="one", field="keep")
        for files in ("../*", "/etc/*", "a/../../b"):
            with self.subTest(files=files):
                self.refused(command("run", keep=[{"files": files}]), "isn't inside", field="keep")
        self.refused(command("run", keep=[{"files": "*", "to": "{board}/"}]), "{board} can't be used here")
        check(command("run", keep=[{"files": "**/*.gbr", "to": "{variant}/{name}-{option.cuts}.zip"}]))

    def test_repeated_ids_and_unusable_options_are_refused(self) -> None:
        step = PANEL["steps"][0]
        self.refused(workflow(steps=[step, step]), "Two steps have the id panel")
        for option, reason in (
            ({"type": "number", "label": "N", "minimum": 3, "maximum": 1, "default": 2}, "the minimum is above"),
            ({"type": "number", "label": "N", "maximum": 1, "default": 2}, "at most 1"),
            (
                {"type": "choice", "label": "C", "choices": [{"label": "A", "value": "a"}], "default": "b"},
                "one of the choices",
            ),
            (
                {
                    "type": "choice",
                    "label": "C",
                    "choices": [{"label": "A", "value": "a"}, {"label": "B", "value": "a"}],
                    "default": "a",
                },
                "same value",
            ),
        ):
            with self.subTest(reason=reason):
                self.refused(workflow(options={**PANEL["options"], "x": option}), reason, option="x")

    def test_text_the_database_can_not_hold_is_refused(self) -> None:
        self.refused(workflow(description="a\x00"), "can't be used")
        self.refused(command("run a\x00"), "can't be used")
        texts = command("run").model_copy(update={"options": {"t": TextOption(type="text", label="T")}})
        with self.assertRaises(Invalid):
            check_values(texts, {"t": "a\x00"})

    def test_a_shape_prism_does_not_know_is_refused(self) -> None:
        for fields in ({"schema": "prism.workflow/2"}, {"steps": []}, {"later": 1}, {"save_to": "."}, {"name": "  "}):
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                workflow(**fields)
        for fields in ({"id": "../x"}, {"timeout_seconds": 0}, {"timeout_seconds": 3601}, {"shell": True}):
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                command("run", **fields)

    def test_a_projects_values_have_to_fit_and_go_when_they_stop_fitting(self) -> None:
        definition = workflow()
        values = {"copies": 3, "cuts": "mousebites", "tracks": True}
        self.assertEqual(check_values(definition, values), values)
        for bad in (
            {"copies": 11},
            {"copies": True},
            {"copies": float("nan")},
            {"cuts": "laser"},
            {"tracks": "yes"},
            {"gone": 1},
        ):
            with self.subTest(value=bad):
                with self.assertRaises(Invalid):
                    check_values(definition, bad)
                self.assertEqual(usable_values(definition, {**bad, "cuts": "vcuts"}), {"cuts": "vcuts"})


class BuiltinTests(unittest.TestCase):
    def jobset(self, content: str) -> builtin.Jobset | None:
        folder = self.enterContext(tempfile.TemporaryDirectory())
        path = Path(folder, "Outputs.kicad_jobset")
        path.write_text(content, encoding="utf-8")
        return builtin.read_jobset(path)

    def test_with_a_jobset_they_run_the_destination_of_today(self) -> None:
        jobset = builtin.read_jobset(JOBSET)
        self.assertEqual(
            [found.name for found in jobset.destinations], ["Design-Outputs", "Manufacturing-Outputs", "Renders"]
        )
        for kind, folder in (
            ("design", "Design-Outputs"),
            ("manufacturing", "Manufacturing-Outputs"),
            ("render", "assets/renders"),
        ):
            with self.subTest(kind=kind):
                [step] = check(builtin.default(kind, jobset)).steps
                self.assertIn(f"--output {builtin.WORKFLOW_OUTPUT_IDS[kind]} ", step.command)
                self.assertEqual(
                    (step.in_project, step.timeout_seconds, step.keep[-1].files), (True, 3600, f"{folder}/**")
                )
                self.assertEqual(len(step.keep), 5 if kind == "manufacturing" else 1)

    def test_without_the_jobset_or_the_destination_they_have_separate_steps(self) -> None:
        empty = self.jobset('{"outputs": []}')
        for kind, count in (("design", 5), ("manufacturing", 8), ("render", 2)):
            for jobset in (None, empty):
                with self.subTest(kind=kind, jobset=jobset):
                    self.assertEqual(len(check(builtin.default(kind, jobset)).steps), count)

    def test_a_jobset_that_can_not_be_read_counts_as_missing(self) -> None:
        self.assertIsNone(builtin.read_jobset(None))
        self.assertIsNone(builtin.read_jobset("nowhere.kicad_jobset"))
        for content in ("{", "[]", '{"outputs": 3}', '{"outputs": ["x"]}', "[" * 100_000):
            with self.subTest(content=content[:20]):
                self.assertIsNone(self.jobset(content))

    def test_destinations_say_which_files_they_write(self) -> None:
        def files(path: object, kind: str = "folder") -> str:
            output = {"id": "a", "type": kind, "settings": {"output_path": path}}
            return self.jobset(json.dumps({"outputs": [output, {"id": "{board} --x"}]})).destinations[0].files

        self.assertEqual(files(".\\Out\\${PROJECTNAME}\\"), "Out/*/**")
        self.assertEqual(files("Out/fab.zip", "archive"), "Out/fab.zip")
        for path in ("", ".", "../up", None, "{board}"):
            with self.subTest(path=path):
                self.assertEqual(files(path), "**")

    def test_a_destination_says_where_the_files_of_a_release_are(self) -> None:
        def sources(*jobs: tuple[str, dict], **output: object) -> list[tuple[str, str, str]]:
            listed = [{"id": str(number), "type": kind, "settings": chosen} for number, (kind, chosen) in enumerate(jobs)]
            chosen = {"id": "a", "type": "folder", "settings": {"output_path": "Out"}, **output}
            [found] = self.jobset(json.dumps({"jobs": listed, "outputs": [chosen]})).destinations
            return [(one.replaces, one.files, one.to) for one in found.sources]

        gerbers = ("pcb_export_gerbers", {"output_filename": "./Fab/"})
        drill = ("pcb_export_drill", {"format": "excellon", "output_dir": ".\\Fab"})
        self.assertEqual(
            sources(gerbers, drill), [("drill", "Out/Fab/*.drl", "Fab/"), ("gerbers", "Out/Fab/*", "Fab/")]
        )
        self.assertEqual(sources(("pcb_export_gerbers", {"output_filename": ""})), [("gerbers", "Out/*", "")])
        self.assertEqual(
            sources(gerbers, settings={"output_path": "${REV}"}), [("gerbers", "*/Fab/*", "")]
        )
        bom = ("sch_export_bom", {"output_filename": "${PROJECTNAME}/b.csv"})
        self.assertEqual(sources(bom), [("bom", "Out/*/b.csv", "")])
        for jobs, output in (
            ([gerbers, gerbers], {}),
            ([gerbers, drill], {"only": ["7"]}),
            ([gerbers], {"type": "archive", "settings": {"output_path": "fab.zip"}}),
            ([("pcb_export_gerbers", {"output_filename": "../up/"})], {}),
            ([("pcb_export_gerbers", {"output_filename": ".hidden/"})], {}),
            ([("pcb_export_drill", {"format": "gerber", "output_dir": "Fab"})], {}),
            ([("pcb_export_pos", {"format": "ascii", "output_filename": ""})], {}),
            ([("pcb_export_pos", {"format": "csv", "output_filename": "all.csv"})], {}),
            ([("sch_export_bom", {"output_filename": "bom.txt"})], {}),
        ):
            with self.subTest(jobs=jobs, output=output):
                self.assertEqual(sources(*jobs, **output), [])


def user(role: str, auth_type: str = "session") -> AuthenticatedUser:
    return AuthenticatedUser(email=f"{role}@example.org", name=role, role=role, auth_type=auth_type, scopes=["*"])


READ = (("GET", ""), ("GET", "/w/versions"), ("GET", "/w/versions/1"), ("GET", "/w/export"), ("GET", "/w/files/f"))
WRITE = (("POST", ""), ("POST", "/import"), ("POST", "/files"), ("POST", "/try"), ("PUT", "/w"), ("DELETE", "/w"), ("POST", "/w/reset"))
ALWAYS_DESIGNERS, ADMIN = ("PUT", "/w/settings"), ("PUT", "/w/sharing")
BODIES = {"": PANEL, "/try": {"definition": PANEL}, "/w": PANEL, "/w/sharing": {"shared": True}, "/w/settings": {}}


def packed(files: dict[str, bytes]) -> bytes:
    made = io.BytesIO()
    with zipfile.ZipFile(made, "w") as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return made.getvalue()


@requires_scratch_postgres("workflows")
class ApiTests(unittest.TestCase):
    """The real application, policy and database. Only the project lookup is replaced."""

    def setUp(self) -> None:
        import app.main as main
        from app.api import _helpers

        self.app = main.app
        scratch = scratch_schema(self, "workflows", ledgers=(WORKSPACE_LEDGER,))
        for module in (store, plugins):
            self.enterContext(mock.patch.object(module, "connect", scratch.connection))
        self.db = scratch.connection
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True)))
        with self.db() as conn:
            conn.execute(
                "INSERT INTO ws_repositories (id, name, url, clone_path, cloned_at) VALUES ('r', 'r', 'r', 'r', now())"
            )
            for name in ("one", "two"):
                conn.execute(
                    "INSERT INTO ws_projects (id, repo_id, name, relative_path, registered_at, last_modified)"
                    " VALUES (%s, 'r', %s, %s, now(), now())",
                    (name, name, name),
                )

        def row(project_id: str, _role: str) -> dict | None:
            return {"id": project_id, "path": str(self.folder)} if project_id in ("one", "two") else None

        self.enterContext(mock.patch.object(_helpers, "_project_row", row))
        self.enterContext(
            mock.patch.object(
                store.project_service, "resolved_paths_for", lambda _project: mock.Mock(jobset_path=JOBSET)
            )
        )

    def call(
        self,
        method: str,
        path: str = "",
        body=None,
        *,
        project: str = "one",
        role: str = "designer",
        etag: str = "",
        **options,
    ):
        caller = options.pop("caller", None) or user(role)
        root = f"/api/projects/{project}/workflow-definitions"
        return request(
            self.app,
            method,
            root + path,
            user=caller,
            body=body,
            headers={"If-Match": etag} if etag else None,
            **options,
        )

    def attempt(self, method: str, path: str, **options) -> int:
        if path == "/files":
            return self.upload(b"x", **options).status
        if path == "/import":
            return self.bring(json.dumps(PANEL).encode(), **options).status
        return self.call(method, path, BODIES.get(path) if method != "GET" else None, **options).status

    def create(self, **fields: object) -> dict:
        response = self.call("POST", "", {**PANEL, **fields})
        self.assertEqual(response.status, 201, response.text)
        return response.json

    def bring(self, content: bytes, name: str = "panel.json", **options):
        return self.upload(content, name, path="/import", **options)

    def upload(self, content: bytes, name: str = "preset.json", path: str = "/files", **options):
        raw = (
            b'--b\r\nContent-Disposition: form-data; name="file"; filename="'
            + name.encode()
            + b'"\r\n\r\n'
            + content
            + b"\r\n--b--\r\n"
        )
        return self.call("POST", path, raw=raw, content_type="multipart/form-data; boundary=b", **options)

    def listed(self, project: str = "one", role: str = "designer") -> dict[str, dict]:
        return {row["id"]: row for row in self.call("GET", project=project, role=role).json["workflows"]}

    # -- who

    def test_every_route_is_in_the_role_tables(self) -> None:
        routes = {
            (next(iter(route.methods - {"HEAD"})), route.path.removeprefix(api._ROOT)) for route in api.router.routes if route.path.startswith(api._ROOT)
        }
        named = {"/w": "/{workflow_id}", "/versions/1": "/versions/{version}", "/files/f": "/files/{sha256}"}
        tested = set()
        for method, path in (*READ, *WRITE, ALWAYS_DESIGNERS, ADMIN):
            for short, full in named.items():
                path = path.replace(short, full) if path.startswith(short) or short != "/w" else path
            tested.add((method, path))
        self.assertEqual(routes, tested)

    def test_roles(self) -> None:
        def statuses(routes, role: str, **options) -> set[int]:
            return {self.attempt(method, path, role=role, **options) for method, path in routes}

        self.assertNotIn(403, statuses(READ, "viewer"))
        for role in ("viewer", "qa"):
            self.assertEqual(statuses((*WRITE, ALWAYS_DESIGNERS, ADMIN), role), {403})
        self.assertNotIn(403, statuses((*WRITE, ALWAYS_DESIGNERS), "designer"))
        self.assertEqual(statuses([ADMIN], "designer"), {403})
        self.assertNotIn(403, statuses([ADMIN], "admin"))
        # An agent reads them and doesn't write them, whatever its owner may do.
        agent = user("admin", "mcp")
        self.assertEqual(statuses((*WRITE, ADMIN), "", caller=agent), {403})
        self.assertNotIn(403, statuses(READ, "", caller=agent))
        self.assertEqual(statuses((*READ, *WRITE, ALWAYS_DESIGNERS), "admin", project="hidden"), {404})

    def test_admins_can_keep_the_writing_for_themselves(self) -> None:
        def editors(method: str, body=None, role: str = "admin"):
            return request(self.app, method, "/api/settings/workflows", user=user(role), body=body)

        self.assertEqual(editors("GET").json, {"only_admins": False})
        self.assertEqual(
            (editors("GET", role="designer").status, editors("PUT", {"only_admins": True}, "designer").status),
            (403, 403),
        )
        mine = self.create()
        self.assertEqual(editors("PUT", {"only_admins": True}).json, {"only_admins": True})
        self.assertEqual({self.attempt(method, path) for method, path in WRITE}, {403})
        listing = self.call("GET").json
        self.assertEqual((listing["can_create"], listing["workflows"][-1]["can_edit"]), (False, False))
        # The options of a run are still a designer's choice.
        self.assertEqual(self.call("PUT", f"/{mine['id']}/settings", {}, etag=mine["settings_etag"]).status, 200)
        self.assertEqual(self.call("PUT", f"/{mine['id']}", PANEL, etag=mine["etag"], role="admin").status, 200)

    # -- Prism's own

    def test_a_project_starts_with_prisms_three_and_can_change_and_reset_them(self) -> None:
        listing = self.call("GET", role="viewer").json
        self.assertEqual(
            [(row["id"], row["origin"], row["customized"], row["version"]) for row in listing["workflows"]],
            [("design", "prism", False, 0), ("manufacturing", "prism", False, 0), ("render", "prism", False, 0)],
        )
        self.assertEqual(len(listing["jobset"]["destinations"]), 3)
        self.assertEqual(len(listing["separate_steps"]["design"]["steps"]), 5)

        first = listing["workflows"][0]
        steps = [*first["definition"]["steps"], {"id": "after", "name": "After", "command": "ls {steps.jobset}"}]
        changed = self.call("PUT", "/design", {**first["definition"], "steps": steps}, etag=first["etag"])
        self.assertEqual((changed.status, changed.json["version"], changed.json["customized"]), (200, 1, True))
        self.assertEqual(self.listed("two")["design"]["version"], 0)
        self.assertEqual(self.call("DELETE", "/design", etag=changed.headers["etag"]).status, 409)
        self.assertEqual(
            self.call("PUT", "/design/sharing", {"shared": True}, etag=changed.headers["etag"], role="admin").status,
            409,
        )

        reset = self.call("POST", "/design/reset", etag=changed.headers["etag"]).json
        self.assertEqual((reset["version"], reset["customized"], reset["definition"]), (2, False, first["definition"]))
        history = self.call("GET", "/design/versions").json
        self.assertEqual(
            [(row["version"], row["default"], row["created_by"]) for row in history],
            [(2, True, "designer@example.org"), (1, False, "designer@example.org")],
        )
        self.assertEqual(self.call("GET", "/design/versions/1").json["steps"][1]["id"], "after")
        for number in (0, 2):
            self.assertEqual(self.call("GET", f"/design/versions/{number}").json, first["definition"])
        self.assertEqual(self.call("GET", "/design/versions/9").status, 404)

    # -- versions

    def test_a_save_makes_a_version_and_needs_the_one_that_was_read(self) -> None:
        mine = self.create()
        path = f"/{mine['id']}"
        self.assertEqual((mine["origin"], mine["version"], mine["can_edit"]), ("project", 1, True))
        # The database must not sort the options: a form shows them in the order they were written.
        self.assertEqual(list(mine["definition"]["options"]), list(PANEL["options"]))
        self.assertEqual(self.call("PUT", path, PANEL).status, 428)
        saved = self.call("PUT", path, {**PANEL, "name": "Panel v2"}, etag=mine["etag"])
        self.assertEqual((saved.status, saved.json["version"]), (200, 2))
        stale = self.call("PUT", path, PANEL, etag=mine["etag"])
        self.assertEqual((stale.status, stale.headers["etag"]), (412, saved.headers["etag"]))
        self.assertEqual(self.call("DELETE", path, etag=mine["etag"]).status, 412)
        self.assertEqual(self.call("GET", f"{path}/versions/1").json["name"], "Panel for the fab")
        self.assertEqual(self.call("POST", f"{path}/reset", etag=saved.headers["etag"]).status, 409)

        self.assertEqual(self.call("DELETE", path, etag=saved.headers["etag"]).status, 204)
        self.assertNotIn(mine["id"], self.listed())
        self.assertEqual(self.call("GET", f"{path}/versions").status, 404)
        with self.db() as conn:
            self.assertEqual(conn.execute("SELECT count(*) AS n FROM ws_workflow_versions").fetchone()["n"], 2)
        self.create(name="Panel v2")  # The name is free again.

    def test_of_two_saves_at_once_the_second_is_told_to_reload(self) -> None:
        mine = self.create()

        def save(_number: int) -> int:
            try:
                store.update("one", mine["id"], workflow(), expected=1, by="a", admin=False)
                return 200
            except StaleVersion as error:
                return error.status_code

        with ThreadPoolExecutor(4) as pool:
            self.assertEqual(sorted(pool.map(save, range(4))), [200, 412, 412, 412])

    def test_a_refused_workflow_says_where_the_problem_is(self) -> None:
        response = self.call("POST", "", {**PANEL, "steps": [{"id": "one", "name": "One", "command": "run {bord}"}]})
        self.assertEqual((response.status, response.json["step"], response.json["field"]), (422, "one", "command"))

    def test_names_are_unique_in_a_project(self) -> None:
        mine = self.create()
        for name in ("panel FOR the fab", "Design Outputs"):
            with self.subTest(name=name):
                response = self.call("POST", "", {**PANEL, "name": name})
                self.assertEqual((response.status, response.json["code"]), (409, "name_taken"))
        other = self.create(name="Other")
        self.assertEqual(self.call("PUT", f"/{other['id']}", PANEL, etag=other["etag"]).status, 409)
        self.assertEqual(self.call("PUT", f"/{mine['id']}", PANEL, etag=mine["etag"]).status, 200)
        self.assertEqual(self.call("POST", "", PANEL, project="two").status, 201)

    def test_two_requests_at_once_give_a_conflict_and_not_an_error(self) -> None:
        self.create()
        with mock.patch.object(store, "_check_name"), self.assertRaises(Conflict):
            store.create("one", workflow(), by="a")

    # -- sharing

    def test_a_shared_workflow_is_used_everywhere_and_changed_by_admins(self) -> None:
        mine = self.create()
        path = f"/{mine['id']}"
        self.assertEqual(self.call("GET", f"{path}/versions", project="two").status, 404)
        shared = self.call("PUT", f"{path}/sharing", {"shared": True}, etag=mine["etag"], role="admin")
        self.assertEqual((shared.status, shared.json["origin"], shared.json["shared"]), (200, "project", True))
        there = self.listed("two")[mine["id"]]
        self.assertEqual((there["origin"], there["can_edit"], there["projects_using"]), ("shared", False, 0))

        for project in ("one", "two"):
            self.assertEqual(self.call("PUT", path, PANEL, project=project, etag=mine["etag"]).status, 403)
            self.assertEqual(self.call("DELETE", path, project=project, etag=mine["etag"]).status, 403)
        self.assertEqual(self.call("POST", "", PANEL, project="two").status, 409)

        chosen = {"options": {"copies": 4}, "after_run": "download", "save_to": "", "include_in_releases": True}
        saved = self.call("PUT", f"{path}/settings", chosen, project="two", etag=there["settings_etag"])
        self.assertEqual((saved.status, saved.json["settings"]), (200, {**chosen, "hidden": False}))
        self.assertEqual(self.listed("one")[mine["id"]]["settings"]["options"], {})
        self.assertEqual(self.listed("one")[mine["id"]]["projects_using"], 1)

        # The correction reaches the project, and a value that no longer fits goes.
        options = {**PANEL["options"], "copies": {"type": "number", "label": "Copies", "maximum": 3, "default": 1}}
        fixed = self.call("PUT", path, {**PANEL, "options": options}, project="two", etag=mine["etag"], role="admin")
        self.assertEqual((fixed.status, fixed.json["version"], fixed.json["settings"]["options"]), (200, 2, {}))

    def test_a_shared_workflow_outlives_its_project_and_the_others_do_not(self) -> None:
        from app.services.workspace_service import WorkspaceService

        shared, private = self.create(), self.create(name="Private")
        self.call("PUT", f"/{shared['id']}/sharing", {"shared": True}, etag=shared["etag"], role="admin")
        with self.db() as conn:
            WorkspaceService._purge_project_associated_rows(mock.Mock(), conn, "one")
            conn.execute("DELETE FROM ws_projects WHERE id = 'one'")
            self.assertEqual([row["id"] for row in conn.execute("SELECT id FROM ws_workflows")], [shared["id"]])
        self.assertNotIn(private["id"], self.listed("two"))
        there = self.listed("two", "admin")[shared["id"]]
        self.assertTrue(there["can_edit"])
        self.assertEqual(
            self.call("PUT", f"/{shared['id']}", PANEL, project="two", etag=there["etag"], role="admin").status, 200
        )
        etag = self.listed("two")[shared["id"]]["etag"]
        self.assertEqual(
            self.call(
                "PUT", f"/{shared['id']}/sharing", {"shared": False}, project="two", etag=etag, role="admin"
            ).status,
            409,
        )

    # -- settings

    def test_settings_are_guarded_on_their_own(self) -> None:
        path, etag = "/design/settings", self.listed()["design"]["settings_etag"]
        self.assertEqual(self.call("PUT", path, {}).status, 428)
        first = self.call("PUT", path, {"hidden": True}, etag=etag)
        self.assertEqual((first.status, first.json["settings"]["hidden"], first.json["version"]), (200, True, 0))
        stale = self.call("PUT", path, {}, etag=etag)
        self.assertEqual((stale.status, stale.headers["etag"]), (412, first.json["settings_etag"]))
        self.assertEqual(self.call("PUT", path, {"options": {"x": 1}}, etag=first.json["settings_etag"]).status, 422)
        self.assertEqual(self.call("PUT", "/render/settings", {}, etag='"workflow-settings:render:5"').status, 412)
        self.assertFalse(self.listed("two")["design"]["settings"]["hidden"])

    # -- files, export and import

    def test_a_workflow_without_files_is_exported_as_json_that_people_can_read(self) -> None:
        mine = self.create()
        settings = {"save_to": "design"}
        self.assertEqual(self.call("PUT", f"/{mine['id']}/settings", settings, etag=mine["settings_etag"]).status, 200)
        exported = self.call("GET", f"/{mine['id']}/export", role="viewer")
        self.assertIn('"Panel for the fab.json"', exported.headers["content-disposition"])
        # With the folder that the project chose.
        self.assertEqual(exported.json, {**mine["definition"], "save_to": "design"})
        self.assertIn('\n  "name": "Panel for the fab",\n', exported.text)
        again = self.bring(exported.text.encode())
        self.assertEqual((again.status, again.json["definition"]["name"]), (201, "Panel for the fab copy"), again.text)
        self.assertEqual(self.bring(exported.text.encode()).json["definition"]["name"], "Panel for the fab copy 2")

    def test_what_isnt_an_exported_workflow_is_refused(self) -> None:
        newer = json.dumps({**PANEL, "later": 1}).encode()
        for content in (b"", b"[]", b"{", b"PK\x03\x04 broken", packed({"readme.txt": b"x"}), packed({"workflow.json": b"{}"}), newer):
            with self.subTest(content=content[:20]):
                self.assertEqual(self.bring(content, "it.zip").status, 422)

    def test_a_workflow_without_one_of_its_files_is_imported_only_when_asked(self) -> None:
        text = json.dumps({**PANEL, "files": [{"name": "a.json"}, {"name": "b.py", "sha256": "0" * 64}]}).encode()
        whole = packed({"mine/workflow.json": text, "mine/files/a.json": b"{}", "mine/files/b.py": b"1", "mine/files/c": b"-"})
        refused = self.bring(packed({"workflow.json": text, "files/a.json": b"{}"}), "it.zip")
        self.assertEqual((refused.status, refused.json["code"], refused.json["missing"]), (409, "files_missing", ["b.py"]))
        self.assertEqual(self.bring(text).json["missing"], ["a.json", "b.py"])
        taken = self.bring(text, query="without_files=true")
        self.assertEqual((taken.status, taken.json["missing_files"]), (201, ["a.json", "b.py"]), taken.text)
        # It can be changed as it is, and exported. A run needs the files.
        changed = self.call("PUT", f"/{taken.json['id']}", {**taken.json["definition"], "description": "x"}, etag=taken.json["etag"])
        self.assertEqual((changed.status, changed.json["missing_files"]), (200, ["a.json", "b.py"]), changed.text)
        with zipfile.ZipFile(io.BytesIO(self.call("GET", f"/{taken.json['id']}/export").body)) as exported:
            self.assertEqual(exported.namelist(), ["workflow.json"])
        with self.assertRaisesRegex(Invalid, "has no a.json, b.py"):
            store.check_files(WorkflowDefinition.model_validate(changed.json["definition"]))
        self.assertEqual(self.call("GET", f"/{taken.json['id']}/files/{'0' * 64}").status, 404)
        # A folder packed again by hand has everything.
        complete = self.bring(whole, "it.zip")
        self.assertEqual((complete.status, complete.json["missing_files"]), (201, []), complete.text)
        self.assertEqual([file["name"] for file in complete.json["definition"]["files"]], ["a.json", "b.py"])

    def test_a_file_travels_with_the_export(self) -> None:
        uploaded = self.upload(b'{"layout": 1}')
        self.assertEqual((uploaded.status, uploaded.json["size"]), (201, 13), uploaded.text)
        file = {key: uploaded.json[key] for key in ("name", "sha256")}
        mine = self.create(files=[file])
        exported = self.call("GET", f"/{mine['id']}/export", role="viewer")
        self.assertIn('"Panel for the fab.zip"', exported.headers["content-disposition"])
        with zipfile.ZipFile(io.BytesIO(exported.body)) as archive:
            self.assertEqual(archive.read("files/preset.json"), b'{"layout": 1}')
        got = self.call("GET", f"/{mine['id']}/files/{file['sha256']}")
        self.assertEqual((got.text, got.headers["content-type"]), ('{"layout": 1}', "application/octet-stream"))
        self.assertEqual(self.call("GET", f"/{mine['id']}/files/{'0' * 64}").status, 404)

        with self.db() as conn:  # Another Prism.
            conn.execute("DELETE FROM ws_workflows")
            conn.execute("DELETE FROM ws_workflow_files")
        imported = self.bring(exported.body, "it.zip", project="two")
        self.assertEqual((imported.status, imported.json["definition"]), (201, mine["definition"]), imported.text)
        self.assertEqual(imported.json["missing_files"], [])

    def test_limits_and_names_of_files(self) -> None:
        with mock.patch.object(store, "MAX_FILE_BYTES", 4), mock.patch.object(store, "MAX_FILES_BYTES", 6):
            self.assertEqual(self.upload(b"12345").status, 422)
            files = [
                {"name": name, "sha256": self.upload(content).json["sha256"]}
                for name, content in (("a", b"1234"), ("b", b"5678"))
            ]
            self.assertEqual(self.call("POST", "", {**PANEL, "files": files}).status, 422)
            self.assertEqual(self.call("POST", "", {**PANEL, "files": files[:1]}).status, 201)
        for name in ("../a", ".hidden", "a/b", ""):
            with self.subTest(name=name), self.assertRaises(Invalid):
                store.add_file(name, b"x")

    def test_an_upload_nobody_saved_is_dropped_after_a_day(self) -> None:
        kept, lost = self.upload(b"kept").json, self.upload(b"lost").json
        self.create(files=[{"name": "a", "sha256": kept["sha256"]}])
        with self.db() as conn:
            conn.execute("UPDATE ws_workflow_files SET uploaded_at = now() - interval '2 days'")
        new = self.upload(b"new").json
        with self.db() as conn:
            left = {row["sha256"] for row in conn.execute("SELECT sha256 FROM ws_workflow_files")}
        self.assertEqual(left, {kept["sha256"], new["sha256"]})
        self.assertNotIn(lost["sha256"], left)

    def test_a_project_has_a_limit(self) -> None:
        with mock.patch.object(store, "MAX_PER_PROJECT", 1):
            self.create()
            self.assertEqual(self.call("POST", "", {**PANEL, "name": "Second"}).status, 409)
        with self.assertRaises(NotFound):
            store.get({"id": "one", "path": str(self.folder)}, "nothing")


if __name__ == "__main__":
    unittest.main()
