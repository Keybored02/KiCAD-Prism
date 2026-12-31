"""Workflows in the database: versions, sharing, project settings, uploaded files.

A project sees Prism's three workflows, its own, and those an administrator
shared. A built-in one has no row until the project changes it, so its version
is 0 and its steps follow the project's jobset. Every save adds a version.

The caller checks who may see or change the project's workflows. ``admin`` says
whether it may also change a shared one: that is known only once the row is locked.
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from typing import Any

from psycopg import errors as pg
from psycopg.types.json import Json, Jsonb

from app.core import preconditions
from app.core.errors import Conflict, Forbidden, Invalid, NotFound, StaleVersion
from app.services import project_service
from app.services.workflows import builtin
from app.services.workflows.definition import WorkflowDefinition, check, check_file_name, check_values, usable_values
from app.services.workspace_connection import connect

ETAG_KIND, SETTINGS_KIND = "workflow", "workflow-settings"
MAX_FILE_BYTES, MAX_FILES_BYTES = 5 * 1024 * 1024, 20 * 1024 * 1024
MAX_PER_PROJECT = 100
DEFAULT_SETTINGS: Mapping[str, Any] = {
    "options": {},
    "after_run": "commit",
    "save_to": "",
    "hidden": False,
}
_EDITORS_KEY = "workflow_editors"

_SELECT = """
    SELECT w.id, w.project_id, w.builtin, w.version, w.shared, v.definition, v.created_at, v.created_by
      FROM ws_workflows w JOIN ws_workflow_versions v ON v.workflow_id = w.id AND v.version = w.version
"""


def jobset_of(project: Mapping[str, Any]) -> builtin.Jobset | None:
    return builtin.read_jobset(project_service.resolved_paths_for(project).jobset_path)


# -- read -------------------------------------------------------------------


def listing(project: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Every workflow of a project: Prism's three, its own by name, then the shared ones."""

    project_id, jobset = project["id"], jobset_of(project)
    with connect() as conn:
        rows = conn.execute(
            f"{_SELECT} WHERE (w.project_id = %s OR w.shared) AND w.removed_at IS NULL ORDER BY lower(w.name), w.id",
            (project_id,),
        ).fetchall()
        chosen = {
            row["workflow"]: row
            for row in conn.execute(
                "SELECT workflow, settings, row_version FROM ws_workflow_settings WHERE project_id = %s", (project_id,)
            )
        }
        others = conn.execute(
            """
            SELECT s.workflow, count(*) AS projects
              FROM ws_workflow_settings s JOIN ws_workflows w ON w.id = s.workflow
             WHERE w.shared AND s.project_id IS DISTINCT FROM w.project_id AND NOT (s.settings->>'hidden')::boolean
             GROUP BY s.workflow
            """
        ).fetchall()
        here = _here(conn, (file["sha256"] for row in rows for file in (row["definition"] or {}).get("files", ())))
    used = {row["workflow"]: row["projects"] for row in others}
    own = {row["builtin"]: row for row in rows if row["builtin"]}
    ordered = [own.get(kind) or _untouched(project_id, kind) for kind in builtin.BUILTINS]
    ordered += sorted((row for row in rows if not row["builtin"]), key=lambda row: row["project_id"] != project_id)
    return [_view(row, project_id, jobset, chosen.get(_key(row)), used.get(row["id"], 0), here) for row in ordered]


def as_used(view: Mapping[str, Any]) -> WorkflowDefinition:
    """A project's workflow with the folder that the project chose for its files."""

    folder = view["settings"]["save_to"]
    return view["definition"].model_copy(update={"save_to": folder}) if folder else view["definition"]


def get(project: Mapping[str, Any], workflow: str) -> dict[str, Any]:
    for view in listing(project):
        if view["id"] == workflow:
            return view
    raise NotFound("Workflow not found")


