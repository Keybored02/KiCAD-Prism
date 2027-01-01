import asyncio
import hashlib
import logging
import mimetypes
import os
import posixpath
import re
from dataclasses import replace
from pathlib import Path
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, RedirectResponse, Response
from pydantic import BaseModel, Field

from app.api._blocking import run_large_read
from app.api._helpers import (
    accel_file_response,
    authorized_project,
    commit_file_response,
    etag_matches,
    get_project_for_role_or_404,
    _row_to_project,
    repository_file_headers,
    require_output_type,
    resolve_path_within_root,
    revision_cache_headers,
)
from app.api.ibom_page import ibom_page_response
from app.api.workflow_definitions import RunRequest
from app.api.projects_models import (
    CommitDistance,
    DetectedPaths,
    DocFileChange,
    DocFileContent,
    DocFileItem,
    ImportAccessHelp,
    JobStarted,
    ProjectBranches,
    ProjectCommentsSourceUrls,
    ProjectCommitSummary,
    ProjectCommits,
    ProjectConfigSaved,
    ProjectDeleted,
    ProjectDescriptionUpdated,
    ProjectNameUpdated,
    ProjectOutputProvenance,
    ProjectPathConfig,
    ProjectReleases,
    ProjectReleasesOnForge,
    ProjectSearchResults,
    SyncQueued,
    ThumbnailCleared,
    ThumbnailQueued,
    ThumbnailUploaded,
    ThumbnailsQueued,
    WorkflowQueued,
)
from app.core.errors import caller_errors, value_errors_as
from app.core.config import settings
from app.core import policy
from app.core.roles import Role
from app.core.security import AuthenticatedUser, require_designer, require_viewer
from app.services import (
    derived_assets,
    file_service,
    git_access_service,
    git_remote_access,
    output_provenance,
    path_config_service,
    project_deletion,
    project_files,
    project_import_service,
    project_outputs,
    project_schematics,
    project_service,
    project_settings_service,
    release_tag_builds,
    report_links,
)
from app.services.workspace_service import ProjectHasSignedReleasesError, workspace
from app.services.comments_url_service import build_comments_source_urls, resolve_comments_base_url
from app.services.git_service import (
    get_branches,
    get_commit_distance,
    get_commit_file_summary,
    last_changes,
    project_history_at,
    get_commits_page_with_head,
    get_releases,
    get_releases_filtered,
    resolve_commit_sha,
)
from app.services.git_failures import GitAccessError
from app.services.git_remote_url import RemoteUrlError, parse_remote_url
from app.services.path_config_service import PathConfig
from app.services.project_history_scope import ProjectHistory, is_within
from app.services.workflows import jobs as workflow_jobs

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_viewer)])

_FULL_SHA_RE = re.compile(r"^[0-9a-fA-F]{40}$")


def _find_commit_ibom(
    project: project_service.Project,
    commit: str,
    config: PathConfig,
) -> file_service.CommitFile:
    design_dir = project_outputs.output_dir_in(config, "design")
    files = project_outputs.list_commit_files(project, commit, design_dir)
    selected = next(
        (
            item for item in files
            if not item.is_dir
            and "/" not in item.path
            and "ibom" in item.name.lower()
            and item.name.lower().endswith(".html")
        ),
        None,
    )
    if selected is None:
        raise HTTPException(status_code=404, detail="iBoM not found")

    return project_outputs.read_commit_file(
        project,
        commit,
        selected.path,
        relative_prefix=design_dir,
        not_found_detail="iBoM not found",
    )


def _read_utf8_file(file_path: str | Path, *, not_found_detail: str, read_error_prefix: str) -> str:
    path = Path(file_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail=not_found_detail)
    if path.is_dir():
        raise HTTPException(status_code=400, detail="Cannot read directory")

    try:
        return path.read_text(encoding="utf-8")
    except OSError as error:
        logger.exception("%s: %s", read_error_prefix, path)
        raise HTTPException(status_code=500, detail=read_error_prefix) from error


def _read_file_from_commit(
    project: project_service.Project,
    commit: str,
    file_path: str,
    *,
    relative_prefix: Optional[str] = None,
) -> str:
    """
    Read a file from commit for both standalone and Type-2 subproject contexts.

    - Standalone: uses project path directly.
    - Type-2: reads from parent repo and applies project sub-path prefix.
    """
    try:
        commit_file = project_outputs.read_commit_file(
            project,
            commit,
            file_path,
            relative_prefix=relative_prefix,
        )
        return commit_file.content.decode("utf-8")
    except UnicodeDecodeError as error:
        raise HTTPException(status_code=400, detail="Binary file cannot be decoded") from error


def _load_project_readme_content(
    project: project_service.Project,
    commit: Optional[str] = None,
) -> Optional[str]:
    config = project_outputs.path_config_at(project, commit)
    readme_filename = config.readme or "README.md"

    if commit:
        try:
            commit_file = project_outputs.read_settings_file(
                project, commit, readme_filename, not_found_detail="README not found"
            )
            return commit_file.content.decode("utf-8")
        except UnicodeDecodeError as error:
            raise HTTPException(status_code=400, detail="Binary file cannot be decoded") from error
        except HTTPException as error:
            if error.status_code == 404:
                return None
            raise

    resolved = project_service.resolved_paths_for(project, config)
    readme_path = resolved.readme_path
    if not readme_path:
        return None

    try:
        return _read_utf8_file(
            readme_path,
            not_found_detail="README not found",
            read_error_prefix="Error reading README",
        )
    except HTTPException as error:
        if error.status_code == 404:
            return None
        raise

@router.get("/", response_model=List[project_service.Project])
async def list_projects(user: AuthenticatedUser = Depends(require_viewer)):
    """Return all registered projects (both Type-1 and Type-2)."""
    rows = await asyncio.to_thread(workspace.get_all_projects, user.role)
    return [_row_to_project(r) for r in rows]

