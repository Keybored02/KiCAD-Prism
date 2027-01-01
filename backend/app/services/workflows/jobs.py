"""The two jobs behind a workflow: one runs its steps, the other commits its files.

Running takes minutes and only reads a commit, so it doesn't lock the
repository. Its files go in a zip that stays for ``KEEP_DAYS``. The commit job
takes the lock, writes that zip into the project and pushes.
"""

from __future__ import annotations

import hashlib
import json
import zipfile
from collections.abc import Mapping, Sequence
from functools import partial
from pathlib import Path
from typing import Any

from app.core.errors import Conflict, Invalid, NotFound
from app.services import project_revision, project_service
from app.services.design_bundle.errors import DesignDataFailed, DesignDataPending
from app.services.job_artifact_service import job_artifacts
from app.services.job_kinds import JobKind, JobSubject, repository_lock
from app.services.job_runtime import JobContext, JobResult, JobWaiting, PermanentJobError
from app.services.job_service import jobs
from app.services.output_runner.client import OutputRunner, RunnerUnavailable
from app.services.output_runner.handover import DoesNotFit
from app.services.plugins import use as plugins
from app.services.variant_catalog_service import discover_variant_catalog
from app.services.workflows import builtin, output_folder, store
from app.services.workflows.definition import (
    OptionValue,
    WorkflowDefinition,
    check,
    check_turned_off,
    check_values,
)
from app.services.workflows.run import Report, WorkflowRun, changed_files
from app.services.workflows.source import stage
from app.services.workspace_connection import connect
from app.services.workspace_service import workspace

RUN, COMMIT = "workflow_run", "workflow_commit"
KEEP_DAYS = 7
#: The job's row names this many files. The zip has all of them.
MAX_LISTED = 500
_ENDED = {"completed", "failed", "cancelled"}


# -- start --------------------------------------------------------------------


def start(
    project: Mapping[str, Any],
    definition: WorkflowDefinition,
    *,
    workflow: str = "",
    version: int = 0,
    options: Mapping[str, OptionValue] | None = None,
    variants: Sequence[str] = (),
    turned_off: Sequence[str] = (),
    after_run: str = "download",
    trial: bool = False,
    branch: str = "",
    commit: str = "HEAD",
    until: str = "",
    twice: bool = False,
    by: str,
    author: str,
) -> str:
    """Queue a run and return its job. The same request while one is waiting or running returns that one."""

    store.check_files(definition)
    if until and until not in {step.id for step in definition.steps}:
        raise Invalid(f"The workflow has no step {until}")
    check_turned_off(definition, turned_off)
    commit = _commit_id(project, commit)
    payload = {
        "project_id": project["id"],
        "project_file_rel": str(project.get("project_file_rel") or ""),
        "workflow": workflow,
        "version": version,
        "definition": definition.model_dump(mode="json"),
        "plugins": plugins.used_by(definition),
        "options": check_values(definition, options or {}),
        "variants": list(dict.fromkeys(variants)),
        "turned_off": sorted(turned_off),
        "after_run": after_run,
        "trial": trial,
        "branch": branch,
        "commit": commit,
        "until": until,
        "twice": twice,
        "author": author,
    }
    key = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    subject = JobSubject.of_project(project)
    return str(WORKFLOW_RUN.enqueue(payload, subject=subject, artifact_key=key, requested_by=by)["job_id"])


def _commit_id(project: Mapping[str, Any], ref: str) -> str:
    try:
        return project_revision.resolve_commit(project_revision.locate(project), ref)
    except (project_revision.RevisionNotFound, project_revision.ProjectNotInRepository) as error:
        raise NotFound("Commit not found") from error


def _branch(project: Mapping[str, Any], wanted: str) -> tuple[str, str]:
    """A branch, or the checkout's when none is named, and its latest commit."""

    head = _commit_id(project, "HEAD")
    repo = project_revision.locate(project).repo_root
    current = output_folder.checked_out(repo)
    if wanted in ("", current):
        return current, head
    ref = output_folder.branch_ref(repo, wanted)
    if not ref:
        raise NotFound(f"The project has no branch {wanted}")
    return wanted, _commit_id(project, ref)


def start_saved(
    project: Mapping[str, Any],
    workflow: str,
    *,
    options: Mapping[str, OptionValue],
    after_run: str | None,
    branch: str = "",
    commit: str = "",
    **request: Any,
) -> str:
    """Queue a saved workflow with the project's own settings under what this request chooses.

    It runs on the latest commit of ``branch``, or of the checkout's without one. The files of an older
    ``commit`` are out of date on the branch, so they are committed only when someone asks.
    """

    branch, latest = _branch(project, branch)
    commit = _commit_id(project, commit) if commit else latest
    view = store.get(project, workflow)
    settings = view["settings"]
    return start(
        project,
        store.as_used(view),
        workflow=workflow,
        version=view["version"],
        options={**settings["options"], **options},
        after_run=after_run or (settings["after_run"] if commit == latest else "download"),
        branch=branch,
        commit=commit,
        **request,
    )


