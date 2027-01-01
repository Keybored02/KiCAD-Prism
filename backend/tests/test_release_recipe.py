"""What a project's releases are made of: saved once, guarded by its version, and used by the builds."""

from __future__ import annotations

import base64
import sys
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.api import release_studio  # noqa: E402
from app.core.errors import NotFound, StaleVersion  # noqa: E402
from app.services import bom_preset_store, release_recipe, release_studio_service  # noqa: E402
from tests.test_workflow_runs import JobCase, step  # noqa: E402
from tests.test_workflow_definitions import user  # noqa: E402

PATH = "/release-studio/recipe"
PDF = base64.b64encode(b"%PDF-1.7 stackup").decode()


class RecipeTests(JobCase):
    def setUp(self) -> None:
        super().setUp()
        for module in (release_recipe, release_studio_service):
            self.enterContext(mock.patch.object(module, "connect", self.db))
        self.enterContext(mock.patch.object(release_studio.PUBLISHER, "require_new_tag"))
        self.enterContext(mock.patch.object(bom_preset_store, "snapshot", lambda _name: None))

    def recipe(self) -> dict:
        answer = self.call("GET", PATH)
        self.assertEqual(answer.status, 200, answer.text)
        return answer.json

    def save(self, etag: str | None = None, role: str = "designer", **fields: object):
        etag = etag or self.recipe()["etag"]
        body = {"manufacturing": {"vendors": []}, **fields}
        return self.call("PUT", PATH, body, role=role, headers={"If-Match": etag})

    def build(self, version: int, **fields: object) -> dict:
        body = {"commit_sha": "a" * 40, "board": "a.kicad_pcb", "schematic": "a.kicad_sch", "recipe": version, **fields}
        release_studio._create_candidate("one", release_studio.CandidateRequest(**body), user("designer"))
        return list(self.queue.rows.values())[-1]["payload"]

    def test_a_project_starts_with_prisms_defaults(self) -> None:
        recipe = self.recipe()
        self.assertEqual((recipe["version"], recipe["updated_by"], recipe["problem"]), (0, "", ""))
        self.assertEqual(recipe["manufacturing"]["manufacturing_ipc_class"], "IPC-6012 Class 2")
        self.assertEqual(recipe["manufacturing"]["vendors"], ["jlcpcb"])
        # Without a preset of its own, it has the one that the revision starts with.
        self.assertEqual(recipe["bom_preset"], "")
        queued = self.build(0, bom_preset="Attributes")
        self.assertEqual((queued["manufacturing"], queued["bom_preset"]), (recipe["manufacturing"], "Attributes"))

    def test_a_build_has_what_was_saved(self) -> None:
        fab = self.saved({**step("one", "make a=1"), "keep": [{"files": "a", "replaces": "gerbers"}]}, name="Fab")
        answer = self.save(
            manufacturing={"solder_mask_colour": "Black", "vendors": []},
            impedance_csv="Type,Name,Target Z (Ω)\nSE,CLK,50\n",
            stackup_name="stackup.pdf",
            stackup_pdf_b64=PDF,
            workflows=[{"workflow": fab, "makes": ["gerbers"], "more_files": False}],
        )
        self.assertEqual(answer.status, 200, answer.text)
        self.assertEqual((answer.json["version"], answer.json["updated_by"]), (1, "designer@example.org"))
        # What the request says of the same things doesn't count.
        queued = self.build(1, manufacturing={"solder_mask_colour": "Red"}, bom_preset="Attributes")
        self.assertEqual(queued["manufacturing"]["solder_mask_colour"], "Black")
        self.assertEqual((queued["stackup_pdf_b64"], queued["bom_preset"]), (PDF, "Attributes"))
        self.assertIn("CLK", queued["impedance_csv"])
        self.assertEqual([one["makes"] for one in queued["workflows"]], [["gerbers"]])

    def test_a_build_of_another_version_is_refused(self) -> None:
        self.assertEqual(self.save().status, 200)
        with self.assertRaisesRegex(StaleVersion, "changed the release"):
            self.build(0)
        self.assertEqual(self.queue.rows, {})

    def test_the_stackup_stays_until_it_is_removed(self) -> None:
        self.assertEqual(self.save(stackup_name="s.pdf").status, 422)
        self.assertEqual(self.save(stackup_name="s.pdf", stackup_pdf_b64="bm8=").status, 422)
        self.assertEqual(self.save(stackup_name="s.pdf", stackup_pdf_b64=PDF).status, 200)
        self.assertEqual(self.save(stackup_name="s.pdf").status, 200)
        self.assertEqual(self.call("GET", f"{PATH}/stackup").status, 200)
        self.assertEqual(self.save().status, 200)
        self.assertEqual(self.call("GET", f"{PATH}/stackup").status, 404)
        self.assertEqual(self.build(3)["stackup_pdf_b64"], "")

    def test_what_can_not_be_saved(self) -> None:
        first = self.recipe()["etag"]
        for fields, problem in (
            ({"manufacturing": {"vendors": ["acme"]}}, "acme"),
            ({"impedance_csv": "a,b\n1,2\n"}, "impedance"),
            ({"workflows": [{"workflow": "design"}]}, "can't be in a release"),
        ):
            with self.subTest(problem):
                answer = self.save(**fields)
                self.assertEqual(answer.status, 422)
                self.assertIn(problem, answer.text)
        self.assertEqual(self.save(role="viewer").status, 403)
        self.assertEqual(self.save().status, 200)
        self.assertEqual(self.save(first).status, 412)
        self.assertEqual(self.save('"release-recipe:two:1"').status, 412)
        with self.assertRaises(StaleVersion):  # The row wasn't there to lock.
            release_recipe.save(
                "one", {"manufacturing": {"vendors": []}, "impedance_csv": "", "stackup_name": ""}, stackup_pdf_b64=None, expected=0, by=""
            )

    def test_it_says_when_one_of_its_workflows_is_gone(self) -> None:
        saved = self.saved(step("one", "make a=1", "a"))
        self.assertEqual(self.save(workflows=[{"workflow": saved}]).status, 200)
        with self.db() as conn:
            conn.execute("UPDATE ws_workflows SET removed_at = now() WHERE id = %s", (saved,))
        self.assertIn("not in this project any more", self.recipe()["problem"])
        with self.assertRaises(NotFound):
            self.build(1)
