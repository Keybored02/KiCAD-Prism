"""What a project's releases are made of, chosen once on the Workflows page.

The manufacturing details, the manufacturer packs, the BOM preset, the stackup
and impedance files, and which workflows make the files. Release Studio asks
only for the revision and the identity, so two releases differ in the design
and not in what someone remembered to choose.
"""

from __future__ import annotations

import base64
import binascii
from collections.abc import Mapping
from typing import Any

from psycopg.types.json import Jsonb

from app.core import preconditions
from app.core.errors import Invalid, StaleVersion
from app.release_studio.impedance import parse_impedance_csv
from app.release_studio.vendors.registry import KNOWN_VENDOR_IDS, registered_profiles
from app.services.workspace_connection import connect

ETAG_KIND = "release-recipe"
MAX_STACKUP_BYTES = 15_000_000
DEFAULT_MANUFACTURING: Mapping[str, Any] = {
    "manufacturing_ipc_class": "IPC-6012 Class 2",
    "assembly_ipc_class": "IPC-A-610 Class 2",
    "solder_mask_colour": "",
    "silkscreen_colour": "",
    "via_treatment": "",
    "vendors": None,
}


def read(project_id: str) -> dict[str, Any]:
    """The project's recipe. Version 0 is the default, which nobody saved."""

    with connect() as conn:
        row = conn.execute(
            "SELECT recipe, version, updated_at, updated_by FROM ws_release_recipes WHERE project_id = %s", (project_id,)
        ).fetchone()
    saved = row["recipe"] if row else {}
    manufacturing = {**DEFAULT_MANUFACTURING, **saved.get("manufacturing", {})}
    if manufacturing["vendors"] is None:
        manufacturing["vendors"] = [profile.id for profile in registered_profiles()]
    version = row["version"] if row else 0
    return {
        "manufacturing": manufacturing,
        "bom_preset": saved.get("bom_preset", ""),
        "impedance_csv": saved.get("impedance_csv", ""),
        "stackup_name": saved.get("stackup_name", ""),
        "workflows": saved.get("workflows", []),
        "version": version,
        "updated_at": row["updated_at"] if row else None,
        "updated_by": row["updated_by"] if row else "",
        "etag": preconditions.etag(ETAG_KIND, project_id, version),
    }


def save(project_id: str, recipe: Mapping[str, Any], *, stackup_pdf_b64: str | None, expected: int, by: str) -> None:
    """``stackup_pdf_b64`` is a new PDF. With None the saved one stays, as long as ``stackup_name`` isn't empty."""

    if unknown := sorted(set(recipe["manufacturing"]["vendors"] or ()) - KNOWN_VENDOR_IDS):
        raise Invalid(f"Prism has no manufacturer pack named {unknown[0]}")
    if recipe["impedance_csv"].strip() and not parse_impedance_csv(recipe["impedance_csv"]):
        raise Invalid("The impedance CSV has no rows with the columns of the template")
    pdf = _pdf(stackup_pdf_b64) if recipe["stackup_name"] and stackup_pdf_b64 is not None else None
    with connect() as conn:
        row = conn.execute(
            "SELECT version, stackup_pdf IS NOT NULL AS stackup FROM ws_release_recipes WHERE project_id = %s FOR UPDATE",
            (project_id,),
        ).fetchone()
        if (row["version"] if row else 0) != expected:
            raise StaleVersion("Someone else changed the release. Reload the page")
        if recipe["stackup_name"] and pdf is None and not (row and row["stackup"]):
            raise Invalid("Choose the layer stackup PDF again")
        saved = conn.execute(
            """
            INSERT INTO ws_release_recipes AS r (project_id, recipe, stackup_pdf, updated_by) VALUES (%s, %s, %s, %s)
            ON CONFLICT (project_id) DO UPDATE SET recipe = EXCLUDED.recipe, version = r.version + 1, updated_at = now(),
                updated_by = EXCLUDED.updated_by,
                stackup_pdf = CASE WHEN %s THEN r.stackup_pdf ELSE EXCLUDED.stackup_pdf END
             WHERE r.version = %s
            RETURNING r.version
            """,
            (project_id, Jsonb(dict(recipe)), pdf, by, bool(recipe["stackup_name"]) and pdf is None, expected),
        ).fetchone()
        # Two people saving the first one at once: the row wasn't there to lock.
        if saved is None:
            raise StaleVersion("Someone else changed the release. Reload the page")


def stackup_pdf(project_id: str) -> bytes | None:
    with connect() as conn:
        row = conn.execute("SELECT stackup_pdf FROM ws_release_recipes WHERE project_id = %s", (project_id,)).fetchone()
    return bytes(row["stackup_pdf"]) if row and row["stackup_pdf"] else None


def for_build(project_id: str, version: int) -> dict[str, Any]:
    """The inputs of a build, if ``version`` is still the recipe's. Whoever starts it has seen that one."""

    recipe = read(project_id)
    if recipe["version"] != version:
        raise StaleVersion("Someone changed the release meanwhile. Check it and start the build again")
    pdf = stackup_pdf(project_id) if recipe["stackup_name"] else None
    return {
        "manufacturing": recipe["manufacturing"],
        "bom_preset": recipe["bom_preset"],
        "impedance_csv": recipe["impedance_csv"],
        "stackup_pdf_b64": base64.b64encode(pdf).decode() if pdf else "",
        "workflows": recipe["workflows"],
    }


def _pdf(content: str) -> bytes:
    try:
        pdf = base64.b64decode(content, validate=True)
    except (binascii.Error, ValueError):
        pdf = b""
    if b"%PDF-" not in pdf[:1024]:
        raise Invalid("The layer stackup must be a PDF")
    if len(pdf) > MAX_STACKUP_BYTES:
        raise Invalid(f"The layer stackup PDF can be up to {MAX_STACKUP_BYTES // 1_000_000} MB")
    return pdf