def versions(project: Mapping[str, Any], workflow: str) -> list[dict[str, Any]]:
    """Newest first. ``default`` marks a built-in one going back to Prism's version."""

    with connect() as conn:
        row = _find(conn, project["id"], workflow)
        return conn.execute(
            """
            SELECT version, created_at, created_by, definition IS NULL AS "default"
              FROM ws_workflow_versions WHERE workflow_id = %s ORDER BY version DESC
            """,
            (row["id"],),
        ).fetchall()


def version(project: Mapping[str, Any], workflow: str, number: int) -> WorkflowDefinition:
    with connect() as conn:
        row = _find(conn, project["id"], workflow)
        found = conn.execute(
            "SELECT definition FROM ws_workflow_versions WHERE workflow_id = %s AND version = %s", (row["id"], number)
        ).fetchone()
    if found is None and not (row["builtin"] and number == 0):
        raise NotFound(f"The workflow has no version {number}")
    return _definition({**row, "definition": found and found["definition"]}, lambda: jobset_of(project))


# -- write ------------------------------------------------------------------


def create(project_id: str, definition: WorkflowDefinition, *, by: str) -> str:
    """The new workflow's id."""

    definition, workflow_id = check(definition), uuid.uuid4().hex
    with connect() as conn:
        count = conn.execute(
            "SELECT count(*) AS n FROM ws_workflows WHERE project_id = %s AND removed_at IS NULL", (project_id,)
        ).fetchone()["n"]
        if count >= MAX_PER_PROJECT:
            raise Conflict(f"A project can have {MAX_PER_PROJECT} workflows")
        _check_name(conn, project_id, definition.name)
        _insert(conn, workflow_id, project_id, None, definition.name)
        _add_version(conn, workflow_id, 1, definition, by)
    return workflow_id


def update(
    project_id: str, workflow: str, definition: WorkflowDefinition, *, expected: int, by: str, admin: bool
) -> None:
    definition = check(definition)
    with connect() as conn:
        row = _locked(conn, project_id, workflow, expected, admin)
        _check_name(conn, row["project_id"], definition.name, but=workflow)
        _save(conn, row, definition, by)


def reset(project_id: str, workflow: str, *, expected: int, by: str) -> None:
    """Back to Prism's version. The project's own versions stay in the history."""

    with connect() as conn:
        row = _locked(conn, project_id, workflow, expected, False)
        if not row["builtin"]:
            raise Conflict("Only Prism's own workflows have a default")
        if row["definition"] is not None:
            _save(conn, row, None, by)


def remove(project_id: str, workflow: str, *, expected: int, admin: bool) -> None:
    with connect() as conn:
        row = _locked(conn, project_id, workflow, expected, admin)
        if row["builtin"]:
            raise Conflict("Prism's own workflows can be hidden, not removed")
        conn.execute("UPDATE ws_workflows SET removed_at = now() WHERE id = %s", (row["id"],))
        conn.execute("DELETE FROM ws_workflow_settings WHERE workflow = %s", (row["id"],))


def share(project_id: str, workflow: str, shared: bool, *, expected: int) -> None:
    """Offer a workflow to every project, or stop. The version is the one the administrator read."""

    with connect() as conn:
        row = _locked(conn, project_id, workflow, expected, True)
        if row["builtin"]:
            raise Conflict("Every project already has Prism's own workflows. Duplicate it to share a changed one")
        if not shared and row["project_id"] is None:
            raise Conflict("The project it was written in is gone, so it can only be removed")
        name = WorkflowDefinition.model_validate(row["definition"]).name
        if (
            shared
            and conn.execute(
                "SELECT 1 FROM ws_workflows WHERE shared AND removed_at IS NULL AND lower(name) = lower(%s) AND id <> %s",
                (name, row["id"]),
            ).fetchone()
        ):
            raise Conflict(f"A shared workflow is already named {name}")
        conn.execute("UPDATE ws_workflows SET shared = %s WHERE id = %s", (shared, row["id"]))


