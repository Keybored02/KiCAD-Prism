"""Workflows written in Prism: read, write, share, import and export them.

Whoever sees a project sees its workflows. Designers write them, unless
administrators keep that for themselves, and only an administrator changes a
shared one. ``POST /api/projects/{id}/workflows`` runs a saved one, and the
``try`` route here runs one that may not be saved.

Every change sends the ETag it read back as ``If-Match``.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from app.api._helpers import attachment_disposition, authorized_project
from app.core import policy, preconditions
from app.core.errors import Conflict
from app.core.security import (
    AuthenticatedUser,
    require_admin,
    require_designer,
    require_viewer,
    require_workflow_editor,
)
from app.api.projects_models import WorkflowQueued
from app.services import project_service
from app.services.plugins import store as plugins
from app.services.workflows import builtin, exchange, jobs, output_folder, store
from app.services.workflows.definition import OptionValue, WorkflowDefinition, WorkflowKeep, check

router = APIRouter()
settings_router = APIRouter(prefix="/api/settings/workflows", tags=["settings"])

User = Annotated[AuthenticatedUser, Depends(require_viewer)]
Writer = Annotated[AuthenticatedUser, Depends(require_workflow_editor)]
Designer = Annotated[AuthenticatedUser, Depends(require_designer)]
Admin = Annotated[AuthenticatedUser, Depends(require_admin)]
_ROOT = "/{project_id}/workflow-definitions"


class WorkflowSettings(BaseModel):
    """What one project chose for a workflow."""

    model_config = ConfigDict(extra="forbid")

    options: dict[str, OptionValue] = Field(default_factory=dict, max_length=30)
    after_run: Literal["commit", "download"] = "commit"
    save_to: Literal["", "design", "manufacturing", "renders"] = Field(
        "", description="Where its files are committed. Empty is the workflow's own choice"
    )
    include_in_releases: bool = False
    hidden: bool = False


class WorkflowView(BaseModel):
    id: str
    origin: Literal["prism", "project", "shared"]
    shared: bool
    projects_using: int = Field(description="Other projects with settings for this shared workflow")
    customized: bool = Field(description="False while one of Prism's own is as Prism ships it")
    can_edit: bool
    version: int
    updated_at: datetime | None
    updated_by: str
    definition: WorkflowDefinition
    missing_files: list[str] = Field(description="Files it uses that Prism doesn't have. A run needs them")
    settings: WorkflowSettings
    etag: str
    settings_etag: str


class WorkflowDestination(BaseModel):
    id: str
    name: str
    files: str
    sources: list[WorkflowKeep] = Field(description="The Gerbers, drill files, BOM and positions among them")


class WorkflowJobset(BaseModel):
    file: str
    destinations: list[WorkflowDestination]


class WorkflowList(BaseModel):
    workflows: list[WorkflowView]
    jobset: WorkflowJobset | None = Field(description="The project's KiCad jobset and what it can write")
    separate_steps: dict[str, WorkflowDefinition] = Field(description="Prism's own workflows without a jobset")
    can_create: bool
    folders: dict[str, str] = Field(description="The project's folder for each value of save_to")
    commands: list[str] = Field(description="The commands of the plugins in use")


class WorkflowVersion(BaseModel):
    version: int
    created_at: datetime
    created_by: str
    default: bool = Field(description="One of Prism's own went back to Prism's version")


class WorkflowSharing(BaseModel):
    shared: bool


class WorkflowUpload(BaseModel):
    name: str
    sha256: str
    size: int


class RunRequest(BaseModel):
    """What whoever starts a workflow may choose."""

    options: dict[str, OptionValue] = Field(default_factory=dict, max_length=30, description="Over the project's own")
    variants: list[Annotated[str, Field(max_length=200)]] = Field(
        default_factory=list, max_length=20, description="For the steps that run for each variant. An empty name is none"
    )
    turned_off: list[str] = Field(default_factory=list, max_length=30, description="Optional steps to leave out")


class WorkflowTrial(RunRequest):
    model_config = ConfigDict(extra="forbid")

    definition: WorkflowDefinition
    commit: str = Field("HEAD", max_length=200)
    until: str = Field("", max_length=64, description="The last step to run")
    twice: bool = Field(False, description="Run it again and say which files differ")


class WorkflowLastRun(BaseModel):
    job_id: str
    workflow: str
    status: str
    created_at: datetime
    requested_by: str


class WorkflowEditors(BaseModel):
    only_admins: bool


def _writable(user: AuthenticatedUser, project_id: str) -> dict[str, Any]:
    project = authorized_project(user, project_id, "workflow_edit")
    if store.only_admins_write():
        policy.authorize(user, "admin")
    return project


def _expected(request: Request, workflow_id: str, kind: str = store.ETAG_KIND) -> int:
    version = preconditions.int_version(preconditions.if_match(request, kind, workflow_id))
    return -1 if version is None else version


def _may_edit(user: AuthenticatedUser, only_admins: bool, shared: bool = False) -> bool:
    return policy.allows(user, "admin" if only_admins or shared else "workflow_edit")


def _shown(project: dict[str, Any], workflow_id: str, user: AuthenticatedUser, response: Response) -> dict[str, Any]:
    view = store.get(project, workflow_id)
    response.headers["ETag"] = view["etag"]
    return {**view, "can_edit": _may_edit(user, store.only_admins_write(), view["shared"])}


@router.get(_ROOT, response_model=WorkflowList, summary="List a project's workflows")
def list_workflow_definitions(project_id: str, user: User) -> dict[str, Any]:
    project, only_admins = authorized_project(user, project_id), store.only_admins_write()
    return {
        "workflows": [
            {**view, "can_edit": _may_edit(user, only_admins, view["shared"])} for view in store.listing(project)
        ],
        "jobset": store.jobset_of(project),
        "separate_steps": {kind: builtin.separate_steps(kind) for kind in builtin.BUILTINS},
        "can_create": _may_edit(user, only_admins),
        "folders": output_folder.folders(project_service.path_config_for(project)),
        "commands": sorted(command for plugin in plugins.in_use() for command in plugin["commands"]),
    }


@router.post(_ROOT, response_model=WorkflowView, status_code=201, summary="Write a new workflow")
def create_workflow(project_id: str, body: WorkflowDefinition, user: Writer, response: Response) -> dict[str, Any]:
    project = _writable(user, project_id)
    return _shown(project, store.create(project_id, body, by=user.email), user, response)


@router.post(f"{_ROOT}/import", response_model=WorkflowView, status_code=201, summary="Import an exported workflow")
def import_workflow(
    project_id: str,
    user: Writer,
    response: Response,
    file: Annotated[UploadFile, File(description="The .json or .zip that Export wrote")],
    without_files: Annotated[bool, Query(description="Import it also when some of its files are missing")] = False,
) -> dict[str, Any]:
    """Its files are put in place. When some are missing, the answer is 409 ``files_missing`` with their names."""

    project = _writable(user, project_id)
    definition, contents = exchange.read(file.filename or "The file", file.file.read(exchange.MAX_BYTES + 1))
    definition = exchange.with_files(definition, contents)
    if (missing := store.missing_files(definition)) and not without_files:
        raise Conflict(f"{definition.name} uses files that didn't come with it", code="files_missing", missing=missing)
    definition = definition.model_copy(update={"name": store.free_name(project_id, definition.name)})
    return _shown(project, store.create(project_id, definition, by=user.email), user, response)


@router.post(f"{_ROOT}/files", response_model=WorkflowUpload, status_code=201, summary="Upload a file for a workflow")
def upload_workflow_file(project_id: str, user: Writer, file: Annotated[UploadFile, File()]) -> dict[str, Any]:
    """Name it in a workflow's ``files`` within a day, or it is dropped."""

    _writable(user, project_id)
    return store.add_file(file.filename or "", file.file.read(store.MAX_FILE_BYTES + 1))


