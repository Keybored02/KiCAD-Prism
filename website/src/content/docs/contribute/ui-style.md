---
title: Interface style
description: How Prism's screens look, behave and read, for anyone adding or changing UI in the web app or the KiCad panel.
sidebar:
  order: 8
---

Follow this page when you add or change a screen in the web app (`frontend/src`)
or the KiCad panel (`frontend/src/panel`). When it and an existing screen
disagree, follow this page. Fixing the screen is a separate change.

## Principles

- **Show the state, don't explain it.** If a screen needs a sentence to be
  understood, change the screen: a column, a state badge, a unit next to a
  value, or the arithmetic in the cell (`20 × €0.93`).
- **Show less by default.** Rows are one line and truncate. Detail goes in a
  panel, a sheet or a collapsible section that the user opens.
- **One look per job.** Before you build something, find the screen that
  already does it and use the same components.

## Components

Build from `frontend/src/components/ui`. Don't add a new widget when one of
these fits, and don't restyle one per screen.

| Need | Use |
| --- | --- |
| A focused task or form that blocks the page | `Dialog` |
| Detail for a row while the list stays visible | `Sheet` |
| A side panel next to a canvas or list | `ResizablePanel` (the user sets the width, not the content) |
| Top-level sections of a studio or workspace (Release Studio, Library Manager, Supply) | `StudioTabsList` and `StudioTabsTrigger` |
| Another view of the same content (settled or over time) | a [segmented group](#switching-views) |
| Sections inside a panel or dialog | `Tabs` |
| Choices that act on the current item | `DropdownMenu` |
| Picking one value | `Select`; `AsyncSearchPicker` when the list is long or comes from the server |
| A small form or picker anchored to a control | `Popover` |
| Optional detail inside a panel | `Collapsible` |
| The title of a section, of a group on a page or of a block in a panel | `Heading` with the matching `level` |
| The column names of a table | `TableHeader` with `TableHead`, `numeric` for numbers |
| Status of an item (released, failed, stale) | `Badge` with `success`, `warning`, `destructive`, `info` or `outline` |
| A failed load | `LoadError`, with `onRetry` when trying again can help |
| Another error or warning in a view, form or dialog | `Alert` with the matching variant |
| A message across the whole width, under a header | `AlertStrip` |
| A view or list with nothing in it | `EmptyState` |
| A view that is loading, when its layout is not known | `LoadingState` |
| Picking one value from a list of options | `OptionSelect`, or `Select` when the items need more than a label; `AsyncSearchPicker` when the list is long or comes from the server. Not a native `<select>` |
| How much is done | `ProgressBar` |
| The result of an action | a `sonner` toast |
| Choosing a file | `FileInput` |
| A disabled control whose role blocks it | `PermissionHint` around the control |

- **Handmade popups:** a list or card that can't be a `Popover` or a
  `DropdownMenu` takes its look from `POPUP_SURFACE`.
- **Hover hints:** icon buttons get a native `title` and a matching
  `aria-label`. `Tooltip` is for values that need a hover readout, such as chart
  points, not for explaining a control.
- **Icons:** `lucide-react` only. Use the icon the app already uses for the
  same meaning (`Eye` for preview, `Trash2` for delete, `Loader2` for
  loading). Don't use one icon for two meanings.
- **Long lists:** a list that can hold thousands of rows (catalog, bulk edit)
  renders only the visible rows with `use-virtual-viewport`. Shorter lists
  paginate or filter instead.
- **Dialogs that show a file** follow the screen, so they also use an ultrawide
  one. Set `size` on `DialogContent`: `viewer` for a canvas, which fills the
  screen, or `reading` for text and tables, which is as wide as its content.
  Don't set a width or height for them.

### Switching views

A segmented group shows two to five short options in one outlined row, with the
active one filled. Build it with `SEGMENT_GROUP` and `segmentItem` from
`components/ui/studio-tabs.tsx`, as the Thermal results do for **Settled** and
**Over time**.

- The active option has a neutral fill. When the choice filters a list, and so
  hides part of it, fill it with the primary colour, like **All**, **Open** and
  **Resolved** in Comments.
- The primary colour is also an option for an editing mode or a tool that is on,
  and for legends, states and units. Use it as well where similar controls sit
  close together and this one has to stand out. Keep one meaning for the colour
  within a toolbar or panel.
- The group has `role="group"` and an `aria-label`, and each option sets
  `aria-pressed`.
- With more options, or long names, use `Select`.
- Options that can be on together are separate buttons, not a segmented group.
- A single on/off control is a `Button` with `aria-pressed`: `secondary` when
  on, `ghost` when off, like **Comments** in Visualizers. In the cases above it
  can be `default` when on, like **Show DNP** in the 3D view.

### Buttons

| Variant | Use for |
| --- | --- |
| `default` (filled) | the one main action of the view, last in its toolbar or footer |
| `outline` | the view's other actions, and **Cancel** in a dialog |
| `ghost` | actions on a row, toolbar icons, clearing a filter |
| `secondary` | a toggle that is on |
| `destructive` | the button that confirms, not the one that opens the confirmation |

- **One filled button per view**, not counting a toggle that is on. An action
  repeated on every row is `ghost` or `outline`.
- **Sizes:** the default size in dialogs and forms, `sm` and `icon-sm` in
  toolbars, panels and rows, `xs` and `icon-xs` only where a row is too dense
  for `sm`. Pick a size instead of setting a height with `h-*`.

### Titles
active one filled. Build it with `ViewSwitch` and `ViewSwitchItem` from
`components/ui/view-switch.tsx`, which also move the focus with the arrow keys.

- The active option has a neutral fill. When the choice filters a list, and so
  hides part of it, fill it with the primary colour (`accent`), like **All**,
  **Open** and **Resolved** in Comments.
- The primary colour is also an option for an editing mode or a tool that is on,
  and for legends, states and units. Use it as well where similar controls sit
  close together and this one has to stand out. Keep one meaning for the colour
  within a toolbar or panel.
- `label` names the group for screen readers. An option that is only an icon
  needs its own `aria-label`.
- With more options, or long names, use `Select`.
- Options that can be on together are separate buttons, not a segmented group.
- A single on/off control is a `Button` with `aria-pressed`: `secondary` when
  on, `ghost` when off, like **Comments** in Visualizers. In the cases above it
  can be `default` when on, like **Show DNP** in the 3D view.

### Buttons

| Variant | Use for |
| --- | --- |
| `default` (filled) | the one main action of the view, last in its toolbar or footer |
| `outline` | the view's other actions, and **Cancel** in a dialog |
| `ghost` | actions on a row, toolbar icons, clearing a filter |
| `secondary` | a toggle that is on |
| `destructive` | the button that confirms, not the one that opens the confirmation |

- **One filled button per view**, not counting a toggle that is on. An action
  repeated on every row is `ghost` or `outline`.
- **Sizes:** the default size in dialogs and forms, `sm` and `icon-sm` in
  toolbars, panels and rows, `xs` and `icon-xs` only where a row is too dense
  for `sm`. Pick a size instead of setting a height with `h-*`.

### Titles

`Heading` has a `level` for each of the three: `section`, `group` and `block`.

| Level | Style | Example |
| --- | --- | --- |
| A section of the app | `text-lg font-semibold` | **Tracking** in Supply |
| A group on a page | `text-sm font-semibold`, with its count | **Folders** in the workspace (`WorkspaceSectionHeading`) |
| A block in a sheet or panel | `text-xs font-semibold uppercase tracking-wider text-muted-foreground` | a part's sheet in Supply (`FoldSection`) |

A section that is all canvas or all list, such as Visualizers or the catalog,
has no title. The navigation already names it.

### Lists and tables

The catalog in Library Manager is the model for a list.

- **Toolbar:** one row, in this order: search, filters, a clear button while a
  filter is on. At the right, refresh and then the main action.
- **Search:** the field has `data-shortcut-search`, so `/` reaches it.
- **Header:** `text-xs font-medium text-muted-foreground`. It stays in place
  while the rows scroll, and `useScrollBelowHead` starts the scrollbar under it.
- **Numbers** are right-aligned with `tabular-nums`. The unit is in the header
  or in the cell, not in both.
- **Names for everyone:** a column of icons keeps an `sr-only` name, and a
  sortable header sets `aria-sort`.
- **Opening a row:** a click anywhere on the row opens its detail, and the name
  in it is a real button or link, so the keyboard can open it too.
- **Pages:** a paged list ends with the range shown and the page buttons, like
  `LibraryPager`.

### Values

- **Nothing to show:** leave the cell empty, or leave out the row in a list of
  labels and values. If an empty cell could pass for zero, say what is missing:
  Supply shows **Not read** as the stock of a part no distributor was read for.
  Don't fill the gap with a dash, `0` or `n/a`.
- **Dates:** `1 Mar 2026, 10:00`. Use an age ("3 days ago") only where it
  matters more than the date, and put the full date in `title`.
- **Sizes and numbers:** `1.4 MB`, `3,000`, `30 s`.
- **Formatters:** use the one in `lib/` or in the feature's format module. Don't
  write one inside a component.

## Colour, type and spacing

- **Colour comes from tokens.** Use the Tailwind names backed by the CSS
  variables in `frontend/src/index.css` (`background`, `foreground`, `muted`,
  `primary`, `success`, `warning`, `destructive`, `border`). Don't use palette
  classes like `text-red-500` or hex values. The `kind-*` colours tell System
  Builder object types apart and never mean status.
- **Both themes:** every screen works in dark and in light. See
  [Dark and light](#dark-and-light).
- **Type:** Inter for interface text, at the sizes the surrounding screen
  uses: `text-sm` for body and rows, `text-xs` for labels, badges and
  secondary values. Nothing is smaller, except a count inside a button or badge
  (`text-[10px]`). Use monospace only for identifiers, paths and numbers that
  need to line up.
- **Spacing and radius:** use the Tailwind scale and `rounded-md` (from
  `--radius`). Match the gaps of the nearest similar screen rather than
  choosing new ones.
- **Layering:** use the named z-index layers (`rail`, `float`, `modal`,
  `popover`) from `tailwind.config.js`, not raw numbers.

## Dark and light

The user picks **Dark**, **Light** or **System** in **Settings → Appearance**.
Dark is the default, and the theme of the screenshots in the documentation. Light
is supported to the same degree: a change that works only in dark is not finished.

- **Tokens carry both themes.** `:root` in `frontend/src/index.css` has the light
  values and `.dark` the dark ones. A new token needs both. A colour from a token
  needs no `dark:` variant.
- **Contrast:** at least 4.5:1 for text and 3:1 for icons and for shapes that
  carry a meaning, in both themes. `src/lib/theme-contrast.test.ts` checks the
  tokens. Don't fade text with `opacity-*` or a colour like
  `text-muted-foreground/60`: it falls below the limit in light first.
- **Text on a fill** uses the token made for it: `text-warning-foreground` on
  `bg-warning`. On a tint such as `bg-warning/10` use `text-warning`.
- **`white` and `black`** are for what does not follow the theme: the ground of a
  board or schematic, and the overlay behind a dialog. What is drawn over a
  canvas has to be readable on that canvas, not on the page.
- **Colours outside CSS:** a canvas, a chart or a stylesheet from a package has
  to follow the theme too, and change while it is open. Pass it
  `hsl(var(--token))`, or listen to `useThemeChoice` in `src/lib/theme.ts`.
  Don't read a colour once when the view opens.
- **Shadows** hardly show in dark. Give a floating surface a border as well, like
  `POPUP_SURFACE`.
- **Never test the theme** in a component to choose a colour. If a token does not
  fit, add one.

The KiCad panel is always dark, like the window it opens in. Pages that Prism only
shows, such as PDFs and the interactive BOM, keep their own colours.

To check a change, open the screen and switch the theme without reloading. Look at
hover, focus, selected and disabled states, and at errors and empty states. Then
pick **System** and change the theme of the browser or the operating system.

## States

Every view that loads data has four states. Build all of them.

- **Loading:** `LoadingState`, or `Skeleton` rows where the layout is known.
  The spinner's label is for screen readers only.
- **Empty:** `EmptyState`, an icon and two or three words ("No parts yet", "No parts
  match"). Add a button only if it does the next step.
- **Error:** `LoadError`, with what failed and a **Retry** button. Don't show
  the empty state under it: the view is not empty, it is not loaded. An error
  about one field is a line of `text-xs text-destructive` under it. Raw server
  errors appear only on admin screens.
- **No permission:** hide what the role can never use. If the control is
  visible to that role elsewhere, disable it inside `PermissionHint`.

### Destructive actions

| Action | Confirm with |
| --- | --- |
| Reversible (remove a filter, unlink, delete a draft comment) | nothing, or a toast with **Undo** |
| Hard to reverse (delete a comment, revoke a role) | `ConfirmDialog` |
| Destroys work others depend on (delete a project, archive a released component) | `HoldToConfirmButton` |

A dialog that already collects input, such as release notes, is the
confirmation. Don't add a second one on top.

## Keyboard and narrow windows

- **Reach:** anything a click does outside a canvas works from the keyboard.
  Use a real button or link, never a clickable `<div>`.
- **Focus** is always visible. The shared components have a focus ring; a plain
  `<button>` needs its own `focus-visible:ring-*`.
- **`Esc`** closes one thing at a time, the topmost first.
- **Shortcuts** go through `useHotkeys`, which stays quiet while the user types,
  and are listed in `SHORTCUT_REFERENCE` (`lib/shortcuts.ts`).
- **Narrow windows:** the page never scrolls sideways. Toolbars wrap, a table
  scrolls inside its own box with columns that keep a minimum width, and side
  panels start collapsed, as `useCollapsed` does in Release Studio.

## Interface text

Most interface text should not exist. For each string, check these in order
and stop at the first one that applies:

1. **Would the user have wondered about this?** If not, delete it.
2. **Is the value meaningless without a label?** A field named **Retry limit**
   needs no caption. A bare `30` needs `s`.
3. **Does it rule out a problem nobody had?** Reassurance ("your data is
   kept"), a defence of a design choice, or a note about a fixed bug: delete it.
4. **Rewrite what is left.** If nothing is left, remove the element, including
   an empty `hint` prop or `<p>`.

What stays:

- a consequence stated before the click, such as what a destructive action
  cannot undo;
- a scope fact the user can't see, such as which items a change applies to;
- what an empty state means and the next step;
- units, scale or format on a bare value.

Wording:

- Plain English, sentence case, no full stop on labels and buttons.
- A button names its action with a verb: **Release**, **Add part**, not
  **OK** or **Submit**.
- Use the product's own nouns (revision, component, variant, design bundle)
  and KiCad's terms for KiCad things. Parts are placed *in* KiCad.
- Work in progress is a verb and one ellipsis character: `Saving…`, not
  `Saving...`.
- Dialog descriptions are `sr-only` unless the dialog has to state a
  consequence.
- Read each string next to what is on screen. Redundancy is invisible when
  you read a string alone.

### Terms

[Concepts](/KiCAD-Prism/get-started/concepts/) defines projects, revisions,
design data and jobs. These are the words that get mixed up:

| Word | Means |
| --- | --- |
| **Revision** | the state of a project that a view shows |
| **Commit** | the Git record itself: its hash, author and message |
| **Component revision** | a version of a component in the catalog. Write it in full where a project revision is also on screen |
| **Release** | a tagged package with its documents and sign-offs, made in Release Studio. In the catalog, a component revision that can be placed in KiCad |
| **Build** | one run of Release Studio. Failed and cancelled runs count too |
| **Tag** | a Git tag. On its own it is not a release |
| **Component** | an entry in the catalog |
| **Part** | a manufacturer's part number that a component can be built with |
| **Output** | a file written by a workflow job. Files in a release are release files |

## Walk through it with agents

A pull request that adds or changes a screen, dialog or view, or a large
feature, must include agent walkthroughs. Run the prompt below at least twice,
each time on a different model from the
[UI walkthrough list](/KiCAD-Prism/contribute/agent-models/#models-for-ui-walkthroughs),
with a browser-driving agent against your branch running locally. Fix what the
reports find, then attach each report and its screenshots to the pull request.

Replace the parts in angle brackets:

```text
You are reviewing a change to KiCAD Prism's web UI. First read
website/src/content/docs/contribute/ui-style.md in the repository: it is the
standard you judge against.

The app runs at <URL>, signed in as <ROLE>. The change adds or alters:
<ONE SENTENCE>.

1. Act as <PERSONA, e.g. a hardware designer checking a part before layout>.
   Do <TASK> from start to finish using only the UI. Do not read the code.
2. For every step, record what you looked for, what you clicked, and where you
   hesitated or had to guess.
3. Do it again as a user with the viewer role, once in a narrow window, and
   once with the light theme (Settings, Appearance). Reach the loading, empty,
   error and no-permission states where you can.
4. Now act as a senior product designer and critique what you saw against the
   style guide. Cite the section for every point. Look for text that explains
   instead of showing, components used differently from the rest of the app,
   missing states, text that is hard to read in one of the two themes, and
   anything a user had to guess.
5. Output a table: step, problem, style guide rule, suggested fix, severity
   (blocker, major, minor). Then list a screenshot of every screen you visited.

Never suggest adding helper text, hints or tooltips. If something needs
explaining, propose a change to the UI instead.
```

## What lint checks

`npm run lint` stops a change that has one of these. The rules are in
`frontend/eslint-ui-style.js`, and CI runs them on every pull request.

| Rule | Stops |
| --- | --- |
| `ui-style/theme-colours` | palette classes, colours written in a class, `text-white` and `text-black` |
| `ui-style/no-faded-text` | text with a transparent colour, such as `text-muted-foreground/60` |
| `ui-style/scale` | text sizes other than the Tailwind ones and `text-[10px]`; padding, margins and gaps in `[px]` |
| `ui-style/layers` | `z-40` and above, and `z-[…]`, in place of a named layer |
| `ui-style/shared-controls` | a native select, progress bar, checkbox, radio, slider or visible file field |
| `ui-style/ellipsis` | three dots at the end of a text |
| `no-alert` | `alert`, `confirm` and `prompt` |

Screens from before the rules are counted in `frontend/eslint-suppressions.json`.
Don't add to it. When you fix one of them, lint fails until you shorten the list:

```sh
npm run lint -- --prune-suppressions
```

Lint does not read stylesheets, and it can't judge layout, wording or contrast.

## Before you open the pull request

- Every state checked in dark and in light, and the theme switched while the
  screen is open.
- Loading, empty, error and no-permission states seen in the browser.
- No new hint sentences, no palette colours, no new icon for an existing
  meaning.
- One filled button per view, and the main task done once with the keyboard
  only.
- `npm run lint`, `npm test` and `npm run build` pass in `frontend/`.
- For a new screen, dialog, view or large feature: walkthrough reports from at
  least two approved models are attached.
