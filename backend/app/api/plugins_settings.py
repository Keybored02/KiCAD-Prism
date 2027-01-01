"""Admin settings for plugins, which add commands to workflows.

Only an administrator installs, updates, turns on or off and removes one. An
installation is a job. Every change sends the plugin's ETag as ``If-Match``.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import tempfile
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from app.core import preconditions
from app.core.errors import Conflict, Invalid
from app.core.security import AuthenticatedUser, require_admin
from app.services.plugins import jobs, online, packages, repositories, store, tested, updates, use

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/settings/plugins", tags=["settings"])

Admin = Annotated[AuthenticatedUser, Depends(require_admin)]
VersionText = Annotated[str, Field(max_length=100, pattern=r"^[\w.+!-]*$")]


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _Source(_Input):
    extras: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        [], max_length=20, description="Packages of PyPI to install with it, such as PcbDraw or setuptools<81"
    )


class PyPiSource(_Source):
    kind: Literal["pypi"]
    package: str = Field(max_length=200, pattern=r"^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$")


class GitHubSource(_Source):
    kind: Literal["github"]
    repository: str = Field(max_length=200, pattern=r"^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", description="owner/name")
    file: str = Field("", max_length=200, description="The release's file, when it has several")


class RepositorySource(_Source):
    kind: Literal["repository"]
    repository: str = Field(max_length=500, description="The repository's address, from the list of repositories")
    identifier: str = Field(max_length=100)


class UploadSource(_Source):
    kind: Literal["upload"]
    file: str
    sha256: str


class PluginTested(BaseModel):
    """What someone who made files with it in Prism wrote down. A plugin without this may work as well."""

    version: str
    kicad: str
    pypi: str = Field(description="The package on PyPI that has the command, when the KiCad plugin doesn't")
    note: str


class PluginAdd(_Input):
    source: Annotated[PyPiSource | GitHubSource | RepositorySource, Field(discriminator="kind")]
    version: VersionText = Field("", description="Empty for the newest one")


class PluginInstall(_Input):
    version: VersionText = Field("", description="Empty for the newest one")
    extras: list[Annotated[str, Field(min_length=1, max_length=200)]] | None = Field(
        None, max_length=20, description="The packages to install with it from now on. Left out, the same as before"
    )


class PluginUpdate(_Input):
    enabled: bool | None = None
    pinned: bool | None = Field(None, description="Stay at this version")
    starts: dict[str, str] | None = Field(
        None, max_length=20, description="For a package that declares no command: a name, and the file it starts"
    )


class PluginJob(BaseModel):
    job_id: str
    status: str
    message: str | None
    error: str | None
    percent: float | None


class PluginAbout(BaseModel):
    summary: str = ""
    license: str = ""
    homepage: str = ""
    kicad: list[str] = Field(["", ""], description="The oldest and newest KiCad it says it works with")
    python: str = ""
    starts: list[str] = Field([], description="Files that look like programs, when the package declares no command")
    size: int = 0


class PluginView(BaseModel):
    id: str
    name: str
    source: Annotated[
        PyPiSource | GitHubSource | RepositorySource | UploadSource, Field(discriminator="kind")
    ]
    version: str = Field(description="In use. Empty until the first installation ends")
    enabled: bool
    pinned: bool
    commands: list[str]
    starts: dict[str, str]
    about: PluginAbout
    ready: bool = Field(description="Whether its files are on the server")
    problem: str = Field("", description="Another KiCad than the server's, when the plugin says it is for that one")
    tested: PluginTested | None = None
    update: str = Field(description="A newer version that works here. Empty for a pinned plugin")
    checked_at: datetime | None = Field(description="When Prism last looked for a newer version")
    check_error: str = Field(description="Why it could not look")
    installed_at: datetime | None
    installed_by: str | None
    job: PluginJob | None = Field(description="Its last installation")
    etag: str


class PluginFile(BaseModel):
    name: str
    version: str
    filename: str
    url: str
    sha256: str
    size: int
    role: Literal["plugin", "libraries", "builders"]


class PluginVersion(BaseModel):
    version: str
    digest: str
    installed_at: datetime
    installed_by: str
    ready: bool
    files: list[PluginFile] = Field(description="The plugin, what it needs, and what built it")


class PluginChange(BaseModel):
    change: str
    version: str
    changed_at: datetime
    changed_by: str


class PluginDetails(BaseModel):
    plugin: PluginView
    versions: list[PluginVersion]
    changes: list[PluginChange]


class PluginRelease(BaseModel):
    version: str
    published: str
    prerelease: bool
    files: list[str] = Field([], description="Of a GitHub release")
    problem: str = Field("", description="What its author says it isn't for: this server's KiCad, or Linux")


async def _run(work: Callable[[], Any]) -> Any:
    return await asyncio.to_thread(work)


def _check_extras(extras: list[str]) -> list[str]:
    for text in extras:
        packages.requirement(text, "The administrator")
    return extras


def _expected(request: Request, plugin: str) -> int | None:
    return preconditions.int_version(preconditions.if_match(request, store.ETAG_KIND, plugin))


def _answer(plugin: str, response: Response) -> dict[str, Any]:
    view = _with_problem(store.get(plugin))
    response.headers["ETag"] = view["etag"]
    return view


def _with_problem(view: dict[str, Any]) -> dict[str, Any]:
    """A plugin can stop working when the server gets another KiCad."""

    kicad, wanted = use.server_kicad(), view["about"].get("kicad") or ("", "")
    fits = use.fits(kicad, wanted)
    problem = "" if fits else f"It is for {use.kicad_range(wanted)}, and this server has {kicad}"
    return {**view, "problem": problem, "tested": tested.of_source(view["source"])}


@router.get("", response_model=list[PluginView], summary="List the plugins")
async def list_plugins(_user: Admin) -> list[dict[str, Any]]:
    return await _run(lambda: [_with_problem(view) for view in store.listing()])


@router.post("/check", response_model=list[PluginView], summary="Look for newer versions now")
async def check_plugins(_user: Admin) -> list[dict[str, Any]]:
    """Prism does it once a day. Nothing is installed."""

    def check() -> list[dict[str, Any]]:
        updates.check(now=True)
        return [_with_problem(view) for view in store.listing()]

    return await _run(check)


@router.post("", response_model=PluginView, status_code=202, summary="Install a plugin from a repository, PyPI or GitHub")
async def add_plugin(body: PluginAdd, response: Response, user: Admin) -> dict[str, Any]:
    """Prism knows some plugins (``tested``): it names their commands and adds the packages they don't ask for."""

    source, starts = tested.best_source(body.source.model_dump())

    def add() -> dict[str, Any]:
        _check_extras(source["extras"])
        # A source that can't work is refused here, before the plugin is in the list.
        if source["kind"] == "repository":
            repositories.file_of(source, body.version)
            plugin, name = store.slug(source["identifier"]), repositories.name_of(source)
        elif source["kind"] == "github":
            online.github_file(source["repository"], body.version, source["file"])
            name = source["repository"]
            plugin = store.slug(name)
        else:
            online.pypi_files(source["package"])
            name = source["package"]
            plugin = store.slug(name)
        store.add(plugin, name, source, starts=starts, by=user.email)
        # The version is one of the source that was asked for.
        version = body.version if source["kind"] == body.source.kind else ""
        jobs.request(plugin, source, version, by=user.email)
        logger.info("Plugin %s added by %s", plugin, user.email)
        return _answer(plugin, response)

    return await _run(add)