@router.put(f"{_ROOT}/{{workflow_id}}", response_model=WorkflowView, summary="Save a workflow as a new version")
def update_workflow(
    project_id: str, workflow_id: str, body: WorkflowDefinition, user: Writer, request: Request, response: Response
) -> dict[str, Any]:
    project = _writable(user, project_id)
    store.update(
        project_id,
        workflow_id,
        body,
        expected=_expected(request, workflow_id),
        by=user.email,
        admin=policy.allows(user, "admin"),
    )
    return _shown(project, workflow_id, user, response)


@router.delete(f"{_ROOT}/{{workflow_id}}", status_code=204, response_model=None, summary="Remove a workflow")
def remove_workflow(project_id: str, workflow_id: str, user: Writer, request: Request) -> None:
    _writable(user, project_id)
    store.remove(project_id, workflow_id, expected=_expected(request, workflow_id), admin=policy.allows(user, "admin"))


@router.post(f"{_ROOT}/{{workflow_id}}/reset", response_model=WorkflowView, summary="Go back to Prism's version")
def reset_workflow(
    project_id: str, workflow_id: str, user: Writer, request: Request, response: Response
) -> dict[str, Any]:
    project = _writable(user, project_id)
    store.reset(project_id, workflow_id, expected=_expected(request, workflow_id), by=user.email)
    return _shown(project, workflow_id, user, response)


