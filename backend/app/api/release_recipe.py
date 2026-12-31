"""What a project's releases are made of. It is edited on the Workflows page, and a build names its version."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app.api._helpers import attachment_disposition, authorized_project
from app.api.release_studio import CandidateWorkflow
from app.core import preconditions
from app.core.errors import Invalid, NotFound
from app.core.security import AuthenticatedUser, require_designer, require_viewer
from app.services import release_recipe
from app.services.workflows import release as release_workflows

router = APIRouter()
_PATH = "/{project_id}/release-studio/recipe"
Text = Annotated[str, Field(max_length=200)]


class RecipeManufacturing(BaseModel):
    model_config = ConfigDict(extra="forbid")

    manufacturing_ipc_class: Text = ""
    assembly_ipc_class: Text = ""
    solder_mask_colour: Text = ""
    silkscreen_colour: Text = ""
    via_treatment: Text = ""
    vendors: list[Annotated[str, Field(max_length=64)]] = Field(
        default_factory=list, max_length=20, description="The manufacturers to make a pack for"
    )


class ReleaseRecipe(BaseModel):
    model_config = ConfigDict(extra="forbid")

    manufacturing: RecipeManufacturing
    bom_preset: Text = Field("", description="Empty is the default of the revision")
    impedance_csv: str = Field("", max_length=200_000)
    stackup_name: Text = Field("", description="File name of the layer stackup PDF. Empty is no PDF")
    workflows: list[CandidateWorkflow] = Field(default_factory=list, max_length=10)


class RecipeUpdate(ReleaseRecipe):
    stackup_pdf_b64: str | None = Field(None, max_length=20_000_000, description="A new PDF. Without it, the saved one stays")


class RecipeView(ReleaseRecipe):
    version: int = Field(description="0 until someone saves it")
    updated_at: datetime | None
    updated_by: str
    problem: str = Field(description="Why a build would refuse it now, such as a workflow that was removed")
    etag: str


def _shown(project: dict[str, Any], response: Response) -> dict[str, Any]:
    recipe = release_recipe.read(project["id"])
    response.headers["ETag"] = recipe["etag"]
    problem = ""
    try:
        release_workflows.choose(project, recipe["workflows"])
    except (Invalid, NotFound) as error:
        problem = str(error)
    return {**recipe, "problem": problem}


@router.get(_PATH, response_model=RecipeView, summary="Read what the project's releases are made of")
def read_release_recipe(
    project_id: str, response: Response, user: Annotated[AuthenticatedUser, Depends(require_viewer)]
) -> dict[str, Any]:
    return _shown(authorized_project(user, project_id), response)


@router.put(_PATH, response_model=RecipeView, summary="Choose what the project's releases are made of")
def save_release_recipe(
    project_id: str,
    body: RecipeUpdate,
    request: Request,
    response: Response,
    user: Annotated[AuthenticatedUser, Depends(require_designer)],
) -> dict[str, Any]:
    """Needs the ``ETag`` that was read as ``If-Match``."""

    project = authorized_project(user, project_id, "design")
    version = preconditions.int_version(preconditions.if_match(request, release_recipe.ETAG_KIND, project_id))
    recipe = body.model_dump(exclude={"stackup_pdf_b64"})
    release_workflows.choose(project, recipe["workflows"])
    release_recipe.save(
        project_id,
        recipe,
        stackup_pdf_b64=body.stackup_pdf_b64,
        expected=-1 if version is None else version,
        by=user.email,
    )
    return _shown(project, response)


@router.get(f"{_PATH}/stackup", response_class=Response, summary="Download the saved layer stackup PDF")
def download_release_stackup(
    project_id: str, user: Annotated[AuthenticatedUser, Depends(require_viewer)]
) -> Response:
    authorized_project(user, project_id)
    pdf = release_recipe.stackup_pdf(project_id)
    if pdf is None:
        raise NotFound("The release has no layer stackup PDF")
    name = release_recipe.read(project_id)["stackup_name"]
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": attachment_disposition(name)})
