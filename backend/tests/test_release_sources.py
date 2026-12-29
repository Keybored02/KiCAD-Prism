"""The Gerbers, drill files, BOM and positions of a release that a workflow makes in place of Prism."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.workflows import release_sources  # noqa: E402
from app.services.workflows.definition import WorkflowDefinition  # noqa: E402
from app.services.workflows.run import KeptFile, Report, StepReport  # noqa: E402

GERBER = "%FSLAX46Y46*%\nM02*\n"
POSITIONS = "Ref,Val,Package,PosX,PosY,Rot,Side\n"


def job_file(*names: str) -> str:
    return json.dumps({"FilesAttributes": [{"Path": name} for name in names]})


class TakeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.folder = self.root / "outputs" / "Fab"
        for name in ("fabrication/gerbers/prism.gbr", "assembly/bom.csv", "assembly/positions.csv"):
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            (self.root / name).write_text("Prism's")

    def take(self, kind: str, files: dict[str, str | bytes], *, status: str = "done", variant: str = "", runs: str = "once", **asked):
        """``files`` are what one step kept, as ``path`` or ``variant:path``."""

        kept = []
        for name, content in files.items():
            made_for, _, path = name.rpartition(":")
            target = self.folder / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content if isinstance(content, bytes) else content.encode())
            kept.append(KeptFile(path, "make", made_for, "documentation", kind, False, 1, "0"))
        definition = WorkflowDefinition.model_validate(
            {"name": "Fab", "steps": [{"id": "make", "name": "Make", "command": "x", "runs": runs, "keep": [{"files": "*", "replaces": kind}]}]}
        )
        ran = {file.variant for file in kept} or {""}
        report = Report([StepReport("make", "Make", one, status) for one in sorted(ran)], kept)
        return release_sources.take(
            definition,
            report,
            **{"kinds": [kind], "more_files": True, **asked},
            variant=variant,
            made_by="Fab",
            version=2,
            folder=self.folder,
            output_root=self.root,
        )

    def left(self) -> set[str]:
        return {path.relative_to(self.folder).as_posix() for path in self.folder.rglob("*") if path.is_file()}

    def test_a_set_takes_the_place_of_prisms(self) -> None:
        taken = self.take("gerbers", {"G/top.gtl": GERBER, "G/job.gbrjob": job_file("top.gtl"), "G/readme.txt": "hello"})
        output = taken.outputs["gerbers"]
        self.assertEqual([path.name for path in output.files], ["job.gbrjob", "top.gtl"])
        self.assertEqual({path.name for path in (self.root / "fabrication/gerbers").iterdir()}, {"job.gbrjob", "top.gtl"})
        self.assertEqual((output.spec.member_kind, output.normalized_argv[-2:]), ("gerber", ("Fab", "2")))
        self.assertEqual((taken.warnings, self.left()), ([], {"G/readme.txt"}))

    def test_drill_maps_stay_with_the_workflow(self) -> None:
        self.take("drill", {"a.drl": "M48\n%\nM30\n", "a-drl_map.gbr": GERBER})
        self.assertEqual((self.left(), (self.root / "fabrication/drill/a.drl").is_file()), ({"a-drl_map.gbr"}, True))

    def test_only_what_was_asked_for_is_kept(self) -> None:
        files = {"a.drl": "M48\n%\nM30\n", "a-drl_map.gbr": GERBER}
        self.assertEqual(self.take("drill", files, more_files=False).left_out, {"a-drl_map.gbr"})
        self.assertEqual((self.left(), (self.root / "fabrication/drill/a.drl").is_file()), (set(), True))
        # The release has Prism's BOM, so this one would be a second.
        taken = self.take("bom", {"b.csv": "A\n1", "X:X/b.csv": "A\n2"}, kinds=[])
        self.assertEqual((taken.outputs, taken.warnings, self.left()), ({}, [], {"X/b.csv"}))

    def test_the_two_sides_of_a_jobset_become_one_file(self) -> None:
        self.take("positions", {"-bottom-pos": POSITIONS, "-top-pos": f'{POSITIONS}"R1","1k","0402",1,-2,0,top\n'})
        released = (self.root / "assembly/positions.csv").read_text()
        self.assertEqual(released, f'{POSITIONS}"R1","1k","0402",1,-2,0,top\n')
        self.assertEqual(self.left(), set())

    def test_the_bom_keeps_its_columns(self) -> None:
        self.take("bom", {"mine.csv": "\ufeffParts;How many\nR1;1\n"})
        self.assertEqual((self.root / "assembly/bom.csv").read_text(), "Parts;How many\nR1;1\n")

    def test_what_can_not_be_used_leaves_prisms_and_goes_nowhere(self) -> None:
        for kind, files, status, problem in (
            ("bom", {}, "failed", "Make didn't work"),
            ("bom", {}, "skipped", "Make didn't work"),
            ("bom", {"a.xlsx": "x"}, "done", "the BOM must be a CSV file"),
            ("bom", {"a.csv": "A\n1", "b.csv": "A\n1"}, "done", "it made more than one BOM"),
            ("bom", {"a.csv": "\n"}, "done", "a CSV file is empty"),
            ("bom", {"a.csv": b"\xff\xfe"}, "done", "the BOM must be UTF-8 text"),
            ("positions", {"a.csv": "Ref,PosX\nR1,1"}, "done", "no y column"),
            ("positions", {"a.csv": POSITIONS, "b.csv": "Ref\nR1"}, "done", "different columns"),
            ("gerbers", {"fab.zip": "x"}, "done", "none of its files are Gerbers"),
            ("gerbers", {"job.gbrjob": job_file()}, "done", "none of its files are Gerbers"),
            ("gerbers", {"a/top.gbr": GERBER, "b/top.gbr": GERBER}, "done", "two files named top.gbr"),
            ("gerbers", {"top.gbr": GERBER, "j.gbrjob": job_file("top.gbr", "bot.gbr")}, "done", "bot.gbr, which it didn't make"),
            ("gerbers", {"top.gbr": b"\xff\xfe"}, "done", "top.gbr can't be read"),
        ):
            with self.subTest(problem):
                taken = self.take(kind, files, status=status)
                (warning,) = taken.warnings
                self.assertIn(problem, warning)
                self.assertTrue(warning.startswith("Fab: ") and warning.endswith(f"own {release_sources.NAMES[kind]}"), warning)
                self.assertEqual((taken.outputs, taken.left_out, self.left()), ({}, set(files), set()))
                self.assertEqual((self.root / "fabrication/gerbers/prism.gbr").read_text(), "Prism's")
                self.assertEqual((self.root / "assembly/bom.csv").read_text(), "Prism's")

    def test_only_the_variant_of_the_release_counts(self) -> None:
        files = {"X:X/bom.csv": "Ref\nR1", "Y:Y/bom.csv": "Ref\nR2"}
        self.take("bom", files, variant="Y", runs="variant")
        self.assertEqual((self.root / "assembly/bom.csv").read_text(), "Ref\nR2")
        self.assertEqual(self.left(), {"X/bom.csv"})
        taken = self.take("bom", files, variant="Z", runs="variant")
        self.assertIn("Make didn't run for the variant of the release", taken.warnings[0])
        self.assertEqual(self.left(), {"X/bom.csv", "Y/bom.csv"})


class DefinitionTests(unittest.TestCase):
    def test_a_step_turned_off_replaces_nothing(self) -> None:
        steps = [
            {"id": kind, "name": kind, "command": "x", "optional": True, "keep": [{"files": "*", "replaces": kind}]}
            for kind in ("positions", "gerbers")
        ]
        definition = WorkflowDefinition.model_validate({"name": "W", "steps": steps})
        self.assertEqual(release_sources.replaced_by(definition, []), ["gerbers", "positions"])
        self.assertEqual(release_sources.replaced_by(definition, ["gerbers"]), ["positions"])


if __name__ == "__main__":
    unittest.main()