@router.post("/upload", response_model=PluginView, status_code=202, summary="Install a plugin from a file")
async def upload_plugin(
    response: Response, user: Admin, file: Annotated[UploadFile, File(description="A zip or a wheel")]
) -> dict[str, Any]:
    """A package of KiCad's manager, a Python package or a zip of Python files. A plugin that is there gets its version."""

    name = Path(str(file.filename or "").replace("\\", "/")).name
    if not re.fullmatch(r"[\w][\w .()+-]{0,199}\.(zip|whl)", name):
        raise Invalid("Upload a .zip or a .whl file")
    content = await file.read(online.MAX_FILE_BYTES + 1)
    if len(content) > online.MAX_FILE_BYTES:
        raise Invalid(f"{name} is larger than {online.MAX_FILE_BYTES // 1024**2} MB")

    def install() -> dict[str, Any]:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, name)
            path.write_bytes(content)
            about = packages.read(path)
        title = about.title or about.name or Path(name).stem
        plugin, digest = store.slug(about.name or title), hashlib.sha256(content).hexdigest()
        kept = store.upload_file(digest)
        kept.parent.mkdir(parents=True, exist_ok=True)
        kept.write_bytes(content)
        source = {"kind": "upload", "file": name, "sha256": digest, "extras": []}
        try:
            store.add(plugin, title, source, by=user.email)
        except Conflict:  # It is there: this is another version of it.
            source["extras"] = store.get(plugin)["source"].get("extras") or []
        jobs.request(plugin, source, about.version, by=user.email)
        logger.info("Plugin %s uploaded by %s: %s", plugin, user.email, digest)
        return _answer(plugin, response)

    return await _run(install)


