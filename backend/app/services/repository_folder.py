"""The web page of a project's folder on the Git server its repository lives on.

GitHub, GitLab and Gitea spell the address of a folder differently, and a
self-hosted server does not say which one it is. The kind comes from what the
workspace already knows: its connections, ``PRISM_FORGE_HOSTS`` and the public
servers. It is never guessed from the host's name.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Iterable, Mapping, Optional
from urllib.parse import quote, urlsplit

from app.core.config import settings
from app.services.forge_hosts import ForgeHostConfigError, resolve_forge_host
from app.services.git_remote_url import (
    ParsedRemote,
    RemoteUrlError,
    RemoteUrlPolicy,
    parse_remote_url,
)

_FOLDER_AT = {"github": "tree", "gitlab": "-/tree", "gitea": "src/commit"}
_NAMES = {"github": "GitHub", "gitlab": "GitLab", "gitea": "Gitea"}
_PUBLIC_HOSTS = {
    "github.com": ("github", "GitHub"),
    "gitlab.com": ("gitlab", "GitLab"),
    "gitea.com": ("gitea", "Gitea"),
    "codeberg.org": ("gitea", "Codeberg"),
}
_API_ROOT_RE = re.compile(r"/api/v\d+$")
_DEFAULT_PORTS = {"https": 443, "http": 80}
# A link is only built, never fetched, so a plain http server is fine here.
_ANY_REMOTE = RemoteUrlPolicy(allow_insecure_http=True)


@dataclass(frozen=True)
class GitServer:
    """One Git server and the kind of address it answers to."""

    kind: str
    name: str
    #: Where its web pages start; ``""`` when only the remote tells.
    web_root: str = ""


def web_remote(project: Any) -> Optional[ParsedRemote]:
    """The remote people can open in a browser, if the project has one.

    A local import records a folder as its ``repo_url``, so the repository's own
    origin comes first. Prism serves no web page for a repository it hosts.
    """

    if project.origin_owner == "prism":
        return None
    origin = project.origin_url if project.origin_owner == "external" else None
    for candidate in (origin, project.repo_url):
        try:
            return parse_remote_url(candidate or "", _ANY_REMOTE)
        except RemoteUrlError:
            continue
    return None


def server_of(remote: ParsedRemote, connections: Iterable[Mapping[str, Any]]) -> Optional[GitServer]:
    """The server ``remote`` lives on, or ``None`` when its kind is not known."""

    host = remote.host.casefold()
    for row in connections:
        base = _API_ROOT_RE.sub("", str(row.get("base_url") or "").strip().rstrip("/"))
        kind = str(row.get("provider") or "")
        if base and kind in _FOLDER_AT and _same_server(remote, base):
            name = "Forgejo" if row.get("instance_kind") == "forgejo" else _NAMES[kind]
            return GitServer(kind, name, base)
    try:
        registered = resolve_forge_host(host, settings.PRISM_FORGE_HOSTS)
    except ForgeHostConfigError:
        registered = None
    if registered is not None:
        return GitServer(registered.kind, registered.display_name)
    public = _PUBLIC_HOSTS.get(host)
    return GitServer(*public) if public else None


def folder_url(remote: ParsedRemote, server: Optional[GitServer], commit: str, folder: str) -> str:
    """The folder at ``commit``, or the repository's page on an unknown server."""

    repository = quote(remote.path.strip("/").removesuffix(".git"), safe="/%~")
    page = f"{_web_root(remote, server)}/{repository}"
    if server is None:
        return page
    page = f"{page}/{_FOLDER_AT[server.kind]}/{commit}"
    return f"{page}/{quote(folder)}" if folder else page


def _web_root(remote: ParsedRemote, server: Optional[GitServer]) -> str:
    host = f"[{remote.host}]" if ":" in remote.host else remote.host
    if remote.scheme != "ssh":
        return f"{remote.scheme}://{host}:{remote.port}" if remote.port else f"{remote.scheme}://{host}"
    # An SSH port says nothing about the web one; only a connection knows it.
    return (server.web_root if server else "") or f"https://{host}"


def _same_server(remote: ParsedRemote, base_url: str) -> bool:
    base = urlsplit(base_url)
    if (base.hostname or "").casefold() != remote.host.casefold():
        return False
    if remote.scheme == "ssh":
        return True
    # Two servers can share a host on different ports.
    return (base.port or _DEFAULT_PORTS.get(base.scheme)) == (
        remote.port or _DEFAULT_PORTS.get(remote.scheme)
    )


def connections() -> list[dict[str, Any]]:
    """The Git servers this workspace is connected to."""

    from app.services.trackers.connector_service import ConnectorService

    with ConnectorService().connection() as conn:
        rows = conn.execute(
            "SELECT provider, instance_kind, base_url FROM tracker_connectors ORDER BY created_at, id"
        ).fetchall()
    return [dict(row) for row in rows]
