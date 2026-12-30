---
title: Open documents, circuits and 3D models
description: Read the project's documents, tables, simulation circuits, Gerbers and 3D models in the browser, and check which commit a generated file comes from.
sidebar:
  order: 2.4
---

Select the name of a file to read it in Prism, without downloading it. It works
the same way in **Documentation**, **Assets Portal**, the files of a commit in
**History**, the README and its links, and the attachments of a comment.
**Download** always saves the file.

## What opens, and where

| File | How it opens |
| --- | --- |
| Schematic, board, project, symbol, footprint | In the **Visualizers**, from **History** |
| Schematic that is not part of the board, such as a simulation circuit | Over the page, with its sheets |
| Circuit drawn with another program (`.sch`, `.asc`) | Over the page, as a drawing you can zoom; see [Simulation circuits](#simulation-circuits-and-spice-files) |
| Markdown | With its formatting |
| CSV, TSV | As a table, up to 2,000 rows |
| Text: `.txt`, `.log`, `.rpt`, and SPICE netlists, models and logs | As text, up to 20 MB |
| 3D model | In the 3D viewer; see [3D models](#3d-models) |
| Gerber, drill file | In the Gerber viewer, from **Assets Portal** |
| PDF, image | In the page from **Documentation**, in a new tab from the other places |
| HTML page | In a new tab |

Any other file can only be downloaded. In **History**, a Gerber is listed and
not opened.

## Read the project documentation

![The Documentation page: the Markdown documents found in the project's documentation folder, each with a size, preview and download action](../../../assets/screenshots/documentation.jpg)

**Documentation** lists the files of the project's documentation folder, with
who last changed each one and when. Set the folder in
[Project Settings](/KiCAD-Prism/use/projects/#change-project-settings).

Images and links in a document start from the folder of that document, as on
your Git server. A path that starts with `/` starts from the project's folder. A
link to another document of the list opens it in the page. A link to any other
file of the project opens in a new tab, at the revision on screen.

To see the older versions of a document, or to compare two, select **File
history** next to it; see
[Follow the history of one file](/KiCAD-Prism/use/history/#follow-the-history-of-one-file).

## Check generated files in the Assets Portal

![The Assets Portal: Design Outputs and Manufacturing Outputs listed with their files, sizes and download actions](../../../assets/screenshots/assets-portal.jpg)

**Assets Portal** lists the files that [workflows](/KiCAD-Prism/use/workflows/)
committed to the output folders of the project, and its 3D models. They are
working files, not a release: a line at the top links the latest release.

- Each file shows the commit it comes from. Select the commit to open the project
  as it was then.
- A file is marked **Outdated** when a schematic or layout of the project changed
  after that commit. A folder shows how many of its files are outdated.
- Select the name of a Gerber or drill file to open it in the Gerber viewer. The
  board icon beside a folder opens all its Gerbers, and beside a `.kicad_pcb`,
  such as a panel, opens it in the PCB viewer.

:::note
Prism knows the commit that contains a file, not the design it was exported
from. A file exported from an old design and committed later is not marked
**Outdated**.
:::

## Simulation circuits and SPICE files

A KiCad schematic that the board does not use opens over the page with its
sheets, so you can read a simulation circuit kept beside the design. Prism does
not run the simulation.

Circuits drawn with gschem, Lepton EDA, LTspice, Qucs, Qucs-S or Xschem open as
a drawing. Symbols come from the repository when they are there, and parts of
the program's own library are drawn by Prism. A symbol that is in neither is a
box with its name. In an Xschem circuit, a graph is an empty frame, because its
curves are in the simulation results.

SPICE netlists, models and logs open as text: `.cir`, `.ckt`, `.sp`, `.spice`,
`.net`, `.lib`, `.mod`, `.mdl`, `.sub`, `.subckt` and `.inc`. In **Library
Manager**, the name of a component's SPICE model opens its source.

## 3D models

Rotate, zoom and fit a model in the 3D viewer. In **Library Manager**, the name
of a component's 3D model opens it the same way.

| Format | Files | Notes |
| --- | --- | --- |
| STEP | `.step`, `.stp`, `.stpz`, `.step.gz`, `.stp.gz` | Converted on the server |
| glTF | `.glb` | Shown as it is |
| STL, OBJ, PLY | `.stl`, `.obj`, `.ply` | Read as millimetres, since the file does not say its unit, and drawn in one colour |
| WRL | `.wrl`, `.wrz` | VRML 2.0, at the size KiCad gives it |
| 3MF | `.3mf` | With its unit and the colours of its materials |

In **Assets Portal**, **3D Models** lists every one of these files committed
anywhere in the project's repository, including mechanical folders next to its
KiCad subfolder. Each entry shows its folder and size, and you can filter the
list by name or folder. The preview names the exact commit it reads. To share
that revision, open the commit first, then copy the preview's URL.

Prism does not convert native Shapr3D, FreeCAD, SolidWorks and IGES files. Keep
the original CAD source and commit a STEP export when it changes. Prism does not
edit models or compare two versions of one, and a repository must hold a KiCad
project to be imported.

STEP files are limited to 32 MiB, also once unpacked, and their conversion to 30
seconds and 64 MiB of output. The other formats are limited to 64 MiB and two
million triangles. On Linux the converter and its children also have a 2 GiB
address-space limit. An invalid model, or one over a limit, shows an error
instead of a blank preview.