@router.get("/{plugin}", response_model=PluginDetails, summary="A plugin, its installed versions and who changed it")
async def plugin_details(plugin: str, _user: Admin) -> dict[str, Any]:
    return await _run(
        lambda: {"plugin": _with_problem(store.get(plugin)), "versions": store.versions(plugin), "changes": store.changes(plugin)}
    )


@router.get("/{plugin}/releases", response_model=list[PluginRelease], summary="The versions its source has")
async def plugin_releases(plugin: str, _user: Admin) -> list[dict[str, Any]]:
    def read() -> list[dict[str, Any]]:
        source = store.get(plugin)["source"]
        if source["kind"] == "repository":
            return [
                {"version": one["version"], "published": "", "prerelease": one["status"] != "stable", "problem": one["problem"]}
                for one in repositories.releases(source)
            ]
        found: list[online.Release] = []
        if source["kind"] == "pypi":
            found = online.pypi_releases(source["package"])
        elif source["kind"] == "github":
            found = online.github_releases(source["repository"])
        return [
            {
                "version": one.version,
                "published": one.published,
                "prerelease": one.prerelease,
                "files": [file.filename for file in one.files],
            }
            for one in found
        ]

    return await _run(read)


@router.post("/{plugin}/install", response_model=PluginView, status_code=202, summary="Install another version")
async def install_plugin(plugin: str, body: PluginInstall, response: Response, user: Admin) -> dict[str, Any]:
    """The version in use stays until the new one is ready. The same version checks the same hashes."""

    def install() -> dict[str, Any]:
        view = store.get(plugin)
        source = view["source"]
        if body.extras is not None:
            source = {**source, "extras": _check_extras(body.extras)}
        jobs.request(plugin, source, body.version, by=user.email)
        return _answer(plugin, response)

    return await _run(install)


@router.post("/{plugin}/versions/{digest}/use", response_model=PluginView, summary="Go to an installed version")
async def use_plugin_version(plugin: str, digest: str, request: Request, response: Response, user: Admin) -> dict[str, Any]:
    expected = _expected(request, plugin)

    def use() -> dict[str, Any]:
        store.use(plugin, digest, expected=expected, by=user.email)
        return _answer(plugin, response)

    return await _run(use)


@router.patch("/{plugin}", response_model=PluginView, summary="Turn a plugin on or off, pin it, or name its commands")
async def update_plugin(
    plugin: str, body: PluginUpdate, request: Request, response: Response, user: Admin
) -> dict[str, Any]:
    expected = _expected(request, plugin)

    def update() -> dict[str, Any]:
        store.update(plugin, body.model_dump(exclude_none=True), expected=expected, by=user.email)
        return _answer(plugin, response)

    return await _run(update)


@router.delete("/{plugin}", status_code=204, response_model=None, summary="Remove a plugin")
async def remove_plugin(plugin: str, request: Request, user: Admin) -> Response:
    """Workflows that use its commands keep them in their steps, which fail until it is installed again."""

    expected = _expected(request, plugin)
    await _run(lambda: store.remove(plugin, expected=expected, by=user.email))
    logger.info("Plugin %s removed by %s", plugin, user.email)
    return Response(status_code=204)
