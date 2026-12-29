# ADR: Output tools in Release Studio and Workflows

- **Status:** Proposed (2026-12-29). Nothing here is built. §8 lists what the maintainer has to decide.
- **For:** [#1118](https://github.com/krishna-swaroop/KiCAD-Prism/issues/1118) (panels with KiKit). Related: [#230](https://github.com/krishna-swaroop/KiCAD-Prism/issues/230) (output customization).
- **Builds on:**
  - the step catalogue, `backend/app/release_studio/steps.py`: one entry per released file, with its command, output, canonicalizer and domains;
  - the project's Workflows and their outputs, `backend/app/services/kicad_jobset_service.py`;
  - the build identity and the dossier ([`../release-studio/ARCHITECTURE.md`](../release-studio/ARCHITECTURE.md));
  - admin-declared KiCad libraries, `backend/app/services/kicad_libraries.py`: the same kind of registry, with follow and pinned updates;
  - the job kinds and memory budget, `backend/app/services/job_kinds.py`.

## 1. Context

Release Studio runs a fixed set of exports, and Workflows runs three. A team that needs a panel, an interactive BOM or its own report makes it elsewhere and attaches it later. That file has no link to the commit, the settings or the approvals.

#1118 asks for KiKit. Supporting only KiKit leaves the next tool with the same problem, so this record is about any tool with a command line. Most are KiCad plugins, so Prism's interface calls them **plugins**, and an admin manages them as in KiCad's Plugin and Content Manager (PCM).

What the available tools look like:

| Fact | Consequence |
| --- | --- |
| 38 of 130 plugins in KiCad's official repository show a command line in their source, KiKit and Interactive HTML BOM among them (2026-12-26; read, not run) | There are enough tools for a general mechanism. The others can be installed but give an error when they run (§3.9) |
| A KiCad package doesn't say which command it has | Prism needs a manifest |
| KiKit is 1.6.0 in that repository and 1.8.1 on GitHub and PyPI | One source is not enough |
| KiKit 1.8.1 depends on packages published only as source (`commentjson`, `pybars3`) | Installing a tool can run its code. Installing needs the same isolation as running |
| A KiKit preset can name a Python file ([plugins](https://github.com/yaqwsx/KiKit/blob/master/docs/panelization/cli.md) and the `post` script) | A preset can be code, not only settings |

## 2. The decisions in short

| # | Decision |
| --- | --- |
| T1 | An admin installs output tools in Settings. Releases and Workflows can then use them |
| T2 | A tool runs in its own container: no network, no credentials, no access to projects |
| T3 | The container belongs to an optional Compose profile. Without it there are no tools, and nothing else changes |
| T4 | A manifest describes the command as a list of arguments. It comes from an admin, never from a project's repository |
| T5 | Settings are typed values that an admin declares. Named sets of them are presets |
| T6 | The tool, its hash and its settings are part of the build's identity and of its evidence |
| T7 | A tool either adds files or makes a new board. Prism makes the Gerbers of a new board itself |
| T8 | A tool declares the KiCad versions it works with. On any other, Prism reports that instead of running it |
| T9 | A tool that can't run, or fails, shows an error and stops nothing: not the build, not the approval, not the other outputs |
| T10 | A tool can come from outside KiCad's repository. What an admin adds is the admin's decision |

## 3. Decisions

### 3.1 Where it lives

One registry in Settings, one runner, and more than one place that uses them:

| Place | What a tool does there | Where its files go |
| --- | --- | --- |
| **Settings**, admins only | It is installed, updated, tried and removed | |
| **Release Studio** | An extra step of a build | The dossier, under the same approvals as the board |
| **Workflows** | An extra job next to Design Outputs, Manufacturing Outputs and 3D Renders | The project's outputs, listed in Assets Portal |

A panel for production belongs in Release Studio. It is made from a commit, a variant and some settings, and it needs the same approvals and the same dossier as the board. Two processes for one release would let the board and its panel drift apart. Workflows is for the files a team wants while it works, such as an interactive BOM of today's board.

The Manufacturing tab suggested in #1118 is where a released panel is used. It reads the panel from the release and doesn't make it.

A new place later needs only a caller: the registry and the runner stay the same. A tool that checks a design and shows its result next to ERC and DRC in Overview is the likely next one. It is not part of this record.

**In Workflows:**

- A designer adds a tool and a preset to a project, and it appears as one more job. The job has the same roles, log and queue as the other three.
- It runs in the runner, never in the worker, on a copy of the project at the commit that is checked out.
- Its files go to the project's design or manufacturing outputs, under `plugins/<id>/`, and are committed as the outputs of the other jobs are.
- A tool that makes a new board gives only that board's file there. Its DRC and its Gerbers belong to a release (§3.7).
- A KiCad jobset can't start a tool. The choice is in Prism's database, not in the repository.

### 3.2 The runner

The worker has the database, the clone keys and every project in reach, so a tool can't run there, not even with a clean environment.

A new service, `tool-runner`, uses the backend image, because tools need the KiCad that is in it. It has:

- `network_mode: none`, a read-only root file system, no capabilities, `no-new-privileges` and a user that is not root;
- limits for processes, memory and CPU, and a temporary folder in memory;
- no `env_file`, no project folder, no database address, no Docker socket;
- one shared folder, `tool-spool`, that only the worker and the runner see.

One run goes like this:

1. The worker writes a request in the spool: the staged board and its project files, the tool's files, the argument list, the time limit.
2. The runner moves the request out of the spool, runs the command without a shell, and writes the log, the exit code and the output files.
3. The runner exits. Docker starts a clean one for the next request.
4. The worker takes only the outputs in the manifest: regular files, no links, up to a size limit. It ignores everything else.

The runner ends after every run so that a tool can't leave files or processes for the next one. A build or a job waits for its tool up to the tool's time limit. If no runner answers, the tool counts as failed (§3.9).

**What was tried**, on 2026-12-29 with Docker 29.6:

- *The queue*, with a plain Debian image and shell scripts. A script could not open a connection, resolve the database, write outside its folder or keep a file for the next run, and one that hung was stopped at its limit. A request took 0.1 s when the runner was idle. Six very short requests in a row took up to 12 s each, because Docker waits longer before each quick restart. Docker's documentation says that delay resets after a container has run for 10 s, so the runner should stay up that long after a short run.
- *The tools*, with the official KiCad 10.0.4 image, the limits above and two public boards from `fixtures/release-studio`. Both were installed without a network and ran without a window, a connection or a write outside the output folder:

| Tool | Board | Time | Memory | Two runs |
| --- | --- | --- | --- | --- |
| Interactive HTML BOM 2.13.0 | USB-PD | 1.5 s | not measured | Identical |
| Interactive HTML BOM 2.13.0 | Cynthion, 6 layers | 5 s | 310 MB | Not repeated |
| KiKit 1.8.1, 2 × 2 panel | USB-PD | 11 s | not measured | New IDs and order. The Gerbers draw the same |
| KiKit 1.8.1, 2 × 2 panel | Cynthion, 6 layers | 39 s | 900 MB | Not repeated |

**What was not tried:** the queue with a real tool in it, Prism's own image, and Podman.

### 3.3 The registry

Only an admin adds, changes, enables or removes a tool. The registry is in the database, next to the KiCad libraries, and keeps who made each change and when.

- **Package repositories:** KiCad's own is there from the start. An admin can add others in the same format, such as a company's, as in KiCad.
- **Outside them:** a GitHub release, a PyPI package, or a zip that an admin uploads. There is no list of allowed tools.
- **Exact version and SHA-256** for the tool and for each package it depends on. A different hash stops the installation.
- **Two steps.** The worker downloads and checks the files and runs none of them. The runner then builds and unpacks them, without a network. KiCad's image has `pcbnew` and wxPython but no `pip` or `setuptools`, so those come with the download. The runner installs the exact list of files and resolves nothing: `pip` doesn't see the wxPython that is already there, and seven of KiKit's packages exist only as source, whose build runs their code.
- **A trial after the installation:** the runner makes the outputs twice from a sample board. Settings shows the result and the log. If the two results differ, the tool is marked as not repeatable (§3.6). A failed trial is a warning: the admin can still use the tool, because it may only need another board or other settings.
- **Versions stay.** A version used by a kept build is not deleted. Going back to it is one choice in Settings.
- **Removing** a tool takes it out of Settings, releases and Workflows. Builds already made keep their files and evidence.

**Updates.** A daily check tells admins about a new version. That is the default. A tool can also be pinned, which stops the check from proposing anything. Automatic updates can come later, off by default, and need the same major version, a matching hash and a passed trial.

**The screen** follows KiCad's Plugin and Content Manager, so an admin who knows one knows the other: a choice of repository, search, the packages with their versions, what is installed, what has an update, pin, install from a file. Three things differ:

- Packages that are only colour themes or libraries are not listed. Prism has KiCad libraries for the second.
- Each package says if Prism has a tested command for it, or if the admin has to write one.
- Changes start at once, as background jobs. There is no list of pending changes to apply.

### 3.4 The manifest

```json
{
  "schema": 1,
  "id": "interactive-html-bom",
  "kind": "generator",
  "version": "2.13.0",
  "kicad": ">=10.0,<11",
  "command": ["generate_interactive_bom", "--no-browser", "--dest-dir", "{out}", "--name-format", "ibom", "--layer-view", "{view}", "{board}"],
  "environment": { "INTERACTIVE_HTML_BOM_NO_DISPLAY": "1" },
  "settings": {
    "view": { "type": "choice", "label": "Board sides", "values": ["F", "FB", "B"], "default": "FB" }
  },
  "outputs": [{ "path": "ibom.html", "member_kind": "interactive_bom", "domain": "assembly", "canonicalizer": "" }],
  "timeout_seconds": 120,
  "memory_mib": 1024
}
```

It has the fields of `StepSpec`, so a tool step runs, logs and reports like the steps Prism already has.

- The command is a list and never goes through a shell. `{board}`, `{schematic}`, `{variant}`, `{out}` and the names of the settings are the only placeholders. A placeholder is replaced inside its own argument and can't add another.
- Prism ships manifests for the tools it has tested. For any other tool the admin writes one, in a form with the command, its settings and its outputs.
- `domain` is one of the release's own: `bare_board`, `assembly`, `documentation` or `evidence`.
- `canonicalizer` is one that Prism already has, or empty.

This command ran as written in the trial of §3.2.

### 3.5 Settings and presets

A setting is a choice, a number with limits, a switch, or text that matches a pattern. A text that could start with `-` or hold the tool's own separators has to be refused by its pattern. KiKit, for example, reads `;` as the start of another option.

- An admin saves named sets of values as **presets**, such as `2 × 2, V-cut, 5 mm rails`.
- Whoever builds a release or runs a workflow picks the tool and a preset, and changes only the settings the admin left open.
- Prism copies the values into the build or the job when it is requested, as it does with BOM presets. A later change to the preset doesn't touch it.
- A preset file in the tool's own format, such as a KiKit JSON file, can hold code. It is part of the tool: an admin uploads it, and its hash is in the registry.
- A project can remember which tools and presets it uses, in the release defaults and project settings Prism already stores. Its repository can't bring a command, a manifest or a preset file.

### 3.6 Identity and evidence

This is about releases. A workflow job records the tool, its version and its settings in the job, and nothing else.

- The tool's ID, version, hash, manifest and settings are a technical key of the release configuration. They change `technical_config_digest` and so the `build_key`. Without this, two builds with different panels would have the same identity.
- Input comes from the design bundle, staged as for `kicad-cli`. The runner never sees the checkout.
- Outputs are members of the dossier under `tools/<id>/`, or `panel/` for a new board. They count in the fingerprint of their domain, so an approval covers them.
- The evidence archive keeps the manifest, the settings, the log, the exit code, the time taken and the raw output.
- **Tools that don't repeat.** Interactive HTML BOM writes the date of the board file when the title block has none, so two checkouts give two files. Staging sets a fixed file date, and with it the output is the same. KiKit gives new IDs to what it draws. Such outputs are still hashed and approved, but the dossier says that a rebuild may differ.
- A tool that fails leaves no files in the dossier, only its error (§3.9).

### 3.7 Two kinds of tool

**A generator adds files.** Interactive HTML BOM is the first. HTML from a tool is active content, so Prism serves it like the interactive BOM of a project: in a sandboxed frame with an origin of its own.

**A derived board makes a new `.kicad_pcb`.** KiKit is the first. The tool stops there: Prism checks that board with DRC and exports its Gerbers and drill files with its own steps, and they open in the Gerber viewer before anyone approves.

Two runs of KiKit gave Gerbers that draw the same shapes, in a different order. So a build makes the panel once and keeps it, and its hash identifies that panel. A rebuild can be compared by what it draws, not by its bytes.

DRC on a panel can't be a plain pass or fail. The USB-PD board has 84 violations, so four copies would give 336, but its panel has 572. Of those, 206 are holes too close to each other, which is how mouse bites are made. The dossier lists what the panel adds to the board's own violations, and people judge it.

The first version of panels has limits, and the dossier states them:

- one board per panel, from its own `.kicad_pcb`;
- fabrication files only. The BOM and the placement file stay those of the single board, and no panel version is made. Wrong quantities or coordinates are worse than missing ones;
- vendor packs keep using the single board.

### 3.8 KiCad versions

A tool works with some versions of KiCad and not with others. The first two, for example, use the Python bindings of KiCad 10, which KiCad 11 [removes](https://dev-docs.kicad.org/en/apis-and-binding/pcbnew/).

This needs no special plan. A team that depends on such a tool stays on the older KiCad on its desktops too, until the tool or a replacement supports the new one. Prism only has to be clear about it: it compares `kicad` in the manifest with the KiCad in its image. A tool that doesn't match stays installed and is not run. Its error says which versions it needs. An admin who knows better can change the range in the manifest.

The runner, the registry and the evidence don't depend on the interface a tool uses. Support for a new KiCad is a new version of the tool and a new manifest.

### 3.9 When a tool doesn't work

Many packages have only a window, and Prism can't know from the package. It doesn't try to filter them: an admin can install any package, and one that can't run gives an error.

**An error stops nothing.** It covers a missing command, a wrong KiCad version, a crash, the time limit, a missing output and a runner that is not there.

- **In a release**, the build goes on and completes. Release Studio already has steps that can be skipped with a reason, and a tool is one of them. If a tool gives only some of its declared outputs, none is kept.
- **The people who approve see it.** The build and its dossier say `Interactive HTML BOM: failed` with the reason and the log. They decide if the release can do without it.
- **Trying again makes another build.** A build doesn't change once it is made, and the same inputs give the same `build_key`. So the number of the attempt is part of the configuration, and the first build stays as it was.
- **In Workflows**, that job fails with its log. The other jobs don't depend on it.
- **In Settings**, the tool shows its last error.

The documentation tells admins what to expect: many KiCad plugins only work inside KiCad, a package needs a command line, KiCad's packages don't say if they have one, and problems in a plugin go to its author.

## 4. What this does not do

- No window of a plugin, and no plugin that adds a button to KiCad.
- No command, script or manifest from a project's repository.
- No tool that needs the network. Ordering from a manufacturer is not an output.
- No tools inside the Prism image. Prism downloads what an admin asks for and doesn't redistribute it, so each tool keeps its own licence.
- No templates for Prism's own documents. That is #230.

## 5. Consequences

- **One more container** for deployments that turn tools on, with its share of memory, and a new shared volume.
- **Upgrades** of the KiCad image can turn tools off. Release notes have to say when the KiCad version changes.
- **Support.** Problems in a tool will be reported to Prism first. The log, the version and the manifest in the evidence show whose problem it is.
- **What isolation doesn't cover.** A tool can still make a wrong file. The trial shows that it runs, not that a panel is right. Approval stays with people.
- **A release can miss a file someone asked for.** This follows from §3.9. The dossier says so, but somebody has to read it before approving.
- **What is trusted.** An admin who installs a tool trusts its author with the boards it is run on. With no network the tool can't send them anywhere, but it can put anything in its outputs.

## 6. Work packages

Each one is a pull request to `dev`, in this order. The trial that comes before them is in §3.2.

| ID | Contents |
| --- | --- |
| OT-1 | The runner: the Compose profile, the spool, limits, reading the outputs, tests that try to get out. No user interface |
| OT-2 | The registry: table, admin API, download and hash check, build, trial. GitHub, PyPI and zip as sources |
| OT-3 | Package repositories: KiCad's and others, with versions and version ranges |
| OT-4 | Plugins in Settings: the screen of §3.3, commands and presets, and the page in the documentation |
| OT-5 | Generators in Release Studio, with Interactive HTML BOM |
| OT-6 | Generators in Workflows |
| OT-7 | Derived boards, with KiKit |
| OT-8 | The daily check for new versions |

## 7. Alternatives considered

- **KiKit as a dependency, with its own screen.** The shortest way to #1118. KiCad's Python module belongs to the system Python and Prism runs in its own, so KiKit would be a separate process anyway. It would run in the worker, and the next tool would start from nothing. If only KiKit is wanted, OT-1 and OT-7 with a fixed manifest still give the isolation.
- **Tools added to the image by whoever deploys Prism.** Closest to what #230 settled for document themes, and there is no registry to build. Each change is a rebuild, the published images can't be used as they are, and Prism doesn't know what it ran. OT-1 works with this too, so it can be a first stage.
- **A process in the worker with a reduced environment.** It still has the worker's user, files and network.
- **A sandbox inside the worker (bubblewrap, nsjail).** It needs rights that Docker blocks by default. Giving them to the worker weakens the container that holds the keys.
- **One new container for each run, started by the worker.** It needs the Docker socket, which is control of the host.
- **A failed tool fails the build.** Then no release can miss a file that was asked for. But a plugin nobody at Prism controls could block a release that is fine without it.
- **Only packages known to work.** A list to keep up to date, and it would leave out a company's own tools.
- **Files made outside Prism and attached to the release.** This is today's workaround. It can stay for tools that don't fit, but such a file has no link to the commit.

## 8. Open questions

1. **Release Studio and Workflows, or Manufacturing?** This record proposes the first two (§3.1).
2. **Is an optional container acceptable** in the supported deployment? If not, there should be no tools at all rather than tools in the worker.
3. **A registry in Settings, or a list fixed at deployment?** The runner is the same. The registry is OT-2 to OT-4 and OT-8.
4. **Who picks a tool for a release:** anyone who can build one, as proposed, or only the roles that approve it?
