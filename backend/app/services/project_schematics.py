"""Which schematics of a revision the project's design does not use, such as a simulation circuit.

The design bundle has only the sheets reached from the root schematic, so the
Visualizers cannot show any other one. This finds them without a bundle: the
root comes from the bundle's own settings and the sheets from its own walk.
"""

from __future__ import annotations

import subprocess
from functools import lru_cache
from pathlib import Path, PurePosixPath
from typing import Iterable

from app.services import project_revision
from app.services.design_bundle import jobs, kicad_steps
from app.services.workspace_service import workspace


def outside_design(project_id: str, commit: str, paths: Iterable[str]) -> set[str]:
    """The schematics among ``paths`` that are not a sheet of the design at ``commit``."""

    schematics = {path for path in paths if path.endswith(".kicad_sch")}
    row = workspace.get_project_by_id(project_id) if schematics else None
    if not row:
        return set()
    key = jobs.project_key(row, commit)
    root = (key.config or {}).get("root_schematic")
    if key.commit is None or not root:
        return set()
    project_dir = str(PurePosixPath(key.config["project_file"]).parent)
    return schematics - _design_sheets(project_revision.locate(row).repo_root, key.commit, str(root), project_dir)


@lru_cache(maxsize=512)
def _design_sheets(repo: Path, commit: str, root: str, project_dir: str) -> frozenset[str]:
    listing = subprocess.run(
        ["git", "-C", str(repo), "ls-tree", "-r", "-z", "--name-only", commit], capture_output=True, check=True
    ).stdout.decode("utf-8", errors="surrogateescape")
    names = {name for name in listing.split("\0") if name.endswith(".kicad_sch")}
    location = project_revision.ProjectLocation(repo, "")

    def read(path: str) -> str:
        return (project_revision.read_file(location, commit, path) or b"").decode("utf-8", errors="replace")

    return frozenset(kicad_steps.sheets_below(root, project_dir, names, read))
