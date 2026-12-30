"""Schematics of a revision as PDF, SVG, DXF or Postscript: the options, the job, the store and the routes.

``kicad-cli`` is scripted with ``FakeTool`` and the queue with ``InMemoryJobService``.
One test runs the real ``kicad-cli`` and is skipped where there is none.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from app.api import project_plots as api
from app.core.errors import BadRequest, NotFound
from app.services import derived_assets, job_service, kicad_tools, schematic_plot as plots
from app.services.design_bundle.errors import DesignDataPending
from app.services.job_runtime import JobWaiting, PermanentJobError
from tests.in_memory_jobs import InMemoryJobService
from tests.kicad_tool_fakes import FakeTool

COMMIT = "a" * 40
FIXTURE = Path(__file__).resolve().parent / "fixtures" / "design_variants" / "oracle"
USER = SimpleNamespace(role="viewer", email="v@example.com")


PDF = b"%PDF-1.5 as KiCad wrote it"


class _Plots(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (self.tmp / "bundle/sources").mkdir(parents=True)
        (self.tmp / "bundle/sources/top.kicad_sch").write_text("sch")
        self.members = [{"path": "sources/top.kicad_sch"}]
        self.jobs = InMemoryJobService()
        self.project = SimpleNamespace(id="p1", path=str(self.tmp / "repo"))
        self.row = {"id": "p1", "path": self.project.path, "project_file_rel": "", "repo_id": "r1"}
        self.tool = FakeTool(self._kicad, version="10.0.4")
        for patch in (
            mock.patch.object(derived_assets, "derived_root", return_value=self.tmp / "derived"),
            mock.patch.object(job_service, "jobs", self.jobs),
            mock.patch.object(plots.workspace, "get_project_by_id", return_value=self.row),
            mock.patch.object(plots.design_revision, "resolve", return_value=COMMIT),
            mock.patch.object(plots.consumer, "bundle_read", side_effect=self._bundle),
            mock.patch.object(kicad_tools, "kicad_cli", return_value=self.tool),
            mock.patch.object(api, "get_project_for_role_or_404", return_value=self.project),
        ):
            self.enterContext(patch)

    def _bundle(self, *_args, **_kwargs):
        manifest = {"config": {"root_schematic": "top.kicad_sch"}, "members": self.members}
        return SimpleNamespace(
            opened=SimpleNamespace(archive=SimpleNamespace(manifest=manifest)),
            extract=lambda _paths: self.tmp / "bundle",
            json=lambda _path: {"assembly": {"variants": [{"name": "Production"}]}},
        )

    def _kicad(self, args, **_kwargs):
        if "--pages" in args and args[args.index("--pages") + 1] == "99":
            return SimpleNamespace(ok=False, returncode=2, stdout="No sheets to plot.", stderr="", detail=lambda: "No sheets to plot.")
        out = Path(args[args.index("--output") + 1])
        if args[2] == "pdf":
            out.write_bytes(PDF)
        else:
            out.mkdir()
            for name in ("top", "top-Power") if "--pages" not in args else ("top",):
                (out / f"{name}.{args[2]}").write_text(name)
        return SimpleNamespace(ok=True, returncode=0, stdout="", stderr="", detail=lambda: "")

    def post(self, **body):
        return asyncio.run(api.start_schematic_plot("p1", api.SchematicPlotRequest(**body), USER))

    def get(self, plot_id: str, **headers):
        return asyncio.run(api.schematic_plot_file("p1", plot_id, SimpleNamespace(headers=headers), USER))

    def work(self, job_id: str) -> None:
        row = self.jobs.rows[job_id]
        context = SimpleNamespace(
            payload=row["payload"],
            job_id=job_id,
            staging_dir=self.tmp / "staging" / job_id,
            progress=lambda **_: None,
            check_cancelled=lambda: None,
        )
        context.staging_dir.mkdir(parents=True)
        plots.run_schematic_plot_job(context)
        row["status"] = "completed"


class PlotTests(_Plots):
    def test_plots_once_then_answers_the_stored_file(self):
        started = self.post()
        self.assertEqual((started["status"], started["commit"]), ("queued", COMMIT))
        self.assertEqual(self.post()["jobId"], started["jobId"])
        with self.assertRaises(NotFound):
            self.get(started["plotId"])

        self.work(started["jobId"])
        self.assertEqual(self.post(), {"plotId": started["plotId"], "commit": COMMIT, "status": "completed"})
        self.assertEqual(len(self.jobs.rows), 1)

        answer = self.get(started["plotId"])
        self.assertEqual(answer.media_type, "application/pdf")
        self.assertEqual(answer.headers["content-disposition"], 'inline; filename="top-aaaaaaa-schematic.pdf"')
        self.assertEqual(Path(answer.path).read_bytes(), PDF)
        self.assertEqual(self.get(started["plotId"], **{"if-none-match": answer.headers["etag"]}).status_code, 304)

    def test_the_options_reach_kicad_and_make_another_plot(self):
        plain = self.post()
        chosen = self.post(pages=["3", "3"], variant="production", blackAndWhite=True, drawingSheet=False)
        self.assertNotEqual(chosen["plotId"], plain["plotId"])
        self.work(chosen["jobId"])
        args = self.tool.calls[-1]["args"]
        self.assertEqual(args[:3], ["sch", "export", "pdf"])
        for flag in ("--no-background-color", "--black-and-white", "--exclude-drawing-sheet"):
            self.assertIn(flag, args)
        self.assertEqual(args[args.index("--theme") + 1], "_builtin_default")
        self.assertFalse([flag for flag in args if flag.startswith("--exclude-pdf")])
        self.assertEqual(args[args.index("--pages") + 1], "3")
        self.assertEqual(args[args.index("--variant") + 1], "Production")
        path = plots.plot_path(self.project, chosen["plotId"])
        self.assertEqual(path.name, "top-aaaaaaa-schematic-3.pdf")

    def test_theme_background_and_pdf_options(self):
        self.work(self.post(theme="classic", background=True, propertyPopups=False, sheetLinks=False, metadata=False)["jobId"])
        args = self.tool.calls[-1]["args"]
        self.assertEqual(args[args.index("--theme") + 1], "_builtin_classic")
        self.assertNotIn("--no-background-color", args)
        self.assertEqual(len([flag for flag in args if flag.startswith("--exclude-pdf")]), 3)

    def test_an_option_that_changes_nothing_is_the_same_plot(self):
        for one, other in (
            ({"variant": "Default"}, {}),
            ({"blackAndWhite": True, "theme": "classic", "background": True}, {"blackAndWhite": True}),
            ({"format": "svg", "sheetLinks": False}, {"format": "svg"}),
            ({"format": "dxf", "background": True}, {"format": "dxf"}),
        ):
            with self.subTest(one):
                self.assertEqual(self.post(**one)["plotId"], self.post(**other)["plotId"])

    def test_one_sheet_is_a_file_and_more_are_a_zip_and_both_are_saved(self):
        for kind, media in (("svg", "image/svg+xml"), ("dxf", "image/vnd.dxf"), ("ps", "application/postscript")):
            with self.subTest(kind):
                one, every = self.post(format=kind, pages=["1"]), self.post(format=kind)
                self.work(one["jobId"])
                self.work(every["jobId"])
                answer = self.get(one["plotId"])
                self.assertEqual(answer.media_type, media)
                self.assertEqual(answer.headers["content-disposition"], f'attachment; filename="top-aaaaaaa-schematic-1.{kind}"')
                answer = self.get(every["plotId"])
                self.assertEqual(answer.media_type, "application/zip")
                self.assertEqual(answer.headers["content-disposition"], f'attachment; filename="top-aaaaaaa-schematic-{kind}.zip"')
                self.assertEqual(sorted(zipfile.ZipFile(answer.path).namelist()), [f"top-Power.{kind}", f"top.{kind}"])
        self.assertNotIn("--no-background-color", self.tool.calls[3]["args"])

    def test_what_the_revision_does_not_have_is_said(self):
        for body, code in (({"variant": "Lab"}, "variant-not-found"), ({"pages": ["99"]}, "sheet-not-found")):
            with self.subTest(code), self.assertRaises(PermanentJobError) as caught:
                self.work(self.post(**body)["jobId"])
            self.assertEqual(caught.exception.code, code)
        self.members = []
        with self.assertRaises(PermanentJobError) as caught:
            self.work(self.post()["jobId"])
        self.assertEqual(caught.exception.code, "schematic-not-found")

    def test_waits_for_the_design_data(self):
        with mock.patch.object(plots.consumer, "bundle_read", side_effect=DesignDataPending("still building")):
            with self.assertRaises(JobWaiting):
                self.work(self.post()["jobId"])

    def test_refuses_a_page_with_a_comma_and_an_unknown_revision(self):
        with self.assertRaises(plots.PlotRequestError):
            self.post(pages=["1,2"])
        with mock.patch.object(plots.design_revision, "resolve", side_effect=ValueError("no")), self.assertRaises(BadRequest):
            self.post(revision="nope")

    def test_another_id_is_not_a_path(self):
        for plot_id in ("..", "a" * 63, "A" * 64):
            with self.subTest(plot_id), self.assertRaises(NotFound):
                self.get(plot_id)

    def test_keeps_the_newest_plots(self):
        source = self.tmp / "a.pdf"
        source.write_bytes(PDF)
        for index in range(4):
            path = derived_assets.store_plot(self.project.path, f"{index:064x}", source)
            os.utime(path, (index, index))
        self.assertEqual(derived_assets.prune_plots(self.project.path, keep=2), 2)
        left = [index for index in range(4) if derived_assets.find_plot(self.project.path, f"{index:064x}")]
        self.assertEqual(left, [2, 3])
        derived_assets.discard(self.project.path)
        self.assertIsNone(derived_assets.find_plot(self.project.path, f"{3:064x}"))


@unittest.skipUnless(kicad_tools.kicad_cli().available(), "kicad-cli is not installed")
class KicadTests(unittest.TestCase):
    def test_kicad_draws_the_fixture(self):
        with tempfile.TemporaryDirectory() as tmp:
            schematic = shutil.copytree(FIXTURE, Path(tmp) / "project") / "variants_oracle.kicad_sch"
            for kind in plots.FORMATS:
                out = Path(tmp) / ("out.pdf" if kind == "pdf" else kind)
                options = plots.PlotOptions(format=kind, pages=("1",), theme="classic", metadata=False).normalized()
                with self.subTest(kind):
                    result = kicad_tools.kicad_cli().run(options.argv(schematic, out), timeout=120)
                    self.assertTrue(result.ok, result.detail())
                    self.assertEqual(plots._collect(out, "name", kind).name, f"name.{kind}")


if __name__ == "__main__":
    unittest.main()
