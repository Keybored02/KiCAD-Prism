"""Compare the DRC of a panel with the DRC of its board.

    python3 panel_drc.py BOARD PANEL ROWSxCOLUMNS REPORT

A panel repeats what KiCad finds on the board, once for each copy. The report
lists what it has on top of that. It doesn't fail the step: the holes of mouse
bites are always too close to each other, so a person has to judge.
"""

import json
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

LISTED = 10


def drc(board):
    """What KiCad finds on a board, without the violations its designer excluded."""
    with tempfile.TemporaryDirectory() as folder:
        report = Path(folder, "drc.json")
        command = ["kicad-cli", "pcb", "drc", "--format", "json", "--units", "mm", "--severity-all"]
        done = subprocess.run([*command, "--output", str(report), board], capture_output=True, text=True)
        if not report.exists():
            sys.exit(f"{done.stdout}{done.stderr}\nDRC didn't run on {board}")
        found = json.loads(report.read_text(encoding="utf-8"))
    return [one for part in ("violations", "unconnected_items") for one in found.get(part, []) if not one.get("excluded")]


def place(violation):
    items = violation.get("items") or [{}]
    where = items[0].get("pos")
    text = "; ".join(item.get("description", "") for item in items[:2])
    return f"{text} at {where['x']:.2f}, {where['y']:.2f} mm" if where else text


def compare(board, panel, copies):
    """The report's lines. ``board`` and ``panel`` are what ``drc`` found."""
    kinds = {(one["type"], one["severity"]) for one in [*board, *panel]}
    on_board = Counter((one["type"], one["severity"]) for one in board)
    on_panel = Counter((one["type"], one["severity"]) for one in panel)
    # What the panel adds comes first, the most frequent on top.
    more = {kind: on_panel[kind] - on_board[kind] * copies for kind in kinds}
    ordered = sorted(kinds, key=lambda kind: (-more[kind], kind))
    rows = [("Rule", "Severity", "Board", f"{copies} boards", "Panel", "Difference")]
    for kind in ordered:
        counts = on_board[kind], on_board[kind] * copies, on_panel[kind]
        rows.append((*kind, *map(str, counts), f"{more[kind]:+d}" if more[kind] else "0"))
    widths = [max(len(row[column]) for row in rows) for column in range(len(rows[0]))]
    lines = ["# DRC of the panel", "", f"Board: {len(board)}. Panel of {copies}: {len(panel)}.", ""]
    for number, row in enumerate(rows):
        lines.append("| " + " | ".join(text.ljust(width) for text, width in zip(row, widths)) + " |")
        if number == 0:
            lines.append("| " + " | ".join("-" * width for width in widths) + " |")
    if not kinds:
        lines[-2:] = ["KiCad finds nothing on either."]
    for rule, severity in ordered:
        if on_board[rule, severity] or more[rule, severity] <= 0:
            continue
        new = [one for one in panel if (one["type"], one["severity"]) == (rule, severity)]
        lines += ["", f"## Only on the panel: {rule}", "", new[0].get("description", ""), ""]
        lines += [f"- {place(one)}" for one in new[:LISTED]]
        if len(new) > LISTED:
            lines.append(f"- and {len(new) - LISTED} more")
    return lines


if __name__ == "__main__":
    board_file, panel_file, grid, report_file = sys.argv[1:]
    rows, columns = grid.split("x")
    lines = compare(drc(board_file), drc(panel_file), int(rows) * int(columns))
    Path(report_file).write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
