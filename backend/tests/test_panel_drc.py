"""The script that the KiKit panel workflow starts with. It runs in the workflow container, with KiCad's Python."""

import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parents[2] / "frontend/src/features/workflows/starters/panel_drc.py"


def _script():
    spec = importlib.util.spec_from_file_location("panel_drc", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def found(rule: str, count: int, severity: str = "error", **fields):
    item = {"description": "Pad 1 of U1", "pos": {"x": 1.5, "y": 2}}
    return [{"type": rule, "severity": severity, "description": rule.title(), "items": [item], **fields}] * count


class PanelDrcTests(unittest.TestCase):
    def setUp(self):
        self.compare = _script().compare

    def test_lists_what_the_panel_adds_first(self):
        lines = self.compare(
            found("clearance", 2) + found("silk", 3, "warning"),
            found("clearance", 8) + found("silk", 5, "warning") + found("hole_to_hole", 12),
            4,
        )
        rows = [[cell.strip() for cell in line.strip("|").split("|")] for line in lines if line.startswith("| ")]
        self.assertEqual(rows[0], ["Rule", "Severity", "Board", "4 boards", "Panel", "Difference"])
        self.assertEqual(rows[2], ["hole_to_hole", "error", "0", "0", "12", "+12"])
        self.assertEqual(rows[3], ["clearance", "error", "2", "8", "8", "0"])
        self.assertEqual(rows[4], ["silk", "warning", "3", "12", "5", "-7"])
        self.assertEqual([line for line in lines if line.startswith("## ")], ["## Only on the panel: hole_to_hole"])
        self.assertIn("- Pad 1 of U1 at 1.50, 2.00 mm", lines)
        self.assertEqual(lines[-1], "- and 2 more")

    def test_a_clean_board_and_panel(self):
        self.assertEqual(self.compare([], [], 4)[-1], "KiCad finds nothing on either.")


if __name__ == "__main__":
    unittest.main()
