---
title: Generate files with workflows
description: Run the workflows that make a project's PDFs, Gerbers, renders and panels, write your own, and choose what goes in a release.
sidebar:
  order: 6.5
---

A workflow is a list of steps that makes files from a project: PDFs, Gerbers,
renders, a panel or an archive for the fab. Prism comes with three, and you can
change them or write your own. The same workflows can make the files of a
release: the **Release** card
[chooses which](/KiCAD-Prism/use/release-studio/#choose-what-a-release-is-made-of).

![The Workflows page: the Design Outputs, Manufacturing Outputs and 3D Renders workflows, each with a short description](../../../assets/screenshots/workflows.jpg)

## Run a workflow

Designers and administrators run workflows. Everyone who sees the project can
read their logs and download their files.

1. Choose the branch in the page's header, and open **Workflows**. Above the cards,
   choose another commit if you don't want the latest.
2. Select a card. If the workflow has options, optional steps or steps that run per
   variant, choose them and select **Run**.
3. Follow the steps under the cards. Select a step to read its log.

When every step succeeds, the files are committed to the project's folder on the
branch you chose and pushed to the remote, and the
[Assets Portal](/KiCAD-Prism/use/files/#check-generated-files-in-the-assets-portal)
lists them. If the push fails, a warning says so. In a repository that holds
several projects, the commit contains only the project's own folder.

When a step fails, nothing is committed: **Download** and **Commit** act on the
files the other steps made. The files of a run are kept for seven days;
**⋯ → Last run** shows it again.

The latest commit is the one Prism has: select **Sync** first to have what was just
pushed. The files of an older commit aren't committed by themselves, since the branch
has changed since. Select **Commit** if you want them there anyway.

**Design Outputs**, **Manufacturing Outputs** and **3D Renders** come with Prism
and run the project's KiCad jobset. Until someone changes one of them, it shows
one log, and its commit holds everything that changed in the project's folder.

### Change how a card runs

The **⋯** menu of a card has:

- **Edit**: its details and steps; see [Write a workflow](#write-a-workflow). In
  a workflow you can't change, such as a shared one, you still choose how this
  project uses it.
- **Duplicate**: a copy in this project.
- **Copy to a project**: a copy in another project, with its files.
- **Export**: a `.json` file you can read and change, or a `.zip` with that file
  and a `files` folder when the workflow has files. **Import**, above the cards,
  adds either to another project or another Prism. If a file is missing, Prism
  names it and asks whether to import anyway; the workflow then marks the file
  **Missing** until you upload it.
- **Hide**, for Prism's own and shared workflows. **Show hidden**, above the cards,
  shows them again.
- **Reset to default**, for one of Prism's that was changed in this project.
- **Share with all projects** and **Stop sharing**, for administrators.
- **Remove**, for the project's own.

## Write a workflow

Designers write the workflows of a project. An administrator can keep that to
administrators, under **Settings → Access control**.

1. Select **New workflow**. It opens on **Details**, with one step to fill in. Or
   **Import** [an example](#example-workflows) and change it.
2. Give it an icon, a name and a description. Under **In this project**, choose
   what happens **After a run**: commit the files to one of the project's folders,
   or keep them for download.
3. Write the **Command** of each step as you would in a terminal. **Insert**
   adds the project's files, Prism's own exports, the files of an earlier step
   and the options.
4. In **Files to keep**, name the files the step makes, such as `*.gbr`. The
   others are dropped, and the step's log lists them. **In a release** says what
   they can be there: one more file, or the release's own **Gerbers**, **Drill
   files**, **BOM** or **Positions**. The **Release** card chooses which workflows
   a release uses; see
   [Choose what a release is made of](/KiCAD-Prism/use/release-studio/#choose-what-a-release-is-made-of).
   **Attach** publishes them on their own too, beside the release's zip.
5. Select **Try workflow**. It runs what is in the editor on the commit you
   choose, and commits nothing.
6. Select **Save**. Every save is a version, and the clock beside **Save** shows
   what each one changed.

A command starts in an empty folder, `{out}`, without network. If it writes
beside the project, choose **Starts in → A copy of the project**. For pipes and
`&&`, write `bash -c '...'`.

Besides `kicad-cli` and Python, a command can be one of a plugin, such as
`kikit`. An administrator [installs plugins](/KiCAD-Prism/admin/plugins/).

**Options** are what whoever runs the workflow can choose: a text, a number, one
of several choices, or something to turn on. The command reads one as
`{option.name}`. Don't put a password in an option: anyone who sees the project
can read it.

**Files** are what the commands need besides the project, such as a preset or
[a script](#run-your-own-python-script). They are in the `{files}` folder, up to 5 MB
each and 20 MB in all.

**Design Outputs**, **Manufacturing Outputs** and **3D Renders** can be edited
too, for one project. With a jobset they have one step, where you choose the
jobset's destination. **Use separate steps** replaces it with a step for each
file.

A changed or new workflow runs in the workflow container, which an
administrator turns on.

### Run your own Python script

A step can run a script that you upload. It needs no plugin. This one lists the test
points of the board, for whoever builds the test fixture:

```python title="test_points.py"
import csv
import sys

import pcbnew

board = pcbnew.LoadBoard(sys.argv[1])
points = [part for part in board.GetFootprints() if part.GetReference().startswith("TP")]
if not points:
    sys.exit("This board has no test points")

with open(sys.argv[2], "w", newline="") as file:
    table = csv.writer(file)
    table.writerow(["Reference", "Net", "Side", "X (mm)", "Y (mm)"])
    for part in sorted(points, key=lambda part: part.GetReference()):
        side = "Bottom" if part.IsFlipped() else "Top"
        x, y = (pcbnew.ToMM(value) for value in part.GetPosition())
        table.writerow([part.GetReference(), part.Pads()[0].GetNetname(), side, x, y])
print(len(points), "test points")
```

1. Open the workflow, or select **New workflow**. Under **Files**, select **Upload**
   and choose `test_points.py`.
2. Write the **Command** of a step:

   ```
   python3 {files}/test_points.py {board} {out}/test-points.csv
   ```

3. In **Files to keep**, enter `*.csv`. In **Save as**, enter
   `{name}-test-points.csv`, which starts with the project's name.
4. Select **Try workflow**, then read the step's log and download the file.
5. Select **Save**.

To change the script, upload a file with the same name. The versions of the workflow
keep the earlier ones. The script goes with the workflow when you duplicate, export
or share it.

If the script is already in the repository, don't upload it: run
`python3 {project_dir}/scripts/test_points.py`. Each run then uses the script of the
commit it runs on.

What a script finds:

- **Its arguments.** Pass what it needs with **Insert**, such as `{board}`, an option
  (`{option.side}`) or the files of an earlier step (`{steps.panel}`).
- **Its folder.** It starts in `{out}`, which is empty. Only the files named in
  **Files to keep** are kept.
- **Python 3.13** with its standard library, KiCad's `pcbnew`, `yaml` and Pillow
  (`PIL`). There is no network, so `pip install` doesn't work, and `numpy` and
  `pandas` aren't there. A module that is one `.py` file can be uploaded beside the
  script. For the others, an administrator can
  [add programs](/KiCAD-Prism/admin/plugins/#add-programs), such as `python3-numpy`.
- **A time limit.** A step has 120 seconds unless you change **Time limit, seconds**.

What the script prints is in the step's log. When it ends with an error, such as
`sys.exit("This board has no test points")`, the step fails and nothing is
committed, so a script can also be a check that stops the workflow.

:::caution
Don't put a password or a token in a script. Anyone who sees the project can download
it.
:::

### Example workflows

Download one, then select **Import** above the cards.

| Workflow | What it makes | Plugin |
| --- | --- | --- |
| <a href="/KiCAD-Prism/workflows/archive-for-the-fab.json" download>Archive for the fab</a> | Gerbers and drill files in one zip | None |
| <a href="/KiCAD-Prism/workflows/interactive-bom.json" download>Interactive BOM</a> | A page that shows where each part goes | [Interactive HTML BOM](/KiCAD-Prism/admin/plugins/) |
| <a href="/KiCAD-Prism/workflows/kikit-panel.zip" download>KiKit panel</a> | [A panel](#make-a-panel), its Gerbers, positions and DRC | [KiKit](/KiCAD-Prism/admin/plugins/#kikit) |

## Make a panel

The **KiKit panel** [example](#example-workflows) repeats the board on a panel. It
needs KiKit, which an administrator
[installs](/KiCAD-Prism/admin/plugins/#kikit).

Whoever runs it chooses the rows, the columns, the space between the boards,
**V-cuts** or **Mouse bites**, and whether there are rails above and below. The
files go to the `Panel` folder of the manufacturing outputs:

- The panel's board. In **Assets Portal**, select it to open it in the PCB viewer.
- Its Gerbers and drill files, which open in the Gerber viewer, and its positions.
- A zip with all three.
- `drc.md`, which compares KiCad's DRC of the panel with the DRC of the board. For
  each rule it shows what the board has, what that many boards would have and
  what the panel has. Rules that only the panel breaks are listed with their
  positions.

:::caution
Read `drc.md` before you order. The panel can break a rule on purpose, such as a
connector that overhangs the next board, so a difference doesn't stop the
workflow.
:::

For a panel that the options can't describe, change the **Panel** step. The files
`vcuts.json` and `mouse-bites.json` are KiKit presets: replace them with your
own.

### Release a panel

Choose how a release has the panel on the **Release** card of the **Workflows** page:

- **The release is of the panel.** Under **Files**, choose **KiKit panel** for the
  **Gerbers**. The drill files and the positions follow. The Gerbers and the
  manufacturer packs are then of the panel, and the positions have each part once for
  every board on it. Tick **KiKit panel** under **Additional files** too, to have the
  panel's board and `drc.md` in the release.
- **The release is of one board, and has the panel too.** Leave **Files** on
  **Default** and tick **KiKit panel** under **Additional files**. The release and its
  packs are those of one board. The panel's board, its zip and `drc.md` are beside
  them, and the zip is attached to the published release on its own.

The BOM and the drawings are of one board in both cases.

Before you order the assembly of a panel, ask the manufacturer which positions they
want. Some take the ones of the whole panel, others want one board and repeat it
themselves. For these, set **Positions** back to **Default**: they are measured from
one board's origin, so the release warns that they and the Gerbers may not match.
