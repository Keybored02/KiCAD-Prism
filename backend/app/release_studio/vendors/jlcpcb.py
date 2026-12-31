"""JLCPCB SMT upload profile.

``prism-kicad vendor run jlcpcb`` emits the CSV pair the attested dossier
members use and the XLSX pair that stays in evidence and is copied into the
derived upload zip.
"""

from __future__ import annotations

import csv
import io
import json
import re
import shutil
from pathlib import Path
from typing import Any, Mapping, Sequence

from app.services.design_bundle import schemas
from app.services.placement_service import Part, natural_key

#: Pinned BOM/PnP configuration. Hashed into ``toolchain_digest`` by
#: ``documents.renderer_resource_digest`` so editing it moves ``build_key``
#: rather than changing a vendor pack under an unchanged one.
VENDOR_CONFIG = Path(__file__).with_name("jlcpcb.config.jsonc")

#: The schema ``prism-kicad vendor run jlcpcb`` validates ``--config`` against
#: (ADR amendment C3 §3.5, cli-spec.md §5.8).
VENDOR_CONFIG_SCHEMA = "prism.vendor.jlcpcb.config.a0"

#: The four files the vendor run writes, and where each belongs in a release.
CANONICAL_FILES: Mapping[str, str] = {
    "bom.csv": "manufacturing/vendors/jlcpcb/bom.csv",
    "cpl.csv": "manufacturing/vendors/jlcpcb/cpl.csv",
}
EVIDENCE_FILES: Mapping[str, str] = {
    "bom.xlsx": "vendors/jlcpcb/bom.xlsx",
    "cpl.xlsx": "vendors/jlcpcb/cpl.xlsx",
}

#: The columns of the CPL, as the vendor run writes them.
CPL_COLUMNS = ("Designator", "Layer", "Mid X", "Mid Y", "Rotation")

_JSONC_COMMENT = re.compile(r"^\s*//.*$", re.MULTILINE)


def vendor_config_document(source: Path = VENDOR_CONFIG) -> dict[str, Any]:
    """The ``prism.vendor.jlcpcb.config.a0`` document for ``prism-kicad``.

    The values are Prism's one pinned configuration, converted in Python rather
    than checked in a second time: the JSONC file feeds
    ``renderer_resource_digest``, so editing the values still moves
    ``build_key``.  The converted document is validated against the generated
    schema before it is written, which is what catches a value the Rust module
    does not accept.
    """

    text = source.read_text(encoding="utf-8")
    body = _JSONC_COMMENT.sub("", text)
    document = json.loads(body)
    document["schema"] = VENDOR_CONFIG_SCHEMA
    schemas.validate(document, VENDOR_CONFIG_SCHEMA)
    return document


def vendor_config_bytes(source: Path = VENDOR_CONFIG) -> bytes:
    """Canonical bytes of the converted configuration (deterministic per run)."""

    document = vendor_config_document(source)
    return (
        json.dumps(document, indent=2, sort_keys=True, ensure_ascii=True) + "\n"
    ).encode("utf-8")


class JlcpcbProfile:
    id = "jlcpcb"
    title = "JLCPCB"
    config_schema = VENDOR_CONFIG_SCHEMA
    pack_filename = "jlcpcb-upload.zip"
    description = (
        "Gerbers, drill, and JLCPCB SMT BOM/CPL workbooks for the JLCPCB "
        "order form. The signed release archive remains the attested record."
    )
    # These are deliberately semantic names rather than archive paths: pack
    # readiness tells an operator what is missing without requiring them to
    # understand the dossier/evidence split.
    required_pack_artifacts = (
        "gerber",
        "drill",
        "bom.csv",
        "cpl.csv",
        "bom.xlsx",
        "cpl.xlsx",
    )

    def config_document(self) -> dict[str, Any]:
        """The ``--config`` document for ``prism-kicad vendor run``."""

        return vendor_config_document()

    def config_bytes(self) -> bytes:
        return vendor_config_bytes()

    def pack_files(
        self,
        *,
        files: Mapping[str, Path],
        output_root: Path,
    ) -> tuple[dict[str, Path], dict[str, Path]]:
        """Copy a verified vendor run into today's dossier/evidence paths.

        Keys are the names in ``CliVendorRunResultA0.files``; a missing one is
        a failure rather than a silently incomplete pack.
        """

        canonical: dict[str, Path] = {}
        for name, relative in CANONICAL_FILES.items():
            source = files.get(name)
            if source is None:
                raise VendorGenerateError(f"JLCPCB did not produce {name}")
            canonical[relative] = _copy(source, output_root / relative)

        evidence: dict[str, Path] = {}
        for name, relative in EVIDENCE_FILES.items():
            source = files.get(name)
            if source is None:
                raise VendorGenerateError(f"JLCPCB did not produce {name}")
            evidence[relative] = _copy(
                source,
                output_root / "_vendor_evidence" / self.id / Path(relative).name,
            )
        return canonical, evidence

    def use_positions(
        self, parts: Sequence[Part], *, own: frozenset[str], output_root: Path
    ) -> dict[str, bytes] | None:
        """Write the CPL again with ``parts``, which a workflow made. Gives the evidence that changes.

        ``own`` are the references of Prism's own positions. The ones the vendor
        run left out of its CPL, such as parts that aren't fitted, stay out.
        None when the release has no pack.
        """

        place = output_root / CANONICAL_FILES["cpl.csv"]
        if not place.is_file():
            return None
        with place.open(encoding="utf-8-sig", newline="") as before:
            left_out = own - {row[CPL_COLUMNS[0]] for row in csv.DictReader(before)}
        rows = [
            (part.ref, part.side.capitalize(), _number(part.x), _number(part.y), _number(part.rotation % 360))
            for part in sorted(parts, key=lambda part: natural_key(part.ref))
            if part.ref not in left_out
        ]
        text = io.StringIO(newline="")
        csv.writer(text, lineterminator="\n").writerows((CPL_COLUMNS, *rows))
        place.write_bytes(text.getvalue().encode("utf-8-sig"))
        return {EVIDENCE_FILES["cpl.xlsx"]: _workbook("JLC CPL", (CPL_COLUMNS, *rows))}


class VendorGenerateError(RuntimeError):
    """A vendor generator could not produce its files."""


def _number(value: float) -> str:
    """As the vendor run writes one: up to six decimals, without the zeros at the end."""

    text = f"{value:.6f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def _workbook(title: str, rows: Sequence[Sequence[str]]) -> bytes:
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell

    book = Workbook(write_only=True)
    sheet = book.create_sheet(title)
    for row in rows:
        cells = [WriteOnlyCell(sheet, value) for value in row]
        for cell in cells:
            # A reference such as "=R1" is text, never a formula.
            cell.data_type = "s"
        sheet.append(cells)
    content = io.BytesIO()
    book.save(content)
    return content.getvalue()


def _copy(source: Path, destination: Path) -> Path:
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    return destination


JLCPCB_PROFILE = JlcpcbProfile()
