"""The viewer's files as committed, served while the design bundle is being built."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from app.api import project_viewer_sources as routes
from app.core.security import AuthenticatedUser
from app.services import project_service, viewer_sources_committed
from app.services.design_bundle.effective_config import ProjectKey
from app.services.design_bundle.errors import DesignDataFailed, DesignDataPending
from app.services.viewer_sources_committed import CommittedSources
from support.repo import init_repo
from test_project_viewer_sources_bundle import make_request, render

ROOT = '(kicad_sch (version 20230121) (generator eeschema)\n (property "Sheetfile" "sub/power.kicad_sch"))\n'
POWER = '(kicad_sch\n\t(version 20250114)\n\t(property "Sheetfile" "sub/filter.kicad_sch"))\n'
FILTER = "(kicad_sch (version 20230121))\n"
PCB = "(kicad_pcb (version 20221018) (generator pcbnew))\n"
OLD = "(kicad_sch (version 20211123) (generator eeschema))\n"
WKS = "(kicad_wks (version 20220228))\n"
CONFIG = {
    "project_file": "board/demo.kicad_pro",
    "root_schematic": "board/demo.kicad_sch",
    "board": "board/demo.kicad_pcb",
}


def project_file(sheet: str = "") -> str:
    return json.dumps({"schematic": {"page_layout_descr_file": sheet}})


FILES = {
    "board/demo.kicad_pro": project_file("Sheet.kicad_wks"),
    "board/demo.kicad_sch": ROOT,
    "board/demo.kicad_pcb": PCB,
    "board/sub/power.kicad_sch": POWER,
    "board/sub/filter.kicad_sch": FILTER,
    "board/bench.kicad_sch": FILTER,
    "board/Sheet.kicad_wks": WKS,
}


def commit(repo: Path, files: dict[str, str]) -> str:
    # Bytes, so that Windows does not write its own line ends.
    return init_repo(repo, {path: text.encode() for path, text in files.items()})


@pytest.fixture
def sources(tmp_path: Path):
    def make(files: dict[str, str] | None = None) -> CommittedSources:
        repo = tmp_path / "repo"
        return CommittedSources(repo, commit(repo, {**FILES, **(files or {})}), CONFIG)

    return make


def test_reads_the_documents_as_committed(sources) -> None:
    found = sources()
    assert found.schematic().content == ROOT.encode()
    assert found.pcb().content == PCB.encode()
    assert found.pcb().path == "board/demo.kicad_pcb"


def test_lists_the_sheets_of_the_design_with_their_text(sources) -> None:
    files = sources().subsheets("prj", "abc")
    assert [(file["name"], file["content"]) for file in files] == [
        ("sub/filter.kicad_sch", FILTER),
        ("sub/power.kicad_sch", POWER),
    ]
    assert files[1]["url"] == "/api/projects/prj/asset/sub/power.kicad_sch?commit=abc"


@pytest.mark.parametrize("old", [OLD, "version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n", ""])
def test_waits_for_the_bundle_when_a_file_is_not_in_a_recent_format(sources, old: str) -> None:
    found = sources({"board/demo.kicad_sch": old, "board/demo.kicad_pcb": old})
    assert found.schematic() is None
    assert found.pcb() is None
    assert found.subsheets("prj", "abc") is None


def test_one_old_sheet_makes_every_sheet_wait(sources) -> None:
    found = sources({"board/sub/filter.kicad_sch": OLD})
    assert found.schematic() is not None
    assert found.subsheets("prj", "abc") is None


def test_waits_when_the_sheets_are_too_large_for_one_answer(sources, monkeypatch) -> None:
    monkeypatch.setattr(viewer_sources_committed, "MAX_INLINE_SUBSHEET_CONTENT_BYTES", len(POWER))
    assert sources().subsheets("prj", "abc") is None


@pytest.mark.parametrize("sheet", ["Sheet.kicad_wks", "${KIPRJMOD}/Sheet.kicad_wks", "sub/../Sheet.kicad_wks"])
def test_gives_the_drawing_sheet_with_the_project_file(sources, sheet: str) -> None:
    files = sources({"board/demo.kicad_pro": project_file(sheet)}).support_files()
    assert [(file["filename"], file["content"]) for file in files] == [
        ("demo.kicad_pro", project_file(sheet)),
        ("Sheet.kicad_wks", WKS),
    ]


@pytest.mark.parametrize(
    "sheet", ["", "${COMPANY}/Sheet.kicad_wks", "/opt/Sheet.kicad_wks", "C:\\x\\Sheet.kicad_wks", "kicad-embed://a.kicad_wks"]
)
def test_leaves_out_a_drawing_sheet_that_the_repository_does_not_have(sources, sheet: str) -> None:
    files = sources({"board/demo.kicad_pro": project_file(sheet)}).support_files()
    assert [file["filename"] for file in files] == ["demo.kicad_pro"]


@pytest.mark.parametrize("text", [project_file("missing.kicad_wks"), "not json", "[]"])
def test_waits_when_the_drawing_sheet_is_not_clear(sources, text: str) -> None:
    assert sources({"board/demo.kicad_pro": text}).support_files() is None


def test_waits_when_a_partial_clone_cannot_get_a_file(sources, monkeypatch) -> None:
    found = sources()
    monkeypatch.setattr(viewer_sources_committed.project_revision, "read_file", lambda *_args: None)
    assert found.schematic() is None
    assert found.pcb() is None
    assert found.subsheets("prj", "abc") is None
    assert found.support_files() is None


ROUTES = [
    routes.get_project_schematic,
    routes.get_project_pcb,
    routes.get_project_subsheets,
    routes.get_project_viewer_support_files,
]


@pytest.fixture
def ask(tmp_path: Path, monkeypatch):
    """Call a route while the bundle answers with ``error``."""

    repo = tmp_path / "repo"
    sha = commit(repo, FILES)
    project = project_service.Project(id="prj", name="demo", description="", path=str(repo), last_modified="")
    row = {"id": "prj", "path": str(repo)}
    location = viewer_sources_committed.project_revision.ProjectLocation(repo, "board")
    monkeypatch.setattr(routes, "get_project_for_role_or_404", lambda *_args: project)
    monkeypatch.setattr(viewer_sources_committed.workspace, "get_project_by_id", lambda _id: row)
    monkeypatch.setattr(viewer_sources_committed.project_revision, "locate", lambda _row: location)
    monkeypatch.setattr(
        viewer_sources_committed.jobs, "project_key", lambda _row, _commit: ProjectKey(sha, CONFIG, None)
    )

    def call(route, error: Exception, **kwargs):
        def bundle_read(*_args, **_kwargs):
            raise error

        monkeypatch.setattr(routes, "bundle_read", bundle_read)
        user = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")
        return asyncio.run(route(project_id="prj", commit=sha, user=user, request=make_request(), **kwargs))

    return call


@pytest.mark.parametrize("route", ROUTES)
def test_a_route_answers_early_only_when_asked(ask, route) -> None:
    with pytest.raises(DesignDataPending):
        ask(route, DesignDataPending(["projections/project.json"]))
    status, headers, body = render(ask(route, DesignDataPending(["projections/project.json"]), early=True))
    assert status == 200 and body
    # The converted file replaces this one at the same address.
    assert headers["cache-control"] == "no-cache"


@pytest.mark.parametrize("route", ROUTES)
def test_a_failed_build_is_not_hidden(ask, route) -> None:
    with pytest.raises(DesignDataFailed):
        ask(route, DesignDataFailed(["projections/project.json"], "broken"), early=True)