def runs_as_before(project: Mapping[str, Any], workflow: str) -> bool:
    """Whether this is one of Prism's three as Prism ships it, with the jobset destination it always ran.

    Those keep the job they had, which doesn't need the output runner.
    """

    if workflow not in builtin.BUILTINS:
        return False
    view = store.get(project, workflow)
    return (
        not view["customized"]
        and view["settings"]["after_run"] == "commit"
        and store.as_used(view) == view["definition"]
        and view["definition"] != builtin.separate_steps(workflow)
    )


def commit_run(project: Mapping[str, Any], job_id: str, *, by: str, author: str) -> str:
    """Queue the commit of an ended run's files, also when some of its steps failed."""

    run = jobs.get(job_id)
    if run is None or run.get("kind") != RUN or run.get("project_id") != project["id"]:
        raise NotFound("Run not found")
    if run["payload"].get("trial"):
        raise Conflict("The files of a trial can't be committed: save the workflow and run it")
    if run.get("status") != "completed":
        raise Conflict("The run hasn't finished")
    if not (run.get("result_metadata") or {}).get("file_count") or not jobs.get_artifact_for_job(job_id):
        raise Conflict("The run has no files, or they were deleted")
    return _queue_commit(project, job_id, by=by, author=author)


def _queue_commit(project: Mapping[str, Any], run_id: str, *, by: str, author: str) -> str:
    payload = {
        "project_id": project["id"],
        "project_file_rel": str(project.get("project_file_rel") or ""),
        "run": run_id,
        "author": author,
    }
    subject = JobSubject.of_project(project)
    return str(WORKFLOW_COMMIT.enqueue(payload, subject=subject, artifact_key=run_id, requested_by=by)["job_id"])


def last_runs(project_id: str) -> list[dict[str, Any]]:
    """The newest run of each workflow while its files are kept, newest first. Trials aren't runs."""

    with connect() as conn:
        rows = conn.execute(
            """
            SELECT DISTINCT ON (workflow) id AS job_id, workflow, status, created_at, requested_by
              FROM (SELECT *, COALESCE(payload->>'workflow', payload->>'workflow_type') AS workflow FROM ws_jobs) AS runs
             WHERE project_id = %s AND kind = ANY(%s) AND created_at > now() - make_interval(days => %s)
               AND payload->>'trial' IS DISTINCT FROM 'true'
             ORDER BY workflow, created_at DESC, id
            """,
            (project_id, [RUN, project_service.KICAD_WORKFLOW.name], KEEP_DAYS),
        ).fetchall()
    return sorted(rows, key=lambda row: row["created_at"], reverse=True)


# -- run ----------------------------------------------------------------------


def _project_of(payload: Mapping[str, Any]) -> dict[str, Any]:
    row = workspace.get_project_by_id(str(payload["project_id"]))
    if not row:
        raise PermanentJobError("Project not found", code="project-not-found")
    if str(row.get("project_file_rel") or "") != payload["project_file_rel"]:
        raise PermanentJobError("The project's file changed after this was started; run it again", code="project-changed")
    return row


def check_variants(project: Any, commit: str, variants: Sequence[str]) -> None:
    """KiCad doesn't say when it doesn't know a variant."""

    wanted = {name for name in variants if name}
    if not wanted:
        return
    try:
        catalog = discover_variant_catalog(project, commit)
    except DesignDataPending as error:
        raise JobWaiting(str(error), code="design-data-pending", retry_after_seconds=30) from error
    except DesignDataFailed as error:
        raise PermanentJobError(str(error), code="design-data-failed") from error
    if unknown := wanted - {str(variant["name"]) for variant in catalog["variants"]}:
        raise PermanentJobError(f"The project has no variant {min(unknown)}", code="unknown-variant")


