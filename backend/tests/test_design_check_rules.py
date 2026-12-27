"""The ERC and DRC rules read from a project's files, and the switch that turns the checks off."""

from __future__ import annotations

import asyncio
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from fastapi import HTTPException

from app.api import project_design_checks as api
from app.api._helpers import _row_to_project
from app.api.projects_models import ProjectOverview
from app.core.errors import BadRequest, Invalid
from app.core.security import AuthenticatedUser, require_admin
from app.services import project_service, project_settings_service
from app.services.design_checks import rules, service

PROJECT = {
    "board": {
        "design_settings": {
            "rule_severities": {"clearance": "error", "silk_overlap": "ignore", "legacy": True},
            "rules": {"min_clearance": 0.1, "allow_microvias": False, "note": "text"},
        }
    },
    "erc": {
        "rule_severities": {"pin_not_connected": "warning"},
        "pin_map": [[0, 0, 1], [0, 2, 0], [1, 0, 0]],
    },
    "net_settings": {"classes": [{"name": "Default", "clearance": 0.2, "track_width": 0.25, "wire_width": 6}, "odd"]},
}


def _git(repo: Path, *args: str) -> str:
    identity = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"]
    return subprocess.run(["git", "-C", str(repo), *identity, *args], check=True, capture_output=True, text=True).stdout.strip()


class ProjectRulesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory()))
        _git(self.repo, "init", "-q")
        row = {"id": "p1", "relative_path": "hw", "project_file_rel": "board.kicad_pro"}
        self.enterContext(mock.patch.object(rules.workspace, "get_project_by_id", return_value=row))
        self.enterContext(
            mock.patch.object(rules.project_revision, "locate", return_value=SimpleNamespace(repo_root=self.repo))
        )

    def _commit(self, files: dict[str, str]) -> str:
        for name, text in files.items():
            path = self.repo / "hw" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        _git(self.repo, "add", "-A")
        _git(self.repo, "commit", "-q", "-m", "x")
        return _git(self.repo, "rev-parse", "HEAD")

    def _read(self, commit: str) -> dict:
        found = rules.read(SimpleNamespace(id="p1"), commit)
        api.ChecksRulesOut(**found)
        return found

    def test_reads_every_kind_of_rule_at_the_commit(self):
        commit = self._commit(
            {
                "board.kicad_pro": json.dumps(PROJECT), "board.kicad_dru": "(version 1)",
                "board.kicad_pcb": "(kicad_pcb)", "board.kicad_sch": "(kicad_sch)",
            }
        )
        self._commit({"board.kicad_pro": "{}", "board.kicad_dru": "(version 2)"})
        found = self._read(commit)
        self.assertEqual(found["erc"]["severities"], {"pin_not_connected": "warning"})
        self.assertEqual(
            found["erc"]["pinConflicts"],
            [{"pins": ["Output", "Output"], "severity": "error"}, {"pins": ["Input", "Bidirectional"], "severity": "warning"}],
        )
        drc = found["drc"]
        self.assertEqual(drc["file"], "hw/board.kicad_pro")
        self.assertEqual(drc["severities"], {"clearance": "error", "silk_overlap": "ignore"})
        self.assertEqual(drc["constraints"], {"allow_microvias": False, "min_clearance": 0.1})
        self.assertEqual([(item["name"], item["track_width"], item["via_drill"]) for item in drc["netClasses"]], [("Default", 0.25, None)])
        self.assertEqual((drc["customFile"], drc["customRules"]), ("hw/board.kicad_dru", "(version 1)"))

    def test_a_board_with_its_own_project_has_its_own_rules(self):
        other = {"board": {"design_settings": {"rule_severities": {"clearance": "warning"}}}}
        settings = {"projects": {"board.kicad_pro": {"pcb": "other.kicad_pcb"}}}
        commit = self._commit(
            {
                "board.kicad_pro": json.dumps(PROJECT), "board.kicad_sch": "(kicad_sch)", "board.kicad_dru": "(version 1)",
                "other.kicad_pcb": "(kicad_pcb)", "other.kicad_pro": json.dumps(other), ".prism.json": json.dumps(settings),
            }
        )
        found = self._read(commit)
        self.assertEqual((found["erc"]["file"], found["drc"]["file"]), ("hw/board.kicad_pro", "hw/other.kicad_pro"))
        self.assertEqual(found["drc"]["severities"], {"clearance": "warning"})
        self.assertIsNone(found["drc"]["customRules"])

    def test_a_missing_or_broken_file_has_no_rules(self):
        broken = self._read(self._commit({"board.kicad_pro": "not json", "board.kicad_pcb": "(kicad_pcb)"}))
        self.assertEqual((broken["drc"]["file"], broken["drc"]["severities"]), ("hw/board.kicad_pro", {}))
        (self.repo / "hw" / "board.kicad_pro").unlink()
        absent = self._read(self._commit({"readme.md": "x"}))
        self.assertIsNone(absent["drc"]["file"])

    def test_an_unknown_revision_is_a_400(self):
        self._commit({"board.kicad_pro": "{}"})
        user = SimpleNamespace(email="v@example.com", role="viewer")
        with (
            mock.patch.object(api, "get_project_for_role_or_404", return_value=SimpleNamespace(id="p1")),
            self.assertRaises(BadRequest) as refused,
        ):
            asyncio.run(api.get_design_check_rules("p1", revision="b" * 40, user=user))
        self.assertEqual(refused.exception.code, "revision-unknown")