@router.get("/search", response_model=ProjectSearchResults, summary="Search projects by name, description or repository")
async def search_projects(
    q: str = "",
    limit: int = Query(default=100, ge=1, le=500),
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Search across all projects (standalone and monorepo sub-projects).
    Uses SQL LIKE — no full hydration needed. An empty query lists every project
    the caller may see, by name, up to ``limit``.
    """
    query = q.strip()
    rows = await asyncio.to_thread(workspace.search_projects, query, limit, user.role)
    results = []
    for r in rows:
        results.append({
            "id": r["id"],
            "name": r["name"],
            "description": r.get("description", ""),
            "parent_repo": r.get("parent_repo"),
            "sub_path": r.get("relative_path") if r.get("relative_path") != "." else None,
            "last_modified": r.get("last_modified", ""),
            "last_synced_at": r.get("repo_last_synced"),
            "thumbnail_url": project_service.thumbnail_url_for_row(r),
        })
    return {"results": results}

class AnalyzeRequest(BaseModel):
    url: str
    # Branch to inspect. Defaults to the remote's HEAD.
    ref: Optional[str] = None

class ImportRequest(BaseModel):
    url: str
    import_type: str  # "type1" or "type2"
    selected_paths: Optional[List[str]] = None
    ref: Optional[str] = None


class RegenerateThumbnailsRequest(BaseModel):
    project_ids: List[str] = Field(min_length=1)

@router.post("/analyze", response_model=JobStarted, summary="Start analyzing a repository for import")
async def analyze_repository(
    request: AnalyzeRequest,
    user: AuthenticatedUser = Depends(require_designer),
):
    """
    Analyze a repository to determine import type and discover KiCAD projects.
    Returns Type-1 or Type-2 classification and project list.
    """
    # A rejected URL or an access failure is something the caller can fix, and
    # the message says how, so it must not be flattened into a generic 500.
    with caller_errors(((RemoteUrlError, GitAccessError), 400), unexpected="Analysis failed"):
        job_id = await asyncio.to_thread(
            project_import_service.start_analyze_job,
            request.url,
            request.ref,
            requested_by=user.email,
        )
        return {"job_id": job_id, "status": "started"}


@router.post(
    "/access-help",
    dependencies=[Depends(require_designer)],
    response_model=ImportAccessHelp,
    summary="Where to register the key for a repository Prism cannot read",
)
async def import_access_help(request: AnalyzeRequest):
    """What to do about a repository Prism cannot read.

    The import dialog calls this after a permission failure so it can show the
    key to register and a link to the right page on the detected forge, instead
    of leaving the user with a message and nowhere to go.
    """
    parsed = parse_remote_url(request.url, git_remote_access.remote_url_policy())

    key = await asyncio.to_thread(git_access_service.describe_key)
    guidance = git_access_service.guidance_for(parsed)
    return {
        "forge": guidance.forge,
        "deploy_key_url": guidance.deploy_key_url,
        "account_key_url": guidance.account_key_url,
        "instructions": guidance.instructions,
        "public_key": key.public_key,
        "fingerprint": key.fingerprint,
        "key_exists": key.exists,
        "host": parsed.host,
        "host_trusted": git_access_service.is_host_trusted(parsed.host),
    }


@router.post("/import", response_model=JobStarted, summary="Start importing a repository")
async def import_project(
    request: ImportRequest,
    user: AuthenticatedUser = Depends(require_designer),
):
    """
    Start an async project import job.
    For Type-1: imports single project at root.
    For Type-2: imports selected subprojects.
    """
    with caller_errors(((RemoteUrlError, GitAccessError, ValueError), 400), unexpected="Import failed"):
        job_id = await asyncio.to_thread(
            project_import_service.start_import_job,
            repo_url=request.url,
            import_type=request.import_type,
            selected_paths=request.selected_paths,
            ref=request.ref,
            requested_by=user.email,
        )
        return {"job_id": job_id, "status": "started"}

@router.post(
    "/{project_id}/sync",
    dependencies=[Depends(require_designer)],
    response_model=SyncQueued,
    summary="Queue a sync with the project's remote",
)
async def sync_project_endpoint(project_id: str, user: AuthenticatedUser = Depends(require_viewer)):
    """
    Sync project repository with remote.
    Type-1: pulls the project repo.
    Type-2: pulls the parent repo.
    """
    await asyncio.to_thread(get_project_for_role_or_404, project_id, user.role)
    job_id = await asyncio.to_thread(
        project_import_service.start_sync_job,
        project_id,
        requested_by=user.email,
    )
    return {
        "job_id": job_id,
        "status": "started",
        "message": "Sync queued",
    }

class WorkflowRequest(RunRequest):
    type: str = Field(description="design, manufacturing, render, or the id of another of the project's workflows")
    author: Optional[str] = None  # named in the commit of the outputs; the caller when left out
    force: bool = False
    after_run: Optional[Literal["commit", "download"]] = Field(
        None, description="When left out, the project's choice, or download for a commit that isn't the latest"
    )
    branch: str = Field("", max_length=250, description="Where it runs and its files go. Empty is the checkout's")
    commit: str = Field("", max_length=200, description="Empty is the latest of the branch")


@router.post(
    "/{project_id}/workflows",
    dependencies=[Depends(require_designer)],
    response_model=WorkflowQueued,
    summary="Run a workflow",
)
async def trigger_workflow(
    project_id: str,
    request: WorkflowRequest,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """Queue a workflow on the latest commit of a branch, or on another one. Its files are committed, or kept for seven days."""

    author = " ".join((request.author or "").split())[:100]
    if author in ("", "anonymous"):
        author = user.name or user.email

    def queue() -> str:
        project = authorized_project(user, project_id, "design")
        elsewhere = request.branch or request.commit
        if not elsewhere and request.after_run != "download" and workflow_jobs.runs_as_before(project, request.type):
            return project_service.start_workflow_job(
                project_id, request.type, user.email, author=author, force=request.force
            )
        return workflow_jobs.start_saved(
            project,
            request.type,
            options=request.options,
            variants=request.variants,
            turned_off=request.turned_off,
            after_run=request.after_run,
            branch=request.branch,
            commit=request.commit,
            by=user.email,
            author=author,
        )

    with caller_errors((ValueError, 400), unexpected="Workflow failed to start"):
        return {"job_id": await asyncio.to_thread(queue)}


@router.get("/{project_id}/branches", response_model=ProjectBranches, summary="Branches that can be viewed for the project")
async def get_project_branches(
    project_id: str,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """List branch refs that can be viewed without switching the working checkout."""
    def _load_branches():
        project = get_project_for_role_or_404(project_id, user.role)
        location = project_outputs.project_location(project)
        branch_path = location.repo_path(location.anchor) if location.anchor else location.sub_path
        return get_branches(str(location.repo_root), branch_path, import_branch=project.import_branch)

    return await asyncio.to_thread(_load_branches)

def _resolve_thumbnail_file(project, row: Optional[dict]) -> Optional[Path]:
    """Locate a project's thumbnail, wherever it is kept.

    A thumbnail committed to the repository resolves inside the checkout. One
    Prism rendered itself, or one somebody uploaded, lives in the derived asset
    store outside every checkout, so that neither dirties the working tree.
    """
    if not row or not row.get("thumbnail_rel"):
        return None
    source = str(row.get("thumbnail_source") or "generated")
    if source in ("generated", "custom"):
        return derived_assets.resolve_thumbnail_file(
            project.path,
            str(row["thumbnail_rel"]),
            kind=source,
            anchor=path_config_service.anchor_for_project(project),
        )
    abs_path = resolve_path_within_root(
        project.path,
        str(row["thumbnail_rel"]),
        invalid_detail="Invalid thumbnail path",
    )
    return abs_path if abs_path.is_file() else None


@router.get(
    "/{project_id}/thumbnail",
    responses={200: {"description": "The project's thumbnail image.", "content": {"image/*": {}}}},
    summary="The project's thumbnail image",
)
def get_project_thumbnail(
    project_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_viewer),
):
    # Use cached thumbnail path from DB, fallback to filesystem detection
    row = authorized_project(user, project_id)
    project = _row_to_project(row)
    digest = str((row or {}).get("thumbnail_digest") or "")
    abs_path = _resolve_thumbnail_file(project, row)
    if abs_path is not None and abs_path.is_file():
        return _thumbnail_response(
            request,
            abs_path,
            digest=digest,
            media_type=str((row or {}).get("thumbnail_media_type") or ""),
            immutable=False,
        )
    # Fallback: live filesystem detection
    path = project_service.get_project_thumbnail_path(project_id)
    if not path:
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    return _thumbnail_response(request, Path(path), immutable=False)


@router.get(
    "/{project_id}/thumbnail/{thumbnail_digest}",
    responses={200: {"description": "The immutable thumbnail image for that digest.", "content": {"image/*": {}}}},
    summary="One immutable version of the project's thumbnail",
)
async def get_project_thumbnail_version(
    project_id: str,
    thumbnail_digest: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_viewer),
):
    row = await asyncio.to_thread(authorized_project, user, project_id)
    project = _row_to_project(row)
    if (
        not row
        or not row.get("thumbnail_rel")
        or str(row.get("thumbnail_digest") or "") != thumbnail_digest
    ):
        raise HTTPException(status_code=404, detail="Thumbnail version not found")
    path = await asyncio.to_thread(_resolve_thumbnail_file, project, row)
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    return _thumbnail_response(
        request,
        path,
        digest=thumbnail_digest,
        media_type=str(row.get("thumbnail_media_type") or ""),
        immutable=True,
    )


def _thumbnail_response(
    request: Optional[Request],
    path: Path,
    *,
    digest: str = "",
    media_type: str = "",
    immutable: bool,
) -> Response:
    resolved = path.resolve()
    projects_root = Path(settings.KICAD_PROJECTS_ROOT).resolve()
    try:
        resolved.relative_to(projects_root)
    except ValueError as error:
        raise HTTPException(status_code=404, detail="Thumbnail not found") from error
    headers = {
        "Cache-Control": (
            "private, max-age=31536000, immutable"
            if immutable
            else "private, max-age=300"
        ),
    }
    if digest:
        etag = f'"{digest}"'
        headers["ETag"] = etag
        if request is not None and etag_matches(request, etag):
            return Response(status_code=304, headers=headers)
    return accel_file_response(
        request,
        resolved,
        media_type=media_type or mimetypes.guess_type(resolved.name)[0] or "application/octet-stream",
        headers=headers,
    )

@router.post(
    "/{project_id}/thumbnail/regenerate",
    dependencies=[Depends(require_designer)],
    response_model=ThumbnailQueued,
    summary="Queue a fresh board thumbnail render",
)
async def regenerate_project_thumbnail(project_id: str, user: AuthenticatedUser = Depends(require_designer)):
    """Queue a fresh board render for this project.

    This used to run `kicad-cli` inline, holding an API worker for up to two
    minutes per board while the browser waited on a request that could not
    report progress. Renders already have a job type; use it, and let the
    caller watch the job.
    """
    await asyncio.to_thread(get_project_for_role_or_404, project_id, user.role)
    job_id = await asyncio.to_thread(
        project_import_service.start_thumbnail_job,
        project_id,
        requested_by=user.email,
    )
    if not job_id:
        raise HTTPException(status_code=404, detail="Project not found")
    return {
        "status": "queued",
        "job_id": job_id,
        "message": "Rendering the board thumbnail",
    }


@router.post(
    "/thumbnails/regenerate",
    response_model=ThumbnailsQueued,
    summary="Queue board thumbnail renders for several projects",
)
async def regenerate_project_thumbnails(
    request: RegenerateThumbnailsRequest,
    user: AuthenticatedUser = Depends(require_designer),
):
    """Queue board renders for all selected visible projects."""
    project_ids = list(dict.fromkeys(project_id.strip() for project_id in request.project_ids if project_id.strip()))
    if not project_ids:
        raise HTTPException(status_code=400, detail="At least one project is required")

    # Apply the same role-aware visibility check used by the single-project
    # endpoint before any jobs are enqueued.
    def _authorize_all():
        for pid in project_ids:
            get_project_for_role_or_404(pid, user.role)

    await asyncio.to_thread(_authorize_all)

    with value_errors_as(404):
        job_ids = await asyncio.to_thread(
            project_import_service.start_thumbnail_jobs,
            project_ids,
            requested_by=user.email,
        )

    count = len(job_ids)
    return {
        "status": "queued",
        "job_ids": job_ids,
        "count": count,
        "message": f"Rendering {count} board thumbnail{'s' if count != 1 else ''}",
    }


@router.put(
    "/{project_id}/thumbnail",
    dependencies=[Depends(require_designer)],
    response_model=ThumbnailUploaded,
    summary="Replace the project's thumbnail with an uploaded image",
)
async def upload_project_thumbnail(
    project_id: str,
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(require_designer),
):
    """Replace this project's thumbnail with an uploaded image.

    Stored alongside the render rather than instead of it, so reverting is
    immediate and does not need kicad-cli to run again.
    """
    project = await asyncio.to_thread(get_project_for_role_or_404, project_id, user.role)
    # Read one byte past the cap so an oversized upload is refused on its size
    # rather than after the whole thing is in memory.
    data = await file.read(derived_assets.MAX_UPLOAD_BYTES + 1)
    with caller_errors((derived_assets.ThumbnailImageError, 400)):
        stored, digest, size = await asyncio.to_thread(
            derived_assets.store_uploaded_thumbnail,
            project.path,
            data,
            anchor=path_config_service.anchor_for_project(project),
        )

    await asyncio.to_thread(
        workspace.update_project,
        project_id,
        thumbnail_rel=stored.name,
        thumbnail_source="custom",
        thumbnail_digest=digest,
        thumbnail_media_type=derived_assets.THUMBNAIL_MEDIA_TYPE,
        thumbnail_size_bytes=size,
    )
    return {
        "status": "success",
        "thumbnail_source": "custom",
        "message": "Thumbnail updated",
    }


@router.delete(
    "/{project_id}/thumbnail",
    dependencies=[Depends(require_designer)],
    response_model=ThumbnailCleared,
    summary="Drop an uploaded thumbnail and fall back to the rendered board",
)
async def clear_project_thumbnail(
    project_id: str,
    user: AuthenticatedUser = Depends(require_designer),
):
    """Drop an uploaded thumbnail and go back to the rendered board."""
    project = await asyncio.to_thread(get_project_for_role_or_404, project_id, user.role)
    await asyncio.to_thread(
        derived_assets.discard_thumbnail,
        project.path,
        kind="custom",
        anchor=path_config_service.anchor_for_project(project),
    )
    cached = await asyncio.to_thread(project_import_service.refresh_project_assets, project_id)

    job_id = None
    if str(cached.get("thumbnail_source") or "") != "generated":
        # Nothing has been rendered for this project yet, so reverting would
        # leave it blank. Queue the render the user is asking to fall back to.
        job_id = await asyncio.to_thread(
            project_import_service.start_thumbnail_job,
            project_id,
            requested_by=user.email,
        )
    return {
        "status": "success",
        "thumbnail_source": cached.get("thumbnail_source") or "generated",
        "job_id": job_id,
        "message": "Rendering the board thumbnail" if job_id else "Using the rendered board image",
    }

@router.get("/{project_id}", response_model=project_service.Project)
def get_project_detail(project_id: str, user: AuthenticatedUser = Depends(require_viewer)):
    """Get detailed project information."""
    return get_project_for_role_or_404(project_id, user.role)


@router.get(
    "/{project_id}/comments/source-urls",
    response_model=ProjectCommentsSourceUrls,
    response_model_exclude_unset=True,
    summary="List comment source URLs for a KiCad comments source",
)
def get_project_comments_source_urls(
    request: Request,
    project_id: str,
    base_url: Optional[str] = Query(
        default=None,
        description="Optional override base URL (e.g. http://localhost:8000).",
    ),
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Get helper URLs to configure KiCad comments REST source for this project.
    """
    project = get_project_for_role_or_404(project_id, user.role)

    resolved_base_url = resolve_comments_base_url(request, explicit_base_url=base_url)
    urls = build_comments_source_urls(project.id, resolved_base_url)

    return {
        "project_id": project.id,
        "project_name": project.display_name or project.name,
        "base_url": urls["base_url"],
        "list_url": urls["absolute"]["list_url"],
        "patch_url_template": urls["absolute"]["patch_url_template"],
        "reply_url_template": urls["absolute"]["reply_url_template"],
        "delete_url_template": urls["absolute"]["delete_url_template"],
        "relative": urls["relative"],
    }

@router.delete(
    "/{project_id}",
    dependencies=[Depends(require_designer)],
    response_model=ProjectDeleted,
    response_model_exclude_unset=True,
    summary="Delete a project and, where Prism owns them, its files",
)
async def delete_project_endpoint(project_id: str, user: AuthenticatedUser = Depends(require_viewer)):
    """
    Delete a project from the registry.
    For standalone projects, this also deletes the project files.
    For monorepo sub-projects, only removes the registry entry.
    Admins always cascade associated workspace and release-studio listings.
    Designers can delete a project that has no signed release records.
    """
    await asyncio.to_thread(authorized_project, user, project_id, "design")
    force = policy.role_allows(user.role, "admin")
    with caller_errors((ProjectHasSignedReleasesError, 409)):
        deletion = await asyncio.to_thread(project_deletion.delete_project, project_id, force=force)
    if deletion is None:
        raise HTTPException(status_code=404, detail="Project not found")

    response = {"message": "Project deleted successfully", "removed_files": deletion.removed_files}
    if deletion.warnings:
        response["warning"] = " ".join(deletion.warnings)
    response["repository_deleted"] = deletion.repository_deleted
    return response

@router.get("/{project_id}/files", response_model=List[file_service.FileItem])
async def get_project_files(
    project_id: str,
    type: str = "design",
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    List files in Design-Outputs or Manufacturing-Outputs.
    
    Args:
        project_id: Project identifier
        type: 'design' or 'manufacturing'
    """
    output_type = require_output_type(type)
    return await asyncio.to_thread(_project_files_response, project_id, output_type, commit, user)


def _project_files_response(
    project_id: str, output_type: str, commit: Optional[str], user: AuthenticatedUser
):
    project = get_project_for_role_or_404(project_id, user.role)
    if commit:
        config = project_outputs.path_config_at(project, commit)
        return project_outputs.list_commit_files(project, commit, project_outputs.output_dir_in(config, output_type))
    return file_service.get_project_files(project.path, output_type)

@router.get(
    "/{project_id}/output-provenance",
    response_model=ProjectOutputProvenance,
    summary="The commit each output file comes from",
)
async def get_project_output_provenance(
    project_id: str,
    type: str = "design",
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Say which commit gave each file in Design-Outputs or Manufacturing-Outputs its content,
    and whether a schematic or layout of the project changed since.
    Without ``commit``, a file that differs from the last commit is left out.

    Args:
        project_id: Project identifier
        type: 'design' or 'manufacturing'
    """
    output_type = require_output_type(type)

    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        return output_provenance.output_provenance(project, output_type, commit)

    return await asyncio.to_thread(_load)

@router.get(
    "/{project_id}/download",
    responses={200: {"description": "The requested output file.", "content": {"*/*": {}}}},
    summary="Download one file from the project's output folders",
)
async def download_file(
    project_id: str,
    path: str,
    request: Request,
    type: str = "design",
    inline: bool = False,
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Download a specific file from Design-Outputs or Manufacturing-Outputs.
    
    Args:
        project_id: Project identifier
        path: Relative path to file within output folder
        type: 'design' or 'manufacturing'
        inline: If True, serve as inline content (view in browser)
    """
    output_type = require_output_type(type)
    return await run_large_read(_download_file_response, project_id, path, output_type, inline, commit, request, user)


def _download_file_response(
    project_id: str,
    path: str,
    output_type: str,
    inline: bool,
    commit: Optional[str],
    request: Request,
    user: AuthenticatedUser,
):
    project = get_project_for_role_or_404(project_id, user.role)

    if commit:
        folder = project_outputs.output_dir_in(project_outputs.path_config_at(project, commit), output_type)
        commit_file = project_outputs.read_commit_file(
            project,
            commit,
            path,
            relative_prefix=folder,
            not_found_detail="File not found",
        )
        page = posixpath.join(folder.replace("\\", "/"), path)
        report = _report_redirect(project, page, commit, request, user.role) if inline else None
        return report or commit_file_response(commit_file, inline=inline)

    output_dir = project_outputs.output_dir(project, output_type)

    file_path = resolve_path_within_root(output_dir, path, invalid_detail="Invalid file path")

    if not file_path.exists():
        raise HTTPException(status_code=404, detail="File not found")

    if file_path.is_dir():
        raise HTTPException(status_code=400, detail="Cannot download directory")

    report = _report_redirect(project, str(file_path), commit, request, user.role) if inline else None
    if report:
        return report
    disposition = "inline" if inline else "attachment"
    return FileResponse(
        file_path,
        filename=file_path.name,
        content_disposition_type=disposition,
        headers=repository_file_headers(file_path.name),
    )

@router.get(
    "/{project_id}/asset/{asset_path:path}",
    responses={200: {"description": "The requested project file.", "content": {"*/*": {}}}},
    summary="Serve an asset from the project checkout",
)
async def get_project_asset(
    project_id: str,
    asset_path: str,
    request: Request,
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Serve assets (images, etc.) from project directory.
    Typically used for README image references.
    """
    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        return _asset_or_report(project, asset_path, commit, request, user.role)

    return await run_large_read(_load)


def _report_redirect(
    project: project_service.Project, path: str, commit: Optional[str], request: Request, role: str
) -> Optional[RedirectResponse]:
    """Where a browser opens an HTML page of the project so that the page's own files load too.

    None for any other file, for a client that is not a browser opening a page, and for a page
    that is not in the project's folder.
    """
    if not report_links.is_page(path) or "text/html" not in request.headers.get("accept", ""):
        return None
    # The address does not follow links out of a report, so it names where the page really is.
    page = posixpath.normpath(path) if commit else report_links.real_path(project.path, path)
    if not page or page.startswith("../") or not report_links.is_page(page):
        return None
    url = report_links.report_url(project.id, page, commit=commit, role=role)
    if not url:
        return None
    return RedirectResponse(url, status_code=307, headers={"Cache-Control": "no-store", "Vary": "Accept"})


def _asset_or_report(
    project: project_service.Project, asset_path: str, commit: Optional[str], request: Request, role: str
):
    if not report_links.is_page(asset_path):
        return asset_response(project, asset_path, commit, request, role)
    report = _report_redirect(project, asset_path, commit, request, role)
    if report:
        return report
    response = asset_response(project, asset_path, commit, request, role)
    response.headers.add_vary_header("Accept")
    return response


def asset_response(
    project: project_service.Project, asset_path: str, commit: Optional[str], request: Request, role: Role
):
    def refuse_hidden(path: str) -> None:
        folder = project_outputs.project_location(project).relative_path
        if project_files.hidden_from(project, role)(posixpath.join(folder, path)):
            raise HTTPException(status_code=404, detail="Asset not found")

    if commit:
        commit_file = project_outputs.read_commit_file(
            project,
            commit,
            asset_path,
            not_found_detail="Asset not found",
        )
        refuse_hidden(commit_file.path)
        return commit_file_response(
            commit_file, inline=True, headers=revision_cache_headers(commit), request=request
        )

    real = resolve_path_within_root(project.path, asset_path, invalid_detail="Invalid asset path")
    # Where the file really is: a link can lead into another project's folder.
    refuse_hidden(real.relative_to(Path(project.path).resolve()).as_posix())
    return _served_file(project.path, asset_path, "asset")


def _served_file(root: str, path: str, kind: str) -> FileResponse:
    file_path = resolve_path_within_root(root, path, invalid_detail=f"Invalid {kind} path")

    if not file_path.exists():
        raise HTTPException(status_code=404, detail=f"{kind.capitalize()} not found")

    if file_path.is_dir():
        raise HTTPException(status_code=400, detail="Cannot serve directory")

    return FileResponse(file_path, headers=repository_file_headers(file_path.name))

@router.get("/{project_id}/docs", response_model=List[DocFileItem], summary="List the documentation folder")
async def get_docs_files(
    project_id: str,
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    List all files in the documentation folder, each with the commit that last changed it.
    """
    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        return _with_last_change(project, commit, _docs_files_response(project, commit))

    return await asyncio.to_thread(_load)


def _docs_files_response(project: project_service.Project, commit: Optional[str]):
    if commit:
        config = project_outputs.path_config_at(project, commit)
        docs_path = config.documentation or "docs"
        return project_outputs.list_commit_files(project, commit, docs_path)

    resolved = project_service.resolved_paths_for(project)
    docs_dir = resolved.documentation_dir

    if not docs_dir or not os.path.exists(docs_dir):
        return []  # Return empty list if docs not configured/found

    return file_service.get_files_recursive(docs_dir)


def _with_last_change(
    project: project_service.Project, commit: Optional[str], files: List[file_service.FileItem]
) -> List[DocFileItem]:
    if not files:
        return []
    repo_path, sub_path = project_outputs.repo_context(project)
    config = project_outputs.path_config_at(project, commit)
    folder = project_outputs.settings_path_in_repo(sub_path, config.documentation or "docs")
    changes = last_changes(repo_path, commit, folder)
    listed = []
    for file in files:
        path = posixpath.join(folder, file.path)
        change = None if file.is_dir else changes.get(path)
        listed.append(DocFileItem(**file.model_dump(), last_change=change and DocFileChange(path=path, **change)))
    return listed

@router.get("/{project_id}/docs/content", response_model=DocFileContent, summary="Read one documentation file")
async def get_doc_file_content(
    project_id: str,
    path: str,
    commit: str = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Get markdown file content from documentation folder.
    If commit is provided, fetch from that commit; otherwise use working directory.
    For Type-2 projects, uses parent repo with relative path prefix.
    """
    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        return _doc_file_content_response(project, path, commit)

    return await run_large_read(_load)


def _doc_file_content_response(project: project_service.Project, path: str, commit: Optional[str]):
    # Get documentation path from config
    config = project_outputs.path_config_at(project, commit)
    docs_path = config.documentation or "docs"

    # If viewing a specific commit, use Git
    if commit:
        try:
            content = _read_file_from_commit(project, commit, path, relative_prefix=docs_path)
            return {"content": content, "path": path}
        except HTTPException:
            raise

    # Otherwise read from filesystem
    resolved = project_service.resolved_paths_for(project)
    docs_dir = resolved.documentation_dir

    if not docs_dir or not os.path.exists(docs_dir):
        raise HTTPException(status_code=404, detail="Documentation folder not found")

    file_path = resolve_path_within_root(docs_dir, path, invalid_detail="Invalid file path")
    return {
        "content": _read_utf8_file(
            file_path,
            not_found_detail="File not found",
            read_error_prefix="Error reading file",
        ),
        "path": path,
    }

@router.get(
    "/{project_id}/docs/file",
    responses={200: {"description": "The requested documentation file.", "content": {"*/*": {}}}},
    summary="Serve one documentation file as it is",
)
async def get_doc_file(
    project_id: str,
    path: str,
    request: Request,
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Serve a file for download, or an image a document shows.

    `path` starts from the documentation folder, or from the repository when it
    begins with `/`. It may leave the folder (`../images/board.png`) but not the
    project.
    """
    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        return _doc_file_response(project, path, commit, request, user.role)

    return await run_large_read(_load)


def _doc_file_response(
    project: project_service.Project, path: str, commit: Optional[str], request: Request, role: str
):
    docs_path = (project_outputs.path_config_at(project, commit).documentation or "docs").replace("\\", "/")
    if path.startswith("/"):
        sub_path = project_outputs.repo_context(project)[1] or ""
        path = posixpath.relpath(path, posixpath.join("/", sub_path, docs_path))
    in_project = posixpath.normpath(posixpath.join(docs_path, path))
    if not in_project.startswith("../"):
        return _asset_or_report(project, in_project, commit, request, role)

    # The project's settings may name a folder elsewhere in the repository; the path stays inside it.
    path = posixpath.normpath(path)
    if commit:
        commit_file = project_outputs.read_commit_file(project, commit, path, relative_prefix=docs_path)
        return commit_file_response(
            commit_file, inline=True, headers=revision_cache_headers(commit), request=request
        )
    docs_dir = project_service.resolved_paths_for(project).documentation_dir
    if not docs_dir:
        raise HTTPException(status_code=404, detail="Documentation folder not found")
    return _served_file(docs_dir, path, "file")

@router.get(
    "/{project_id}/releases",
    response_model=ProjectReleases,
    response_model_exclude_unset=True,
    summary="Paginated Git tags of the project's repository",
)
async def get_project_releases(
    project_id: str,
    ref: Optional[str] = None,
    limit: int = Query(default=9, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    include_total: bool = Query(default=True),
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Get paginated Git releases/tags for a project.
    For Type-2 projects, uses parent repo with subproject file tracking, and leaves out the tags of other boards.
    A tag published from Prism names its Release Studio build and who approved it.
    """
    def _load_releases():
        project = get_project_for_role_or_404(project_id, user.role)
        repo_path, relative_path = project_outputs.repo_context(project)
        published = release_tag_builds.published_tags(project.id)
        if relative_path:
            page = get_releases_filtered(
                repo_path,
                relative_path,
                ref,
                limit,
                offset,
                include_total,
                published,
            )
        else:
            page = get_releases(
                project.path,
                ref,
                limit,
                offset,
                include_total,
                published,
            )
        return {**page, "releases": release_tag_builds.with_builds(project.id, page["releases"])}

    return await asyncio.to_thread(_load_releases)

@router.get(
    "/{project_id}/releases/forge",
    response_model=ProjectReleasesOnForge,
    summary="Whether GitHub or GitLab still has the releases published from Prism",
)
async def get_project_forge_releases(
    project_id: str,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Ask the project's forge about every release published from Prism.
    Answers are kept for a minute. Tags made by hand are not listed.
    """
    def _load():
        row = authorized_project(user, project_id)
        return release_tag_builds.forge_releases(project_id, str(row.get("repo_url") or ""))

    return {"releases": await asyncio.to_thread(_load)}

@router.get("/{project_id}/commits/distance", response_model=CommitDistance, summary="How many commits behind a revision is")
async def get_project_commit_distance(
    project_id: str,
    commit: str,
    ref: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Count how many commits behind HEAD the requested commit is.
    For Type-2 projects, only commits affecting the subproject path are counted.
    """
    def _load_distance():
        project = get_project_for_role_or_404(project_id, user.role)
        repo_path, relative_path = project_outputs.repo_context(project)
        return get_commit_distance(repo_path, commit, relative_path, ref)

    commits_behind = await asyncio.to_thread(_load_distance)
    return {"commits_behind": commits_behind}

@router.get("/{project_id}/commits", response_model=ProjectCommits, summary="Paginated commit history of the project")
async def get_project_commits(
    project_id: str,
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    ref: Optional[str] = None,
    include_total: bool = Query(default=True),
    folder: Optional[str] = Query(default=None, description="A folder, from the top of the repository"),
    containing: Optional[str] = Query(
        default=None, description="Return the page with this commit (a full hash), whatever the offset"
    ),
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Get paginated commits for a project.
    For Type-2 projects, shows only commits affecting the subproject.
    The list goes on through renames and moves of the project file: a commit from
    before one has ``earlier_project_file``, and the project cannot be opened there.
    ``head`` is the checkout's HEAD, which a filtered or ``ref`` page may not list.
    With ``folder``, only the commits that changed it, under the name it has now.
    It can be outside the project's, without what the caller cannot see there.
    """
    def _load_commits():
        project = get_project_for_role_or_404(project_id, user.role)
        repo_path, history = project_outputs.history_context(project)
        if folder:
            history = _history_of_folder(project, history, folder, ref, user.role)
        return get_commits_page_with_head(
            repo_path,
            limit=limit,
            ref=ref,
            offset=offset,
            include_total=include_total,
            history=history,
            containing=containing,
            etag_matches_fn=lambda tag: etag_matches(request, tag),
        )

    etag, page = await asyncio.to_thread(_load_commits)
    cache_headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if page is None:
        return Response(status_code=304, headers=cache_headers)
    response.headers.update(cache_headers)
    return page


def _history_of_folder(
    project: project_service.Project, history: ProjectHistory, folder: str, ref: Optional[str], role: Role
) -> ProjectHistory:
    path = posixpath.normpath(folder.replace("\\", "/")).strip("/")
    inside = project_outputs.project_location(project).relative_path
    leaves = path == ".." or path.startswith("../")
    if not leaves and inside and path != inside and not is_within(path, inside):
        return project_files.folder_history(project, ref, path, role)
    if leaves or project_files.hidden_from(project, role)(path):
        raise HTTPException(status_code=404, detail="Folder not found")
    return replace(history, folder="" if path == "." else path)


def _moved_from(project: project_service.Project, commit: str, ref: Optional[str]) -> tuple[str, ...]:
    """Where the project was at ``commit``, if the history of ``ref`` says it was in another folder."""

    if not ref:
        return ()
    repo_path, history = project_outputs.history_context(project)
    _sha, scope = project_history_at(repo_path, ref, history)
    return scope.moved_from(resolve_commit_sha(repo_path, commit), history.relative_path)


def _commit_summary_etag(commit_sha: str, relative_path: Optional[str], moved_from: tuple[str, ...]) -> str:
    scope_hash = hashlib.sha256("\0".join([relative_path or "", *moved_from]).encode("utf-8")).hexdigest()[:12]
    return f'"commit-summary-2-{commit_sha.lower()}-{scope_hash}"'


@router.get(
    "/{project_id}/commits/{commit_hash}/summary",
    response_model=ProjectCommitSummary,
    summary="Files changed in one commit",
)
async def get_project_commit_summary(
    project_id: str,
    commit_hash: str,
    request: Request,
    response: Response,
    ref: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Return files changed in a commit using Git's exact line statistics and
    explicit first-parent semantics.
    For Type-2 projects, the file list is scoped to the subproject path. With
    ``ref``, the revision whose history lists the commit, it also has the files
    of a project that was in another folder then.
    """
    cache_headers = revision_cache_headers(commit_hash)

    def _load_summary():
        project = get_project_for_role_or_404(project_id, user.role)
        repo_path, relative_path = project_outputs.repo_context(project)
        moved_from = _moved_from(project, commit_hash, ref)
        if _FULL_SHA_RE.fullmatch(commit_hash) and request.headers.get("if-none-match"):
            resolved_sha = resolve_commit_sha(repo_path, commit_hash)
            etag = _commit_summary_etag(resolved_sha, relative_path, moved_from)
            if etag_matches(request, etag):
                return etag, None
        summary = get_commit_file_summary(repo_path, commit_hash, relative_path, moved_from)
        etag = _commit_summary_etag(str(summary["compare_commit"]), relative_path, moved_from)
        if etag_matches(request, etag):
            return etag, None
        present = [file["path"] for file in summary["files"] if file["status"] != "removed"]
        outside = project_schematics.outside_design(project_id, str(summary["compare_commit"]), present)
        files = [{**file, "outside_design": file["path"] in outside} for file in summary["files"]]
        return etag, {**summary, "files": files}

    etag, summary = await asyncio.to_thread(_load_summary)
    headers = {**cache_headers, "ETag": etag}
    if summary is None:
        return Response(status_code=304, headers=headers)
    response.headers.update(headers)
    return summary


@router.get(
    "/{project_id}/commits/{commit_hash}/file",
    responses={200: {"description": "The file's bytes at that commit.", "content": {"*/*": {}}}},
    summary="Serve one file from a commit",
)
async def get_project_commit_file(
    project_id: str,
    request: Request,
    commit_hash: str,
    path: str,
    ref: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Serve one file from a commit as inline content, keyed by the repo-relative
    path the commit summary returns for the same ``ref``. Used to open non-CAD files (PDFs, images)
    in the browser's own viewer rather than routing them to the visualizer.

    The mime type is guessed from the name, so a PDF is served as
    application/pdf and the browser opens it inline. History only opens this
    endpoint for PDF, CSV, text, and markdown; CAD files go to the visualizer.
    """
    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        return _commit_file_response_for_project(project, commit_hash, path, ref, user.role)

    def _open_report():
        project = get_project_for_role_or_404(project_id, user.role)
        folder = project_outputs.repo_context(project)[1] or "."
        page = posixpath.relpath(posixpath.join("/", path), posixpath.join("/", folder))
        return _report_redirect(project, page, commit_hash, request, user.role)

    return await asyncio.to_thread(_open_report) or await run_large_read(_load)


def _commit_file_response_for_project(
    project: project_service.Project, commit_hash: str, path: str, ref: Optional[str], role: Role
):
    repo_path, relative_path = project_outputs.repo_context(project)

    # The summary path is already repo-relative (it includes the subproject
    # prefix for Type-2 projects), so read it against the repo root with no
    # extra prefix. Confine it to the project's own subtree so one subproject
    # cannot read a sibling's files out of the shared parent repo.
    normalized = posixpath.normpath(path).lstrip("/")
    if normalized.startswith("..") or normalized == ".":
        raise HTTPException(status_code=400, detail="Invalid file path")
    if relative_path:
        prefix = f"{posixpath.normpath(relative_path).strip('/')}/"
        if not (normalized + "/").startswith(prefix) and not _is_moved_file(project, commit_hash, normalized, ref):
            raise HTTPException(status_code=404, detail="File not found")

    commit_file = file_service.read_file_from_commit(
        repo_path,
        commit_hash,
        normalized,
        not_found_detail="File not found",
    )
    if project_files.hidden_from(project, role)(commit_file.path):
        raise HTTPException(status_code=404, detail="File not found")
    return commit_file_response(commit_file, inline=True)


def _is_moved_file(project: project_service.Project, commit: str, path: str, ref: Optional[str]) -> bool:
    """Whether the commit summary lists ``path`` although it is outside the project's folder today."""

    moved_from = _moved_from(project, commit, ref)
    if not moved_from:
        return False
    repo_path, relative_path = project_outputs.repo_context(project)
    files = get_commit_file_summary(repo_path, commit, relative_path, moved_from)["files"]
    return any(file["path"] == path for file in files)


@router.head(
    "/{project_id}/ibom",
    include_in_schema=False,
)
async def head_project_ibom(
    project_id: str,
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """Lightweight existence probe for the Assembly Assistant tab without extracting or gzipping iBOM HTML."""

    project = await asyncio.to_thread(get_project_for_role_or_404, project_id, user.role)

    def _exists() -> bool:
        if commit:
            config = project_outputs.path_config_at(project, commit)
            design_dir = project_outputs.output_dir_in(config, "design")
            files = project_outputs.list_commit_files(project, commit, design_dir)
            return any(
                not item.is_dir
                and "/" not in item.path
                and "ibom" in item.name.lower()
                and item.name.lower().endswith(".html")
                for item in files
            )
        return project_service.find_ibom_file(project.path) is not None

    if not await asyncio.to_thread(_exists):
        raise HTTPException(status_code=404, detail="iBoM not found")
    return Response(status_code=200, headers=revision_cache_headers(commit))


@router.get(
    "/{project_id}/ibom",
    responses={200: {"description": "The interactive BOM page.", "content": {"text/html": {}}}},
    summary="The project's interactive BOM",
)
async def get_project_ibom(
    project_id: str,
    request: Request,
    commit: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    project = await asyncio.to_thread(get_project_for_role_or_404, project_id, user.role)
    return await run_large_read(_ibom_response, project, commit, request)


def _ibom_response(project: project_service.Project, commit: Optional[str], request: Request):
    if commit:
        config = project_outputs.path_config_at(project, commit)
        commit_file = _find_commit_ibom(project, commit, config)
        return ibom_page_response(
            request, lambda: commit_file.content, commit_file.blob_sha, revision_cache_headers(commit)
        )

    path = project_service.find_ibom_file(project.path)
    if not path:
        raise HTTPException(status_code=404, detail="iBoM not found")
    page = Path(path)
    stat = page.stat()
    return ibom_page_response(
        request, page.read_bytes, f"{stat.st_mtime_ns}-{stat.st_size}", {"Cache-Control": "private, max-age=60"}
    )


# Path Configuration Endpoints

@router.get("/{project_id}/config", response_model=ProjectPathConfig, summary="The project's path configuration and resolved paths")
def get_project_config(project_id: str, user: AuthenticatedUser = Depends(require_viewer)):
    """
    Get path configuration for a project.
    Returns the current path configuration (from .prism.json or auto-detected).
    """
    project = get_project_for_role_or_404(project_id, user.role)
    
    anchor = project_service.project_anchor(project)
    config = project_service.path_config_for(project)
    resolved = project_service.resolved_paths_for(project, config)
    explicit_config = path_config_service._load_prism_config(
        project.path, anchor
    ) or project_settings_service.stored_settings(project.path, anchor)
    effective_config = config.model_copy(deep=True)
    if not effective_config.project_name:
        effective_config.project_name = project.display_name
    if not effective_config.description:
        effective_config.description = project.description
    
    return {
        "config": effective_config.model_dump(),
        "resolved": resolved.model_dump(),
        "source": "explicit" if explicit_config else "auto-detected"
    }


@router.post(
    "/{project_id}/detect-paths",
    dependencies=[Depends(require_designer)],
    response_model=DetectedPaths,
    summary="Auto-detect a project's paths without saving them",
)
def detect_project_paths(project_id: str, user: AuthenticatedUser = Depends(require_viewer)):
    """
    Run auto-detection on project paths.
    Returns detected paths without saving them.
    """
    project = get_project_for_role_or_404(project_id, user.role)
    
    detected = path_config_service.detect_paths(
        project.path, anchor=project_service.project_anchor(project)
    )
    
    return {
        "detected": detected.model_dump(),
        "validation": path_config_service.validate_config(project.path, detected)
    }


@router.put(
    "/{project_id}/config",
    dependencies=[Depends(require_designer)],
    response_model=ProjectConfigSaved,
    summary="Save a project's path configuration",
)
def update_project_config(
    project_id: str,
    config: PathConfig,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Update path configuration for a project.
    Stores it in the workspace database; the checkout is never written.
    """
    project = get_project_for_role_or_404(project_id, user.role)

    if config.project_name is not None:
        normalized_name = config.project_name.strip()
        config.project_name = normalized_name or None

    if config.description is not None:
        normalized_description = config.description.strip()
        config.description = normalized_description or f"Project {project.name}"
    
    # Validate the config before saving
    validation = path_config_service.validate_config(project.path, config)
    
    # Save the configuration
    project_service.save_path_config_for(project, config)

    # Clear cache to ensure fresh resolution
    path_config_service.clear_config_cache(project.path)
    file_service.invalidate_file_listing_cache()

    # Get resolved paths
    resolved = project_service.resolved_paths_for(project, config)
    
    return {
        "config": config.model_dump(),
        "resolved": resolved.model_dump(),
        "validation": validation
    }


class ProjectNameRequest(BaseModel):
    display_name: str


class ProjectDescriptionRequest(BaseModel):
    description: str


@router.put(
    "/{project_id}/name",
    dependencies=[Depends(require_designer)],
    response_model=ProjectNameUpdated,
    summary="Rename the project's display name",
)
async def update_project_name(
    project_id: str,
    request: ProjectNameRequest,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Update the display name for a project (stored in Prism, not the checkout).
    """
    display_name = request.display_name.strip()
    if not display_name:
        raise HTTPException(status_code=400, detail="Display name cannot be empty")

    def _update():
        project = get_project_for_role_or_404(project_id, user.role)
        try:
            project_settings_service.merge_fields(
                project,
                {"project_name": display_name},
                display_name=display_name,
            )
        except ValueError as exc:
            raise HTTPException(status_code=404, detail="Project not found") from exc

    await asyncio.to_thread(_update)
    
    return {
        "display_name": display_name,
        "message": "Project name updated successfully"
    }


@router.put(
    "/{project_id}/description",
    dependencies=[Depends(require_designer)],
    response_model=ProjectDescriptionUpdated,
    summary="Update the project's description",
)
async def update_project_description(
    project_id: str,
    request: ProjectDescriptionRequest,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """
    Update project description in project registry.
    """
    def _update() -> str:
        project = get_project_for_role_or_404(project_id, user.role)
        next_description = request.description.strip()
        if not next_description:
            next_description = f"Project {project.name}"
        try:
            project_settings_service.merge_fields(
                project,
                {"description": next_description},
                description=next_description,
            )
        except ValueError as exc:
            raise HTTPException(status_code=404, detail="Project not found") from exc
        return next_description

    next_description = await asyncio.to_thread(_update)

    return {
        "description": next_description,
        "message": "Project description updated successfully"
    }
