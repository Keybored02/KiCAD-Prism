---
title: Generate files with workflows
description: Run the workflows that make a project's PDFs, Gerbers, renders and panels, write your own, and choose what goes in a release.
sidebar:
  order: 6.5
---

A workflow is a list of steps that makes files from a project: PDFs, Gerbers,
renders, a panel or an archive for the fab. Prism comes with three, and you can
change them or write your own. The same workflows can add files to a
[release](/KiCAD-Prism/use/release-studio/#workflows-in-a-release).

![The Workflows page: the Design Outputs, Manufacturing Outputs and 3D Renders workflows, each with a short description](../../../assets/screenshots/workflows.jpg)

## Run a workflow

Designers and administrators run workflows. Everyone who sees the project can
read their logs and download their files.

1. Open **Workflows** and select a card.
2. If the workflow has options, optional steps or steps that run per variant,
   choose them and select **Run**.
3. Follow the steps under the cards. Select a step to read its log.

Workflows run on Prism's checkout, not on the branch or commit you selected in
the header. When every step succeeds, the files are committed to the project's
folder and pushed to the remote, and the
[Assets Portal](/KiCAD-Prism/use/files/#check-generated-files-in-the-assets-portal)
lists them. If the push fails, a warning says so. In a repository that holds
several projects, the commit contains only the project's own folder.

When a step fails, nothing is committed: **Download** and **Commit** act on the
files the other steps made. The files of a run are kept for seven days;
**⋯ → Last run** shows it again.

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
   or keep them for download. **Include in new releases** selects the workflow in
   every new release; see
   [Workflows in a release](/KiCAD-Prism/use/release-studio/#workflows-in-a-release).
3. Write the **Command** of each step as you would in a terminal. **Insert**
   adds the project's files, Prism's own exports, the files of an earlier step
   and the options.
4. In **Files to keep**, name the files the step makes, such as `*.gbr`. The
   others are dropped, and the step's log lists them. **In a release** says what
   they can be there: one more file, or the release's own **Gerbers**, **Drill
   files**, **BOM** or **Positions**; see
   [Workflows in a release](/KiCAD-Prism/use/release-studio/#workflows-in-a-release).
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

**Files** are what the commands need besides the project, such as a preset or a
script. They are in the `{files}` folder, up to 5 MB each and 20 MB in all.

**Design Outputs**, **Manufacturing Outputs** and **3D Renders** can be edited
too, for one project. With a jobset they have one step, where you choose the
jobset's destination. **Use separate steps** replaces it with a step for each
file.

A changed or new workflow runs in the workflow container, which an
administrator turns on.

### Example workflows

Download one, then select **Import** above the cards.

| Workflow | What it makes | Plugin |
| --- | --- | --- |
| <a href="/KiCAD-Prism/workflows/archive-for-the-fab.json" download>Archive for the fab</a> | Gerbers and drill files in one zip | None |
| <a href="/KiCAD-Prism/workflows/interactive-bom.json" download>Interactive BOM</a> | A page that shows where each part goes | [Interactive HTML BOM](/KiCAD-Prism/admin/plugins/) |
| <a href="/KiCAD-Prism/workflows/kikit-panel.zip" download>KiKit panel</a> | [A panel](#make-a-panel), its Gerbers and its DRC | [KiKit](/KiCAD-Prism/admin/plugins/#kikit) |

## Make a panel

The **KiKit panel** [example](#example-workflows) repeats the board on a panel. It
needs KiKit, which an administrator
[installs](/KiCAD-Prism/admin/plugins/#kikit).

Whoever runs it chooses the rows, the columns, the space between the boards,
**V-cuts** or **Mouse bites**, and whether there are rails above and below. The
files go to the `Panel` folder of the manufacturing outputs:

- The panel's board. In **Assets Portal**, select it to open it in the PCB viewer.
- Its Gerbers and drill files, which open in the Gerber viewer, and a zip with
  both.
- `drc.md`, which compares KiCad's DRC of the panel with the DRC of the board. For
  each rule it shows what the board has, what that many boards would have and
  what the panel has. Rules that only the panel breaks are listed with their
  positions.

:::caution
Read `drc.md` before you order. The panel can break a rule on purpose, such as a
connector that overhangs the next board, so a difference doesn't stop the
workflow.
:::

The BOM, the positions and the packages for a manufacturer stay those of one
board.

For a panel that the options can't describe, change the **Panel** step. The files
`vcuts.json` and `mouse-bites.json` are KiKit presets: replace them with your
own.
