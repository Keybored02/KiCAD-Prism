"""Response models for the routes of ``app/api/projects.py``.

MCP-06a typed the read routes and MCP-06f the write and job routes. Every model
describes the body the handler already returned and allows extra keys, so a
field added by a service still reaches the client; the handlers keep returning
their plain dictionaries.
"""

from __future__ import annotations

from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict

from app.services import file_service, path_config_service, project_service


class ProjectSearchHit(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    id: str
    name: str
    description: str
    parent_repo: Optional[str]
    sub_path: Optional[str]
    last_modified: str
    last_synced_at: Optional[str]
    thumbnail_url: Optional[str]


class ProjectSearchResults(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    results: List[ProjectSearchHit]


class ProjectBranch(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    name: str
    ref: str
    source: str
    is_current: bool
    hash: str
    commit: str
    author: str
    email: str
    date: str
    message: str


class ProjectBranches(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    branches: List[ProjectBranch]
    current_branch: Optional[str]
    default_ref: Optional[str]


class DocFileContent(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    content: str
    path: str


class ProjectReleaseApproval(BaseModel):
    """Who approved a published build, as ``designer`` or ``qa``."""

    slot: str
    actor: str
    approved_at: str


class ProjectReleaseBuild(BaseModel):
    """The Release Studio build a tag was published from."""

    build_id: str
    published_by: str
    published_at: str
    #: The release on GitHub or GitLab, as recorded when it was published. It can have been deleted
    #: there since: ``/releases/forge`` says so.
    forge_url: str
    approvals: List[ProjectReleaseApproval]


class ProjectRelease(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    tag: str
    commit_hash: str
    full_hash: str
    date: str
    message: str
    # Only a Type-2 page counts the subproject's files a tag changed.
    subproject_files_changed: Optional[int] = None
    #: None for a tag this project did not publish from Prism, or that has moved to another commit since.
    build: Optional[ProjectReleaseBuild]


class ProjectReleases(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    releases: List[ProjectRelease]
    total: Optional[int]
    has_more: bool
    limit: int
    offset: int
    resolved_ref_sha: Optional[str] = None


class ProjectReleaseOnForge(BaseModel):
    """A release published from Prism, and whether GitHub or GitLab still has it."""

    tag: str
    #: ``unknown`` when the forge could not tell: no token, no access, or no answer.
    state: Literal["present", "deleted", "unknown"]
    #: Its page there. Empty when it was deleted.
    url: str


class ProjectReleasesOnForge(BaseModel):
    releases: List[ProjectReleaseOnForge]


class CommitKicadChanges(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    sch: int
    pcb: int
    pro: int
    other: int


class DocFileChange(BaseModel):
    """The newest commit that changed a document."""

    #: The document, from the top of the repository.
    path: str
    full_hash: str
    author: str
    date: str


class DocFileItem(file_service.FileItem):
    #: None for a folder, and for a file that is not in Git.
    last_change: Optional[DocFileChange]


class ProjectCommit(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    hash: str
    full_hash: str
    author: str
    email: str
    date: str
    message: str
    kicad_changes: CommitKicadChanges
    #: The project file's name in this commit, when it was not today's. A KiCad 5 one, a ``.pro``, cannot be opened.
    earlier_project_file: Optional[str]
    #: The folder of the project file in this commit. Two commits compare only when it is the same.
    project_folder: Optional[str] = None


class ProjectCommits(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    commits: List[ProjectCommit]
    total: Optional[int]
    has_more: bool
    limit: int
    offset: int
    resolved_ref_sha: str
    head: Optional[str]


class CommitDistance(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    commits_behind: int


class CommitFileChange(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    path: str
    filename: str
    status: str
    additions: Optional[int]
    deletions: Optional[int]
    #: A schematic that is not a sheet of the project's design, such as a simulation circuit.
    outside_design: bool = False


class ProjectCommitSummary(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    files: List[CommitFileChange]
    base_commit: Optional[str]
    compare_commit: str
    parent_count: int
    comparison_basis: str


class OutputFileCommit(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    hash: str
    author: str
    date: str
    message: str


class OutputFileProvenance(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    #: As in the listing of the same folder.
    path: str
    #: The commit that gave the file the content it has. Null when a shallow clone does not have it.
    commit: Optional[str]
    #: The newest change to a schematic or layout that ``commit`` does not have. Null when it has them all.
    outdated_by: Optional[str]


class ProjectOutputProvenance(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    resolved_commit: str
    files: List[OutputFileProvenance]
    #: The commits that ``files`` names, newest first.
    commits: List[OutputFileCommit]


class ProjectPathConfig(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    config: path_config_service.PathConfig
    resolved: path_config_service.ResolvedPaths
    source: str


class ProjectOverview(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    project: project_service.Project
    readme: Optional[str]


class JobStarted(BaseModel):
    """A route that queued a job and reported the status the service chose."""

    model_config = ConfigDict(extra="allow", populate_by_name=True)

    job_id: str
    status: str


class SyncQueued(JobStarted):
    """The sync route adds how the queueing went, not just the id."""

    message: str


class WorkflowQueued(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    job_id: str


class ImportAccessHelp(BaseModel):
    """What to do about a repository Prism cannot read."""

    model_config = ConfigDict(extra="allow", populate_by_name=True)

    forge: str
    deploy_key_url: Optional[str]
    account_key_url: Optional[str]
    instructions: str
    public_key: Optional[str]
    fingerprint: Optional[str]
    key_exists: bool
    host: str
    host_trusted: bool


class ThumbnailQueued(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    status: str
    job_id: str
    message: str


class ThumbnailsQueued(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    status: str
    job_ids: List[str]
    count: int
    message: str


class ThumbnailUploaded(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    status: str
    thumbnail_source: str
    message: str


class ThumbnailCleared(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    status: str
    thumbnail_source: str
    # Absent the render is already there; present, one was queued to replace it.
    job_id: Optional[str]
    message: str


class ProjectDeleted(BaseModel):
    """A removed project and what happened to its files and repository."""

    model_config = ConfigDict(extra="allow", populate_by_name=True)

    message: str
    removed_files: bool
    repository_deleted: bool
    # Only set when part of the deletion could not complete.
    warning: Optional[str] = None


class PathConfigValidation(BaseModel):
    """A path configuration checked against the project on disk."""

    model_config = ConfigDict(extra="allow", populate_by_name=True)

    valid: bool
    errors: List[str]
    warnings: List[str]
    # Field name to the absolute path it resolved to.
    resolved: Dict[str, str]


class DetectedPaths(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    detected: path_config_service.PathConfig
    validation: PathConfigValidation


class ProjectConfigSaved(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    config: path_config_service.PathConfig
    resolved: path_config_service.ResolvedPaths
    validation: PathConfigValidation


class ProjectNameUpdated(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    display_name: str
    message: str


class ProjectDescriptionUpdated(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    description: str
    message: str


__all__ = [
    "CommitDistance",
    "CommitFileChange",
    "CommitKicadChanges",
    "DetectedPaths",
    "DocFileChange",
    "DocFileContent",
    "DocFileItem",
    "ImportAccessHelp",
    "JobStarted",
    "PathConfigValidation",
    "ProjectBranch",
    "ProjectBranches",
    "ProjectCommit",
    "ProjectCommitSummary",
    "ProjectCommits",
    "ProjectConfigSaved",
    "ProjectDeleted",
    "ProjectDescriptionUpdated",
    "ProjectNameUpdated",
    "ProjectOverview",
    "ProjectPathConfig",
    "ProjectRelease",
    "ProjectReleaseApproval",
    "ProjectReleaseBuild",
    "ProjectReleaseOnForge",
    "ProjectReleases",
    "ProjectReleasesOnForge",
    "ProjectSearchHit",
    "ProjectSearchResults",
    "SyncQueued",
    "ThumbnailCleared",
    "ThumbnailQueued",
    "ThumbnailUploaded",
    "ThumbnailsQueued",
    "WorkflowQueued",
]


class CommentsSourceRelativeUrls(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    list_url: str
    patch_url_template: str
    reply_url_template: str
    delete_url_template: str


class ProjectCommentsSourceUrls(BaseModel):
    """The helper URLs a KiCad comments source needs for one project."""

    model_config = ConfigDict(extra="allow", populate_by_name=True)

    project_id: str
    project_name: str
    base_url: Optional[str]
    list_url: str
    patch_url_template: str
    reply_url_template: str
    delete_url_template: str
    relative: CommentsSourceRelativeUrls
