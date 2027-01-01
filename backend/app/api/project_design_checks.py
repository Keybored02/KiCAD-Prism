"""ERC and DRC of a project revision, without a release build (ADR scripting-and-mcp §3.7).

``POST .../design/checks`` starts the checks of a revision as a worker job, or answers
from the stored ones; ``GET .../design/checks`` reads them: counts by kind, severity
and rule, and the violations, filtered and paged. ``GET .../rules`` reads the rules
themselves from the project's files, and ``PUT .../settings`` turns the checks on or
off for the project. The runner, its cache and the reuse
of a release build's evidence live in ``app.services.design_checks``.
"""

from __future__ import annotations

import asyncio
from typing import Any, Dict, List, Literal, Optional, Union

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.api._helpers import get_project_for_role_or_404
from app.api.pagination import MAX_LIMIT, paged
from app.core.errors import BadRequest
from app.core.security import AuthenticatedUser, require_admin, require_viewer
from app.services import project_settings_service
from app.services.design_checks import report, rules, service
from app.services.design_query import revision as design_revision

router = APIRouter(dependencies=[Depends(require_viewer)])

DEFAULT_PAGE = 50
MAX_PAGE = 500

Kind = Literal["erc", "drc", "unconnected", "parity"]
Severity = Literal["error", "warning", "exclusion"]


class ChecksStartRequest(BaseModel):
    revision: Optional[str] = Field(
        default=None,
        description="A full commit sha, branch or tag; omitted reads the checkout's HEAD.",
    )
    kinds: Optional[List[Literal["erc", "drc"]]] = Field(
        default=None,
        description="Which checks to run; omitted runs every one the revision has a source for.",
    )


class ChecksStartOut(BaseModel):
    checksId: str
    jobId: Optional[str] = None
    status: str = Field(description="`completed` when every requested kind has a report; else the job's status.")
    commit: str
    kinds: List[str] = Field(description="The kinds that have a report now.")
    sources: Dict[str, str] = Field(description="Per kind, `job` (run here) or `release` (a release build's evidence).")
    cached: bool = Field(description="True when the answer needed no run.")


class ViolationItemOut(BaseModel):
    description: str
    uuid: Optional[str] = Field(default=None, description="The item in the design file: a pad, a track, a pin.")
    x: Optional[float] = None
    y: Optional[float] = None


class ViolationOut(BaseModel):
    id: str
    kind: Kind
    rule: str
    severity: str
    description: str
    sheet: Optional[str] = None
    x: Optional[float] = Field(default=None, description="Position of the first located item, mm.")
    y: Optional[float] = None
    references: List[str]
    nets: List[str]
    items: List[ViolationItemOut]
    itemCount: int


class RuleCountOut(BaseModel):
    kind: Kind
    rule: str
    count: int
    bySeverity: Dict[str, int]


class ChecksSummaryOut(BaseModel):
    total: int
    byKind: Dict[str, int]
    bySeverity: Dict[str, int]
    byRule: List[RuleCountOut]


class ChecksOut(BaseModel):
    checksId: str
    status: str
    commit: str
    kicadVersion: str
    druHash: str
    kinds: List[str]
    sources: Dict[str, str]
    jobId: Optional[str] = None
    buildId: Optional[str] = None
    error: Optional[str] = None
    summary: ChecksSummaryOut = Field(description="Counts over every violation of the run, whatever the filters.")
    matched: int = Field(description="How many violations match the filters.")
    violations: List[ViolationOut]
    nextCursor: Optional[str] = None


class PinConflictOut(BaseModel):
    pins: List[str] = Field(description="The two pin types that meet.")
    severity: Literal["warning", "error"]


class NetClassOut(BaseModel):
    name: str
    clearance: Optional[float] = Field(default=None, description="Every size is in mm.")
    track_width: Optional[float] = None
    via_diameter: Optional[float] = None
    via_drill: Optional[float] = None
    diff_pair_width: Optional[float] = None
    diff_pair_gap: Optional[float] = None


class ErcRulesOut(BaseModel):
    file: Optional[str] = Field(default=None, description="The project file these come from, from the top of the repository.")
    severities: Dict[str, str] = Field(description="Per rule: `error`, `warning` or `ignore`.")
    pinConflicts: List[PinConflictOut]


