"""The schematics of a revision as PDF, SVG, DXF or Postscript: the ``schematic_plot`` job and its files.

``kicad-cli sch export`` draws the sheets from the revision's design bundle, and its
files are kept as they are: a plot shows the schematics and nothing of Prism's.

A plot is identified by the hash of what it shows (project, commit, KiCad release,
options). Asking again answers from the stored file. The file is the only record: the
job row says how a run that left none ended.
"""

from __future__ import annotations

import hashlib
import json
import re
import zipfile
from collections.abc import Mapping
from dataclasses import asdict, dataclass, replace
from pathlib import Path, PurePosixPath
from typing import Any

from app.core.errors import Invalid
from app.release_studio import steps
from app.services import derived_assets, kicad_tools
from app.services.design_bundle import board_project, consumer
from app.services.design_bundle.errors import DesignDataFailed, DesignDataPending
from app.services.design_checks.service import kicad_release
from app.services.design_query import revision as design_revision
from app.services.job_kinds import JobKind, JobSubject, memory_units, repository_lock
from app.services.job_runtime import JobContext, JobResult, JobWaiting, PermanentJobError, RetryableJobError
from app.services.variant_catalog_service import SEMANTIC_INDEX_MEMBER
from app.services.workspace_service import workspace

KIND = "schematic_plot"
PROJECT_MEMBER = "projections/project.json"
#: Per format, what the browser is told it gets.
FORMATS = {
    "pdf": "application/pdf",
    "svg": "image/svg+xml",
    "dxf": "image/vnd.dxf",
    "ps": "application/postscript",
}
#: KiCad's own themes. A user's themes are on their computer, not here.
THEMES = {"default": "_builtin_default", "classic": "_builtin_classic"}


class PlotRequestError(Invalid, ValueError):
    """A request the caller must fix; its message is written for them."""

    code = "invalid-plot"


@dataclass(frozen=True)
class PlotOptions:
    """What KiCad's own Plot window offers, as far as ``kicad-cli`` takes it."""

    format: str = "pdf"
    #: Page numbers; empty plots every sheet.
    pages: tuple[str, ...] = ()
    variant: str = ""
    theme: str = "default"
    black_and_white: bool = False
    background: bool = False
    drawing_sheet: bool = True
    # The rest is for PDF only.
    property_popups: bool = True
    sheet_links: bool = True
    metadata: bool = True

    def normalized(self) -> PlotOptions:
        """The same plot with one spelling, so options that change nothing do not make another file."""

        pages = tuple(dict.fromkeys(page.strip() for page in self.pages))
        # kicad-cli reads a comma as the end of a page number.
        if any(not page or "," in page for page in pages):
            raise PlotRequestError("a page number cannot be empty or have a comma")
        if self.format not in FORMATS or self.theme not in THEMES:
            raise PlotRequestError("unknown format or colour theme")
        named = self.variant.strip()
        pdf = self.format == "pdf"
        return replace(
            self,
            pages=pages,
            variant="" if named.casefold() == "default" else named,
            theme="default" if self.black_and_white else self.theme,
            background=self.background and not self.black_and_white and self.format != "dxf",
            property_popups=self.property_popups or not pdf,
            sheet_links=self.sheet_links or not pdf,
            metadata=self.metadata or not pdf,
        )

    def argv(self, schematic: Path, out: Path) -> list[str]:
        """``out`` is a file for PDF and a directory, with one file per sheet, for the others."""

        # kicad-cli takes a theme it does not know for the default one, and has no flag for "no theme".
        argv = ["sch", "export", self.format, "--output", str(out), "--theme", THEMES[self.theme]]
        if self.black_and_white:
            argv.append("--black-and-white")
        if not self.background and self.format != "dxf":
            argv.append("--no-background-color")
        if not self.drawing_sheet:
            argv.append("--exclude-drawing-sheet")
        for wanted, flag in (
            (self.property_popups, "--exclude-pdf-property-popups"),
            (self.sheet_links, "--exclude-pdf-hierarchical-links"),
            (self.metadata, "--exclude-pdf-metadata"),
        ):
            if not wanted:
                argv.append(flag)
        if self.pages:
            argv += ["--pages", ",".join(self.pages)]
        if self.variant:
            argv += ["--variant", self.variant]
        return [*argv, str(schematic)]


def _anchor(row: Mapping[str, Any]) -> str | None:
    return str(row.get("project_file_rel") or "") or None


def start_plot(
    project: Any,
    revision: str | None,
    options: PlotOptions = PlotOptions(),
    *,
    requested_by: str = "",
) -> dict[str, Any]:
    """Start one plot, or answer the stored one. ``status`` is ``completed`` when the file is there."""

    project_id = str(project.id)
    row = workspace.get_project_by_id(project_id) or {}
    options = options.normalized()
    commit = design_revision.resolve(project, revision)
    identity = {"project": project_id, "commit": commit, "kicad": kicad_release(), **asdict(options)}
    plot_id = hashlib.sha256(json.dumps(identity, sort_keys=True).encode("utf-8")).hexdigest()
    if derived_assets.find_plot(str(project.path), plot_id, anchor=_anchor(row)) is not None:
        return {"plotId": plot_id, "commit": commit, "status": "completed"}
    queued = SCHEMATIC_PLOT.enqueue(
        {
            "project_id": project_id,
            "project_file_rel": str(row.get("project_file_rel") or ""),
            "commit": commit,
            "plot_id": plot_id,
            "requested_by": requested_by,
            "options": asdict(options),
        },
        subject=JobSubject.of_project(row, project_id),
        artifact_key=plot_id,
        requested_by=requested_by,
    )
    return {
        "plotId": plot_id,
        "commit": commit,
        "jobId": str(queued["job_id"]),
        "status": str(queued.get("status") or "queued"),
    }


