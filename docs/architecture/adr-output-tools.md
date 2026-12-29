# ADR: Output templates and plugins in Release Studio

- **Status:** Proposed (2026-12-29). Nothing here is built. §8 lists what the maintainer has to decide.
- **For:** [#1118](https://github.com/krishna-swaroop/KiCAD-Prism/issues/1118) (panels with KiKit). Related: [#230](https://github.com/krishna-swaroop/KiCAD-Prism/issues/230) (output customization).
- **Builds on:**
  - the step catalogue, `backend/app/release_studio/steps.py`: one entry per released file, with its command, output, canonicalizer and domains;
  - the build identity and the dossier ([`../release-studio/ARCHITECTURE.md`](../release-studio/ARCHITECTURE.md));
  - organization BOM presets, `backend/app/services/bom_presets.py`: a layout copied into the build when it is requested;
  - admin-declared KiCad libraries, `backend/app/services/kicad_libraries.py`: the same kind of registry, with follow and pinned updates;
  - the job kinds and memory budget, `backend/app/services/job_kinds.py`.

## 1. Context

Release Studio runs a fixed set of exports. A team that needs a panel, an interactive BOM, its own Gerber rules or an archive named its own way makes it elsewhere and attaches it later. That file has no link to the commit, the settings or the approvals.

#1118 asks for KiKit. Supporting only KiKit leaves the next tool with the same problem, and one command per tool isn't enough either: a panel needs its own DRC, Gerbers and drill files after it. So this record is about a series of commands that a team writes for itself.

What the available tools look like:

| Fact | Consequence |
| --- | --- |
| `kicad-cli` alone makes most of what teams ask for | A template is useful before any plugin is installed |
| 38 of 130 plugins in KiCad's official repository show a command line in their source, KiKit and Interactive HTML BOM among them (2026-12-26; read, not run) | There are enough tools for a general mechanism. The others can be installed but give an error when they run (§3.8) |
| KiKit is 1.6.0 in that repository and 1.8.1 on GitHub and PyPI | One source is not enough |
| KiKit 1.8.1 depends on packages published only as source (`commentjson`, `pybars3`) | Installing a plugin can run its code. Installing needs the same isolation as running |
| A KiKit preset can name a Python file ([plugins](https://github.com/yaqwsx/KiKit/blob/master/docs/panelization/cli.md) and the `post` script) | Settings can be code. Refusing commands but accepting settings protects nothing |

## 2. The decisions in short

| # | Decision |
| --- | --- |
| T1 | An **output template** is an ordered list of steps. A step is a command, what it reads, and the files to keep |
| T2 | Designers write templates for their project. Admins write shared ones, and can limit the writing to admins |
| T3 | A **plugin** only adds commands. An admin installs it in Settings, where no command line is written |
| T4 | Every command runs in its own container: no network, no credentials, no other projects. Safety depends on that, not on who wrote the command |
| T5 | The container belongs to an optional Compose profile. Without it templates don't run, and nothing else changes |
| T6 | A release picks one template, or none, and the values of its options. Prism copies all of it into the build |
| T7 | After each step the worker takes the files and gives them to the next steps read-only |
| T8 | A step that can't run, or fails, shows an error and stops nothing except the steps that need it |
| T9 | Templates live in Prism's database. A commit in a project's repository can't add or change one |
| T10 | A template adds files to a release. Prism's own outputs stay as they are, and DRC and ERC always do |

## 3. Decisions

### 3.1 Where it lives

| Part | Where | Who |
| --- | --- | --- |
| Plugins | Settings | Admins |
| Shared templates | Settings | Admins |
| A project's templates | Release Studio, next to New release, Current and History | Designers |
| Template and options for one release | Release Studio, New release | Whoever can start a build |

A panel for production belongs in Release Studio. It is made from a commit, a variant and some settings, and it needs the same approvals and the same dossier as the board. Two processes for one release would let the board and its panel drift apart. The Manufacturing tab suggested in #1118 is where a released panel is used.

Workflows is not part of this record. The format doesn't depend on Release Studio, so Workflows can use it later.

### 3.2 A template

```json
{
  "schema": "prism.output-template/1",
  "name": "Panel for the fab",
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
| `{board}`, `{schematic}`, `{project}` | The files at the release's commit, read-only |
| `{prism.gerbers}`, `{prism.drill}`, `{prism.bom}`, `{prism.positions}`, `{prism.documents}` | What Prism already made for this build |
| `{steps.<id>}` | The files of an earlier step |
| `{template}` | Files uploaded with the template, such as a KiKit preset, a logo or a script |
| `{out}` | The step's own folder, where the command starts |
| `{variant}`, `{revision}`, `{date}`, `{commit}`, `{name}` | Facts about the release |
| `{option.<id>}` | An option's value |

- An unknown placeholder, or a step that comes later, is refused when the template is saved.
- A value fills its own argument and can't add another. An argument that is only an empty placeholder is dropped.
- `${…}` is left alone. It belongs to KiCad's text variables and to the shell.

**Options** are text, a number with limits, a choice or a switch. A switch holds the text to add when it is on, such as `--no-tracks`, which covers most conditions without an expression language. A value comes from the release, or else from the project, or else from the template.

### 3.3 Shared and project templates

- A project uses a shared template without copying it, so it gets the admin's corrections. It can change the options' values. To change the steps it duplicates the template, and the copy is then independent.
- Templates don't inherit from each other. It would be hard to see what is going to run.
- A project has a default template. A release can pick another one or none. It uses one at most, and turns steps on and off to combine outputs.
- Each save makes a version, with its author and date. A deleted template leaves the lists, and its versions stay while a build names them.
- Templates can be exported and imported as a file. Importing is a deliberate act in Prism, never the effect of a commit.
- Prism ships a few to start from: an archive for the fab, an interactive BOM, a KiKit panel, a KiCad jobset.

### 3.4 The runner

The worker has the database, the clone keys and every project in reach, so a command can't run there, not even with a clean environment.

A new service, `output-runner`, uses the backend image, because commands need the KiCad that is in it. It has:

- `network_mode: none`, a read-only root file system, no capabilities, `no-new-privileges` and a user that is not root;
- limits for processes, memory and CPU, and a temporary folder in memory;
- no `env_file`, no project folder, no database address, no Docker socket;
- two volumes that only the worker and the runner see: one that the runner can only read, and one for its output with a size limit.

One template goes like this:

1. The worker puts the staged project, the template's files and the list of steps in the read-only volume.
2. The runner runs one step without a shell, kills whatever the step left running, and says how it ended. If the step failed, its files are deleted.
3. The worker copies the step's regular files, within the limits, to the read-only volume. Links, pipes and anything else are left out with a note.
4. The next step starts with an empty output folder. It can read the earlier files and not change them.
5. After the last step the runner exits, and Docker starts a clean one.

The container is one for each template, not one for each step. The author of a template is the same for all its steps, and the files are already safe when the next step starts.

First limits, which an admin can change: 100 MB for a file, 200 MB and 2000 files for what is kept, 2 minutes for a step, 15 for a template, 2 GB of memory. They have to be measured on large boards. The total matters because the dossier is assembled in memory, and each file is stored twice, as released and as made.

If no runner answers, the steps count as failed (§3.8). One template runs at a time, and the others wait. Cancelling the build stops the current step.

**What was tried**, on 2026-12-29 with Docker 29.6 and the official KiCad 10.0.4 image, on public boards from `fixtures/release-studio`:

- *A chain* on the USB-PD board: a panel from a small script, its Gerbers, drill files and DRC, a renamed archive, an interactive BOM, and positions. The chain took 5.2 s with the start of the container.
- *A KiCad jobset* as a command, with the eight manufacturing jobs of `Outputs.kicad_jobset`: 22 files in 6.3 s, in a copy of the project.
- *Hostile and broken steps*: a missing command, an option with spaces and `--output=` in it, a connection, a change to the project or to an earlier step's files, a command that hangs, a process left behind and detached, links and pipes, and a full output folder. Each one was refused or failed on its own, and the steps that didn't need it went on. In a first version, where all the steps shared one folder, a step could change earlier files, and a full folder made the next steps fail. Taking the files after each step fixed both.
- *Real plugins*, one command each:

| Plugin | Board | Time | Memory | Two runs |
| --- | --- | --- | --- | --- |
| Interactive HTML BOM 2.13.0 | USB-PD | 1.5 s | not measured | Identical with a fixed file date |
| Interactive HTML BOM 2.13.0 | Cynthion, 6 layers | 5 s | 310 MB | Not repeated |
| KiKit 1.8.1, 2 × 2 panel | USB-PD | 11 s | not measured | New IDs and order. The Gerbers draw the same |
| KiKit 1.8.1, 2 × 2 panel | Cynthion, 6 layers | 39 s | 900 MB | Not repeated |

**What was not tried:** the template of §3.2 as it is written, KiKit inside a chain, Prism's own image, Podman, and two releases at once.

### 3.5 Variants

A build has one variant today, and Prism's own files stay with it. A step that runs for each variant repeats for the variants picked in the release, one folder each.

Each command has its own way to use a variant. Interactive HTML BOM 2.13.0 doesn't know KiCad 10's variants and gave three identical files for three variants. `kicad-cli pcb export pos` also needs `--exclude-dnp` to leave out the parts that aren't fitted. So the trial of §3.9 says when a step gives the same file for every variant.

### 3.6 Files, identity and evidence

- Kept files are members of the dossier under `outputs/`, at the path the template gives. They can't replace a file that Prism makes.
- Two files at the same path would fail the dossier today. The second one is left out with a note.
- `canonicalizer_for` refuses a file type it doesn't know. Files from a template need a canonicalizer that keeps the bytes as they are.
- Each file belongs to `bare_board`, `assembly` or `documentation`, so an approval covers it.
- Prism opens what it recognizes: a board and Gerbers in their viewers, a DRC report with its counts, HTML in a sandbox with an origin of its own. The rest is a download.
- The steps, the values, the variants, the hashes of the template's files and the version and hash of each plugin are technical keys of the configuration. They change `technical_config_digest` and so the `build_key`.
- The evidence archive keeps the template, the arguments of each command, the log, the exit code, the time and the names of the files that were not kept.
- **Commands that don't repeat.** KiKit gives new IDs to what it draws, so a rebuild may differ. The dossier says so. The build keeps the panel it made, and its hash identifies that panel.

### 3.7 Plugins

Only an admin installs, updates, enables or removes a plugin. The registry is in the database, next to the KiCad libraries, and keeps who made each change and when.

- **Sources:** KiCad's package repository, others in the same format, a GitHub release, a PyPI package or an uploaded zip. There is no list of allowed plugins.
- **Exact version and SHA-256** for the plugin and for each package it depends on. A different hash stops the installation.
- **Two steps.** The worker downloads and checks the files and runs none of them. The runner then builds and unpacks them, without a network.
- **It adds commands.** Prism finds the ones the package declares, such as `kikit` or `generate_interactive_bom`, and makes them available to templates by name. Each starts with only its own plugin's Python packages, so two plugins can need different versions of the same one. For a package that declares none, the admin names the file to start.
- **Versions stay** while a published build names them. Going back to one is a choice in Settings.

The screen follows KiCad's Plugin and Content Manager: repositories, search, versions, what is installed, what has an update, pin, install from a file. Colour themes and libraries are not listed.

A daily check tells admins about a new version. Automatic updates can come later, off by default.

A plugin works with some versions of KiCad and not with others. The first two use the Python bindings of KiCad 10, which KiCad 11 [removes](https://dev-docs.kicad.org/en/apis-and-binding/pcbnew/). A team that depends on one stays on the older KiCad on its desktops too. Prism compares the range the plugin declares with the KiCad in its image, and reports a mismatch instead of running it.

### 3.8 When a step doesn't work

An error stops nothing. It covers a missing command, a wrong KiCad version, a crash, the time limit, a file that wasn't made and a runner that is not there.

- The build goes on and completes, without that step's files. Steps that need it are skipped.
- **The people who approve see it.** The build and its dossier say which steps failed or were turned off, with the reason and the log.
- **Trying again makes another build.** The same inputs give the same `build_key`, so the number of the attempt is part of the configuration, and the first build stays as it was.

The documentation tells admins what to expect: many KiCad plugins only work inside KiCad, KiCad's packages don't say if they have a command, and problems in a plugin go to its author.

### 3.9 Trying a template

Without a trial, every typing mistake costs a release. The editor can run a template, or its steps up to one, on a commit, a variant and some options. It shows the log, the time, the files made and the files not kept. It makes no build and no approval. It can also run twice and say which files differ.

The results expire after 7 days. If a step names Prism's own files, only those are made.

### 3.10 Storage and cleanup

| Files | Where | When they go |
| --- | --- | --- |
| Handover volumes | Memory | After each template, at start and on cancel |
| A release's files, logs and template | Dossier and evidence | With the build |
| Results of a trial | Job artifacts | After 7 days |
| Files uploaded with a template | Object store, by content | When no version and no build uses them |
| Plugin versions | The plugins' folder | When not in use and no published build names them |

Today every successful build pins its dossier and evidence for good, published or not. With larger outputs that needs a limit: an admin can have the files of unpublished builds deleted after some days. It is off by default, never touches a build that is published, approved or the latest good one of its project, and leaves the build in the history without its files.

### 3.11 Panels

A KiKit panel is a template like any other. Three things about it stay true:

- DRC on a panel can't be a plain pass or fail. The USB-PD board has 84 violations, so four copies would give 336, but its KiKit panel has 572. Of those, 206 are holes too close to each other, which is how mouse bites are made. The dossier lists what the panel adds, and people judge it.
- The BOM and the placement file stay those of the single board. Wrong quantities or coordinates are worse than missing ones, and the dossier says so.
- Vendor packs keep using the single board.

## 4. What this does not do

- No window of a plugin, and no plugin that adds a button to KiCad.
- No command that needs the network. Ordering from a manufacturer is not an output.
- No template that a repository turns on by itself.
- No way to turn off Prism's own outputs. It can come later, for everything except DRC and ERC.
- No plugins inside the Prism image. Prism downloads what an admin asks for and doesn't redistribute it, so each plugin keeps its own licence.
- No templates for Prism's own documents. That is #230.

## 5. Consequences

- **One more container** for deployments that turn it on, with its share of memory. The handover volumes are in memory too.
- **Upgrades** of the KiCad image can break a command or turn a plugin off. Release notes have to say when the KiCad version changes.
- **Support.** Problems in a command will be reported to Prism first. The log and the template in the evidence show whose problem it is.
- **What isolation doesn't cover.** A command can make a wrong or misleading file, and use its share of CPU and memory. Containers share the host's kernel, so a deployment that can't accept that risk leaves the runner off.
- **A release can miss a file someone asked for.** This follows from §3.8. The dossier says so, but somebody has to read it before approving.

## 6. Work packages

Each one is a pull request to `dev`. The first group is useful without any plugin.

| ID | Contents |
| --- | --- |
| OT-1 | The runner: the Compose profile, one step at a time, limits, cancel, cleanup, tests that try to get out |
| OT-2 | Templates: tables, versions, validation, options, files, import and export. API only |
| OT-3 | Template steps in a build: dossier, evidence, identity, failures |
| OT-4 | Trying a template |
| OT-5 | Choosing a template in a release, and its results in Outputs and Checks |
| OT-6 | The editor, in Release Studio and in Settings |
| OT-7 | Plugins: registry, hash check, isolated installation, commands |
| OT-8 | KiCad's package repository and others in its format |
| OT-9 | Plugins in Settings, and the page in the documentation |
| OT-10 | The KiKit panel template, and panels in the viewers |
| OT-11 | Cleanup of unpublished builds and of unused plugins and files |
| OT-12 | Turning off Prism's own outputs, and single files attached to a published release |
| OT-13 | The daily check for new plugin versions |

## 7. Alternatives considered

- **KiKit as a dependency, with its own screen.** The shortest way to #1118. KiCad's Python module belongs to the system Python and Prism runs in its own, so KiKit would be a separate process anyway. The next tool would start from nothing.
- **One command for each plugin, written in Settings.** It keeps commands with admins. But it isolates each command: no chain, no use of `kicad-cli`, and nothing a project can choose.
- **Templates as files in the repository.** They would be reviewed with the design. But whoever can push would decide what runs, without a role in Prism, and each change would need a push. Import covers the rest.
- **KiCad jobsets alone.** They have no options, and a job doesn't declare which files of another job it reads. They stay useful as a step.
- **KiBot as the engine.** It has groups, variants and many outputs. It is another format to learn, and Prism would wait for it at each KiCad release. It can be tried as a plugin.
- **Plugins added to the image by whoever deploys Prism.** Closest to what #230 settled for document themes. Each change is a rebuild, and Prism doesn't know what it ran. OT-1 to OT-6 work with this too.
- **A process in the worker with a reduced environment.** It still has the worker's user, files and network.
- **A sandbox inside the worker (bubblewrap, nsjail).** It needs rights that Docker blocks by default. Giving them to the worker weakens the container that holds the keys.
- **A new container for each run, started by the worker.** It needs the Docker socket, which is control of the host.
- **A failed step fails the build.** Then no release can miss a file that was asked for. But a plugin nobody at Prism controls could block a release that is fine without it.

## 8. Open questions

1. **Is an optional container acceptable** in the supported deployment? If not, there should be no templates at all rather than commands in the worker.
2. **Who may write a project's templates?** This record proposes designers, because the container is what protects the server, with a setting that limits it to admins. #230 leaned towards admins only.
3. **Release Studio, or the Manufacturing tab?** This record proposes the first (§3.1).
4. **Is a cleanup of unpublished builds welcome?** It changes a promise Prism makes today, even if it is off by default.