class DrcRulesOut(BaseModel):
    file: Optional[str] = None
    severities: Dict[str, str]
    constraints: Dict[str, Union[bool, float]] = Field(description="Board constraints by KiCad's names: mm, a count, or on and off.")
    netClasses: List[NetClassOut]
    customFile: Optional[str] = None
    customRules: Optional[str] = Field(default=None, description="The text of the `.kicad_dru` file.")


class ChecksRulesOut(BaseModel):
    commit: str
    erc: ErcRulesOut
    drc: DrcRulesOut


class ChecksSettings(BaseModel):
    enabled: bool = Field(description="Whether ERC and DRC run for the project.")


@router.post(
    "/{project_id}/design/checks",
    response_model=ChecksStartOut,
    summary="Start ERC and DRC of a revision, or answer from the stored checks",
)
async def start_design_checks(
    project_id: str,
    request: ChecksStartRequest,
    user: AuthenticatedUser = Depends(require_viewer),
):
    def _start() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        return service.start_checks(project, request.revision, request.kinds, requested_by=user.email)

    try:
        return await asyncio.to_thread(_start)
    except service.ChecksRequestError:
        raise
    except ValueError as error:
        # The only other refusal: ``design_query.revision`` cannot resolve it.
        raise BadRequest("Unknown revision", code="revision-unknown") from error


@router.get(
    "/{project_id}/design/checks",
    response_model=ChecksOut,
    summary="ERC and DRC violations of a revision: counts, and the violations filtered and paged",
)
async def get_design_checks(
    project_id: str,
    revision: Optional[str] = Query(default=None, description="A full commit sha, branch or tag; omitted reads HEAD."),
    id: Optional[str] = Query(default=None, max_length=40, description="One violation, e.g. `drc:12`."),
    kind: Optional[Kind] = Query(default=None, description="`unconnected` and `parity` are DRC's own lists."),
    severity: Optional[Severity] = Query(default=None),
    rule: Optional[str] = Query(default=None, max_length=200, description="KiCad's violation type, e.g. `clearance`."),
    reference: Optional[str] = Query(default=None, max_length=200, description="A designator the violation names."),
    net: Optional[str] = Query(default=None, max_length=500, description="A net the violation names (DRC lists)."),
    limit: int = Query(default=DEFAULT_PAGE, ge=1, le=min(MAX_PAGE, MAX_LIMIT)),
    cursor: Optional[str] = Query(default=None, max_length=512),
    user: AuthenticatedUser = Depends(require_viewer),
):
    def _read() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        stored = service.read_checks(project, revision, requested_by=user.email)
        chosen = report.select(
            stored.pop("violations"),
            violation_id=id,
            kind=kind,
            severity=severity,
            rule=rule,
            reference=reference,
            net=net,
        )
        scope = "|".join(
            ("checks", stored["checksId"], *(str(value or "").casefold() for value in (id, kind, severity, rule, reference, net)))
        )
        page, next_cursor = paged(chosen, limit=limit, cursor=cursor, scope=scope)
        return {**stored, "matched": len(chosen), "violations": page, "nextCursor": next_cursor}

    try:
        return await asyncio.to_thread(_read)
    except service.ChecksNotRun:
        raise
    except ValueError as error:
        raise BadRequest("Unknown revision", code="revision-unknown") from error


@router.get(
    "/{project_id}/design/checks/rules",
    response_model=ChecksRulesOut,
    summary="The ERC and DRC rules of a revision, as the project's files give them",
)
async def get_design_check_rules(
    project_id: str,
    revision: Optional[str] = Query(default=None, description="A full commit sha, branch or tag; omitted reads HEAD."),
    user: AuthenticatedUser = Depends(require_viewer),
):
    def _read() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        return rules.read(project, design_revision.resolve(project, revision))

    try:
        return await asyncio.to_thread(_read)
    except ValueError as error:
        raise BadRequest("Unknown revision", code="revision-unknown") from error


@router.put(
    "/{project_id}/design/checks/settings",
    dependencies=[Depends(require_admin)],
    response_model=ChecksSettings,
    summary="Turn ERC and DRC on or off for a project",
)
async def update_design_checks_settings(
    project_id: str,
    settings: ChecksSettings,
    user: AuthenticatedUser = Depends(require_viewer),
):
    def _save() -> None:
        project = get_project_for_role_or_404(project_id, user.role)
        project_settings_service.merge_fields(project, {"design_checks": "" if settings.enabled else "off"})

    await asyncio.to_thread(_save)
    return settings
