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
   use **Select all**. Projects already in the workspace are marked
   **Imported**.
6. Select **Import**. When the import finishes, the dialog shows **Import
   complete** and the projects appear in the workspace.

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

## Find your way around a project

The project sidebar has these sections. In **Visualizers** it shrinks to a
column of icons to leave room for the design; rest the pointer on it to open
it over the page, or select the button at its foot to keep it open there.

| Section | What it holds |
| --- | --- |
| **Overview** | The project's README, the [ERC and DRC](/KiCAD-Prism/use/design-checks/) counts and the latest release published from Prism, at the selected revision. Also the KiCad version that saved the PCB and the schematic, or their file format when the file is older than the KiCad Prism runs |
| **History** | Releases (tags), commits, and every file of the project at a revision; see [Browse history, releases and files](/KiCAD-Prism/use/history/). Also the entry point to [Design Comparison](/KiCAD-Prism/use/design-comparison/) |
| **Visualizers** | Schematic, PCB, 3D, BOM, Stackup and Assembly Assistant; see [View a design](/KiCAD-Prism/use/viewing-designs/) |
| **Review** | Every comment thread of the project, on the design and on comparisons; see [Review with comments](/KiCAD-Prism/use/comments/#go-through-every-thread) |
| **Workflows** | What makes the project's files: **Design Outputs**, **Manufacturing Outputs**, **3D Renders** and the workflows added to the project; see [Generate files with workflows](/KiCAD-Prism/use/workflows/) |
| **Release Studio** | Builds and sign-off of a release; see [Release Studio](/KiCAD-Prism/use/release-studio/) |
| **Supply** | Stock, cost and risk of the project's BOM, for the people who can read supply; see [Track supply](/KiCAD-Prism/use/supply/) |
| **Assets Portal** | Files the workflows produced, and committed 3D models; see [Open files](/KiCAD-Prism/use/files/#check-generated-files-in-the-assets-portal) |
| **Documentation** | Markdown and other documents from the project's documentation folder; see [Open files](/KiCAD-Prism/use/files/#read-the-project-documentation) |

**Workflows**, **Release Studio** and **Supply** don't follow the branch or
commit you selected. There, the banner says which revision the section uses.

<video autoplay loop muted playsinline poster="/KiCAD-Prism/media/project-tour-poster.jpg">
  <source src="/KiCAD-Prism/media/project-tour.webm" type="video/webm" />
  <source src="/KiCAD-Prism/media/project-tour.mp4" type="video/mp4" />
</video>

![The Overview page: the project name, its description, the README text and a rendered board image](../../../assets/screenshots/project-overview.jpg)

### Move to another board of the same repository

When a repository holds several projects, the project name in the header opens
**Boards in this repository**. It lists the projects you can see, with their
folders. You stay in the same section, on the same branch or commit. A board
that did not exist at that commit opens on its latest version, and Prism says
so.

## Organize projects in folders

The workspace shows folders and projects in **Gallery** or **List** view, and
the search box at the top searches projects by name, description and
metadata.

- **Create a folder.** Select the folder icon (**Create new folder**) next to
  **Import project**. The folder is created at the level you are viewing.
- **Rename or delete a folder.** Open the folder's **⋯** menu and choose
  **Rename** or **Delete folder**. Deleting a folder also deletes the folders
  inside it and moves their projects to the workspace root.
- **Move a project.** Open the project card's **⋯** menu, choose **Move to
  folder**, and pick the destination, or **Workspace Root**.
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
2. Choose **Delete project**.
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

**ERC and DRC** in the same dialog shows the rules the checks use, and lets an
administrator turn them off; see
[Check ERC and DRC](/KiCAD-Prism/use/design-checks/#see-the-rules-or-turn-the-checks-off).

The **Design data** block at the bottom of Project Settings shows the state of
the design data Prism keeps for each revision. See
[Design data](/KiCAD-Prism/use/design-data/).

## Open a project in desktop KiCad

**⋯ → Open in KiCad** in the project header opens the project in desktop
KiCad on your computer. It needs the Prism agent, which comes with the
[KiCad plugin](/KiCAD-Prism/use/kicad-plugin/), on that computer; without it,
nothing happens.

## Download a project

**⋯ → Download Project** in the project header gives a zip of the KiCad files
at the commit you are looking at. It opens in KiCad on a computer that has no
access to the repository. You need the `designer` or `admin` role.

Choose what it holds:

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

Each download is recorded as a `project.downloaded`
[event](/KiCAD-Prism/automate/webhooks/#events). The role limits an easy copy,
it does not hide a design: everyone who can open the project sees its files in
**Visualizers**.

## Open the repository on its Git server

**⋯ → Open on GitHub** (or GitLab, Gitea, Forgejo) opens the project's folder
in a new tab, at the commit or branch the page shows. In the workspace, the
project's properties link the same folder on the default branch.

Prism learns what a self-hosted server runs from your
[Git server connections](/KiCAD-Prism/admin/issue-trackers/) and
`PRISM_FORGE_HOSTS`. Without either, the entry reads **Open Repository** and
opens the repository's main page. A repository without a remote, or hosted by
Prism, has no entry.

## Choose a theme

**Settings → Appearance** has the theme of the interface: **Dark**, which is the
default, **Light**, or **System**, which follows the browser or the operating
system. The choice applies at once and to every open tab. It is kept in that
browser, so another browser or computer starts in dark. The panel inside KiCad is
always dark.