def plot_path(project: Any, plot_id: str) -> Path | None:
    """The stored file of a plot, under the name it is saved with."""

    row = workspace.get_project_by_id(str(project.id)) or {}
    return derived_assets.find_plot(str(project.path), plot_id, anchor=_anchor(row))


def _collect(out: Path, name: str, suffix: str) -> Path:
    """The file to keep: KiCad's own, or a zip of them when there is one per sheet."""

    files = [out] if out.is_file() else sorted(path for path in out.glob("*") if path.is_file())
    if len(files) < 2:
        return files[0].rename(out.with_name(f"{name}.{suffix}")) if files else out.with_name("missing")
    archive = out.with_name(f"{name}-{suffix}.zip")
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as packed:
        for path in files:
            packed.write(path, path.name)
    return archive


def _variant_name(read: consumer.BundleRead, wanted: str) -> str:
    """``wanted`` as the revision spells it. kicad-cli plots the default when it does not know a variant."""

    assembly = (read.json(SEMANTIC_INDEX_MEMBER) or {}).get("assembly") or {}
    for variant in assembly.get("variants") or ():
        if str(variant.get("name") or "").casefold() == wanted.casefold():
            return str(variant["name"])
    raise PermanentJobError(f"This revision has no variant named {wanted}", code="variant-not-found")


def _export(context: JobContext, payload: Mapping[str, Any]) -> Path:
    commit = str(payload["commit"])
    options = PlotOptions(**{**payload["options"], "pages": tuple(payload["options"]["pages"])}).normalized()
    members = [PROJECT_MEMBER, *([SEMANTIC_INDEX_MEMBER] if options.variant else [])]
    context.progress(stage="plot-open", message="Opening the revision's design bundle", percent=5, force=True)
    try:
        read = consumer.bundle_read(
            "SCHEMATIC_PLOT",
            str(payload["project_id"]),
            commit,
            members,
            requested_by=str(payload.get("requested_by") or ""),
        )
    except DesignDataPending as error:
        raise JobWaiting(str(error), code="design-data-pending", retry_after_seconds=5) from error
    except DesignDataFailed as error:
        raise PermanentJobError(str(error), code="design-data-failed") from error
    manifest = read.opened.archive.manifest
    schematic = str((manifest.get("config") or {}).get("root_schematic") or "")
    if not schematic or not any(member.get("path") == f"sources/{schematic}" for member in manifest.get("members") or ()):
        raise PermanentJobError("This revision has no schematic", code="schematic-not-found")
    if options.variant:
        options = replace(options, variant=_variant_name(read, options.variant))

    tool = kicad_tools.kicad_cli().with_cancel(context.check_cancelled)
    if not tool.available():
        raise PermanentJobError("kicad-cli is not available", code="kicad-cli-unavailable")
    context.progress(stage="plot-export", message="Drawing the schematics", percent=30, force=True)
    work = context.staging_dir / "schematic-plot"
    root = board_project.stage(read.extract, manifest, None, work / "project")
    out = work / ("schematic.pdf" if options.format == "pdf" else "sheets")
    try:
        result = tool.run(options.argv(root / schematic, out), cwd=root, timeout=steps.DEFAULT_CLI_TIMEOUT_SECONDS)
    except kicad_tools.ToolError as error:
        raise PermanentJobError(f"kicad-cli could not run: {error}", code="plot-failed") from error
    parts = [PurePosixPath(schematic).stem, commit[:7], "schematic", *(options.pages if len(options.pages) == 1 else ())]
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", "-".join(parts))[:120]
    plotted = _collect(out, name, options.format)
    if result.ok and plotted.is_file():
        return plotted
    if options.pages and "No sheets to plot" in result.detail():
        raise PermanentJobError(
            f"This revision has no sheet with page number {', '.join(options.pages)}", code="sheet-not-found"
        )
    raise PermanentJobError(
        f"kicad-cli could not draw the schematics (exit {result.returncode}): {result.detail()[:400]}",
        code="plot-failed",
    )


def run_schematic_plot_job(context: JobContext) -> JobResult:
    payload = context.payload
    row = workspace.get_project_by_id(str(payload["project_id"]))
    if not row:
        raise PermanentJobError("Project not found", code="project-not-found")
    anchor = _anchor(row)
    if (anchor or "") != str(payload.get("project_file_rel") or ""):
        raise RetryableJobError("Project anchor changed after the plot was queued; retry it")
    plotted = _export(context, payload)
    path = str(row.get("path") or "")
    derived_assets.store_plot(path, str(payload["plot_id"]), plotted, anchor=anchor)
    derived_assets.prune_plots(path, anchor=anchor)
    return JobResult(message="Schematics ready", details={"plotId": str(payload["plot_id"]), "commit": str(payload["commit"])})


SCHEMATIC_PLOT = JobKind(
    KIND,
    run_schematic_plot_job,
    resources={"prism_worker": 1, **memory_units(1024)},
    lock=repository_lock("read"),
    max_attempts=2,
    priority=110,
)
JOB_KINDS = (SCHEMATIC_PLOT,)
