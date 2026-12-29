# ADR: Output tools in Release Studio

- **Status:** Proposed (2026-12-29). Nothing here is built. §8 lists what the maintainer has to decide.
- **For:** [#1118](https://github.com/krishna-swaroop/KiCAD-Prism/issues/1118) (panels with KiKit). Related: [#230](https://github.com/krishna-swaroop/KiCAD-Prism/issues/230) (output customization).
- **Builds on:**
  - the step catalogue, `backend/app/release_studio/steps.py`: one entry per released file, with its command, output, canonicalizer and domains;
  - the build identity and the dossier ([`../release-studio/ARCHITECTURE.md`](../release-studio/ARCHITECTURE.md));
  - admin-declared KiCad libraries, `backend/app/services/kicad_libraries.py`: the same kind of registry, with follow and pinned updates;
  - the job kinds and memory budget, `backend/app/services/job_kinds.py`.

## 1. Context

Release Studio runs a fixed set of exports. A team that needs a panel, an interactive BOM or its own report makes it elsewhere and attaches it later. That file has no link to the commit, the settings or the approvals.

#1118 asks for KiKit. Supporting only KiKit leaves the next tool with the same problem, so this record is about any tool with a command line.

What the available tools look like:

| Fact | Consequence |
| --- | --- |
| 38 of 130 plugins in KiCad's official repository show a command line in their source, KiKit and Interactive HTML BOM among them (2026-12-26; read, not run) | There are enough tools for a general mechanism. A plugin with only a window can't be used |
| A KiCad package doesn't say which command it has | Prism needs a manifest |
| KiKit is 1.6.0 in that repository and 1.8.1 on GitHub and PyPI | One source is not enough |
| KiKit 1.8.1 depends on packages published only as source (`commentjson`, `pybars3`) | Installing a tool can run its code. Installing needs the same isolation as running |
| A KiKit preset can name a Python file ([plugins](https://github.com/yaqwsx/KiKit/blob/master/docs/panelization/cli.md) and the `post` script) | A preset can be code, not only settings |

## 2. The decisions in short

| # | Decision |
| --- | --- |
| T1 | An admin registers output tools. A release can use them as extra steps of the same build |
| T2 | A tool runs in its own container: no network, no credentials, no access to projects |
| T3 | The container belongs to an optional Compose profile. Without it there are no tools, and nothing else changes |
| T4 | A manifest describes the command as a list of arguments. It comes from an admin, never from a project's repository |
| T5 | Settings are typed values that an admin declares. Named sets of them are presets |
| T6 | The tool, its hash and its settings are part of the build's identity and of its evidence |
| T7 | A tool either adds files or makes a new board. Prism makes the Gerbers of a new board itself |
| T8 | A tool declares the KiCad versions it works with, and Prism doesn't run it on any other |

## 3. Decisions

### 3.1 Where it lives

In Release Studio. A panel is made from a commit, a variant and some settings, and it needs the same approvals and the same dossier as the board. Two workflows for one release would let the board and its panel drift apart.

The Manufacturing tab suggested in #1118 is where a released panel is used. It reads the panel from the release and doesn't make it.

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

The runner ends after every run so that a tool can't leave files or processes for the next one. A release waits for its tool as it waits for any other step.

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

- **Sources:** KiCad's plugin repository or a company one in the same format, a GitHub release, PyPI, or a zip an admin uploads.
- **Exact version and SHA-256** for the tool and for each package it depends on. A different hash stops the installation.
- **Two steps.** The worker downloads and checks the files and runs none of them. The runner then builds and unpacks them, without a network. KiCad's image has `pcbnew` and wxPython but no `pip` or `setuptools`, so those come with the download. The runner installs the exact list of files and resolves nothing: `pip` doesn't see the wxPython that is already there, and seven of KiKit's packages exist only as source, whose build runs their code.
- **A trial before a tool can be used:** the runner makes its outputs twice from a sample board. Both runs have to give every declared output. If the two results differ, the tool is marked as not repeatable (§3.6).
- **Versions stay.** A version used by a kept build is not deleted. Going back to it is one choice in Settings.

**Updates.** A daily check tells admins about a new version. That is the default. A tool can also be pinned, which stops the check from proposing anything. Automatic updates can come later, off by default, and need the same major version, a matching hash and a passed trial.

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
- Prism ships manifests for the tools it has tested. For any other tool the admin writes one.
- `domain` is one of the release's own: `bare_board`, `assembly`, `documentation` or `evidence`.
- `canonicalizer` is one that Prism already has, or empty.

This command ran as written in the trial of §3.2.

### 3.5 Settings and presets

A setting is a choice, a number with limits, a switch, or text that matches a pattern. A text that could start with `-` or hold the tool's own separators has to be refused by its pattern. KiKit, for example, reads `;` as the start of another option.

- An admin saves named sets of values as **presets**, such as `2 × 2, V-cut, 5 mm rails`.
- Whoever builds a release picks the tool and a preset, and changes only the settings the admin left open.
- Prism copies the values into the build when it is requested, as it does with BOM presets. A later change to the preset doesn't touch that build.
- A preset file in the tool's own format, such as a KiKit JSON file, can hold code. It is part of the tool: an admin uploads it, and its hash is in the registry.
- A project can remember which tool and preset it uses, in the release defaults Prism already stores. Its repository can't bring a command, a manifest or a preset file.

### 3.6 Identity and evidence

- The tool's ID, version, hash, manifest and settings are a technical key of the release configuration. They change `technical_config_digest` and so the `build_key`. Without this, two builds with different panels would have the same identity.
- Input comes from the design bundle, staged as for `kicad-cli`. The runner never sees the checkout.
- Outputs are members of the dossier under `tools/<id>/`, or `panel/` for a new board. They count in the fingerprint of their domain, so an approval covers them.
- The evidence archive keeps the manifest, the settings, the log, the exit code, the time taken and the raw output.
- **Tools that don't repeat.** Interactive HTML BOM writes the date of the board file when the title block has none, so two checkouts give two files. Staging sets a fixed file date, and with it the output is the same. KiKit gives new IDs to what it draws. Such outputs are still hashed and approved, but the dossier says that a rebuild may differ.
- A tool that fails, runs out of time or misses an output fails the build. A release can't be published with part of what was asked.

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

This needs no special plan. A team that depends on such a tool stays on the older KiCad on its desktops too, until the tool or a replacement supports the new one. Prism only has to be clear about it: it compares `kicad` in the manifest with the KiCad in its image, and turns off a tool that doesn't match, with the reason next to it.

The runner, the registry and the evidence don't depend on the interface a tool uses. Support for a new KiCad is a new version of the tool and a new manifest.

## 4. What this does not do

- No plugin with only a window, and no plugin that adds a button to KiCad.
- No command, script or manifest from a project's repository.
- No tool outside Release Studio. Workflows doesn't change.
- No tool that needs the network. Ordering from a manufacturer is not an output.
- No tools inside the Prism image. Prism downloads what an admin asks for and doesn't redistribute it, so each tool keeps its own licence.
- No templates for Prism's own documents. That is #230.

## 5. Consequences

- **One more container** for deployments that turn tools on, with its share of memory, and a new shared volume.
- **Upgrades** of the KiCad image can turn tools off. Release notes have to say when the KiCad version changes.
- **Support.** Problems in a tool will be reported to Prism first. The log, the version and the manifest in the evidence show whose problem it is.
- **What isolation doesn't cover.** A tool can still make a wrong file. The trial shows that it runs, not that a panel is right. Approval stays with people.
- **What is trusted.** An admin who registers a tool trusts its author with the boards it is run on. With no network the tool can't send them anywhere, but it can put anything in its outputs.

## 6. Work packages

Each one is a pull request to `dev`, in this order. The trial that comes before them is in §3.2.

| ID | Contents |
| --- | --- |
| OT-1 | The runner: the Compose profile, the spool, limits, reading the outputs, tests that try to get out. No user interface |
| OT-2 | The registry: table, admin API, download and hash check, build, trial |
| OT-3 | KiCad's plugin repository as a source, with its version range |
| OT-4 | Tools and presets in Settings |
| OT-5 | Generators in Release Studio, with Interactive HTML BOM |
| OT-6 | Derived boards, with KiKit |
| OT-7 | The daily check for new versions |

## 7. Alternatives considered

- **KiKit as a dependency, with its own screen.** The shortest way to #1118. KiCad's Python module belongs to the system Python and Prism runs in its own, so KiKit would be a separate process anyway. It would run in the worker, and the next tool would start from nothing. If only KiKit is wanted, OT-1 and OT-6 with a fixed manifest still give the isolation.
- **Tools added to the image by whoever deploys Prism.** Closest to what #230 settled for document themes, and there is no registry to build. Each change is a rebuild, the published images can't be used as they are, and Prism doesn't know what it ran. OT-1 works with this too, so it can be a first stage.
- **A process in the worker with a reduced environment.** It still has the worker's user, files and network.
- **A sandbox inside the worker (bubblewrap, nsjail).** It needs rights that Docker blocks by default. Giving them to the worker weakens the container that holds the keys.
- **One new container for each run, started by the worker.** It needs the Docker socket, which is control of the host.
- **Files made outside Prism and attached to the release.** This is today's workaround. It can stay for tools that don't fit, but such a file has no link to the commit.

## 8. Open questions

1. **Release Studio or Manufacturing?** This record proposes Release Studio (§3.1).
2. **Is an optional container acceptable** in the supported deployment? If not, there should be no tools at all rather than tools in the worker.
3. **A registry in Settings, or a list fixed at deployment?** The runner is the same. The registry is OT-2 to OT-4.
4. **Who picks a tool for a release:** anyone who can build one, as proposed, or only the roles that approve it?
