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

A plugin can also be published in more than one place, with different contents:

| Plugin | Install it from | Command |
| --- | --- | --- |
| KiKit | PyPI, `KiKit` | `kikit` |
| Interactive HTML BOM | PyPI, `InteractiveHtmlBom` | `generate_interactive_bom` |
| Board2Pdf | KiCad's repository | Name one for `cli.py` |

The KiKit in KiCad's repository is only its window in KiCad. So for KiKit and
Interactive HTML BOM, **Install** under **Available** gets the package on PyPI,
which declares the command. If the card of one says **No commands**, select
**Switch to it** to replace it with that one.

**New workflow** has a workflow ready for two of them: **KiKit panel** and
**Interactive BOM**.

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
4. Select **Install**.

The plugin's card shows how far the installation is, then the commands it adds.
If it fails, **Show log** says why.

:::caution
Prism checks that the files are the ones the source published. It doesn't check
what they do. A plugin runs without a network and sees only a copy of the
project its workflow runs on, but it can change the files that workflow makes.
Install the ones you trust.
:::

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
