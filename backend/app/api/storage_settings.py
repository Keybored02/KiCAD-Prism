"""Admin settings for what Prism keeps of releases, workflow runs and plugins, and for how long."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.core.security import AuthenticatedUser, require_admin
from app.services import server_storage

router = APIRouter(prefix="/api/settings/storage", tags=["settings"])

Admin = Annotated[AuthenticatedUser, Depends(require_admin)]
MAX_DAYS = 3650


class Amount(BaseModel):
    count: int
    bytes: int


class Used(BaseModel):
    builds: Amount
    runs: Amount
    plugins: Amount
    files: Amount


class Old(BaseModel):
    builds: Amount
    plugins: Amount
    files: Amount


class Storage(BaseModel):
    used: Used
    delete_after_days: int | None = Field(description="Null when nothing is deleted")


class StorageUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    delete_after_days: int | None = Field(ge=1, le=MAX_DAYS)


@router.get("", response_model=Storage, summary="Read what releases, workflow runs and plugins take")
def read_storage(_admin: Admin) -> dict[str, Any]:
    return {"used": server_storage.used(), "delete_after_days": server_storage.delete_after_days()}


@router.get("/old", response_model=Old, summary="Read what is old enough to delete")
def read_old_files(_admin: Admin, days: Annotated[int, Query(ge=1, le=MAX_DAYS)]) -> dict[str, Any]:
    return server_storage.old(days)


@router.put("", response_model=Storage, summary="Choose after how many days old files are deleted")
def save_storage(body: StorageUpdate, admin: Admin) -> dict[str, Any]:
    server_storage.set_delete_after_days(body.delete_after_days, by=admin.email)
    return read_storage(admin)
