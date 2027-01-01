"""A part proposed from files on the user's computer, without a project."""

from __future__ import annotations

from pathlib import Path
from unittest import mock

import pytest
from pydantic import ValidationError

from app.services import local_part_import_service as service
from app.services import project_component_import_service as imports
from app.services.kicad_footprint_normalizer import NormalizedFootprint

SYMBOL = '(symbol "Device:C" (property "Reference" "C") (symbol "C_0_1") (symbol "C_1_1"))'
BOARD_FOOTPRINT = '''(footprint "Capacitor_SMD:C_0402"
\t(layer "F.Cu")
\t(uuid "f1")
\t(at 10 20)
\t(property "Reference" "C105" (at 0 0))
\t(property "Sheetname" "secret sheet")
\t(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net 5 "SECRET_NET"))
\t(model "${KIPRJMOD}/packages3D/C_0402.step")
)'''


def _part(**values: object) -> service.LocalPart:
    return service.LocalPart(**{
        "reference": "C105", "value": "10u", "footprint": "Capacitor_SMD:C_0402", "symbol_lib_id": "Device:C",
        "fields": {"Reference": "C105", "Value": "10u", "Mnf.": "Murata", "PartNumber": "GRM21", "Sheetfile": "a.kicad_sch"},
        "symbol": SYMBOL, "symbol_version": "20250114", "footprint_text": BOARD_FOOTPRINT, "footprint_version": "20241229", **values,
    })


@pytest.fixture
def staged(tmp_path: Path):
    """Runs the import of a saved part and gives what it stages."""

    def run(part: service.LocalPart, models: tuple[tuple[str, bytes], ...] = ()) -> dict:
        with mock.patch.object(service, "catalog_service") as store, mock.patch.object(imports, "catalog_service") as catalog:
            store.store_root = tmp_path
            catalog.get_project_import_session.return_value = {"id": "s1", "scope": "local-part"}
            service.save_part("s1", part, models)
            with mock.patch.object(
                service.kicad_footprint_normalizer, "normalize_footprint", side_effect=lambda payload, _name: NormalizedFootprint(payload, False)
            ):
                imports.run_project_import_session("s1")
            assert not [call for call in catalog.update_project_import_session.call_args_list if call.kwargs.get("status") == "failed"]
            # Nothing says a project uses the part.
            catalog.index_project_component_usage.assert_not_called()
            return catalog.stage_project_import_proposals.call_args.args[1][0]

    return run


def _bytes(proposal: dict, kind: str) -> bytes:
    return Path(next(asset for asset in proposal["assets"] if asset["asset_type"] == kind)["staged_path"]).read_bytes()


def test_a_part_becomes_a_proposal_with_its_symbol_footprint_and_model(staged) -> None:
    proposal = staged(_part(), (("C_0402.step", b"solid"),))
    assert proposal["metadata"]["manufacturer"] == "Murata"
    assert proposal["metadata"]["manufacturer_part_number"] == "GRM21"
    assert proposal["metadata"]["footprint_lib_id"] == "Capacitor_SMD:C_0402"
    assert proposal["provenance"] == [{"source": "local_files", "reference": "C105"}]
    assert _bytes(proposal, "symbol").startswith(b"(kicad_symbol_lib") and b'(symbol "C" ' in _bytes(proposal, "symbol")
    assert _bytes(proposal, "3dmodel") == b"solid"
    # What the board adds to a footprint stays out of the library.
    footprint = _bytes(proposal, "footprint")
    assert b"SECRET_NET" not in footprint and b"secret sheet" not in footprint
    assert not {"model_not_resolved", "footprint_not_resolved"} & {finding["code"] for finding in proposal["findings"]}


def test_what_the_files_do_not_hold_is_a_finding(staged) -> None:
    missing_model = staged(_part())
    assert "model_not_resolved" in {finding["code"] for finding in missing_model["findings"]}
    missing_footprint = staged(_part(footprint_text="", footprint_version=""))
    assert "footprint_not_resolved" in {finding["code"] for finding in missing_footprint["findings"]}


def test_a_library_footprint_is_kept_as_it_is(staged) -> None:
    text = '(footprint "C_0402" (version 20241229) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")))'
    assert _bytes(staged(_part(footprint_text=text, footprint_version="")), "footprint") == text.encode()


def test_only_one_symbol_one_footprint_and_3d_models_are_taken() -> None:
    service.check_part(_part(), ["C_0402.step"])
    for part in (_part(symbol=SYMBOL + SYMBOL), _part(symbol="(kicad_sch)"), _part(footprint_text='(footprint "a"')):
        with pytest.raises(ValueError):
            service.check_part(part, [])
    for name in ("../C.step", "C.exe", ""):
        with pytest.raises(ValueError):
            service.check_part(_part(), [name])
    with pytest.raises(ValidationError):
        _part(symbol_version="1) (evil")
