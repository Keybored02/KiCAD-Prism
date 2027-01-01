---
title: Release a board with Release Studio
description: Build manufacturing documents from a KiCad revision, get designer and QA sign-off, and publish the release to GitHub or GitLab.
sidebar:
  order: 7
---

Release Studio turns one revision of a KiCad project into a set of
manufacturing documents, gets a designer and a QA reviewer to sign it off, and
publishes it as a GitHub or GitLab Release with the files attached.

The release tag is the drawing revision. You choose it before the build, so
every PDF carries it.

![Release Studio showing a finished build: the six stages on the left, the Gerber view in the middle, and the Release checks panel with DRC and ERC counts, the Designer and QA approvals and the JLCPCB pack on the right](../../../assets/screenshots/release-studio.jpg)

## Before you start

- **Roles.** A designer or admin starts a release. A designer, QA reviewer or
  admin signs off and publishes. A viewer can open Release Studio and inspect
  past runs.
- **Forge token.** Publishing needs a GitHub or GitLab token on the server
  with permission to create releases. Prism's SSH key can clone the
  repository but cannot create a release. If the token is missing, the
  **Publish** stage says which one to set; ask your administrator to set it as
  described in [Configuration](/KiCAD-Prism/admin/configuration/).
- **Remote.** The project must be imported from a GitHub or GitLab remote.
  Prism does not publish releases to other forges.

## Start a release

1. Open the project and choose **Release Studio** in the project navigation.
2. Choose **New release**. Release Studio opens on the **Source** stage.

### Source

1. In **Revision**, pick the commit to release. The list starts at the tip of
   the tracked branch. For an older commit, paste its full 40-character SHA
   into **Or paste a full SHA**.
2. Check **Board** and **Schematic**. Prism lists the `.kicad_pcb` and
   `.kicad_sch` files it finds in the project at that commit.
3. Choose a **Variant**. **Default** is the design without any variant
   applied. The other entries are the design variants Prism found at that
   commit (see [Variants and BOM](/KiCAD-Prism/use/variants-and-bom/)).
4. Select **Continue**.

Prism remembers your board, schematic and variant for the project's next release,
and reuses each one if it still exists at the commit you pick. A remembered variant that the new commit no longer has falls back to
**Default**.

### Identity

1. Enter the **Tag**, for example `v1.0.0`. It is printed as the drawing
   revision and becomes the name of the GitHub or GitLab Release. Start it
   with a letter or digit and use only letters, digits, dots, underscores and
   hyphens. The boards of one repository share its tags, so for one of several
   boards Prism suggests a tag that starts with the board's name, or like the
   board's last published one.
2. Enter the **Document name**. It is printed as DOCUMENT in the cover title
   block.
3. Pick the **Date** printed on the cover.
4. Optionally, add **Release notes**.
5. Select **Continue**.

Prism checks whether the tag already exists on GitHub or GitLab. If it does,
you cannot continue: tags are never overwritten. If Prism cannot reach the
forge, you can continue, and a clash stops the release at **Publish** instead.

### Manufacturing

