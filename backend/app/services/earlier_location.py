"""Where a project was in its repository at a commit from before a rename or a move.

A project is recorded under its name of today, so an older commit holds it
under another one. ``file_lineage`` knows the earlier names of the project
file; this turns one into a ``ProjectLocation``.
"""

from __future__ import annotations

import posixpath
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Any, Mapping, Optional

from app.services import project_revision
from app.services.file_lineage import earlier_names
from app.services.project_revision import ProjectLocation

#: How many branches are read for a commit that the project's own branch does not have.
_MAX_BRANCHES = 20


def location_at(project: Any, commit: str) -> ProjectLocation:
    """Where ``project`` is at ``commit``: where it was then when it had another name, else as recorded.

    Raises what ``project_revision.locate`` and ``resolve_commit`` raise.
    """

    location = project_revision.locate(project)
    if not location.anchor:
        return location
    project_file = posixpath.join(location.relative_path, location.anchor)
    sha = project_revision.resolve_commit(location, commit)
    if _has_file(location.repo_root, sha, project_file):
        return location
    name = _earlier_name(location, project, sha, project_file)
    if name is None:
        return location
    directory, anchor = posixpath.split(name)
    return ProjectLocation(location.repo_root, directory, anchor)


def _earlier_name(location: ProjectLocation, project: Any, sha: str, project_file: str) -> Optional[str]:
    """The name, or ``None``. A KiCad 5 name is none: Prism cannot open a ``.pro`` project."""

    default = project_revision.resolve_commit(location, project_revision.default_ref(project))
    tips = [default, *_branches_with(location.repo_root, sha)]
    for tip in dict.fromkeys(tips):
        for name, commits in _names(location.repo_root, tip, project_file).items():
            if sha in commits and name.endswith(".kicad_pro") and _has_file(location.repo_root, sha, name):
                return name
    return None


@lru_cache(maxsize=32)
def _names(repo: Path, tip: str, project_file: str) -> Mapping[str, set[str]]:
    return earlier_names(repo, tip, project_file)


@lru_cache(maxsize=4096)
def _has_file(repo: Path, sha: str, path: str) -> bool:
    return subprocess.run(["git", "-C", str(repo), "cat-file", "-e", f"{sha}:{path}"], capture_output=True).returncode == 0


def _branches_with(repo: Path, sha: str) -> list[str]:
    listed = subprocess.run(
        ["git", "-C", str(repo), "for-each-ref", f"--count={_MAX_BRANCHES}", "--sort=-committerdate",
         "--format=%(objectname)", f"--contains={sha}", "refs/heads", "refs/remotes"],
        capture_output=True, text=True,
    )
    return listed.stdout.split()
