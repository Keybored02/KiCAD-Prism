"""Proposes one part of a design that is on the user's computer, not in a project.

The browser reads the design itself and sends the text of one symbol and one footprint, with the part's fields
and its 3D models. The part then waits in Import Center like one proposed from a project.
"""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from pathlib import Path, PurePosixPath
from typing import Any

from pydantic import BaseModel, Field

from app.services import kicad_footprint_normalizer
from app.services.component_catalog_service import catalog_service
from app.services.kicad_library_reader import form_end, model_references, symbol_library_version
from app.services.project_component_asset_extractor import (
    ContentAddressedAssetStager,
    _symbol_library_payload,
    _write_staged_asset,
    footprint_normalization_findings,
    sanitize_board_footprint,
)

LOCAL_PART_SCOPE = "local-part"
PART_FILE = "part.json"
MODELS_FOLDER = "models"
MODEL_SUFFIXES = frozenset({".step", ".stp", ".stpz", ".wrl", ".wrz"})

_SYMBOL_NAME = re.compile(r'\(symbol\s+"((?:\\.|[^"\\])+)"')
#: One symbol or one footprint. The largest FPGA symbols are about 1 MB.
_MAX_FORM_CHARS = 8 * 1024 * 1024


class LocalPart(BaseModel):
    reference: str = Field(min_length=1, max_length=100)
    value: str = Field(default="", max_length=1000)
    footprint: str = Field(default="", max_length=500)
    fields: dict[str, str] = Field(default_factory=dict, max_length=500)
    symbol_lib_id: str = Field(min_length=1, max_length=500)
    symbol: str = Field(max_length=_MAX_FORM_CHARS, description="The symbol's text, from the schematic.")
    symbol_version: str = Field(pattern=r"^\d{8}$", description="The format version of the schematic.")
    footprint_text: str = Field(default="", max_length=_MAX_FORM_CHARS, description="The footprint's text, empty when it was not found.")
    footprint_version: str = Field(default="", pattern=r"^(\d{8})?$", description="The format version of the board. Empty when the footprint is from a library.")


def _check_form(text: str, head: str) -> None:
    if not text.startswith(f'({head} "') or form_end(text, 0) != len(text):
        raise ValueError(f"This is not one KiCad {head}")


def save_part(session_id: str, part: LocalPart, models: Sequence[tuple[str, bytes]]) -> None:
    """Keep the part with the session's staged files, which go when the session does."""

    folder = Path(catalog_service.store_root) / "imports" / session_id
    (folder / MODELS_FOLDER).mkdir(parents=True, exist_ok=True)
    for name, payload in models:
        (folder / MODELS_FOLDER / name).write_bytes(payload)
    (folder / PART_FILE).write_text(part.model_dump_json(), encoding="utf-8")


def check_part(part: LocalPart, model_names: Sequence[str]) -> None:
    _check_form(part.symbol, "symbol")
    if part.footprint_text:
        _check_form(part.footprint_text, "footprint")
    for name in model_names:
        if PurePosixPath(name.replace("\\", "/")).name != name or PurePosixPath(name).suffix.lower() not in MODEL_SUFFIXES:
            raise ValueError(f"Not a 3D model: {name}")


def _footprint(part: LocalPart, name: str, findings: list[dict[str, str]]) -> bytes:
    if not part.footprint_version:
        return part.footprint_text.encode("utf-8")
    _, payload, _ = sanitize_board_footprint(part.footprint_text, part.footprint, version=part.footprint_version)
    normalized = kicad_footprint_normalizer.normalize_footprint(payload, name)
    findings.extend(footprint_normalization_findings(part.reference, normalized))
    return normalized.payload


def local_part_component(session_id: str) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, str]], dict[str, str]]:
    """The saved part as a project's component, its staged assets, the findings and the library names."""

    folder = Path(catalog_service.store_root) / "imports" / session_id
    part = LocalPart.model_validate(json.loads((folder / PART_FILE).read_text(encoding="utf-8")))
    stager = ContentAddressedAssetStager(folder / "assets")
    findings: list[dict[str, str]] = []

    match = _SYMBOL_NAME.match(part.symbol)
    if match is None:
        raise ValueError(f"The symbol of {part.reference} has no name")
    name, payload = _symbol_library_payload(match.group(1), part.symbol, version=symbol_library_version(part.symbol_version))
    assets = [
        _write_staged_asset(
            stager, asset_type="symbol", filename=f"{name}.kicad_sym", payload=payload,
            target_library=part.symbol_lib_id.partition(":")[0], target_name=name, source_path="",
        )
    ]
    resolved = {"symbol_lib_id": part.symbol_lib_id}

    library, _, footprint_name = part.footprint.partition(":")
    if part.footprint_text and footprint_name:
        assets.append(
            _write_staged_asset(
                stager, asset_type="footprint", filename=f"{footprint_name}.kicad_mod",
                payload=_footprint(part, footprint_name, findings),
                target_library=library, target_name=footprint_name, source_path="",
            )
        )
        resolved["footprint_lib_id"] = part.footprint
        for path in model_references(part.footprint_text):
            model = PurePosixPath(path.replace("\\", "/")).name
            file = folder / MODELS_FOLDER / model
            if model and file.is_file():
                assets.append(
                    _write_staged_asset(
                        stager, asset_type="3dmodel", filename=model, payload=file.read_bytes(),
                        target_library=library, target_name=model, source_path="",
                    )
                )
            else:
                findings.append({"code": "model_not_resolved", "severity": "warning", "message": f"3D model could not be resolved: {path}"})
    elif part.footprint:
        findings.append({"code": "footprint_not_resolved", "severity": "error", "message": f"The footprint of {part.reference} was not among the files."})

    component = {"reference": part.reference, "value": part.value, "footprint": part.footprint, "fields": part.fields}
    return component, assets, findings, resolved