This stage shows what the release will be made of: who makes its files, the
manufacturing details and the manufacturer packs. They are saved in the project, so
two releases are made the same way. See
[Choose what a release is made of](#choose-what-a-release-is-made-of).

1. Check the values. To change one, select **Edit in Workflows** and save there. The
   revision and the identity you entered are still here when you come back.
2. Select **Start build**.

**Start build** is off when the release can't be made as it is saved: a workflow it
uses was removed, or the commit doesn't have its BOM preset. The page says which.

After the build starts, Identity and Manufacturing are read-only for that run. A
change made meanwhile on the **Workflows** page is for the next build.

## Choose what a release is made of

Open **Workflows** and select the **Release** card. Designers and administrators can
change it, and everyone who sees the project can read it. Until someone saves it,
Prism makes every file and the IPC classes are Class 2.

What you save is for every later release of the project. A finished build keeps the
values it was made with.

### Files

A release has one set of Gerbers, one of drill files, one BOM and one set of
positions. For each, choose who makes it:

- **Default** is Prism's own export.
- **Manufacturing Outputs** uses the settings of the project's KiCad jobset. Choose
  it when the release must have the same files as the Workflows page.
- Another workflow is listed if one of its steps has that file under **In a release**
  (see [Write a workflow](/KiCAD-Prism/use/projects/#write-a-workflow)). Open its
  options below the list to change them; the ones you don't change follow the
  project's.

When you choose the Gerbers, the drill files and the positions follow if the same
workflow makes them. The three share an origin, so keep them together.

| What | Made from |
| --- | --- |
| Dossier, **Gerber** tab | The files you chose |
| Manufacturer packs | The Gerbers, drill files and positions you chose. The BOM is always Prism's, in the format of the manufacturer's order form |
| BOM PDF | The BOM you chose |
| The other PDFs, DRC and ERC | The board and the schematic. With the Gerbers of a panel they still show one board |

The Gerbers need their usual file extensions, the drill files must be Excellon, and
the BOM and positions must be CSV. If the step that makes one fails, the release has
Prism's own file and a warning says so.

**BOM preset** has the columns of the BOM, and how its lines are grouped. The list
starts with your organization's presets, marked **(organization)**, which an
administrator defines in **Settings > BOM presets**. Then come the presets saved in
the schematic, **Current project settings**, and KiCad's built-in ones (**Grouped By
Value**, **Grouped By Value and Footprint**, **Attributes**). Until you save one, a
release has the preset of the project's last release, or else the first of the list.
When a workflow makes the BOM, it chooses the columns too, and the field shows its
name.

### Additional files

Tick the workflows whose other files the release should have too, such as a panel or
an archive for the fab. They go in the dossier under `outputs/`. A release can use
up to 10 workflows.

Open **Options** under a ticked workflow for its options, its optional steps and its
variants. **Same variant as the release** follows the variant chosen in **Source**.

A workflow runs once in a release. If it also makes one of the files above, its options
are the same in both places: changing one changes the other.

Workflows run on the release's commit and board. `{prism.gerbers}` and the other
`{prism.…}` files in a command are the ones in the release. A workflow that fails
does not stop the build, and does not block the sign-off: look at **Release checks**
before you approve. Workflows need the workflow container, which an administrator
turns on.

### Manufacturing and assembly

The IPC classes, colours and via treatment are printed on the cover. All of them are
optional.

1. Choose the **Manufacturing IPC class** (IPC-6012 or IPC-6013, Class 1 to 3)
   and the **Assembly IPC class** (IPC-A-610 or J-STD-001, Class 1 to 3).
2. Choose the **Solder mask colour**, **Silkscreen colour** and **Via
   treatment**. Choose **Other** in any of these lists to type your own value.
3. Under **Manufacturer packs**, select each manufacturer you want an upload
   pack for, such as **JLCPCB**.
4. Optionally, attach a **Layer stackup PDF** from your fabricator. It must be
   under 14 MB, and it is appended unchanged to the fabrication drawing.
5. Optionally, attach a **Controlled impedance CSV**. Select **Download blank
   CSV template** to get the columns (see
   [Controlled impedance CSV](#controlled-impedance-csv)).
6. Select **Save**.

## Watch the build

The **Build** stage shows the build's progress, each pipeline step with its
duration, and the live output of the worker while it runs. Select a step to
read its log.

To stop a build, select **Cancel build**. The run is kept with a cancelled
status.

A failed or cancelled run is kept in the history and cannot be published.
Fix the cause and start a new release; a new run never changes an earlier one.
When you reopen a finished run, the live output is not replayed, but the
recorded failure and the per-step logs are still there.

An administrator can have Prism delete the files of old builds. A build marked
**no files** in the run history has lost them: start a new release to get them
again. This never happens to a build that is published, signed off, or the latest
that succeeded in the project.

Library table entries that point at a path on the server, and missing
`.pretty` libraries, are reported as warnings. They do not fail the build.

## Inspect the outputs

When the build succeeds, open **Outputs**. The tabs show:

- **Documents**: the drawing set as PDFs (cover, fabrication, assembly,
  testpoint, drill, schematic and BOM). Select a drawing to preview it, and
  download it from its toolbar.
- **Gerber**: the fabrication files in a board viewer, with layer, drill and
  placement views.
- **Members**: every file in the release, grouped by kind. A Gerber or drill
  file opens in the board viewer; select **Text** to read it as text instead.
- **Evidence**: DRC and ERC reports and the build's warnings.

Select **Dossier** to download the whole release as an archive, or **Build
evidence** to download the reports, logs and timings.

The **Release checks** panel on the right has three parts:

- **Checks**: the DRC and ERC error and warning counts, the open comments, how
  each workflow ended, and any 3D models the build could not pin. Select a
  failed step to read its log.
- **Approvals**: the Designer and QA sign-off.
- **Manufacturer**: the state of each selected manufacturer pack, with a
  download for each ready pack. A pack is ready only when every file it
  promises exists; for JLCPCB that is the Gerbers, the drill files,
  `bom.csv`, `cpl.csv`, `bom.xlsx` and `cpl.xlsx`.

Above the outputs, people who read supply see the supply health of the BOM
the build exported. It never blocks the release; see
[Supply in Release Studio](/KiCAD-Prism/use/supply/#supply-in-release-studio).

**Open comments** counts the threads of the project that are not resolved, on
the design and on comparisons. Select it to open them in **Review**. It is a
warning: it blocks neither the approvals nor the release. **Publish** shows it
again while threads are open. A published release does not show it, because the
count is today's.

## Sign off a release

A release needs two approvals, one in each slot, both on this exact build. A
new build of the same commit starts with no approvals.

- **Designer**: the person who started the build. An admin can fill the slot
  for them with a written note.
- **QA**: a QA reviewer or admin who is not the person in the Designer slot.
  An admin can fill both slots with a written note.

To approve:

1. Open **Outputs** and find your slot under **Approvals**.
2. Optionally, type a **Note**.
3. Select **Approve**.

Unwaived DRC or ERC errors block approval. KiCad waivers (exclusions) committed
with the design count as cleared. Only an admin can approve over remaining
errors, and must type an **Override note**. Warnings never block.

If the build lists unpinned 3D models (a model file on the server that could
not be read, or a missing `.wrl` that KiCad would replace with a STEP model),
tick the box acknowledging them before you approve. The acknowledgement is
recorded with your approval. It does not block the release.

To take an approval back before the release is published, type a
**Withdrawal note** and select **Withdraw**. The person who approved, or an
admin, can withdraw.

## Publish the release

1. When both slots are approved and every selected manufacturer pack is
   ready, select **Continue** in **Release checks** to open **Publish**.
2. Check the **Tag**, **Document name**, **Date** and **Notes**. You cannot
   edit them here.
3. If the build lists unpinned 3D models, tick the acknowledgement again.
4. Press and hold **Hold to publish to GitHub** (or **GitLab**) until it
   completes.

Prism creates a Release named after the tag on the build's commit, and
attaches the release as `<project>-<tag>.zip` plus each selected manufacturer
pack. The Publish stage then links to the Release.

A file of a workflow can be attached on its own too, such as the archive for the
fab, so nobody has to open the zip to get it. Tick **Attach** beside it in the
workflow before you build. **Attached files** in the Publish stage lists them. A
release can have 20, and they stay in the zip as well. In their names, spaces and
other special characters become `-`.

If someone deletes the Release on GitHub or GitLab later, Release Studio shows
the release as missing there, and so does the project's **History**. Prism keeps its own record of the publish and
does not recreate the Release.

## Find an earlier run

- **Current** shows the newest run.
- **History** lists every run with its status. Select one to open its stages.
  Use the panel button to hide or show the run list.

The strip at the top of a run shows its commit, status, variant, document
name and revision.

## What a release contains

### Documents

| Drawing | Contents |
| --- | --- |
| Cover | Title block (DOCUMENT, REVISION, DATE, COMMIT, VARIANT), revision history, board characteristics, and the manufacturing and assembly specification from the IPC fields |
| Fabrication | Layer plots, then the impedance table if you uploaded a CSV, then your stackup PDF unchanged |
| Assembly | Assembly views of the board |
| Testpoint | Test point views |
| Drill | Drill drawing, with via types, counts and spans taken from the board |
| Schematic | The schematic |
| BOM | The BOM from your chosen preset, as a CSV and a typeset PDF. With an organization preset, the CSV and the PDF print the preset's columns, order and headers (a field a symbol spells another way still fills its column); otherwise it prints Reference, Qty, Value, Manufacturer, MPN, Footprint, Datasheet and DNP |

The cover's revision history lists this release first, then the earlier
GitHub or GitLab Releases of the repository. If Prism cannot reach the forge,
it shows only this release.

The JLCPCB pack keeps its own BOM in JLCPCB's format, separate from the
release BOM.

![A connector interface control sheet from the documentation prototypes: front, mating face, side and isometric views from the STEP model, the identification fields, the pinout with the nets each pin reaches, and a board locator. The prototypes are run by hand and are not part of the product yet](../../../assets/screenshots/connector-icd.jpg)

### Archives

- The **dossier** holds the released files: Gerbers and drill files, BOM and
  component placement files, the document PDFs, the files of the workflows
  under `outputs/<workflow>/`, and a `manifest.json` that lists every file with
  its digest. Building the same commit with the same inputs again produces the
  same files, byte for byte, except those of the workflows: a command may write
  something else each time.
- The **build evidence** holds what is not part of the release itself: DRC
  and ERC reports, per-step logs, timings and board facts.
- The **published zip** is the dossier's files in a zip.

## Controlled impedance CSV

The template has these columns:

| Column | Meaning |
| --- | --- |
| `Type` | `SE` (single-ended) or `DIFF` (differential) |
| `Name` | Net or pair name |
| `Layer pair` | For example `F.Cu-In1.Cu` |
| `Target Z (Ω)` | Target impedance |
| `Tolerance (Ω)` | Allowed deviation |
| `Width (mm)` | Trace width |
| `Spacing (mm)` | Pair spacing, for `DIFF` rows |
| `Notes` | Free text |

Prism ignores columns it does not know.

## Project settings

Release Studio reads no settings from the project's `.prism.json`. In
particular, the `jobset` path there is not used: Release Studio runs its own
fixed set of KiCad exports rather than a `.kicad_jobset`.

Prism stores the remembered Source choice and
[what a release is made of](#choose-what-a-release-is-made-of) itself. Release configuration files committed under
`.prism/release-studio/configurations/` by older versions of Prism are not
read when you start a release from the browser.

The drawing style of the PDFs is fixed: Prism's sheet style and typeface, with line
weights measured at paper scale. You cannot change it per project, and the drawing
sheet of the KiCad project (`.kicad_wks`) is used only in the schematic PDF.
