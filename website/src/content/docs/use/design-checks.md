---
title: Check ERC and DRC
description: Run KiCad's ERC and DRC on any revision from the browser, open each violation where it is, and see the rules the checks use.
sidebar:
  order: 5.5
---

Run KiCad's own checks on the revision on screen, without KiCad and without a
release build, and go through the violations on the schematic and the board.

## Run the checks

**Overview** shows how many errors and warnings KiCad's checks find in the
revision on screen. If they have not run on it, select **Run ERC and DRC**.

The results are kept, so the next person sees them without a run. A release build
of the same commit, schematic and board already has them. Assistants can run the
same checks through [MCP](/KiCAD-Prism/automate/mcp/).

## Go through the violations

1. In **Overview**, select **ERC** or **DRC**. The violations are grouped by
   rule, and DRC includes unconnected items and differences between the board and
   the schematic.
2. Use **Errors**, **Warnings** and **Excluded** to choose which ones are listed.
   Violations excluded in KiCad are hidden until you ask for them.
3. Select a violation to open it in **Visualizers**. An arrow points at the
   problem, the items involved are drawn in colour, and the rest of the design is
   dimmed.
4. Go to the next one in the **Checks** list beside the design. It has the ERC
   beside the schematic, and the DRC beside the PCB and the 3D view.

The 3D view cannot mark a violation, so selecting one there opens the board. A
rule lists its first 500 violations. To share one violation, see
[Links to a view](/KiCAD-Prism/automate/view-links/).

## See the rules, or turn the checks off

The checks use the rules of the project: the severities and constraints in its
`.kicad_pro` file and the custom rules in its `.kicad_dru` file, both as they
are in that revision. Designers and admins can read them in **⋯ → Project
Settings**, under **ERC and DRC**. A rule that the project file does not name has
KiCad's default and is not listed. To change the rules, edit the project in
KiCad.

An admin can turn ERC and DRC off for a project in the same place. They are then
hidden in **Overview** and **Visualizers**, and cannot be run through the API or
MCP. **Release Studio** still runs its own checks for a build.