def save_settings(
    project_id: str,
    workflow: str,
    settings: Mapping[str, Any],
    definition: WorkflowDefinition,
    *,
    expected: int,
    by: str,
) -> None:
    """What this project chose: option values, what happens to the files, releases, hidden."""

    values = {**settings, "options": check_values(definition, settings["options"])}
    with connect() as conn:
        _find(conn, project_id, workflow, lock=True)
        saved = conn.execute(
            """
            INSERT INTO ws_workflow_settings AS s (project_id, workflow, settings, updated_by)
            SELECT %(project)s, %(workflow)s, %(settings)s, %(by)s
             WHERE %(expected)s = 0 OR EXISTS (
                   SELECT 1 FROM ws_workflow_settings WHERE project_id = %(project)s AND workflow = %(workflow)s)
            ON CONFLICT (project_id, workflow) DO UPDATE
                SET settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = now(), row_version = s.row_version + 1
              WHERE s.row_version = %(expected)s
            RETURNING row_version
            """,
            {"project": project_id, "workflow": workflow, "settings": Jsonb(values), "by": by, "expected": expected},
        ).fetchone()
        if saved is None:
            current = conn.execute(
                "SELECT row_version FROM ws_workflow_settings WHERE project_id = %s AND workflow = %s",
                (project_id, workflow),
            ).fetchone()
            etag = preconditions.etag(SETTINGS_KIND, workflow, current["row_version"] if current else 0)
            raise StaleVersion("The workflow's settings changed; reload them", headers={"ETag": etag})


# -- files ------------------------------------------------------------------


def add_file(name: str, content: bytes) -> dict[str, Any]:
    """Keep an upload. One that no saved workflow names within a day is dropped."""

    check_file_name(name)
    if len(content) > MAX_FILE_BYTES:
        raise Invalid(f"{name} is larger than {MAX_FILE_BYTES // 1024 // 1024} MB")
    digest = hashlib.sha256(content).hexdigest()
    with connect() as conn:
        conn.execute(
            """
            DELETE FROM ws_workflow_files f
             WHERE uploaded_at < now() - interval '1 day' AND NOT EXISTS (
                   SELECT 1 FROM ws_workflow_versions v
                    WHERE (v.definition->'files')::jsonb @> jsonb_build_array(jsonb_build_object('sha256', f.sha256)))
            """
        )
        conn.execute(
            "INSERT INTO ws_workflow_files (sha256, content) VALUES (%s, %s) ON CONFLICT (sha256) DO UPDATE SET uploaded_at = now()",
            (digest, content),
        )
    return {"name": name, "sha256": digest, "size": len(content)}


def _here(conn: Any, digests: Iterable[str]) -> set[str]:
    """Which of these files Prism has."""

    wanted = list({digest for digest in digests if digest})
    if not wanted:
        return set()
    rows = conn.execute("SELECT sha256 FROM ws_workflow_files WHERE sha256 = ANY(%s)", (wanted,)).fetchall()
    return {row["sha256"] for row in rows}


def missing_files(definition: WorkflowDefinition) -> list[str]:
    """The names of the files that a workflow uses and Prism doesn't have."""

    if not definition.files:
        return []
    with connect() as conn:
        here = _here(conn, (file.sha256 for file in definition.files))
    return [file.name for file in definition.files if file.sha256 not in here]


def check_files(definition: WorkflowDefinition) -> None:
    """Refuse to run a workflow without one of its files."""

    if missing := missing_files(definition):
        raise Invalid(f"{definition.name} has no {', '.join(missing)}. Upload it in the workflow's Files", missing=missing)