class SwitchTests(unittest.TestCase):
    def test_off_refuses_a_run_and_a_read_before_any_work(self):
        project = SimpleNamespace(id="p1", path="/x")
        row = {"id": "p1", "path_settings": {"design_checks": "off"}}
        with (
            mock.patch.object(service.workspace, "get_project_by_id", return_value=row),
            mock.patch.object(service, "_resolve") as resolve,
        ):
            for call in (service.start_checks, service.read_checks):
                with self.assertRaises(service.ChecksDisabled) as refused:
                    call(project, None)
                self.assertEqual((refused.exception.code, refused.exception.status_code), ("checks-disabled", 409))
            resolve.assert_not_called()

    def test_the_project_says_whether_they_are_on(self):
        row = {"id": "p1", "name": "p", "relative_path": "."}
        for stored, enabled in ((None, True), ({"design_checks": ""}, True), ({"design_checks": "off"}, False)):
            for convert in (_row_to_project, project_service._workspace_row_to_project):
                project = convert({**row, "path_settings": stored})
                # A route answers through its response model, which reads the dumped project again.
                answered = ProjectOverview(project=project.model_dump(), readme=None)
                self.assertIs(answered.project.design_checks_enabled, enabled)

    def test_saving_stores_one_setting_and_leaves_the_others(self):
        project = SimpleNamespace(id="p1", path="/x")
        user = SimpleNamespace(email="a@example.com", role="admin")
        with (
            mock.patch.object(api, "get_project_for_role_or_404", return_value=project),
            mock.patch("app.services.workspace_service.workspace.merge_project_path_settings", return_value={}) as merge,
        ):
            for enabled, stored in ((False, "off"), (True, "")):
                asyncio.run(api.update_design_checks_settings("p1", api.ChecksSettings(enabled=enabled), user=user))
                self.assertEqual(merge.call_args.args, ("p1", {"design_checks": stored}))

    def test_other_values_are_refused(self):
        with self.assertRaises(Invalid) as refused:
            project_settings_service.merge_fields({"id": "p1"}, {"design_checks": "maybe"})
        self.assertEqual(refused.exception.code, "design_checks_invalid")

    def test_the_repository_cannot_turn_them_off(self):
        self.assertNotIn("design_checks", project_settings_service._IN_TREE_FIELDS)
        self.assertNotIn("design_checks", project_service.path_config_service.PathConfig.model_fields)

    def test_only_an_admin_may_change_it(self):
        route = next(item for item in api.router.routes if item.path.endswith("/design/checks/settings"))
        self.assertIn(require_admin, [dependency.dependency for dependency in route.dependencies])
        designer = AuthenticatedUser(email="d@example.com", name="d", picture="", role="designer")
        with self.assertRaises(HTTPException):
            asyncio.run(require_admin(designer))


if __name__ == "__main__":
    unittest.main()
