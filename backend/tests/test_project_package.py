"""A project as a zip: what the design names at a commit, with paths that work on another computer."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.api import project_package as route
from app.core import errors
from app.core.security import AuthenticatedUser, get_current_user
from app.main import app
from app.services import kicad_libraries, project_package, viewer_3d_bundle
from support.repo import commit_all, git, init_repo

POINTER = "version https://git-lfs.github.com/spec/v1\noid sha256:{}\nsize 12345\n"


def sheet(*names: str, symbols: tuple[str, ...] = (), extra: str = "") -> str:
    sheets = "".join(f'(sheet (property "Sheetfile" "{name}"))' for name in names)
    used = "".join(f'(symbol (lib_id "{name}"))' for name in symbols)
    return f"(kicad_sch {sheets}{used}{extra})\n"


def table(kind: str, *rows: tuple[str, str]) -> str:
    return f"({kind}\n" + "".join(f'  (lib (name "{name}")(type "KiCad")(uri "{uri}")(options "")(descr ""))\n' for name, uri in rows) + ")\n"


class ProjectPackageTests(unittest.TestCase):
    """``boards/demo`` in a repository with a shared sheet, shared libraries and another board."""

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True)))
        self.repo = self.root / "repo"
        self.server = self.root / "server"
        self.write_server("shared.pretty/R.kicad_mod", '(footprint "R" (model "${LAB}/3d/r.wrl"))')
        self.write_server("shared.pretty/README.md", "x")
        self.write_server("3d/r.step", "server model")
        self.project = {"text_variables": {"LIBS": "${KIPRJMOD}/../../libs"}, "pcbnew": {"page_layout_descr_file": "${LIBS}/a4.kicad_wks"}}
        self.files = {
            "boards/demo/demo.kicad_sch": sheet("sub/power.kicad_sch", "../common/usb.kicad_sch", symbols=("own:U1", "Device:R")),
            "boards/demo/sub/power.kicad_sch": sheet("deep.kicad_sch", symbols=("team:Q1",)),
            "boards/demo/sub/deep.kicad_sch": sheet(),
            "boards/common/usb.kicad_sch": sheet(),
            "boards/demo/demo.kicad_pcb": (
                '(kicad_pcb (footprint "lab:R" (model "${LAB}/3d/r.wrl")(model "${KIPRJMOD}/models/j1.step"))\n'
                '  (footprint "lab:R" (model "${KICAD10_3DMODEL_DIR}/R.3dshapes/r.step")(model "C:/Users/me/x.step")(model "kicad-embed://e.step")))\n'
            ),
            "boards/demo/demo.kicad_dru": "(version 1)",
            "boards/demo/fab.kicad_jobset": "{}",
            "boards/demo/demo.kicad_prl": "{}",
            "boards/demo/unused.kicad_sch": sheet(),
            "boards/demo/README.md": "read me",
            "boards/demo/models/j1.step": "own model",
            "boards/demo/models/unused.step": "unused",
            "boards/demo/lib/own.kicad_sym": "(kicad_symbol_lib)",
            "boards/demo/sym-lib-table": table(
                "sym_lib_table", ("own", "${KIPRJMOD}/lib/own.kicad_sym"), ("team", "${LIBS}/Team.kicad_sym"), ("idle", "${LIBS}/idle.kicad_sym")
            ),
            "boards/demo/fp-lib-table": table("fp_lib_table", ("lab", "${LAB}/shared.pretty")),
            "libs/team.kicad_sym": "(kicad_symbol_lib)",
            "libs/idle.kicad_sym": "(kicad_symbol_lib)",
            "libs/a4.kicad_wks": "(kicad_wks)",
            "boards/other/other.kicad_pro": "{}",
            "boards/other/other.kicad_pcb": "(kicad_pcb)",
        }
        self.row = {
            "id": "p", "name": "demo", "display_name": "Demo board", "path": str(self.repo / "boards/demo"), "parent_repo_path": str(self.repo),
            "relative_path": "boards/demo", "project_file_rel": "demo.kicad_pro", "path_settings": {},
        }
        self.commit = self.save()
        glb = self.root / "components.glb"
        glb.write_text("parts")
        self.parts = self.enterContext(patch.object(viewer_3d_bundle, "parts_file", return_value=(glb, "")))
        self.enterContext(kicad_libraries.pinned(kicad_libraries.Snapshot(environ={"LAB": str(self.server)})))

    def write_server(self, path: str, text: str) -> None:
        (self.server / path).parent.mkdir(parents=True, exist_ok=True)
        (self.server / path).write_text(text)

    def save(self) -> str:
        fresh = not self.repo.exists()
        for path, text in {**self.files, "boards/demo/demo.kicad_pro": json.dumps(self.project, indent=2)}.items():
            (self.repo / path).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / path).write_bytes(text.encode())
        if fresh:
            init_repo(self.repo)
        return commit_all(self.repo, "files")

    def package(self, contents: project_package.Contents = "libraries") -> dict[str, str]:
        built = project_package.build(self.row, "Demo board", self.commit, contents)
        with built.file, zipfile.ZipFile(built.file) as archive:
            top = f"Demo-board-{self.commit[:7]}/"
            self.assertEqual(built.name, f"{top[:-1]}.zip")
            self.assertTrue(all(name.startswith(top) for name in archive.namelist()))
            self.assertEqual(len(archive.namelist()), len(set(archive.namelist())))
            return {name[len(top):]: archive.read(name).decode() for name in archive.namelist()}

    def test_the_design_has_every_sheet_and_nothing_else(self) -> None:
        files = self.package("design")
        self.assertEqual(set(files), {
            "PACK.txt", "libs/a4.kicad_wks", "boards/common/usb.kicad_sch",
            *(f"boards/demo/{name}" for name in (
                "demo.kicad_pro", "demo.kicad_sch", "demo.kicad_pcb", "demo.kicad_dru", "fab.kicad_jobset",
                "sub/power.kicad_sch", "sub/deep.kicad_sch")),
        })
        self.assertEqual(files["boards/demo/demo.kicad_pcb"], self.files["boards/demo/demo.kicad_pcb"])
        for line in ("Open: boards/demo/demo.kicad_pro", f"Commit: {self.commit}", "Contents: design only", "Commit message: files"):
            self.assertIn(line, files["PACK.txt"].splitlines())

    def test_libraries_keep_their_place_or_get_one_in_the_package(self) -> None:
        files = self.package()
        self.assertIn("boards/demo/lib/own.kicad_sym", files)
        # The table says Team, the file is team: KiCad on Windows opens it.
        self.assertIn("libs/team.kicad_sym", files)
        self.assertNotIn("libs/idle.kicad_sym", files)
        self.assertEqual(files["boards/demo/sym-lib-table"], self.files["boards/demo/sym-lib-table"])
        self.assertIn('(uri "${KIPRJMOD}/external/LAB/shared.pretty")', files["boards/demo/fp-lib-table"])
        self.assertIn("boards/demo/external/LAB/shared.pretty/R.kicad_mod", files)
        self.assertFalse([name for name in files if name.endswith((".step", "README.md"))])
        self.assertIn("- 3D models: 4. ", files["PACK.txt"])
        self.assertIn("- Symbol libraries: Device.", files["PACK.txt"])

    def test_models_get_a_path_in_the_package_and_the_rest_is_listed(self) -> None:
        files = self.package("models")
        self.assertEqual(files["boards/demo/external/LAB/3d/r.step"], "server model")
        self.assertEqual(files["boards/demo/models/j1.step"], "own model")
        self.assertNotIn("boards/demo/models/unused.step", files)
        moved = '(model "${KIPRJMOD}/external/LAB/3d/r.step")'
        self.assertIn(moved, files["boards/demo/demo.kicad_pcb"])
        self.assertIn('(model "${KIPRJMOD}/models/j1.step")', files["boards/demo/demo.kicad_pcb"])
        self.assertIn(moved, files["boards/demo/external/LAB/shared.pretty/R.kicad_mod"])
        self.assertIn("- 3D model C:/Users/me/x.step: a path on one computer.", files["PACK.txt"])
        self.assertIn("- 3D models: ${KICAD10_3DMODEL_DIR}/R.3dshapes/r.step.", files["PACK.txt"])
        self.assertNotIn(str(self.server), "".join(files.values()))

    def test_the_parts_in_3d_are_next_to_the_board_with_the_models_only(self) -> None:
        self.assertNotIn("boards/demo/demo.glb", self.package())
        self.parts.assert_not_called()
        files = self.package("models")
        self.assertEqual(files["boards/demo/demo.glb"], "parts")
        self.assertIn("\nboards/demo/demo.glb: the parts in 3D", files["PACK.txt"])
        self.parts.assert_called_once_with("p", self.commit)

    def test_parts_that_are_not_there_do_not_stop_the_download(self) -> None:
        for answer, said in (
            ({"return_value": (None, "it is not ready yet")}, "it is not ready yet."),
            ({"side_effect": RuntimeError("secret detail")}, "it could not be read on this server."),
        ):
            with self.subTest(said), patch.object(viewer_3d_bundle, "parts_file", **answer):
                files = self.package("models")
                self.assertNotIn("boards/demo/demo.glb", files)
                self.assertIn(f"- Parts in 3D for Prism's local preview, boards/demo/demo.glb: {said}", files["PACK.txt"])
                self.assertNotIn("secret detail", files["PACK.txt"])

    def test_a_project_with_all_its_files_is_at_the_top(self) -> None:
        self.files = {"boards/demo/demo.kicad_sch": sheet()}
        self.project = {}
        for old in ("fp-lib-table", "sym-lib-table"):
            (self.repo / "boards/demo" / old).unlink()
        self.commit = self.save()
        self.assertIn("demo.kicad_pro", self.package())

    def test_the_same_commit_gives_the_same_bytes(self) -> None:
        first, second = (project_package.build(self.row, "Demo", self.commit, "models").file.read() for _ in range(2))
        self.assertEqual(first, second)

    def test_the_commit_is_read_and_not_the_working_copy(self) -> None:
        (self.repo / "boards/demo/demo.kicad_dru").write_text("changed")
        self.assertEqual(self.package("design")["boards/demo/demo.kicad_dru"], "(version 1)")

    def test_a_library_cannot_lead_out_of_the_repository_or_its_folder(self) -> None:
        (self.root / "secret.kicad_sym").write_text("secret")
        self.write_server("../secret2.kicad_sym", "secret")
        self.files["boards/demo/sym-lib-table"] = table(
            "sym_lib_table", ("own", "${KIPRJMOD}/../../../secret.kicad_sym"), ("team", "${LAB}/../secret2.kicad_sym"),
            ("Device", "${SECRET}/x.kicad_sym"),
        )
        self.commit = self.save()
        files = self.package()
        self.assertNotIn("secret", [text for name, text in files.items() if name != "PACK.txt"])
        self.assertIn("- Symbol library own: outside the repository.", files["PACK.txt"])
        self.assertIn("- Symbol library team: outside the library of this server.", files["PACK.txt"])
        self.assertIn("- Symbol library Device: SECRET is not defined on this server.", files["PACK.txt"])

    def test_a_missing_lfs_file_is_listed_for_a_library_and_stops_a_design(self) -> None:
        self.files["libs/team.kicad_sym"] = POINTER.format("a" * 64)
        self.files["boards/demo/models/j1.step"] = POINTER.format("b" * 64)
        self.commit = self.save()
        note = self.package("models")["PACK.txt"]
        self.assertIn("- Symbol library team: libs/team.kicad_sym is a Git LFS file that is not on this server.", note)
        self.assertIn("- 3D model ${KIPRJMOD}/models/j1.step: a Git LFS file that is not on this server.", note)
        self.files["boards/demo/sub/deep.kicad_sch"] = POINTER.format("c" * 64)
        self.commit = self.save()
        with self.assertRaises(errors.Conflict) as refused:
            self.package("design")
        self.assertIn("boards/demo/sub/deep.kicad_sch", str(refused.exception))

    def test_a_library_in_a_submodule_is_read_at_its_recorded_commit(self) -> None:
        shared = self.root / "shared"
        init_repo(shared, {"kicad/sub.kicad_sym": "first", "notes.txt": "x"})
        git(self.repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", shared.as_posix(), "vendor")
        self.files["boards/demo/sym-lib-table"] = table("sym_lib_table", ("own", "${KIPRJMOD}/../../vendor/kicad/sub.kicad_sym"))
        self.commit = self.save()
        (self.repo / "vendor/kicad/sub.kicad_sym").write_text("changed")
        files = self.package()
        self.assertEqual(files["vendor/kicad/sub.kicad_sym"], "first")
        self.assertNotIn("vendor/notes.txt", files)

    def test_a_missing_sheet_and_simulation_models_are_listed(self) -> None:
        self.files["boards/demo/demo.kicad_sch"] = sheet("gone.kicad_sch", extra='(property "Sim.Library" "spice/d.lib")')
        self.commit = self.save()
        note = self.package()["PACK.txt"]
        self.assertIn("- Schematic gone.kicad_sch, a sheet of boards/demo/demo.kicad_sch: not found in the repository.", note)
        self.assertIn("- Simulation models: spice/d.lib.", note)

    def test_a_commit_without_the_project_is_not_found(self) -> None:
        self.row["project_file_rel"] = "renamed.kicad_pro"
        for commit in (self.commit, "f" * 40, "--all"):
            with self.subTest(commit), self.assertRaises(errors.NotFound):
                project_package.build(self.row, "Demo", commit, "design")


class ProjectPackageRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        built = project_package.Package(io.BytesIO(b"zip"), 3, "Demo-abc1234.zip", "abc1234")
        self.build = self.enterContext(patch.object(project_package, "build", return_value=built))
        self.record = self.enterContext(patch.object(route.event_log, "record_quietly"))
        self.lookup = self.enterContext(patch("app.api._helpers._project_row", return_value={"id": "p", "name": "demo", "display_name": None}))
        self.client = TestClient(app)

    def get(self, role: str, query: str = ""):
        user = AuthenticatedUser(email=f"{role}@example.com", name=role, role=role)  # type: ignore[arg-type]
        with patch.dict(app.dependency_overrides, {get_current_user: lambda: user}):
            return self.client.get(f"/api/projects/p/package.zip{query}")

    def test_designers_and_admins_download_and_it_is_recorded(self) -> None:
        for role in ("designer", "admin"):
            with self.subTest(role):
                self.build.return_value.file = io.BytesIO(b"zip")
                response = self.get(role, "?commit=abc1234&contents=models")
                self.assertEqual((response.status_code, response.content), (200, b"zip"))
                self.assertIn('filename="Demo-abc1234.zip"', response.headers["content-disposition"])
                self.record.assert_called_with(
                    "project.downloaded", project_id="p",
                    payload={"commit": "abc1234", "contents": "models", "by": f"{role}@example.com"},
                )
        self.build.assert_called_with({"id": "p", "name": "demo", "display_name": None}, "demo", "abc1234", "models")

    def test_other_roles_are_refused_and_nothing_is_built(self) -> None:
        for role in ("viewer", "qa"):
            with self.subTest(role):
                self.assertEqual(self.get(role).status_code, 403)
        self.build.assert_not_called()
        self.record.assert_not_called()

    def test_a_hidden_project_and_unknown_contents(self) -> None:
        self.assertEqual(self.get("designer", "?contents=all").status_code, 422)
        self.lookup.return_value = None
        self.assertEqual(self.get("designer").status_code, 404)
        self.record.assert_not_called()


if __name__ == "__main__":
    unittest.main()