def _keep_files(conn: Any, definition: WorkflowDefinition) -> None:
    """The definition's files count as used now, so no upload drops them. One that is missing stays missing."""

    if not definition.files:
        return
    sizes = {
        row["sha256"]: row["size"]
        for row in conn.execute(
            "UPDATE ws_workflow_files SET uploaded_at = now() WHERE sha256 = ANY(%s) RETURNING sha256, length(content) AS size",
            ([file.sha256 for file in definition.files],),
        )
    }
    if sum(sizes.get(file.sha256, 0) for file in definition.files) > MAX_FILES_BYTES:
        raise Invalid(f"A workflow can have {MAX_FILES_BYTES // 1024 // 1024} MB of files")


def file_content(definition: WorkflowDefinition, sha256: str) -> tuple[str, bytes]:
    """The name and bytes of a file ``definition`` uses."""

    name = next((file.name for file in definition.files if file.sha256 == sha256), None)
    if name is None:
        raise NotFound("The workflow has no such file")
    with connect() as conn:
        row = conn.execute("SELECT content FROM ws_workflow_files WHERE sha256 = %s", (sha256,)).fetchone()
    if row is None:
        raise NotFound(f"Prism doesn't have {name}. Upload it again")
    return name, bytes(row["content"])


def free_name(project_id: str, name: str) -> str:
    """``name``, or ``name copy``, ``name copy 2``… when a workflow of the project already has it."""

    with connect() as conn:
        taken = {found.casefold() for found in _names(conn, project_id).values()}
    base, candidate, copy = name[:110], name, 1
    while candidate.casefold() in taken:
        candidate = f"{base} copy" if copy == 1 else f"{base} copy {copy}"
        copy += 1
    return candidate


# -- who may write ----------------------------------------------------------


def only_admins_write() -> bool:
    with connect() as conn:
        row = conn.execute("SELECT value FROM ws_ops_settings WHERE key = %s", (_EDITORS_KEY,)).fetchone()
    return bool(row and row["value"] == "admins")


def set_only_admins_write(only_admins: bool, *, by: str) -> None:
    with connect() as conn:
        conn.execute(
            """
            INSERT INTO ws_ops_settings (key, value, updated_by) VALUES (%s, %s, %s)
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by
            """,
            (_EDITORS_KEY, Jsonb("admins" if only_admins else "designers"), by),
        )


# -- helpers ----------------------------------------------------------------


def _untouched(project_id: str, kind: str) -> dict[str, Any]:
    return {
        "id": None,
        "project_id": project_id,
        "builtin": kind,
        "version": 0,
        "shared": False,
        "definition": None,
        "created_at": None,
        "created_by": "",
    }


def _key(row: Mapping[str, Any]) -> str:
    """The id callers use. A built-in workflow is known by its name in every project."""

    return row["builtin"] or row["id"]


def _definition(row: Mapping[str, Any], jobset: Any) -> WorkflowDefinition:
    return (
        builtin.default(row["builtin"], jobset())
        if row["definition"] is None
        else WorkflowDefinition.model_validate(row["definition"])
    )


def _view(
    row: Mapping[str, Any],
    project_id: str,
    jobset: builtin.Jobset | None,
    chosen: Mapping[str, Any] | None,
    using: int,
    here: set[str],
) -> dict[str, Any]:
    definition, key = _definition(row, lambda: jobset), _key(row)
    saved = chosen["settings"] if chosen else {}
    settings = {key: saved.get(key, default) for key, default in DEFAULT_SETTINGS.items()}
    return {
        "id": key,
        "origin": "prism" if row["builtin"] else "project" if row["project_id"] == project_id else "shared",
        "shared": row["shared"],
        "projects_using": using,
        "customized": row["builtin"] is None or row["definition"] is not None,
        "version": row["version"],
        "updated_at": row["created_at"],
        "updated_by": row["created_by"],
        "definition": definition,
        "missing_files": [file.name for file in definition.files if file.sha256 not in here],
        "settings": {**settings, "options": usable_values(definition, settings["options"])},
        "etag": preconditions.etag(ETAG_KIND, key, row["version"]),
        "settings_etag": preconditions.etag(SETTINGS_KIND, key, chosen["row_version"] if chosen else 0),
    }


