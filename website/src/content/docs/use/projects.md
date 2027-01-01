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

![The workspace in Gallery view: eight boards shown as cards with a rendered thumbnail, the Import project button at the top right, and the Projects and Library Manager sections in the sidebar](../../../assets/screenshots/workspace.jpg)

## Import a project

Prism reads projects from Git. You cannot upload files or edit a board in
Prism: engineers keep working in their own clones and push to the remote as
usual, and Prism follows the remote. For a quick look at files that are not in
Git, [preview them without importing](/KiCAD-Prism/use/viewing-designs/#preview-files-from-your-computer).

1. In the workspace, select **Import project**.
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
  visualizer**) on any commit or release. On a release, the branch icon
  (**View this release in history**) shows it in the list of commits instead.

While you view anything other than the current checkout, a banner names the
branch or commit (for a commit, also how many commits it is behind) and
offers **Return to Branch Head** or **Return to Current Checkout**. You stay in
the section you are in.

History goes on past a rename or a move of the project, and past the change
from KiCad 5. A commit from before it says what the project was called then.
Prism opens the design as it was, under that name. To compare two commits, the
project must be in the same folder in both. A KiCad 5 project (`.pro`) cannot be
opened or compared.

To see the history of one file, select **File history** next to it in
**Documentation**, or next to a changed file in **History**. In the **Schematic**
and **PCB** views of **Visualizers**, the same icon in the toolbar is for the
sheet or the board on screen. It opens the **Files** view of History with the
file selected. The list goes on through renames and moves, and the eye icon of
each commit opens the file as it was then. A **Probable link** is a guess: Git
does not say what the file was before, and Prism took the best match among the
files deleted in the same commit. The address of the page opens the same history
for others. **Documentation** also says who last changed each document, and
when.

### Compare two versions of a document

In the history of a document, choose **Base** on one commit and **Compare** on
another, then **Open comparison**:

- **Text, Markdown and tables** (CSV, TSV) are compared line by line. The words
  that changed in a line are marked, and stretches without changes are folded.
- **PDFs and images** open side by side. Prism does not mark what changed in them.

It works through renames and moves, and also on a commit that did not change the
document, such as a release: you get the version it had then. With **Changed
since** in **Files**, the **Compare** button of a document compares it with that
release. The address of the comparison opens it for others.

### Find any file of the project

In **History**, below the releases, switch from **Commits** to **Files** to see
every file in the project's folder at the revision you are viewing, also those
that no setting of the project names. Find a file by words of its name or
folder. Select it to list only the commits that changed it, and to open or
download it as it is in that revision. Select a folder to list the commits that
changed anything in it, under the name it has now.

While one file is selected, the eye icon of a commit opens that file as it was
then: a sheet or the board in the Visualizers, another file as in the rest of
the project page. A file that Prism cannot show has a download icon instead.

The folders above the list go from the repository to the project. Choose one to
list the files from there, such as shared libraries or the other boards. The
folder of a project that you cannot see is not listed, and only designers and
admins see the folder of a project that is not in Prism.

The menu above the list chooses which files to show:

- **Changed since** a release lists the files that are different now, and what
  happened to each: added, modified, renamed or deleted. A file that changed and
  went back is not listed.
- **Deleted files** lists what is not in the project any more. Select one, then
  **Download** for its last version. The commits below hold the older ones.

With **Changed since**, a sheet or a board has a **Compare** button that opens
[Design Comparison](/KiCAD-Prism/use/design-comparison/) on it.

A file stored in Git LFS can be downloaded when the server has its content.
The files of a submodule are in another repository, so they are not listed.

![The History page: Releases shown as cards with their tag, commit hash, message and date, and the Base and Compare buttons](../../../assets/screenshots/project-history.jpg)

To share a view of one exact revision, copy the link while a commit is open:
the URL carries the commit, so it keeps pointing at the same design after new
pushes. See [Links to a view](/KiCAD-Prism/automate/view-links/) for what a
link can hold.

### Find a release

**History** shows a card for each Git tag:

