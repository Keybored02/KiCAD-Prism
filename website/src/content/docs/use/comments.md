---
title: Review with comments
description: Comment on parts, nets and areas of a schematic or board, discuss in threads, resolve them, and publish them as GitHub, GitLab or Forgejo issues.
sidebar:
  order: 3
---

Leave review comments directly on a schematic or board: on a part, a net, a
point or an area. Each comment starts a thread that others reply to, react to
and resolve, and everyone viewing the project sees changes as they happen.

![The Schematic tab with the Comments panel open: All, Open and Resolved filters and Snips at the top, and threads with a class, a severity, replies, reactions and the Reply, Delete and Resolve actions](../../../assets/screenshots/commenting.jpg)

## Who can do what

| Action | Who |
| --- | --- |
| Read comments | Everyone with access to the project |
| Start a thread, reply, react | Every signed-in role: viewer, QA, designer and admin |
| Edit or delete a message | Its author, or an admin |
| Resolve or reopen a thread | Designers and admins |
| Publish a thread as an issue | The roles the project allows (designers and admins by default) |

Comments are stored in Prism. They never change the KiCad files in the
repository.

## Add a comment

1. Open the project's **Visualizers** and the **Schematic** or **PCB** tab.
2. Do one of the following:
   - **Comment on an object.** Select a part, pin, pad, net, wire or track,
     then press `C`.
   - **Comment on a point or an area.** Select the speech-bubble-with-plus
     icon (**Commenting mode**) in the toolbar, or press `C` with nothing
     selected. Click a point, or drag to mark an area.
3. In **Add comment**, choose a **Class** (**General**, **Observation**,
   **Question** or **Task**) and a **Severity** (**Info**, **Minor**,
   **Major** or **Critical**).
4. Write the comment and submit it with `⌘Enter` (`Ctrl+Enter`).

`Esc` closes the form and leaves commenting mode.

<video autoplay loop muted playsinline poster="/KiCAD-Prism/media/comments-demo-poster.jpg">
  <source src="/KiCAD-Prism/media/comments-demo.webm" type="video/webm" />
  <source src="/KiCAD-Prism/media/comments-demo.mp4" type="video/mp4" />
</video>

### Format and attach

The comment box is a rich-text editor. Its toolbar has bold, italic,
strikethrough, inline code, bulleted and numbered lists, quotes, code blocks
and links.

- **Snips.** Paste a screenshot with `⌘V` (`Ctrl+V`), drop a file on the box,
  or use the paperclip (**Attach files**).
- **File types.** PNG, JPEG, WebP and GIF images, PDF, ZIP, and text files
  (`.txt`, `.csv`, `.md`, `.log`).
- **Size.** Up to 10 MB per file by default, and 2 GB per project in total.
  Your administrator sets both limits; see
  [Configuration](/KiCAD-Prism/admin/configuration/).

Images show inline in the thread; other files show as downloads. Attachments
are stored by Prism, not in the repository, and only members of the project
can open them.

### Mention someone

Type `@` followed by an email address to mention a person. Prism records the
mention but does not send an email or an in-app notification. When the thread
is published as an issue and that person has linked their GitHub, GitLab or
Forgejo account, the mention becomes a mention on the issue.

## Read and answer threads

Select **Comments** in the toolbar to open the comments panel.

- **All**, **Open** and **Resolved** filter the threads. Threads are grouped
  under **Schematic** and **PCB Layout**.
- A dot marks a thread with activity since you last opened it. This is kept
  per browser.
- **Snips** shows every pasted image in the review as one gallery. Click an
  image to open its thread.
- Each thread is a short row: its first lines, its severity with the icon of
  its class, the object, the author and the number of replies. A row also says
  when its object is missing or its issue is out of step.
- Click a thread to open it and jump to its place in the design. One thread is
  open at a time. Click its author to close it.

![The Comments panel with a thread open: its class and severity, a formatted message, reactions, and the Reply, Delete and Resolve actions](../../../assets/screenshots/comments-panel.jpg)

In an open thread:

- **Reply** opens the reply box. If you open another thread, the text you were
  writing is still there when you come back.
- The circle resolves the thread. On a resolved thread it is a green check,
  which reopens it.
- The smiley icon adds a reaction.
- **+2 on SCH** or **+1 on PCB**: the open threads about the same component
  in the other view. Select it to open the first. A thread on a pin or a pad
  counts for its component. Threads on nets, areas and free points do not show
  it.
- A long thread shows its last three replies. The arrow above them, with the
  number of earlier replies, shows the others.
- The **⋯** menu has the rest:
  - **Quote in reply** quotes the message into your reply.
  - **Edit message** edits your own message. An edited message shows
    **(edited)**.
  - **Delete comment** removes the thread and its replies. This cannot be
    undone.
- To quote, edit or delete a reply, move the pointer over it.

The menu lists only what you can do in the project. The discussion in Design
Comparison works the same way.

Comments update live for everyone who has the project open. If the
connection drops, the panel says **Live comments reconnecting; updates may be
delayed.** and keeps refreshing in the background until it reconnects.