@router.put(
    f"{_ROOT}/{{workflow_id}}/sharing", response_model=WorkflowView, summary="Share a workflow with every project"
)
def share_workflow(
    project_id: str, workflow_id: str, body: WorkflowSharing, user: Admin, request: Request, response: Response
) -> dict[str, Any]:
    project = authorized_project(user, project_id, "admin")
    store.share(project_id, workflow_id, body.shared, expected=_expected(request, workflow_id))
    return _shown(project, workflow_id, user, response)


@router.put(
    f"{_ROOT}/{{workflow_id}}/settings", response_model=WorkflowView, summary="Choose how a project uses a workflow"
)
def save_workflow_settings(
    project_id: str, workflow_id: str, body: WorkflowSettings, user: Designer, request: Request, response: Response
) -> dict[str, Any]:
    project = authorized_project(user, project_id, "design")
    expected = _expected(request, workflow_id, store.SETTINGS_KIND)
    definition = store.get(project, workflow_id)["definition"]
    store.save_settings(project_id, workflow_id, body.model_dump(), definition, expected=expected, by=user.email)
    return _shown(project, workflow_id, user, response)


@router.get(
    f"{_ROOT}/{{workflow_id}}/versions", response_model=list[WorkflowVersion], summary="List a workflow's versions"
)
def list_workflow_versions(project_id: str, workflow_id: str, user: User) -> list[dict[str, Any]]:
    return store.versions(authorized_project(user, project_id), workflow_id)


@router.get(
    f"{_ROOT}/{{workflow_id}}/versions/{{version}}", response_model=WorkflowDefinition, summary="Read one version"
)
def read_workflow_version(project_id: str, workflow_id: str, version: int, user: User) -> WorkflowDefinition:
    return store.version(authorized_project(user, project_id), workflow_id, version)


@router.get(
    f"{_ROOT}/{{workflow_id}}/export", response_class=Response, summary="Export a workflow with its files"
)
def export_workflow(project_id: str, workflow_id: str, user: User) -> Response:
    """A JSON file, or a zip when the workflow has files."""

    name, content = exchange.export(store.as_used(store.get(authorized_project(user, project_id), workflow_id)))
    media = "application/zip" if name.endswith(".zip") else "application/json"
    return Response(content, media_type=media, headers={"Content-Disposition": attachment_disposition(name)})


@router.get(f"{_ROOT}/{{workflow_id}}/files/{{sha256}}", response_class=Response, summary="Download a workflow's file")
def download_workflow_file(project_id: str, workflow_id: str, sha256: str, user: User) -> Response:
    definition = store.get(authorized_project(user, project_id), workflow_id)["definition"]
    name, content = store.file_content(definition, sha256)
    return Response(
        content, media_type="application/octet-stream", headers={"Content-Disposition": attachment_disposition(name)}
    )


@router.post(f"{_ROOT}/try", response_model=WorkflowQueued, summary="Try a workflow, saved or not")
def try_workflow(project_id: str, body: WorkflowTrial, user: Writer) -> dict[str, str]:
    """Its files can be downloaded from the job for seven days. They are never committed."""

    project = _writable(user, project_id)
    job_id = jobs.start(
        project,
        check(body.definition),
        options=body.options,
        variants=body.variants,
        turned_off=body.turned_off,
        commit=body.commit,
        until=body.until,
        twice=body.twice,
        trial=True,
        by=user.email,
        author=user.name or user.email,
    )
    return {"job_id": job_id}


@router.get(
    "/{project_id}/workflow-runs", response_model=list[WorkflowLastRun], summary="List the last run of each workflow"
)
def list_workflow_runs(project_id: str, user: User) -> list[dict[str, Any]]:
    """Of the last seven days, as long as the files of a run are kept."""

    return jobs.last_runs(authorized_project(user, project_id)["id"])


@router.post(
    "/{project_id}/workflow-runs/{job_id}/commit", response_model=WorkflowQueued, summary="Commit a run's files"
)
def commit_workflow_run(project_id: str, job_id: str, user: Designer) -> dict[str, str]:
    """For a run that kept its files for download, or that committed nothing because a step failed."""

    project = authorized_project(user, project_id, "design")
    return {"job_id": jobs.commit_run(project, job_id, by=user.email, author=user.name or user.email)}


@settings_router.get("", response_model=WorkflowEditors, summary="Read who may write workflows")
def read_workflow_editors(_admin: Admin) -> dict[str, bool]:
    return {"only_admins": store.only_admins_write()}


@settings_router.put("", response_model=WorkflowEditors, summary="Choose who may write workflows")
def save_workflow_editors(body: WorkflowEditors, admin: Admin) -> dict[str, bool]:
    store.set_only_admins_write(body.only_admins, by=admin.email)
    return {"only_admins": body.only_admins}