def run_workflow_job(context: JobContext) -> JobResult:
    payload = context.payload
    row = _project_of(payload)
    definition = check(WorkflowDefinition.model_validate(payload["definition"]))
    context.progress(stage="prepare", message="Preparing the project", percent=5, force=True)
    project = project_service.get_project_by_id(row["id"])
    check_variants(project, payload["commit"], payload["variants"])
    source = stage(project, payload["commit"], context.staging_dir / "project")
    for note in source.notes:
        print(note, flush=True)
    files = context.staging_dir / "files"
    files.mkdir()
    for file in definition.files:
        (files / file.name).write_bytes(store.file_content(definition, file.sha256)[1])

    used = payload.get("plugins") or []
    for plugin in used:
        print(f"Plugin {plugin['name']} {plugin['version']}", flush=True)
    tools = partial(plugins.stage, used) if used else None
    source = plugins.with_commands(source, used)

    def once(folder: str, first: float, last: float) -> Report:
        out = context.staging_dir / folder
        out.mkdir()
        context.progress(stage="wait", message="Waiting for the output runner", percent=first, force=True)
        with OutputRunner().workflow(
            source.root, files=files, plugins=tools, cancel=context.check_cancelled
        ) as runner:
            run = WorkflowRun(
                definition,
                source,
                runner,
                out,
                options=payload["options"],
                variants=payload["variants"],
                turned_off=payload["turned_off"],
                until=payload["until"],
                say=lambda line: print(line, flush=True),
                progress=lambda message, done: context.progress(
                    stage="run",
                    message=message,
                    percent=first + (last - first) * done,
                    payload_updates={"pipeline": run.pipeline},
                    force=True,
                ),
            )
            return run()

    twice = payload["twice"]
    try:
        report = once("kept", 10, 50 if twice else 90)
        changes = changed_files(report, once("again", 50, 90)) if twice else None
    except RunnerUnavailable as error:
        raise PermanentJobError(
            f"{error} An administrator turns it on by adding workflows to COMPOSE_PROFILES.", code="output-runner-off"
        ) from error
    except DoesNotFit as error:
        raise PermanentJobError(f"The workflow can't start: {error}", code="project-too-large") from error
    return _result(context, row, definition, report, changes)


def _result(
    context: JobContext,
    project: Mapping[str, Any],
    definition: WorkflowDefinition,
    report: Report,
    changes: list[str] | None,
) -> JobResult:
    payload = context.payload
    details = {
        **report.as_dict(),
        "workflow": payload["workflow"],
        "name": definition.name,
        "version": payload["version"],
        "branch": payload.get("branch", ""),
        "commit": payload["commit"],
        "trial": payload["trial"],
        "save_to": definition.save_to,
        "file_count": len(report.files),
        "changes": changes,
        "plugins": [{key: used[key] for key in ("name", "version")} for used in payload.get("plugins") or []],
        "commit_job_id": None,
    }
    details["files"] = details["files"][:MAX_LISTED]
    failed = [step.name for step in report.steps if step.status not in ("done", "off")]
    message = f"{len(report.files)} {'file' if len(report.files) == 1 else 'files'} made"
    if failed:
        message = f"{message}, but some steps didn't work: {', '.join(dict.fromkeys(failed))}"
    if payload["after_run"] == "commit" and report.files:
        if failed:
            message += ". Nothing was committed"
        else:
            details["commit_job_id"] = _queue_commit(
                project, context.job_id, by=str(context.job.get("requested_by") or ""), author=payload["author"]
            )
    print(message, flush=True)
    archive = context.staging_dir / "files.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as packed:
        for file in report.files:
            packed.write(context.staging_dir / "kept" / file.path, file.path)
    artifact = job_artifacts.prepare_file(
        context, archive, kind=RUN, artifact_key=context.job_id, media_type="application/zip"
    )
    return JobResult(message=message, details=details, artifact=artifact)


# -- commit -------------------------------------------------------------------


def commit_workflow_job(context: JobContext) -> JobResult:
    payload = context.payload
    row = _project_of(payload)
    run = jobs.get(payload["run"]) or {}
    if run and run.get("status") not in _ENDED:
        raise JobWaiting("The run is finishing", code="run-finishing", retry_after_seconds=2)
    artifact = jobs.get_artifact_for_job(payload["run"]) if run.get("status") == "completed" else None
    archive = job_artifacts.store.contains(str(artifact["object_path"])) if artifact else None
    if archive is None or not archive.is_file():
        raise PermanentJobError("The run's files aren't there anymore", code="files-gone")
    details = run["result_metadata"]
    context.progress(stage="commit", message="Committing the files", percent=30, force=True)
    try:
        done = output_folder.commit_files(
            project_service.get_project_by_id(row["id"]),
            details["save_to"],
            Path(archive),
            f"Generated {details['name']} outputs from {details['commit'][:7]} by {payload['author']}",
            branch=details.get("branch", ""),
        )
    except output_folder.CannotSave as error:
        raise PermanentJobError(str(error), code="cannot-save") from error
    for line in (done.message, *done.notes):
        print(line, flush=True)
    return JobResult(
        message=done.message,
        details={"generated_commit": done.commit, "folder": done.folder, "pushed": done.pushed, "notes": done.notes},
    )


def forget_old_files() -> int:
    """Drop the zips past ``KEEP_DAYS``. The next collection deletes their bytes."""

    with connect() as conn:
        return conn.execute(
            "DELETE FROM ws_artifacts WHERE kind = %s AND created_at < now() - make_interval(days => %s)",
            (RUN, KEEP_DAYS),
        ).rowcount


WORKFLOW_RUN = JobKind(
    RUN, run_workflow_job, resources={"prism_worker": 1, "output_runner": 1}, max_attempts=1
)
WORKFLOW_COMMIT = JobKind(
    COMMIT, commit_workflow_job, resources={"prism_worker": 1}, lock=repository_lock("write"), max_attempts=1
)
JOB_KINDS = (WORKFLOW_RUN, WORKFLOW_COMMIT)