## Go through every thread

**Review**, in the project's sidebar, lists the threads of the whole project:
those on the schematic and the board, and those on comparisons. The most recent
is first. It opens on the threads that are still open.

- **All**, **Open** and **Resolved** choose the status. The menus beside them
  narrow the list by where the thread is, its class, its severity and its
  author.
- **Where** shows the view and the object, and the page the thread opens on:
  **Visualizers**, or **Comparison** with its two revisions, by tag when they
  have one.
- **Issue** appears when the project publishes threads as issues. The number
  opens the issue. A red icon beside it means that the last sync failed: point
  at it for the reason. **Issue deleted**, **Issue moved** or **No access**
  below it also mean that the two are out of step; **Not synced** in the menu
  lists only those.
- Issues written directly on GitHub, GitLab or Forgejo are in the list only if
  an administrator turned on **Show repository issues in Review**. They show
  their title, author, assignees and labels, and **Any source** tells them from
  the threads. Only open ones are listed. Prism does not change them: selecting
  one opens it on its host.
- The filters are part of the page's address, so you can share a filtered list.
- The download icon saves the filtered list, with every page of it, as Markdown
  with its images in a ZIP file. It is for a reader outside Prism, such as in a
  change order or an email to the manufacturer.

Select a thread to open it where it was written, with its place in the design
and the thread highlighted in its panel. Reply or resolve there. In the toolbar,
the arrows on the two sides of the counter, such as **2 of 6**, open the threads
before and after it in the list, in the same order and with the same filters. A
thread that you resolve keeps its place until you go back.

You can also click another thread in the panel to go to it. **Review** in the
sidebar, or closing the comparison, goes back to the list.

A thread opens on the page it was written on. One written in the Visualizers
is about the design; one written in Design Comparison is about what changed
between two revisions, and has no place outside that comparison.

A thread on a comparison opens that comparison. The first time, Prism has to
prepare it, which can take a while on a large design.

## When the design has moved on

A comment remembers the commit it was written on and the object it points
at. When you view a later revision:

- If the object still exists, the marker follows it, even if it moved.
- If the object is gone, the thread stays in the panel with **Object is
  missing on this revision** instead of pointing at the wrong place.
- An area comment, which is not tied to an object, stays in place while the
  sheet or board it was drawn on exists, even when that sheet has been edited.
  If the sheet is deleted or renamed, it shows **Area needs review on this
  revision**.
- Other notes you may see are **Outside this revision's history**, when you
  view a branch that does not contain the comment's commit, **Two branch
  attachments conflict** after a merge, and **Not pinned to a commit**, for
  comments from before Prism recorded the commit.

**Creation revision**, in the **⋯** menu of a thread, opens the design as it
was when the comment was written. To point a thread at the right object on the
current revision, select the object and then **Reattach to selected object**.
Reattaching applies from that commit onwards; the thread's original position
is kept.

When the sheet or board changed after the comment, up to the revision you are
viewing, the thread says so, such as **3 changes since this comment**. Select
it to see the commits. A sheet that was renamed is still the same sheet.

## Publish a thread as an issue

If your administrator has connected GitHub, GitLab or Forgejo, a project can
publish comment threads as issues in a repository. The project's rules are in
**Review**, under **Issue settings**: which repository, which severities
publish automatically (for example **Minor and above**), whether tasks always
publish, and **Who can publish**.

To publish a thread yourself, select **Create … issue** in its **⋯** menu (the
entry names the tracker). Once linked, the thread shows the issue's number,
which opens it, and says when the two are out of step. **Retry issue sync** is
in the same menu.

- Replies, edits and resolving are mirrored to the issue, and replies made on
  the issue appear in the thread marked **on github**, **on gitlab** or
  **on forgejo**.
- A reply from someone who may not publish stays in Prism, marked **Not
  shared to the … issue**. Someone with publishing rights can select **Share
  to …** on it.
- If syncing fails, the thread shows the error and **Retry sync**.
- The discussion in Prism stays available when the tracker is down.
- Comments from before Prism recorded the commit cannot be published until
  they are reattached.

Attachments travel with the published thread. Linking your own GitHub, GitLab
or Forgejo account, under **Settings → Connected accounts**, lets issues credit
you by your handle.

Connecting a tracker is an administrator task; see
[Issue trackers](/KiCAD-Prism/admin/issue-trackers/).

## Comments on a comparison

Design Comparison has its own discussion panel, tied to the two revisions
being compared. Its threads are in **Review** too. See
[Compare two revisions](/KiCAD-Prism/use/design-comparison/#discuss-a-change).

## Export comments

Prism can write the project's comments to a `.comments/` folder
(`comments.json`, the attachments, and one Markdown file per thread) through
the API; there is no button for this in the browser. Prism does not commit or
push the export. A repository imported with such a folder brings its comments
and attachments with it. See
[API and tokens](/KiCAD-Prism/automate/api-and-tokens/).

Prism has no approved or changes-requested state for a project. Record the
final review decision in your pull request or change-management system.
