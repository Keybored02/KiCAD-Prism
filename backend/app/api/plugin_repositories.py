"""Admin settings for the repositories that plugins come from.

They have the format of KiCad's Plugin and Content Manager. What is found here
is installed with ``POST /api/settings/plugins``.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from app.api.plugins_settings import PluginTested
from app.core.security import AuthenticatedUser, require_admin
from app.services.plugins import repositories

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/settings/plugin-repositories", tags=["settings"])

Admin = Annotated[AuthenticatedUser, Depends(require_admin)]


class RepositoryAdd(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(max_length=500, pattern=r"^https://[^\s/@]+/\S+$", description="The address of its repository.json")


class PluginRepository(BaseModel):
    id: int
    name: str
    url: str
    plugins: int = Field(description="How many plugins it has")
    checked_at: datetime | None
    error: str = Field(description="Why the last reading failed. The list from before stays")


class AvailablePlugin(BaseModel):
    identifier: str
    name: str
    description: str
    author: str
    license: str
    homepage: str
    repository: int
    repository_url: str
    plugin: str = Field(description="The id it has once installed")
    version: str = Field(description="The newest one that works on this server, or the newest")
    problem: str = Field(description="Why that version won't work here, or empty")
    tested: PluginTested | None


async def _run(work: Callable[[], Any]) -> Any:
    return await asyncio.to_thread(work)


@router.get("", response_model=list[PluginRepository], summary="List the repositories of plugins")
async def list_plugin_repositories(_user: Admin) -> list[dict[str, Any]]:
    return await _run(repositories.listing)


@router.post("", response_model=PluginRepository, status_code=201, summary="Add a repository of plugins")
async def add_plugin_repository(body: RepositoryAdd, user: Admin) -> dict[str, Any]:
    added = await _run(lambda: repositories.add(body.url, by=user.email))
    logger.info("Plugin repository %s added by %s", body.url, user.email)
    return added


@router.get("/plugins", response_model=list[AvailablePlugin], summary="Search the plugins of the repositories")
async def search_plugins(
    _user: Admin,
    search: Annotated[str, Query(max_length=200, description="Words in the name, description or author")] = "",
    repository: Annotated[int | None, Query(description="Only this one")] = None,
) -> list[dict[str, Any]]:
    """A list older than a day is read again first."""

    return await _run(lambda: repositories.search(search, repository))


@router.post("/{repository}/refresh", response_model=PluginRepository, summary="Read a repository again now")
async def refresh_plugin_repository(repository: int, _user: Admin) -> dict[str, Any]:
    return await _run(lambda: repositories.refresh(repository))


@router.delete("/{repository}", status_code=204, response_model=None, summary="Remove a repository of plugins")
async def remove_plugin_repository(repository: int, user: Admin) -> Response:
    """Its installed plugins keep working, without newer versions."""

    await _run(lambda: repositories.remove(repository))
    logger.info("Plugin repository %s removed by %s", repository, user.email)
    return Response(status_code=204)