def _find(conn: Any, project_id: str, workflow: str, *, lock: bool = False) -> dict[str, Any]:
    """A workflow this project can see, or ``NotFound``."""

    where = "w.id = %s AND (w.project_id = %s OR w.shared) AND w.builtin IS NULL AND w.removed_at IS NULL"
    if workflow in builtin.BUILTINS:
        where = "w.builtin = %s AND w.project_id = %s"
    if lock:  # On its own: a join that waited for the lock would still look for the version it saw before.
        conn.execute(f"SELECT 1 FROM ws_workflows w WHERE {where} FOR UPDATE", (workflow, project_id))
    row = conn.execute(f"{_SELECT} WHERE {where}", (workflow, project_id)).fetchone()
    if row is None and workflow in builtin.BUILTINS:
        return _untouched(project_id, workflow)
    if row is None:
        raise NotFound("Workflow not found")
    return row


def _locked(conn: Any, project_id: str, workflow: str, expected: int, admin: bool) -> dict[str, Any]:
    """The same, locked, when it is still at the version the caller read."""

    row = _find(conn, project_id, workflow, lock=True)
    if row["shared"] and not admin:
        raise Forbidden("Only an administrator can change a shared workflow")
    if row["version"] != expected:
        raise StaleVersion(
            "The workflow changed; reload it", headers={"ETag": preconditions.etag(ETAG_KIND, workflow, row["version"])}
        )
    return row


def _check_name(conn: Any, project_id: str | None, name: str, *, but: str = "") -> None:
    """No two workflows of a project have the same name, the shared and built-in ones included."""

    taken = _names(conn, project_id)
    taken.pop(but, None)
    if name.casefold() in {found.casefold() for found in taken.values()}:
        raise Conflict(f"A workflow is already named {name}", code="name_taken")


def _names(conn: Any, project_id: str | None) -> dict[str, str]:
    rows = conn.execute(
        "SELECT id, builtin, name FROM ws_workflows WHERE (project_id = %s OR shared) AND removed_at IS NULL",
        (project_id,),
    ).fetchall()
    return {kind: found.name for kind, found in builtin.BUILTINS.items()} | {_key(row): row["name"] for row in rows}


@contextmanager
def _one_at_a_time() -> Iterator[None]:
    try:
        yield
    except pg.UniqueViolation as error:  # Another request got there after the checks.
        raise Conflict("The project's workflows changed; reload them") from error


def _insert(conn: Any, workflow_id: str, project_id: str, kind: str | None, name: str) -> None:
    with _one_at_a_time():
        conn.execute(
            "INSERT INTO ws_workflows (id, project_id, builtin, name, version) VALUES (%s, %s, %s, %s, 1)",
            (workflow_id, project_id, kind, name),
        )


def _save(conn: Any, row: Mapping[str, Any], definition: WorkflowDefinition | None, by: str) -> None:
    name = definition.name if definition else builtin.BUILTINS[row["builtin"]].name
    if row["id"] is None:
        workflow_id = uuid.uuid4().hex
        _insert(conn, workflow_id, row["project_id"], row["builtin"], name)
        _add_version(conn, workflow_id, 1, definition, by)
        return
    _add_version(conn, row["id"], row["version"] + 1, definition, by)
    with _one_at_a_time():
        conn.execute("UPDATE ws_workflows SET version = version + 1, name = %s WHERE id = %s", (name, row["id"]))


def _add_version(conn: Any, workflow_id: str, number: int, definition: WorkflowDefinition | None, by: str) -> None:
    if definition is not None:
        _keep_files(conn, definition)
    conn.execute(
        "INSERT INTO ws_workflow_versions (workflow_id, version, definition, created_by) VALUES (%s, %s, %s, %s)",
        (workflow_id, number, None if definition is None else Json(definition.model_dump(mode="json")), by),
    )
