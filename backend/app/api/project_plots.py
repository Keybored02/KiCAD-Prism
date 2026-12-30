"""The schematics of a project revision as PDF, SVG, DXF or Postscript.

``POST .../schematic-plots`` starts a plot as a worker job, or answers the stored
one; ``GET .../schematic-plots/{id}/file`` is the file. The export and the cache live
in ``app.services.schematic_plot``.
"""

from __future__ import annotations

import asyncio
import re
from typing import Annotated, Any, List, Literal, Optional

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field, StringConstraints

from app.api._helpers import PINNED_CACHE_CONTROL, accel_file_response, etag_matches, get_project_for_role_or_404
from app.core.errors import BadRequest, NotFound
from app.core.security import AuthenticatedUser, require_viewer
from app.services import schematic_plot as plots

router = APIRouter(dependencies=[Depends(require_viewer)])

_PLOT_ID = re.compile(r"[0-9a-f]{64}")


class SchematicPlotRequest(BaseModel):
    revision: Optional[str] = Field(
        default=None,
        max_length=255,
        description="A full commit sha, branch or tag; omitted reads the checkout's HEAD.",
    )
    format: Literal["pdf", "svg", "dxf", "ps"] = Field(
        default="pdf", description="PDF is one file. The others have one file per sheet, in a zip when there are more."
    )
    pages: Optional[List[Annotated[str, StringConstraints(min_length=1, max_length=64)]]] = Field(
        default=None, max_length=500, description="Page numbers of the sheets to plot; omitted plots them all."
    )
    variant: Optional[str] = Field(default=None, max_length=255, description="Omitted plots the default assembly.")
    blackAndWhite: bool = False
    theme: Literal["default", "classic"] = Field(default="default", description="KiCad's own colour themes.")
    background: bool = Field(default=False, description="Fill the page with the theme's background; not in DXF.")
    drawingSheet: bool = Field(default=True, description="Plot the frame and title block.")
    propertyPopups: bool = Field(default=True, description="PDF: show a symbol's fields on a click.")
    sheetLinks: bool = Field(default=True, description="PDF: links between the sheets.")
    metadata: bool = Field(default=True, description="PDF: author and subject from the project's AUTHOR and SUBJECT.")


class SchematicPlotOut(BaseModel):
    plotId: str
    commit: str
    jobId: Optional[str] = None
    status: str = Field(description="`completed` when the file is ready; else the job's status.")


@router.post(
    "/{project_id}/schematic-plots",
    response_model=SchematicPlotOut,
    response_model_exclude_none=True,
    summary="Plot the schematics of a revision, or reuse a stored plot",
)
async def start_schematic_plot(
    project_id: str, request: SchematicPlotRequest, user: AuthenticatedUser = Depends(require_viewer)
):
    def _start() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        return plots.start_plot(
            project,
            request.revision,
            plots.PlotOptions(
                format=request.format,
                pages=tuple(request.pages or ()),
                variant=request.variant or "",
                theme=request.theme,
                black_and_white=request.blackAndWhite,
                background=request.background,
                drawing_sheet=request.drawingSheet,
                property_popups=request.propertyPopups,
                sheet_links=request.sheetLinks,
                metadata=request.metadata,
            ),
            requested_by=user.email,
        )

    try:
        return await asyncio.to_thread(_start)
    except plots.PlotRequestError:
        raise
    except ValueError as error:
        # The only other refusal: ``design_query.revision`` cannot resolve it.
        raise BadRequest("Unknown revision", code="revision-unknown") from error


@router.get(
    "/{project_id}/schematic-plots/{plot_id}/file",
    response_class=FileResponse,
    responses={200: {"content": {"application/pdf": {}}, "description": "The PDF, or a file of another format"}},
    summary="Read a schematic plot",
)
async def schematic_plot_file(
    project_id: str, plot_id: str, request: Request, user: AuthenticatedUser = Depends(require_viewer)
):
    def _resolve():
        project = get_project_for_role_or_404(project_id, user.role)
        path = plots.plot_path(project, plot_id) if _PLOT_ID.fullmatch(plot_id) else None
        if path is None:
            raise NotFound("Plot not found", code="plot-not-found")
        return path

    path = await asyncio.to_thread(_resolve)
    headers = {
        "ETag": f'"{plot_id}"',
        "Cache-Control": PINNED_CACHE_CONTROL,
        # A PDF opens in the browser. An SVG could run what is in it, so it is saved, as the rest is.
        "Content-Disposition": f'{"inline" if path.suffix == ".pdf" else "attachment"}; filename="{path.name}"',
    }
    if etag_matches(request, headers["ETag"]):
        return Response(status_code=304, headers=headers)
    return accel_file_response(request, path, media_type=plots.FORMATS.get(path.suffix[1:], "application/zip"), headers=headers)
