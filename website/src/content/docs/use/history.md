---
title: Browse history, releases and files
description: Open an older revision, find a release, follow one file through renames, list every file of the project and compare two versions of a document.
sidebar:
  order: 2.2
---

**History** holds everything that happened to a project: its releases, its
commits and every file at any revision. Start here to open an older design, to
see who changed a file and when, or to find a file that is no longer there.

![The History page: Releases shown as cards with their tag, commit hash, message and date, and the Base and Compare buttons](../../../assets/screenshots/project-history.jpg)

## View another branch or commit

- **Branch.** The branch menu in the project header lists each branch of the
  remote once. Pick one to view its latest fetched commit.
- **Commit.** In **History**, select the eye icon (**Open this commit in the
  visualizer**) on any commit or release. On a release, the branch icon
  (**View this release in history**) shows it in the list of commits instead.

While you view anything other than the current checkout, a banner names the
branch or commit (for a commit, also how many commits it is behind) and
offers **Return to Branch Head** or **Return to Current Checkout**. You stay in
the section you are in.

To share a view of one exact revision, copy the link while a commit is open:
the URL carries the commit, so it keeps pointing at the same design after new
pushes. See [Links to a view](/KiCAD-Prism/automate/view-links/) for what a
link can hold.

### Commits from before a rename

History goes on past a rename or a move of the project, and past the change
from KiCad 5. A commit from before it says what the project was called then,
and Prism opens the design as it was, under that name.

To compare two commits, the project must be in the same folder in both. A
KiCad 5 project (`.pro`) cannot be opened or compared.

## Find a release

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

### Tags in a repository with several boards

The **History** of a board in a subfolder lists:

- every release published for the board, also before its tag is synced
- tags on a commit that changed the board's folder
- tags of the whole repository: on a commit that changed no board, such as a
  README update

It leaves out the tags of the other boards: on a commit that changed a folder
that has, or once had, a `.kicad_pro` file, or a schematic or layout elsewhere.

## See what a commit changed

Below the releases, **Commits** lists the commits of the project. Expand one to
see its changed files, and select a file to open it as it is in that commit. A
schematic, board, project, symbol or footprint file opens in the
**Visualizers**. For the others, see
[Open files](/KiCAD-Prism/use/files/#what-opens-and-where).

To see what changed inside the design, choose **Base** and **Compare** on two
commits; see [Compare two revisions](/KiCAD-Prism/use/design-comparison/).

## Follow the history of one file

Select **File history** next to a document in **Documentation**, or next to a
changed file in **History**. In the **Schematic** and **PCB** views of
**Visualizers**, the same icon in the toolbar is for the sheet or the board on
screen.

The list goes on through renames and moves. The eye icon of a commit opens the
file as it was then: a sheet or the board in the **Visualizers**, another file
as in the rest of the project page. A file that Prism cannot show has a
download icon instead.

A **Probable link** is a guess: Git does not say what the file was before, and
Prism took the best match among the files deleted in the same commit.

The address of the page opens the same history for others.

## Find any file of the project

Switch from **Commits** to **Files** to see every file in the project's folder
at the revision you are viewing, also those that no setting of the project
names. **Browse files** in **Overview** opens the same view.

- **Search** by words of a file's name or folder.
- **Select a file** to list only the commits that changed it, and to open or
  download it as it is in that revision.
- **Select a folder** to list the commits that changed anything in it, under the
  name it has now.

The folders above the list go from the repository to the project. Choose one to
list the files from there, such as shared libraries or the other boards. The
folder of a project that you cannot see is not listed, and only designers and
admins see the folder of a project that is not in Prism.

A file stored in Git LFS can be downloaded when the server has its content. The
files of a submodule are in another repository, so they are not listed.

### Find deleted or changed files

The menu above the list chooses which files to show:

- **Changed since** a release lists the files that are different now, and what
  happened to each: added, modified, renamed or deleted. A file that changed and
  went back is not listed. A sheet or a board has a **Compare** button that opens
  [Design Comparison](/KiCAD-Prism/use/design-comparison/) on it.
- **Deleted files** lists what is not in the project any more. Select one, then
  **Download** for its last version. The commits below hold the older ones.

## Compare two versions of a document

In the history of a document, choose **Base** on one commit and **Compare** on
another, then **Open comparison**:

- **Text, Markdown and tables** (CSV, TSV) are compared line by line. The words
  that changed in a line are marked, and stretches without changes are folded.
- **PDFs and images** open side by side. Prism does not mark what changed in them.

It works through renames and moves, and also on a commit that did not change the
document, such as a release: you get the version it had then. With **Changed
since** in **Files**, the **Compare** button of a document compares it with that
release. The address of the comparison opens it for others.

Text files up to 20 MB can be compared, and the first 10,000 lines of the
comparison are shown.
