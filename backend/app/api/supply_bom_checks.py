"""Saved checks of BOM files: keep one, open it with that day's figures, check it again, delete it."""

from __future__ import annotations

from functools import partial
from typing import Any

from fastapi import APIRouter, Depends, Response

from app.api.supply_bom_checks_models import NewBomCheck, SavedBomCheck, SavedBomCheckDetail
from app.api.supply_call import run_supply
from app.api.supply_models import Items
from app.api.supply_store import store as _store
from app.core import policy
from app.core.security import AuthenticatedUser, require_supply_reader, require_supply_tracker
from app.services.supply import bom_checks

router = APIRouter(prefix="/api/supply/bom/checks", tags=["supply"])
_run = partial(run_supply, invalid="invalid_bom_check")


def _detail(conn, check_id: str, user: AuthenticatedUser, reading: str | None = None) -> dict[str, Any]:
    found = bom_checks.get(conn, check_id, reading)
    return {**found, "can_delete": policy.owner_or_admin(user, found.pop("created_by"))}


@router.get("", response_model=Items[SavedBomCheck])
async def list_checks(_user: AuthenticatedUser = Depends(require_supply_reader)) -> dict[str, Any]:
    def read() -> dict[str, Any]:
        with _store().connection() as conn:
            return {"items": bom_checks.saved(conn)}

    return await _run(read)


@router.post("", status_code=201, response_model=SavedBomCheckDetail, response_model_exclude_unset=True)
async def save(body: NewBomCheck, user: AuthenticatedUser = Depends(require_supply_tracker)) -> dict[str, Any]:
    """Save the lines of a BOM file and what Prism holds about them now. The file itself is never sent."""

    def run() -> dict[str, Any]:
        with _store().connection() as conn:
            lines = [line.model_dump() for line in body.lines]
            return _detail(conn, bom_checks.create(conn, body.name, body.file_name, body.build_quantity, lines, user.email, user.name or ""), user)

    return await _run(run)


@router.get("/{check_id}", response_model=SavedBomCheckDetail, response_model_exclude_unset=True)
async def open_check(check_id: str, reading: str | None = None, user: AuthenticatedUser = Depends(require_supply_reader)) -> dict[str, Any]:
    """A saved check as one of its readings found it (the last, or ``reading``), with what changed since the one before."""

    def read() -> dict[str, Any]:
        with _store().connection() as conn:
            return _detail(conn, check_id, user, reading)

    return await _run(read)


@router.post("/{check_id}/again", status_code=201, response_model=SavedBomCheckDetail, response_model_exclude_unset=True)
async def check_again(check_id: str, user: AuthenticatedUser = Depends(require_supply_tracker)) -> dict[str, Any]:
    """Ask the distributors once about the lines nobody read in the last day, and add a reading."""

    def run() -> dict[str, Any]:
        with _store().connection() as conn:
            bom_checks.again(conn, check_id, user.email, user.name or "")
            return _detail(conn, check_id, user)

    return await _run(run)


@router.delete("/{check_id}", status_code=204)
async def remove(check_id: str, user: AuthenticatedUser = Depends(require_supply_tracker)) -> Response:
    def run() -> None:
        with _store().connection() as conn:
            bom_checks.delete(conn, check_id, user.email, lambda owner: policy.owner_or_admin(user, owner))

    await _run(run)
    return Response(status_code=204)
