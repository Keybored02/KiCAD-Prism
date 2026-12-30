---
title: Import and organize projects
description: Import KiCad projects from Git, keep them in sync, sort them into folders, and set each project's paths and metadata.
sidebar:
  order: 1
---

This page shows how to bring a KiCad project from a Git repository into Prism,
keep it up to date with the remote, arrange projects in folders, and adjust
what Prism detected about each one.

Importing, syncing, moving and deleting projects, and editing project
settings, need the designer or admin role. Viewers can open and browse every
project they have access to.

![The workspace in Gallery view: eight boards shown as cards with a rendered thumbnail, the Import Project button at the top right, and the Projects and Library Manager sections in the sidebar](../../../assets/screenshots/workspace.jpg)

## Import a project

Prism reads projects from Git. You cannot upload files or edit a board in
Prism: engineers keep working in their own clones and push to the remote as
usual, and Prism follows the remote.

1. In the workspace, select **Import Project**.
2. In **Repository**, enter the clone URL, either HTTPS
   (`https://github.com/org/repo.git`) or SSH (`git@host:org/repo.git`).
3. Select **Analyze**. Prism queues a job that reads the repository and looks
   for KiCad projects. The dialog shows each step while it runs.
4. Pick the branch to import in **Branch**. Changing it analyzes that branch
   again, since another branch can hold different boards. Each project opens
   on the repository's default branch. A project that the default branch does
   not hold opens on the branch selected at import, even when another project
   from the same repository was imported from a different branch.
5. If the repository holds several KiCad projects, tick the ones you want, or
   use **Select All**. Projects already in the workspace are marked
   **Imported**.
6. Select **Import**. When the import finishes, the dialog shows **Import
   Complete** and the projects appear in the workspace.

A repository can hold any number of KiCad projects; each one you select
becomes its own Prism project. Importing a repository that is already in the
workspace lets you add the projects you skipped the first time.

Prism refuses local file paths, URLs with a username or password written into
them, and unusual Git transport protocols.

<video autoplay loop muted playsinline poster="/KiCAD-Prism/media/project-import-poster.jpg">
  <source src="/KiCAD-Prism/media/project-import.webm" type="video/webm" />
  <source src="/KiCAD-Prism/media/project-import.mp4" type="video/mp4" />
</video>

### Import a private repository

If the analysis cannot reach the repository, the dialog shows **Grant Prism
access** with the steps for that host:

- **SSH.** Copy **Prism's public key** and add it to the repository as a
  read-only deploy key. For GitHub and GitLab the dialog links straight to the
  deploy key settings. Then select **Try again**.
- **No key yet.** If the dialog says the workspace has no SSH key, or that the
  host is not trusted yet, an administrator has to create the key or add the
  host key under **Settings → Git & SSH** first.
- **HTTPS.** Private HTTPS remotes use the token the administrator configured
  for that host.

Administrators set up host access as described in
[GitHub](/KiCAD-Prism/admin/github/) and [GitLab](/KiCAD-Prism/admin/gitlab/).

### Lay out the repository for detection

Prism finds the schematic, board, jobset, README and thumbnail on its own in
most repositories. A predictable layout keeps detection reliable:

```text
project/
├── board.kicad_pro
├── board.kicad_sch
├── board.kicad_pcb
├── Outputs.kicad_jobset
├── README.md
└── docs/
```

