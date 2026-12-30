---
title: Use Prism inside KiCad
description: Install the Prism plugin in KiCad from your own Prism server, keep it up to date, and commit, push and open designs without leaving KiCad.
sidebar:
  order: 10.5
---

The Prism plugin adds a button to KiCad's PCB editor and, in KiCad 11, to the
schematic editor too. It shows what you changed and did not commit yet, and lets
you commit, push, pull and switch branch. It also opens the project, or one
commit, in Prism.

![The Prism window in front of the KiCad 11 PCB editor: the changed files with a Stage button each, the commit message, then the branch, its last commit and the Push button](../../../assets/screenshots/kicad-11-plugin.png)

## Before you start

- KiCad 8, 9, 10 or 11 on Windows, macOS or Linux.
- Git, with access to your repositories.
- Your computer must reach the Prism server. Over HTTPS, your operating system
  must trust its certificate. If Prism works in your browser only after you
  click past a certificate warning, KiCad cannot read the address. Your
  administrator sets this up as described in
  [HTTPS](/KiCAD-Prism/admin/https/).

You do not need Python. The plugin comes with the Prism agent, a small program
that runs Git for it.

## Install

1. In Prism, open **Apps & Integrations** and copy the **Repository address**
   on the **KiCad plugin** card.
2. In KiCad's project window, open **Plugin and Content Manager**.
3. Select **Manage…**, select **+**, paste the address and save.
4. Choose **Prism** in the repository list at the top.
5. Select **Install** next to **Prism**, then **Apply Pending Changes**.
6. In KiCad 11, answer **Yes** if KiCad offers to enable its API. The plugin
   needs it.
7. Open the PCB editor and select the Prism button in the toolbar. If the
   editor was already open, restart it first.

The first time, Prism starts its agent and offers two options: start at login,
and open `prism://` links. Then enter your server in **Settings** and sign in.

If the card has a download link instead of an address, your server does not
offer the plugin. Download the file for your system, then use **Install from
File…** in **Plugin and Content Manager**. For KiCad 11, take the file with
`kicad11` in its name. Updates are then manual too.

Each KiCad version has its own plugins. After you move to KiCad 11, add the
address and install Prism there again. Your sign-in and settings stay.

### No Prism button in KiCad 11

KiCad 11 hides the button while its API is off. In KiCad, open **Preferences →
Preferences → Plugins**, turn on **Enable KiCad API**, then open the editor
again.

### Notes for each system

| System | What to know |
| --- | --- |
| Windows | Nothing else to do. |
| macOS | KiCad picks the Apple Silicon or the Intel file for you. If macOS refuses to run a file you downloaded in a browser, allow it in **System Settings → Privacy & Security**. |
| Linux | On GNOME, the agent's icon needs the AppIndicator extension. Everything in its menu is also in the plugin. |

## Update

KiCad marks **Prism** in **Plugin and Content Manager** when your server has a
newer version. Select **Update**, then **Apply Pending Changes**, and restart
KiCad.

If the agent of the old version is still running, the plugin offers to restart
it.

## Remove

Uninstall **Prism** in **Plugin and Content Manager**. The agent stops soon
after and removes its start at login and the `prism://` links.
