"""A saved BOM check as a table to pass on: one row per line, with the day each figure was read. CSV or an Excel workbook.

It holds what the saved reading holds (``bom_checks.get``), so a figure a distributor's terms no longer let Prism keep is
not in the file either; its row says so.
"""

from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Mapping, Union

from app.services.supply.csv_cells import safe_cell

Cell = Union[str, int, float]

COLUMNS = (
    "Reference", "Manufacturer", "Manufacturer Part Number", "LCSC", "Quantity per board", "Needed", "Status", "Lifecycle", "Stock",
    "Unit price", "Currency", "Order quantity", "Extended", "Distributor", "Distributor Part Number", "Lead time (days)", "Read at (UTC)", "Link", "Note",
)
_STATUS = {"ok": "OK", "warning": "Needs attention", "error": "At risk", "fatal": "Critical", "unknown": "No data"}
_LIFECYCLE = {"active": "Active", "nrnd": "Not recommended for new designs", "last_time_buy": "Last time buy", "obsolete": "Obsolete", "unknown": ""}
_PROBLEM = {"not_found": "Not found", "gone": "No longer listed"}


def _time(iso: str | None) -> str:
    return datetime.fromisoformat(iso).astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M") if iso else ""


def _money(value: str | None) -> Cell:
    return float(Decimal(value)) if value else ""


def _note(entry: Mapping[str, Any]) -> str:
    if entry["state"] != "tracked":
        return "Unchecked"
    if entry.get("not_kept"):
        return "Stock and price not kept"
    if entry.get("bought_with"):
        return "Bought with another line"
    if entry.get("problem"):
        return _PROBLEM[entry["problem"]]
    return "Short for this build" if entry.get("short") else ""


def rows(check: Mapping[str, Any]) -> list[list[Cell]]:
    """The check's lines in the order of the file, as ``COLUMNS``."""

    found = check["reading"]["lookup"]["lines"]
    table: list[list[Cell]] = []
    for line in check["lines"]:
        entry = found[line["key"]]
        buy = entry.get("buy") or {}
        stock, lead = entry.get("stock"), entry.get("lead_time_days")
        table.append([
            " ".join(line["references"]), line["manufacturer"], line["mpn"], line["lcsc"], line["quantity"], entry["need"],
            _STATUS.get(entry.get("status") or "unknown", ""), _LIFECYCLE.get(entry.get("lifecycle") or "unknown", ""), "" if stock is None else stock,
            _money(buy.get("unit_price")), buy.get("currency", ""), buy.get("quantity", ""), _money(buy.get("extended")),
            f"{buy['connector_name']} (test data)" if buy.get("test_data") else buy.get("connector_name", ""), buy.get("sku", ""),
            "" if lead is None else lead, _time(entry.get("fetched_at")), buy.get("product_url") or "", _note(entry),
        ])
    return table


def as_csv(check: Mapping[str, Any]) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(COLUMNS)
    writer.writerows([[safe_cell(cell) for cell in row] for row in rows(check)])
    # The mark tells Excel the file is UTF-8.
    return ("\ufeff" + out.getvalue()).encode("utf-8")


def as_xlsx(check: Mapping[str, Any]) -> bytes:
    """The lines on one sheet, and what was checked, when and by whom on another."""

    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    book = Workbook(write_only=True)

    def cells(sheet, values, *, bold: bool = False) -> list[Any]:
        made = []
        for value in values:
            text = isinstance(value, str)
            cell = WriteOnlyCell(sheet, value=ILLEGAL_CHARACTERS_RE.sub("", value)[:32767] if text else value)
            if text:
                # A part number such as "=1+1" is text here, never a formula.
                cell.data_type = "s"
            if bold:
                cell.font = Font(bold=True)
            made.append(cell)
        return made

    lines = book.create_sheet("Lines")
    lines.freeze_panes = "A2"
    for index, name in enumerate(COLUMNS, start=1):
        lines.column_dimensions[get_column_letter(index)].width = max(12, len(name) + 2)
    lines.append(cells(lines, COLUMNS, bold=True))
    for row in rows(check):
        lines.append(cells(lines, row))

    reading, rollup = check["reading"], check["reading"]["lookup"]["rollup"]
    about = book.create_sheet("Check")
    about.column_dimensions["A"].width, about.column_dimensions["B"].width = 24, 48
    for name, value in (
        ("Name", check["name"]), ("File", check["file_name"]), ("Boards", check["build_quantity"]), ("Checked at (UTC)", _time(reading["checked_at"])),
        ("Checked by", reading["checked_by_name"]), ("Lines", rollup["lines"]), ("Lines priced", rollup["lines_priced"]),
        ("Cost", _money(rollup["cost_build"])), ("Currency", rollup["currency"] or ""),
    ):
        about.append([*cells(about, [name], bold=True), *cells(about, [value])])
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def file_name(check: Mapping[str, Any], suffix: str) -> str:
    return f"{check['name']} {_time(check['reading']['checked_at'])[:10]}.{suffix}"