Keep generated manufacturing files out of the design folder where you can.
If your layout differs, set the paths in [Project Settings](#change-project-settings)
instead of restructuring the repository.

## Keep a project in sync

Prism fetches every imported repository in the background, every five minutes
by default (your administrator can change or turn off the interval, see
[Configuration](/KiCAD-Prism/admin/configuration/)). An open project page
notices a newer commit on the branch you are viewing and offers **New revision
available · View**.

To fetch immediately:

1. Open the project.
2. Select **Sync** in the project header.

A notification tracks the sync and reports when it completes or why it failed.
Sync fetches the remote and moves Prism's checkout forward when that can be
done safely. It also reads the repository's default branch again, so a project
whose default branch changed on GitHub or GitLab opens on the new one.

### View another branch or commit

- **Branch.** The branch menu in the project header lists each branch of the
  remote once. Pick one to view its latest fetched commit.
- **Commit.** In **History**, select the eye icon (**Open this commit in the
  visualizer**) on any commit, or select a release.

While you view anything other than the current checkout, a banner names the
branch or commit (for a commit, also how many commits it is behind) and
offers **Return to Branch Head** or **Return to Current Checkout**.

![The History page: Releases shown as cards with their tag, commit hash, message and date, and the Base and Compare buttons](../../../assets/screenshots/project-history.jpg)

To share a view of one exact revision, copy the link while a commit is open:
the URL carries the commit, so it keeps pointing at the same design after new
pushes. See [Links to a view](/KiCAD-Prism/automate/view-links/) for what a
link can hold.

## Find your way around a project

The project sidebar has these sections. In **Visualizers** it shrinks to a
column of icons to leave room for the design; rest the pointer on it to open
it over the page, or select the button at its foot to keep it open there.

| Section | What it holds |
| --- | --- |
| **Overview** | The project's README, and the KiCad version that saved the PCB and the schematic at the selected revision, or their file format when the file is older than the KiCad Prism runs |
| **History** | Releases (tags) and commits, with the files each commit changed, and the entry point to [Design Comparison](/KiCAD-Prism/use/design-comparison/) |
| **Visualizers** | Schematic, PCB, 3D, BOM, Stackup and Assembly Assistant; see [View a design](/KiCAD-Prism/use/viewing-designs/) |
| **Workflows** | What makes the project's files: **Design Outputs**, **Manufacturing Outputs**, **3D Renders** and the workflows added to the project; see [Run a workflow](#run-a-workflow) |
| **Release Studio** | Builds and sign-off of a release; see [Release Studio](/KiCAD-Prism/use/release-studio/) |
| **Assets Portal** | Files the workflows produced and committed 3D models. The board icon opens Gerbers, or a `.kicad_pcb` such as a panel, in a viewer |
| **Documentation** | Markdown and other documents from the project's documentation folder |

<video autoplay loop muted playsinline poster="/KiCAD-Prism/media/project-tour-poster.jpg">
  <source src="/KiCAD-Prism/media/project-tour.webm" type="video/webm" />
  <source src="/KiCAD-Prism/media/project-tour.mp4" type="video/mp4" />
</video>

![The Overview page: the project name, its description, the README text and a rendered board image](../../../assets/screenshots/project-overview.jpg)

![The Workflows page: the Design Outputs, Manufacturing Outputs and 3D Renders workflows, each with a short description](../../../assets/screenshots/workflows.jpg)

![The Assets Portal: Design Outputs and Manufacturing Outputs listed with their files, sizes and download actions](../../../assets/screenshots/assets-portal.jpg)

![The Documentation page: the Markdown documents found in the project's documentation folder, each with a size, preview and download action](../../../assets/screenshots/documentation.jpg)

In **History**, expand a commit to see its changed files. Selecting a file
does one of three things:

- A schematic, board, project, symbol or footprint file opens in the
  Visualizers at that commit.
- A PDF, CSV, text or Markdown file opens in a new browser tab, served from
  that commit.
- Any other file, such as a Gerber, is listed only.

## Run a workflow

Designers and administrators run workflows. Everyone who sees the project can
read their logs and download their files.

1. Open **Workflows** and select a card.
2. If the workflow has options, optional steps or steps that run per variant,
   choose them and select **Run**.
3. Follow the steps under the cards. Select a step to read its log.

When every step succeeds, the files are committed to the project's folder and
pushed to the remote, and the **Assets Portal** lists them. When a step fails,
nothing is committed: **Download** and **Commit** act on the files the other
steps made. The files of a run are kept for seven days; **⋯ → Last run** shows
it again.

**Design Outputs**, **Manufacturing Outputs** and **3D Renders** come with Prism
and run the project's KiCad jobset. Until someone changes one of them, it shows
one log, and its commit holds everything that changed in the project's folder.

The **⋯** menu of a card has:

- **Edit**, or **View steps** for who can't change it; see
  [Write a workflow](#write-a-workflow).
- **Options**: what this project starts the workflow with, whether a run
  commits its files or only keeps them for download, and whether new releases
  include it; see
  [Workflows in a release](/KiCAD-Prism/use/release-studio/#workflows-in-a-release).
- **Duplicate**: a copy in this project.
- **Export**: the workflow as a file. **New workflow → Import a file** adds it to
  another project or another Prism.
- **Hide**, for Prism's own and shared workflows. **Hidden**, above the cards,
  shows them again.
- **Reset to default**, for one of Prism's that was changed in this project.
- **Share with all projects** and **Stop sharing**, for administrators.
- **Remove**, for the project's own.

## Write a workflow

Designers write the workflows of a project. An administrator can keep that to
administrators, under **Settings → Access control**.

1. Select **New workflow**. **Empty** starts with a step to fill in. The others
   work as they are: **Archive for the fab**, **Interactive BOM** and
   [**KiKit panel**](#make-a-panel).
2. In **Details**, give it a name and choose the folder its files go to. Design
   and manufacturing outputs are the folders of the project's settings.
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

### Make a panel

**New workflow → KiKit panel** repeats the board on a panel. It needs the KiKit
plugin, which an administrator [installs](/KiCAD-Prism/admin/plugins/#choose-a-plugin-that-has-a-command).

Whoever runs it chooses the rows, the columns, the space between the boards,
**V-cuts** or **Mouse bites**, and whether there are rails above and below. The
files go to the `Panel` folder of the manufacturing outputs:

- The panel's board. In **Assets Portal**, the icon beside it opens it in the PCB
  viewer.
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

## Organize projects in folders

The workspace shows folders and projects in **Gallery** or **List** view, and
the search box at the top searches projects by name, description and
metadata.

- **Create a folder.** Select the folder icon (**Create new folder**) next to
  **Import Project**. The folder is created at the level you are viewing.
- **Rename or delete a folder.** Open the folder's **⋯** menu and choose
  **Rename** or **Delete Folder**. Deleting a folder also deletes the folders
  inside it and moves their projects to the workspace root.
- **Move a project.** Open the project card's **⋯** menu, choose **Move to
  Folder**, and pick the destination, or **Workspace Root**.
- **Inspect a project.** Click a project card once to open its properties
  panel: repository link, latest commit and tag, board size and thickness,
  file formats and dates. Double-click to open the project.
- **Change the thumbnail.** In the properties panel, use **Upload image**,
  **Use rendered board** or **Re-render**. **Regenerate Thumbnail** in the
  card's **⋯** menu renders the board again.

Delete and other destructive actions ask you to press and hold the button; a
single click does nothing.

### Delete a project

1. Open the project card's **⋯** menu.
2. Choose **Delete Project**.
3. Press and hold **Hold to delete**.

Deleting removes the project from Prism and deletes Prism's copy of its files.
The Git remote is not touched. A designer cannot delete a project that has
signed releases; an administrator can.

## Change project settings

Project Settings overrides what Prism detected: the display name, the
description and the file paths.

1. Open the project.
2. Select **⋯ → Project Settings** in the project header.
3. Change the fields you need:
   - **Project name** and **Project description**, shown in the workspace and
     used by search.
   - **Schematic**, **PCB**, **Subsheets Folder**, **Design Outputs**,
     **Manufacturing Outputs**, **Documentation**, **Thumbnail**, **README**
     and **Jobset File**. Each field shows the path Prism resolved under
     **Resolved:**.
4. Select **Save**.

**Detect paths** runs detection again and fills in what it finds, without
saving. The badge under the title says whether the project uses
**auto-detected** paths or **explicit** settings.

Prism stores these settings in its own database and never writes them into
the repository. A `.prism.json` file committed in the repository also sets
them; when both exist, the values saved in Project Settings win.

The **Design data** block at the bottom of Project Settings shows the state of
the design data Prism keeps for each revision. See
[Design data](/KiCAD-Prism/use/design-data/).

## Open a project in desktop KiCad

**⋯ → Open in KiCad** in the project header opens the project in desktop
KiCad on your computer. It needs the Prism agent installed on that computer;
without it, nothing happens.


## Preview 3D models

In Assets Portal, **3D Models** lists every `.step`, `.stp` and `.glb` file
committed anywhere in the project's repository, including mechanical folders
next to its KiCad subfolder. Each entry shows its folder and size, and the list
can be filtered by name or folder. Select the eye icon to rotate, zoom and fit
a model in the existing 3D viewer. STEP and GLB files in **Design Outputs** and
**Manufacturing Outputs** have the same eye icon. The preview names the exact
commit it reads. To share that revision, open the commit first, then copy the
preview's URL.

Keep the original CAD source and commit a STEP export when it changes. Native
Shapr3D, FreeCAD and SolidWorks files are not converted by this viewer. A
repository must still contain a KiCad project to be imported; this does not add
mechanical-only repository import, model editing or mechanical base/head diffs.

STEP input is limited to 32 MiB and conversion to 30 seconds and 64 MiB of
output. GLB files are shown as committed, up to 64 MiB.
On Linux the converter and its children also have a 2 GiB address-space limit.
Invalid or over-limit models show an error instead of opening a blank preview.
No extra package, service or administrator configuration is required.
