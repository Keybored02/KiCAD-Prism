# ADR: Editable workflows and plugins, shared with Release Studio

- **Status:** Proposed (2026-12-29). Nothing here is built. §8 lists what the maintainer has to decide.
- **For:** [#1118](https://github.com/krishna-swaroop/KiCAD-Prism/issues/1118) (panels with KiKit). Related: [#230](https://github.com/krishna-swaroop/KiCAD-Prism/issues/230) (output customization).
- **Builds on:**
  - the step catalogue, `backend/app/release_studio/steps.py`: one entry per released file, with its command, output, canonicalizer and domains;
  - the build identity and the dossier ([`../release-studio/ARCHITECTURE.md`](../release-studio/ARCHITECTURE.md));
  - organization BOM presets, `backend/app/services/bom_presets.py`: a layout copied into the build when it is requested;
  - admin-declared KiCad libraries, `backend/app/services/kicad_libraries.py`: the same kind of registry, with follow and pinned updates;
  - the jobset runner behind the Workflows page, `backend/app/services/kicad_jobset_service.py`;
  - the job kinds and memory budget, `backend/app/services/job_kinds.py`.

## 1. Context

Release Studio runs a fixed set of exports. A team that needs a panel, an interactive BOM, its own Gerber rules or an archive named its own way makes it elsewhere and attaches it later. That file has no link to the commit, the settings or the approvals.

#1118 asks for KiKit. Supporting only KiKit leaves the next tool with the same problem, and one command per tool isn't enough either: a panel needs its own DRC, Gerbers and drill files after it. So this record is about a series of commands that a team writes for itself.

The Workflows page has the same limit. It has three fixed cards, and each one runs one destination of the project's KiCad jobset, commits what changed and pushes it. A project can't add a card. The two pages also export the same board with different settings, because a workflow follows the jobset and a release follows `steps.py`:

| File | Workflows, with `Outputs.kicad_jobset` | Release Studio |
| --- | --- | --- |
| Positions | Drill origin, one file for each side | Absolute origin, one file |
| Drill | Plated and non-plated holes apart, with a map | One file, no map |
| Gerbers | `.gbr` extension, precision 5 | Protel extensions, precision 6 |
| Parts not fitted | Sketched and crossed out on the fabrication layers | Drawn like the others |

On a board that moves its drill origin, the two placement files have different coordinates.

What the available tools look like:

| Fact | Consequence |
| --- | --- |
| `kicad-cli` alone makes most of what teams ask for | A workflow is useful before any plugin is installed |
| 38 of 130 plugins in KiCad's official repository show a command line in their source, KiKit and Interactive HTML BOM among them (2026-12-26; read, not run) | There are enough tools for a general mechanism. The others can be installed but give an error when they run (§3.10) |
| KiKit is 1.6.0 in that repository and 1.8.1 on GitHub and PyPI | One source is not enough |
| KiKit 1.8.1 depends on packages published only as source (`commentjson`, `pybars3`) | Installing a plugin can run its code. Installing needs the same isolation as running |
| A KiKit preset can name a Python file ([plugins](https://github.com/yaqwsx/KiKit/blob/master/docs/panelization/cli.md) and the `post` script) | Settings can be code. Refusing commands but accepting settings protects nothing |

## 2. The decisions in short

| # | Decision |
| --- | --- |
| T1 | A **workflow** is an ordered list of steps. A step is a command, what it reads, and the files to keep |
| T2 | Workflows are written on the Workflows page, where each one is a card. The three that exist become editable, and a project can add its own |
| T3 | A release uses the same workflow, by reference. It is one definition and one engine. Only the commit and the place where the files go are different |
| T4 | Designers write workflows for their project. Admins can share one with every project, and can limit the writing to admins |
| T5 | A **plugin** only adds commands. An admin installs it in Settings, where no command line is written |
| T6 | Every command runs in its own container: no network, no credentials, no other projects. Safety depends on that, not on who wrote the command |
| T7 | The container belongs to an optional Compose profile. Without it the three existing workflows run as today while nobody has edited them, and the others don't run |
| T8 | After each step the worker takes the files and gives them to the next steps read-only. The worker, never the container, commits them |
| T9 | A step that can't run, or fails, shows an error and stops nothing except the steps that need it |
| T10 | Workflows live in Prism's database. A commit in a project's repository can't add or change one |

## 3. Decisions

### 3.1 Where it lives

| Part | Where | Who |
| --- | --- | --- |
| Plugins | Settings | Admins |
| Workflows: write, try, run | Workflows page | Designers |
| Sharing one with every project | The card's menu | Admins |
| Workflows and options for one release | Release Studio, New release | Whoever can start a build |

The two places run the same thing:

| | From the Workflows page | In a release |
| --- | --- | --- |
| Steps and options | The same | The same |
| Commit | The head of the project's branch | The release's |
| Files | In the project's output folders with a commit and a push, as today, or only to download | In the dossier, under its approvals. Never a commit |

A panel for production belongs in a release. It needs the same commit, approvals and dossier as the board. The Manufacturing tab suggested in #1118 is where a released panel is used.

### 3.2 What a workflow contains

```json
{
  "schema": "prism.workflow/1",
  "name": "Panel for the fab",
  "description": "Panel, its Gerbers and one archive.",
  "save_to": "manufacturing",
  "options": {
    "copies": { "type": "number", "label": "Copies", "minimum": 1, "maximum": 10, "default": 2 }
  },
  "steps": [
    {
      "id": "panel",
      "name": "Panel",
      "command": "kikit panelize --layout 'grid; rows: 1; cols: {option.copies}; space: 2mm' --tabs full --cuts vcuts {board} {out}/panel.kicad_pcb",
      "keep": [{ "files": "panel.kicad_pcb", "to": "panel/", "domain": "bare_board" }]
    },
    {
      "id": "gerbers",
      "name": "Panel Gerbers",
      "command": "kicad-cli pcb export gerbers --output {out}/ {steps.panel}/panel.kicad_pcb",
      "keep": [{ "files": "*", "to": "panel/gerbers/", "domain": "bare_board" }]
    },
    {
      "id": "archive",
      "name": "Archive",
      "command": "python3 -m zipfile -c {out}/fab.zip {steps.gerbers}/",
      "keep": [{ "files": "fab.zip", "to": "acme-{revision}.zip", "domain": "bare_board" }]
    }
  ]
}
```

**Steps** run one at a time, from the top. Prism finds what a step needs from the `{steps.…}` in its command, so there is no graph to draw. A step can also run once for each variant, start in a copy of the project (a KiCad jobset writes next to its project), be one that a release may turn off, and have its own time limit.

**The command** is split into arguments and is not given to a shell. Someone who wants a pipe writes `bash -c '…'`: inside the container that is allowed.

**Placeholders:**

| Placeholder | Contents |
| --- | --- |
| `{board}`, `{schematic}`, `{project}` | The files at the commit, read-only. `{project}` is the `.kicad_pro` file |
| `{project_dir}` | The project's folder |
| `{jobset}` | The project's jobset |
| `{prism.gerbers}`, `{prism.drill}`, `{prism.bom}`, `{prism.positions}` | The exports with Prism's settings: the build's own in a release, made on the spot otherwise |
| `{steps.<id>}` | The files of an earlier step |
| `{files}` | Files uploaded with the workflow, such as a KiKit preset, a logo or a script |
| `{out}` | The step's own folder, where the command starts |
| `{variant}`, `{revision}`, `{date}`, `{commit}`, `{name}` | Facts about the run. Outside a release, `{revision}` comes from the title block |
| `{option.<id>}` | An option's value |

- An unknown placeholder, or a step that comes later, is refused when the workflow is saved.
- A value fills its own argument and can't add another. An argument that is only an empty placeholder is dropped.
- `${…}` is left alone. It belongs to KiCad's text variables and to the shell. To write `{name}` as plain text, use `{{name}}`.

**Options** are text, a number with limits, a choice or a switch. A switch holds the text to add when it is on, such as `--no-tracks`, which covers most conditions without an expression language. A value comes from whoever starts the run, or else from the project, or else from the workflow.

### 3.3 The cards

**The three existing ones** are in every project and stay the default:

- With a jobset, each has one step that runs the destination it runs today. A project can add steps before and after it, or pick another destination of the file. Export settings are still changed in KiCad, where the jobset is edited.
- Without a jobset, or without that destination, they fail today. They start instead with separate steps, one for each export, with the settings Release Studio uses.
- "Use separate steps" replaces the jobset with those. Prism doesn't translate a jobset by itself, because the result isn't the same (§3.4), and it says so.
- "Reset to default" goes back to Prism's version.
- `design`, `manufacturing` and `render` stay valid in the API.

**A project's own** look and work the same: a click runs them, and the log is below. One with options or variants asks for them first. The `workflows` setting of a project, a JSON list that Prism stores and never runs, leaves the dialog.

**Shared ones** are written and tried in a project, then shared by an admin.

- A project uses a shared workflow without copying it, so it gets the admin's corrections. It can change the options' values. To change the steps it duplicates the workflow, and the copy is then independent.
- Workflows don't inherit from each other. It would be hard to see what is going to run.
- Each save makes a version, with its author and date. A deleted workflow leaves the page, and its versions stay while a build names them.
- Workflows can be exported and imported as a file. Importing is a deliberate act in Prism, never the effect of a commit.
- Prism ships a few to start from: an archive for the fab, an interactive BOM, a KiKit panel.

**In a release,** whoever prepares it ticks the workflows to include and sets their options. A workflow can be ticked by default. Each one has its own folder in the dossier.

### 3.4 The runner

The worker has the database, the clone keys and every project in reach, so a command can't run there, not even with a clean environment.

A new service, `output-runner`, uses the backend image, because commands need the KiCad that is in it. It has:

- `network_mode: none`, a read-only root file system, no capabilities, `no-new-privileges` and a user that is not root;
- limits for processes, memory and CPU, and a temporary folder in memory;
- no `env_file`, no project folder, no database address, no Docker socket;
- two volumes that only the worker and the runner see: one that the runner can only read, and one for its output with a size limit.

One workflow goes like this:

1. The worker puts the staged project, the workflow's files and the list of steps in the read-only volume.
2. The runner runs one step without a shell, kills whatever the step left running, and says how it ended. If the step failed, its files are deleted.
3. The worker copies the step's regular files, within the limits, to the read-only volume. Links, pipes and anything else are left out with a note.
4. The next step starts with an empty output folder. It can read the earlier files and not change them.
5. After the last step the runner exits, and Docker starts a clean one.

The container is one for each workflow, not one for each step. The author of a workflow is the same for all its steps, and the files are already safe when the next step starts.

First limits, which an admin can change: 100 MB for a file, 200 MB and 2000 files for what is kept, 2 minutes for a step, 15 for a workflow, 2 GB of memory. The three existing workflows keep their limit of one hour. They have to be measured on large boards. The total matters because the dossier is assembled in memory, and each file is stored twice, as released and as made.

If no runner answers, the steps count as failed (§3.10). One workflow runs at a time, and the others wait. Cancelling the run stops the current step.

**What was tried**, on 2026-12-29 with Docker 29.6 and the official KiCad 10.0.4 image, on public boards from `fixtures/release-studio`:

- *A chain* on the USB-PD board: a panel from a small script, its Gerbers, drill files and DRC, a renamed archive, an interactive BOM, and positions. The chain took 5.2 s with the start of the container.
- *A KiCad jobset* as a command, with the eight manufacturing jobs of `Outputs.kicad_jobset`: 22 files in 6.3 s, in a copy of the project.
- *Hostile and broken steps*: a missing command, an option with spaces and `--output=` in it, a connection, a change to the project or to an earlier step's files, a command that hangs, a process left behind and detached, links and pipes, and a full output folder. Each one was refused or failed on its own, and the steps that didn't need it went on. In a first version, where all the steps shared one folder, a step could change earlier files, and a full folder made the next steps fail. Taking the files after each step fixed both.
- *A jobset against separate commands*, for `Outputs.kicad_jobset` on the USB-PD and Cynthion boards:

| Destination | Jobset | Separate commands |
| --- | --- | --- |
| Manufacturing, USB-PD | 22 files, 7.1 s | 22 files, 12.1 s |
| Manufacturing, Cynthion | 26 files, 11.3 s | 26 files, 18.3 s |
| Design, both | No files, exit code 6 | 5 files, 3.8 s and 7.7 s |

  Gerbers and drill files were identical. The BOM had other columns, and only the separate DRC reported the differences between schematic and board. The design destination names a folder, `./Layout/`, as the file of the board's PDF. KiCad 10.0.4 refuses it and drops the whole destination. A destination that doesn't exist also gives only code 6, so Prism has to check it first.
- *Real plugins*, one command each:

| Plugin | Board | Time | Memory | Two runs |
| --- | --- | --- | --- | --- |
| Interactive HTML BOM 2.13.0 | USB-PD | 1.5 s | not measured | Identical with a fixed file date |
| Interactive HTML BOM 2.13.0 | Cynthion, 6 layers | 5 s | 310 MB | Not repeated |
| KiKit 1.8.1, 2 × 2 panel | USB-PD | 11 s | not measured | New IDs and order. The Gerbers draw the same |
| KiKit 1.8.1, 2 × 2 panel | Cynthion, 6 layers | 39 s | 900 MB | Not repeated |

**What was not tried:** the workflow of §3.2 as it is written, KiKit inside a chain, Prism's own image, Podman, and two releases at once.

### 3.5 Variants

A build has one variant today, and Prism's own files stay with it. A step that runs for each variant repeats for the variants picked at the start, one folder each.

Each command has its own way to use a variant. Interactive HTML BOM 2.13.0 doesn't know KiCad 10's variants and gave three identical files for three variants. `kicad-cli pcb export pos` also needs `--exclude-dnp` to leave out the parts that aren't fitted. So the trial of §3.11 says when a step gives the same file for every variant.

### 3.6 Files, identity and evidence

- In a release, kept files are members of the dossier under `outputs/<workflow>/`, at the path the workflow gives.
- Two files at the same path would fail the dossier today. The second one is left out with a note.
- `canonicalizer_for` refuses a file type it doesn't know. Files from a workflow need a canonicalizer that keeps the bytes as they are.
- Each file belongs to `bare_board`, `assembly` or `documentation`, so an approval covers it.
- Prism opens what it recognizes: a board and Gerbers in their viewers, a DRC report with its counts, HTML in a sandbox with an origin of its own. The rest is a download.
- The steps, the values, the variants, the hashes of the workflow's files and the version and hash of each plugin are technical keys of the configuration. They change `technical_config_digest` and so the `build_key`.
- The evidence archive keeps the workflow, the arguments of each command, the log, the exit code, the time and the names of the files that were not kept.
- **Commands that don't repeat.** KiKit gives new IDs to what it draws, so a rebuild may differ. The dossier says so. The build keeps the panel it made, and its hash identifies that panel.

### 3.7 Files in the project

From the Workflows page the worker writes the kept files in the project, commits them and pushes, as today, with these differences:

- The commit has only the workflow's files. Today it takes everything that changed in the project's folder.
- The repository is locked while the files are written, not for the whole run.
- `save_to` is the design or the manufacturing outputs folder of the project's settings, or `assets/renders`. It can't be the project's own folder, and no part of the path can start with a dot. Otherwise a command could make Prism push a CI pipeline.
- If a step fails, nothing is committed, because new Gerbers next to old drill files are worse than none. The good files can be downloaded, and someone can choose to commit them.
- A workflow can also keep its files only for download, with no commit.
- A file that a workflow no longer makes stays in the repository, as today. The page shows it.

### 3.8 One source for Gerbers, BOM and positions

One definition is not enough while a release also exports its own files with other settings (§1).

1. At first a release adds the files of the workflows it includes. The three existing ones can't be included, because the dossier would have two sets of Gerbers.
2. Then a step can say that its files *are* the Gerbers, the drill files, the BOM or the positions. A release that includes it uses those and skips its own export. DRC and ERC always stay Prism's.

Vendor packs need exact formats. Each one has to be checked before it takes files from a workflow, and until then it keeps Prism's.

### 3.9 Plugins

Only an admin installs, updates, enables or removes a plugin. The registry is in the database, next to the KiCad libraries, and keeps who made each change and when.

- **Sources:** KiCad's package repository, others in the same format, a GitHub release, a PyPI package or an uploaded zip. There is no list of allowed plugins.
- **Exact version and SHA-256** for the plugin and for each package it depends on. A different hash stops the installation.
- **Two steps.** The worker downloads and checks the files and runs none of them. The runner then builds and unpacks them, without a network.
- **It adds commands.** Prism finds the ones the package declares, such as `kikit` or `generate_interactive_bom`, and makes them available to workflows by name. Each starts with only its own plugin's Python packages, so two plugins can need different versions of the same one. For a package that declares none, the admin names the file to start.
- **Versions stay** while a published build names them. Going back to one is a choice in Settings.

The screen follows KiCad's Plugin and Content Manager: repositories, search, versions, what is installed, what has an update, pin, install from a file. Colour themes and libraries are not listed.

A daily check tells admins about a new version. Automatic updates can come later, off by default.

A plugin works with some versions of KiCad and not with others. The first two use the Python bindings of KiCad 10, which KiCad 11 [removes](https://dev-docs.kicad.org/en/apis-and-binding/pcbnew/). A team that depends on one stays on the older KiCad on its desktops too. Prism compares the range the plugin declares with the KiCad in its image, and reports a mismatch instead of running it.

### 3.10 When a step doesn't work

An error stops nothing. It covers a missing command, a wrong KiCad version, a crash, the time limit, a file that wasn't made and a runner that is not there.

- The build goes on and completes, without that step's files. Steps that need it are skipped.
- **The people who approve see it.** The build and its dossier say which steps failed or were turned off, with the reason and the log.
- **Trying again makes another build.** The same inputs give the same `build_key`, so the number of the attempt is part of the configuration, and the first build stays as it was.

The documentation tells admins what to expect: many KiCad plugins only work inside KiCad, KiCad's packages don't say if they have a command, and problems in a plugin go to its author.

### 3.11 Trying a workflow

Without a trial, every typing mistake costs a release. The editor can run a workflow, or its steps up to one, on a commit, a variant and some options. It shows the log, the time, the files made and the files not kept. It makes no commit, no build and no approval. It can also run twice and say which files differ.

The results expire after 7 days. If a step names Prism's own files, only those are made.

### 3.12 Storage and cleanup

| Files | Where | When they go |
| --- | --- | --- |
| Handover volumes | Memory | After each workflow, at start and on cancel |
| A release's files, logs and workflow | Dossier and evidence | With the build |
| Files committed to the project | Repository | Never by themselves, as today |
| Results of a trial, or of a run without a commit | Job artifacts | After 7 days |
| Files uploaded with a workflow | Object store, by content | When no version and no build uses them |
| Plugin versions | The plugins' folder | When not in use and no published build names them |

Today every successful build pins its dossier and evidence for good, published or not. With larger outputs that needs a limit: an admin can have the files of unpublished builds deleted after some days. It is off by default, never touches a build that is published, approved or the latest good one of its project, and leaves the build in the history without its files.

### 3.13 Panels

A KiKit panel is a workflow like any other. Three things about it stay true:

- DRC on a panel can't be a plain pass or fail. The USB-PD board has 84 violations, so four copies would give 336, but its KiKit panel has 572. Of those, 206 are holes too close to each other, which is how mouse bites are made. The dossier lists what the panel adds, and people judge it.
- The BOM and the placement file stay those of the single board. Wrong quantities or coordinates are worse than missing ones, and the dossier says so.
- Vendor packs keep using the single board.

## 4. What this does not do

- No window of a plugin, and no plugin that adds a button to KiCad.
- No command that needs the network. Ordering from a manufacturer is not an output.
- No workflow that a repository turns on by itself.
- No conversion of a jobset into steps.
- No plugins inside the Prism image. Prism downloads what an admin asks for and doesn't redistribute it, so each plugin keeps its own licence.
- No workflows for Prism's own documents. That is #230.

## 5. Consequences

- **One more container** for deployments that turn it on, with its share of memory. The handover volumes are in memory too.
- **Upgrades** of the KiCad image can break a command or turn a plugin off. Release notes have to say when the KiCad version changes.
- **Support.** Problems in a command will be reported to Prism first. The log and the workflow in the evidence show whose problem it is.
- **What isolation doesn't cover.** A command can make a wrong or misleading file, and use its share of CPU and memory. Containers share the host's kernel, so a deployment that can't accept that risk leaves the runner off.
- **A release can miss a file someone asked for.** This follows from §3.10. The dossier says so, but somebody has to read it before approving.

## 6. Work packages

Each one is a pull request to `dev`. The first group is useful without any plugin.

| ID | Contents |
| --- | --- |
| OT-1 | The runner: the Compose profile, one step at a time, limits, cancel, cleanup, tests that try to get out |
| OT-2 | Workflows: tables, versions, validation, options, files, the three existing ones, sharing, import and export. API only |
| OT-3 | Running and trying one: options, commit rules, files to download |
| OT-4 | The Workflows page: cards, menu, options, log by step |
| OT-5 | The editor |
| OT-6 | Workflow steps in a build: dossier, evidence, identity, failures |
| OT-7 | Choosing workflows in a release, and their results in Outputs and Checks |
| OT-8 | One source for Gerbers, drill files, BOM and positions |
| OT-9 | Single files attached to a published release |
| OT-10 | Plugins: registry, hash check, isolated installation, commands |
| OT-11 | KiCad's package repository and others in its format |
| OT-12 | Plugins in Settings, and the page in the documentation |
| OT-13 | The KiKit panel workflow, and panels in the viewers |
| OT-14 | Cleanup of unpublished builds and of unused plugins and files |
| OT-15 | The daily check for new plugin versions |

## 7. Alternatives considered

- **KiKit as a dependency, with its own screen.** The shortest way to #1118. KiCad's Python module belongs to the system Python and Prism runs in its own, so KiKit would be a separate process anyway. The next tool would start from nothing.
- **Workflows written in Release Studio, apart from the Workflows page.** Two places would do the same thing, and using one every day would need a release.
- **A copy of the workflow in each release, edited there.** After two releases the copies differ. A release only sets options.
- **One command for each plugin, written in Settings.** It keeps commands with admins. But it isolates each command: no chain, no use of `kicad-cli`, and nothing a project can choose.
- **Workflows as files in the repository.** They would be reviewed with the design. But whoever can push would decide what runs, without a role in Prism, and each change would need a push. Import covers the rest.
- **KiCad jobsets alone.** They have no options, and a job doesn't declare which files of another job it reads. They stay the default of the three existing cards.
- **KiBot as the engine.** It has groups, variants and many outputs. It is another format to learn, and Prism would wait for it at each KiCad release. It can be tried as a plugin.
- **Plugins added to the image by whoever deploys Prism.** Closest to what #230 settled for document themes. Each change is a rebuild, and Prism doesn't know what it ran. OT-1 to OT-9 work with this too.
- **A process in the worker with a reduced environment.** It still has the worker's user, files and network.
- **A sandbox inside the worker (bubblewrap, nsjail).** It needs rights that Docker blocks by default. Giving them to the worker weakens the container that holds the keys.
- **A new container for each run, started by the worker.** It needs the Docker socket, which is control of the host.
- **A failed step fails the build.** Then no release can miss a file that was asked for. But a plugin nobody at Prism controls could block a release that is fine without it.

## 8. Open questions

1. **Is an optional container acceptable** in the supported deployment? If not, there should be no editable workflows at all rather than commands in the worker.
2. **Who may write a project's workflows?** This record proposes designers, because the container is what protects the server, with a setting that limits it to admins. #230 leaned towards admins only.
3. **Are Workflows and Release Studio the right places,** or should panels be in the Manufacturing tab (§3.1)?
4. **May a release take its Gerbers, BOM and positions from a workflow** (§3.8)? It changes who decides those settings.
5. **Is a cleanup of unpublished builds welcome?** It changes a promise Prism makes today, even if it is off by default.