- A release published from Release Studio names who approved it. Select its tag
  to open its files in [Release Studio](/KiCAD-Prism/use/release-studio/), or
  **Release page** to open it on GitHub or GitLab.
- **Git tag** marks any other tag: one made by hand, or one moved to another
  commit after its release.
- **Release page deleted** means that the release is gone from GitHub or
  GitLab. Its files are still in Release Studio. Prism can only tell when the
  server has a token for the repository.

Select **Releases only** to hide the commits.

## Find your way around a project

The project sidebar has these sections. In **Visualizers** it shrinks to a
column of icons to leave room for the design; rest the pointer on it to open
it over the page, or select the button at its foot to keep it open there.

**Release Studio** and **Supply** don't follow the branch or commit you selected.
There, the banner says which revision the section uses.

| Section | What it holds |
| --- | --- |
| **Overview** | The project's README, and the KiCad version that saved the PCB and the schematic at the selected revision, or their file format when the file is older than the KiCad Prism runs. Also the latest release published from Prism, up to that revision, and the [ERC and DRC](#erc-and-drc) counts of that revision |
| **History** | Releases (tags) and commits, with the files each commit changed, every file of the project at a revision, and the entry point to [Design Comparison](/KiCAD-Prism/use/design-comparison/) |
| **Visualizers** | Schematic, PCB, 3D, BOM, Stackup and Assembly Assistant; see [View a design](/KiCAD-Prism/use/viewing-designs/) |
| **Review** | Every comment thread of the project, on the design and on comparisons; see [Review with comments](/KiCAD-Prism/use/comments/#go-through-every-thread) |
| **Workflows** | What makes the project's files: **Design Outputs**, **Manufacturing Outputs**, **3D Renders** and the workflows added to the project; see [Run a workflow](#run-a-workflow) |
| **Release Studio** | Builds and sign-off of a release; see [Release Studio](/KiCAD-Prism/use/release-studio/) |
| **Assets Portal** | Files the workflows produced and committed 3D models. Select a name to open it: a PDF, an image or an HTML page in a new tab, a Markdown file or a 3D model in the page, and Gerbers or a `.kicad_pcb` such as a panel in a viewer |
| **Documentation** | Markdown and other documents from the project's documentation folder, with the images they show. Select the name of a Markdown document, a PDF or an image to see it in the page, or of an HTML page to open it in a new tab |

<video autoplay loop muted playsinline poster="/KiCAD-Prism/media/project-tour-poster.jpg">
  <source src="/KiCAD-Prism/media/project-tour.webm" type="video/webm" />
  <source src="/KiCAD-Prism/media/project-tour.mp4" type="video/mp4" />
</video>

![The Overview page: the project name, its description, the README text and a rendered board image](../../../assets/screenshots/project-overview.jpg)

![The Workflows page: the Design Outputs, Manufacturing Outputs and 3D Renders workflows, each with a short description](../../../assets/screenshots/workflows.jpg)

![The Assets Portal: Design Outputs and Manufacturing Outputs listed with their files, sizes and download actions](../../../assets/screenshots/assets-portal.jpg)

![The Documentation page: the Markdown documents found in the project's documentation folder, each with a size, preview and download action](../../../assets/screenshots/documentation.jpg)

### ERC and DRC

**Overview** shows how many errors and warnings KiCad's checks find in the
revision on screen. If they have not run on it, select **Run ERC and DRC**. The
results are kept, so the next person sees them without a run. A release build of
the same commit, schematic and board already has them.

Select **ERC** or **DRC** to see the violations, grouped by rule. Use
**Errors**, **Warnings** and **Excluded** to choose which ones are listed.
Violations excluded in KiCad are hidden until you ask for them. DRC includes
unconnected items and differences between the board and the schematic.

Selecting a violation opens it in **Visualizers**: an arrow points at the
problem, the items involved are drawn in colour, and the rest of the design is
dimmed. The **Checks** list beside the design stays at that violation, so you
can go from one to the next. It has the ERC beside the schematic, and the DRC
beside the PCB and the 3D view.

The checks use the rules of the project: the severities and constraints in its
`.kicad_pro` file and the custom rules in its `.kicad_dru` file, both as they
are in that revision. Designers and admins can read those rules in **Project
Settings**, under **ERC and DRC**. To change them, edit the project in KiCad.

An admin can turn ERC and DRC off for a project in the same place. They are then
hidden in **Overview** and **Visualizers**, and cannot be run through the API or
MCP. **Release Studio** still runs its own checks for a build.

In the **Assets Portal**, each file shows the commit it comes from. Select the
commit to open the project as it was then. A file is marked **Outdated** when a
schematic or layout of the project changed after that commit. A folder shows how
many of its files are outdated. Prism knows the commit that contains a file, not
the design it was exported from. A file exported from an old design and committed
later is not marked.

In **History**, expand a commit to see its changed files. Selecting a file
does one of these things:

- A schematic, board, project, symbol or footprint file opens in the
  Visualizers at that commit.
- A schematic that is not part of the board, such as a simulation circuit, opens
  over the page with its sheets.
- A circuit drawn with gschem, Lepton EDA, LTspice, Qucs, Qucs-S or Xschem
  opens as a drawing you can zoom. Symbols come from the repository when they
  are there, and parts of the program's own library are drawn by Prism. A
  symbol that is in neither is a box with its name.
- A Markdown file opens with its formatting, a CSV or TSV file as a table, and a
  text file as text. SPICE netlists, models and logs are text files.
- A PDF, image or HTML file opens in a new browser tab, served from that commit.
- Any other file, such as a Gerber, is listed only.

### Tags in a repository with several boards

The **History** of a board in a subfolder lists:

- every release published for the board, also before its tag is synced
- tags on a commit that changed the board's folder
- tags of the whole repository: on a commit that changed no board, such as a
  README update

It leaves out the tags of the other boards: on a commit that changed a folder
that has, or once had, a `.kicad_pro` file, or a schematic or layout elsewhere.

## Run a workflow

Designers and administrators run workflows. Everyone who sees the project can
read their logs and download their files.

1. Choose the branch in the page's header, and open **Workflows**. Above the cards,
   choose another commit if you don't want the latest.
2. Select a card. If the workflow has options, optional steps or steps that run per variant,
   choose them and select **Run**.
3. Follow the steps under the cards. Select a step to read its log.

When every step succeeds, the files are committed to the project's folder on the
branch you chose and pushed to the remote, and the **Assets Portal** lists them. If the push fails, a
message says so. When a step fails,
nothing is committed: **Download** and **Commit** act on the files the other
steps made. The files of a run are kept for seven days; **⋯ → Last run** shows
it again.

The latest commit is the one Prism has: select **Sync** first to have what was just
pushed. The files of an older commit aren't committed by themselves, since the branch
has changed since. Select **Commit** if you want them there anyway.

**Design Outputs**, **Manufacturing Outputs** and **3D Renders** come with Prism
and run the project's KiCad jobset. Until someone changes one of them, it shows
one log, and its commit holds everything that changed in the project's folder.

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

## Organize projects in folders

The workspace shows folders and projects in **Gallery** or **List** view, and
the search box at the top searches projects by name, description and
metadata.

- **Create a folder.** Select the folder icon (**Create new folder**) next to
  **Import project**. The folder is created at the level you are viewing.
- **Rename or delete a folder.** Open the folder's **⋯** menu and choose
  **Rename** or **Delete Folder**. Deleting a folder also deletes the folders
  inside it and moves their projects to the workspace root.
- **Move a project.** Open the project card's **⋯** menu, choose **Move to
  Folder**, and pick the destination, or **Workspace Root**.
- **Inspect a project.** Click a project card once to open its properties
  panel: repository link, latest commit and tag, board size and thickness,
  file formats and dates. Double-click to open the project.
- **Change the thumbnail.** In the properties panel, use **Upload image**,
  **Use rendered board** or **Re-render**. **Regenerate thumbnail** in the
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

## Choose a theme

**Settings → Appearance** has the theme of the interface: **Dark**, which is the
default, **Light**, or **System**, which follows the browser or the operating
system. The choice applies at once and to every open tab. It is kept in that
browser, so another browser or computer starts in dark. The panel inside KiCad is
always dark.

## Move to another board of the same repository

When a repository holds several projects, the project name in the header opens
**Boards in this repository**. It lists the projects you can see, with
their folders. The page stays in the same section, on the same branch or
commit. A board that did not exist at that commit opens on its latest version,
and Prism says so.

## Open a project in desktop KiCad

**⋯ → Open in KiCad** in the project header opens the project in desktop
KiCad on your computer. It needs the Prism agent, which comes
with the [KiCad plugin](/KiCAD-Prism/use/kicad-plugin/), on that computer;
without it, nothing happens.

## Open the repository on its Git server

**⋯ → Open on GitHub** (or GitLab, Gitea, Forgejo) opens the project's folder
in a new tab, at the commit or branch the page shows. In the workspace, the
project's properties link the same folder on the default branch.

Prism learns what a self-hosted server runs from your
[Git server connections](/KiCAD-Prism/admin/issue-trackers/) and
`PRISM_FORGE_HOSTS`. Without
either, the entry reads **Open Repository** and opens the repository's main
page. A repository without a remote, or hosted by Prism, has no entry.

## Download a project

**⋯ → Download Project** in the project header gives a zip of the KiCad files
at the commit you are looking at. It opens in KiCad on a computer that has no
access to the repository. Choose what it holds:

- **Design only**: the project file, every schematic, the board and its rules.
- **Design and libraries**: also the symbol and footprint libraries the design
  uses.
- **With 3D models**: also the 3D models on the board, and its parts as one GLB
  file for the [local preview](/KiCAD-Prism/use/viewing-designs/#preview-files-from-your-computer).
  If the 3D view of that commit is not ready yet, `PACK.txt` says so: download
  the zip again in a few minutes.

Library paths in the zip are relative to the project. `PACK.txt` names the
commit and lists anything that could not be included, such as a library that
exists only on one computer. The libraries that come with KiCad are listed
there and not copied. Outputs, documents, backups and local settings are left
out.

You need the `designer` or `admin` role. Each download is recorded as a
`project.downloaded` [event](/KiCAD-Prism/automate/webhooks/#events). The role
limits an easy copy, it does not hide a design: everyone who can open the
project sees its files in Visualizers.


## Preview 3D models

Select the name of a 3D model to rotate, zoom and fit it in the 3D viewer. It
works in **Assets Portal**, **Documentation**, the files of a commit in
**History**, a file's own history, the README and its links, and the
attachments of a comment. In **Library Manager** the name of a component's 3D
model opens the same way.

| Format | Files | Notes |
| --- | --- | --- |
| STEP | `.step`, `.stp`, `.stpz`, `.step.gz`, `.stp.gz` | Converted on the server |
| glTF | `.glb` | Shown as it is |
| STL, OBJ, PLY | `.stl`, `.obj`, `.ply` | Read as millimetres, since the file does not say its unit |
| WRL | `.wrl`, `.wrz` | VRML 2.0, at the size KiCad gives it |
| 3MF | `.3mf` | With its unit and the colours of its materials |

STL, OBJ and PLY models are drawn in one colour.

In Assets Portal, **3D Models** lists every one of these files committed
anywhere in the project's repository, including mechanical folders next to its
KiCad subfolder. Each entry shows its folder and size, and the list can be
filtered by name or folder. The preview names the exact commit it reads. To
share that revision, open the commit first, then copy the preview's URL.

Keep the original CAD source and commit a STEP export when it changes. Native
Shapr3D, FreeCAD, SolidWorks and IGES files are not converted by this viewer. A
repository must still contain a KiCad project to be imported; this does not add
mechanical-only repository import, model editing or mechanical base/head diffs.

STEP input is limited to 32 MiB, also once unpacked, and conversion to 30
seconds and 64 MiB of output. The other formats are limited to 64 MiB and two
million triangles.
On Linux the converter and its children also have a 2 GiB address-space limit.
Invalid or over-limit models show an error instead of opening a blank preview.
No extra package, service or administrator configuration is required.
