---
title: Install plugins
description: Add KiCad plugins and other tools to the server, so that workflows can use their commands.
sidebar:
  order: 8.5
---

A plugin adds commands to [workflows](/KiCAD-Prism/use/workflows/#write-a-workflow).
With KiKit installed, a workflow can make a panel. With Interactive HTML BOM, it
can make the page people use to assemble a board.

Only administrators manage plugins, under **Settings → Plugins**. They are for
every project.

## Before you start

Turn on the workflow container; see
[Commands in workflows](/KiCAD-Prism/admin/deployment/#commands-in-workflows). Plugins are installed and
run only there. The backend and the general worker must reach the
[places you install from](/KiCAD-Prism/admin/deployment/#plugins).

## Choose a plugin that has a command

Most KiCad plugins are buttons in KiCad's PCB Editor. A workflow runs without
KiCad open, so it can only use a plugin that can be started from a terminal. The
plugin's own documentation says if it has a command line.

Under **Available**, **Tested on KiCad** marks the plugins that made files in
Prism with that version of KiCad. They come first, and get their command when you
install them. A plugin without the mark may work as well: nobody tried it, or it
needs something Prism's image doesn't have.

| Plugin | Command | What it makes |
| --- | --- | --- |
| Board Revision Report | `board-revision-report` | What changed between two boards |
| Board2Pdf | `board2pdf` | PDF and SVG of the board |
| Export All | `export-all` | Schematic PDF, renders |
| Fabrication Toolkit | `fabrication-toolkit` | JLCPCB files, in the folder `production` |
| Interactive HTML BOM | `generate_interactive_bom` | The page to assemble a board with |
| KiCad Preflight | `kicad-preflight` | A report of what to fix before production |
| KiCad Routing Tools | `kicad-route` | A routed board |
| Keyboard footprints placer | `kbplacer` | A keyboard's board from its layout |
| kicad-splitplane | `kicad-splitplane` | A plane divided between nets, and a report |
| [KiKit](#kikit) | `kikit` | Panels, stencils and files for a fab |
| PCB Assembly Guide | `pcb-assembly-guide` | A page with one step for each part |
| PCB to Fritzing Part | `pcb2fritzing` | A Fritzing part |
| prefab-gate | `prefab-gate` | Checks, and Gerbers, BOM and positions |
| SparkFun KiCad CAMmer | `cammer` | Gerbers and drill files in a zip |
| T-Junction Teardrops | `teardrops` | The board with teardrops |
| Tracklayer autorouter | `tracklayer` | A routed board |

Prism runs a plugin's command but doesn't check its files. Look at a routed board
or a set of Gerbers before you use it.

## Install a plugin

From KiCad's repository:

1. Open **Settings → Plugins** and select **Available**.
2. Find the plugin. A label says when its author declares it for another version of
   KiCad, or not for Linux. You can install it anyway.
3. Select **Install**.

From anywhere else:

1. Select **Install from elsewhere**.
2. Choose **GitHub** for a file of a release, **PyPI** for a Python package, or
   **File** for a `.zip` or `.whl` you have.
3. Write the repository or the package. Leave **Version** empty for the newest.
4. If the plugin's documentation asks for other Python packages, write them in
   **Extra packages**, such as `PcbDraw, numpy<3`.
5. Select **Install**.

The plugin's card shows how far the installation is, then the commands it adds.
If it fails, **Show log** says why.

:::caution
Prism checks that the files are the ones the source published. It doesn't check
what they do. A plugin runs without a network and sees only a copy of the
project its workflow runs on, but it can change the files that workflow makes.
Install the ones you trust.
:::

### Add Python packages

Some plugins use a Python package and don't say so. Their command stops with
`No module named ...`. Select **⋯ → Extra packages**, write the packages with
commas between them, and select **Install again**. They stay with that plugin
when you update it, and no other plugin sees them.

### Add programs

A few plugins start a program that isn't in Prism's image, such as OpenSCAD, or
need a screen to open a window on. Make an image from Prism's, with the programs
in it:

```dockerfile
FROM kicad-prism-backend:local
RUN apt-get update \
 && apt-get install -y --no-install-recommends openscad xvfb xauth \
 && rm -rf /var/lib/apt/lists/*
```

For the release bundle, use the value of `PRISM_BACKEND_IMAGE` after `FROM`.

```bash
docker build -t prism-runner:local .
```

Name it in the environment file, and start Prism again:

```env
PRISM_OUTPUT_RUNNER_IMAGE=prism-runner:local
```

Only the workflow container uses it, still without network. A command that needs a
screen starts with `xvfb-run -a`. Build the image again after you update Prism.

### KiKit

KiKit is published twice. The one in KiCad's repository is its window in KiCad.
The one on PyPI has the command, so **Install** under **Available** gets that one.
If the card of KiKit says **No commands**, select **Switch to it**.

`kikit panelize`, `kikit fab`, `kikit export` and `kikit stencil` work after the
installation, with these exceptions:

- `kikit stencil createprinted` needs OpenSCAD: [add it](#add-programs).
- `kikit present` also needs PcbDraw, which doesn't work with KiCad 10 yet.
- `kikit fab` runs KiCad's DRC first and stops if it fails. `--no-drc` skips it.

For a panel you can import a workflow that is ready; see
[Make a panel](/KiCAD-Prism/use/workflows/#make-a-panel).

## Name a command

A plugin from a KiCad repository usually declares no commands, and its card says
**No commands**. If it has a file that can be started from a terminal, a Python
file or a program for Linux:

1. Select **⋯ → Commands**.
2. Write a name beside the file, such as `ibom`. Leave the others empty.
3. Select **Save**.

A workflow step can then start with that name.

## Update, or go back

Once a day, Prism looks for newer versions of the installed plugins. When it finds
one, administrators see a dot on the **Settings** button and beside **Plugins**,
and the plugin's card says which version is out. Prism never installs it by
itself. Test versions don't count, nor do those that don't work with the server's
KiCad when the source says so. **Check for updates** looks at once.

To update, select **Update** on the card. If the new version doesn't do what you
need, go back:

1. Select **⋯ → Versions**.
2. Select **Use** beside the version you had.

**Versions** lists what the source has:

- **Install** installs that version and starts using it.
- **Use** goes back to one that is still on the server. Prism can
  [delete the old ones](/KiCAD-Prism/admin/operations/#release-builds-and-plugins).

A run that has started keeps the version it started with. **Changes** shows who
changed the plugin and when.

**⋯ → Pin this version** stops looking for updates of a plugin. A step never
changes version by itself, pinned or not. Prism doesn't look for updates of a
plugin installed from a file.

### After you update Prism

A new version of Prism can have a new version of KiCad. When a plugin says it
isn't for that KiCad, its card says so, and the dot appears too. Its commands
still run. If one fails, update the plugin, or go back to the Prism you had.

## Turn off or remove a plugin

**⋯ → Turn off** keeps the plugin on the server and hides its commands from
workflows. **⋯ → Remove** takes it out of the list. In both cases, the steps that
use its commands fail and say that the command isn't installed.

## Add a repository

KiCad's own repository is there from the start. To add your company's:

1. Select **Repositories**.
2. Write the address of its `repository.json`, in the format of KiCad's Plugin
   and Content Manager.
3. Select **Add repository**.

Prism reads a repository again when someone looks at the available plugins and
the list is more than a day old. The arrows beside a repository read it at once.
