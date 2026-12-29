// The parts of the style guide a linter can see (contribute/ui-style.md).
// Screens that broke them before the rules existed are listed in
// eslint-suppressions.json, which can only get shorter.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const COLOURED = 'text|bg|border(?:-[trblxyse])?|ring(?:-offset)?|fill|stroke|from|to|via|divide|outline|shadow|decoration|accent|caret|placeholder'

/** Matches Tailwind classes, after any variant such as `hover:`. */
const classes = (pattern) => new RegExp(`(?<![\\w-])(?:${pattern})(?![\\w-])`, 'g')

/** A rule that reports each match of a pattern in the strings of a file. */
const inStrings = (pattern, message) => ({
  meta: { type: 'problem', schema: [], messages: { found: message } },
  create(context) {
    const check = (node, text) => {
      for (const [found] of text.matchAll(pattern)) {
        context.report({ node, messageId: 'found', data: { found } })
      }
    }
    return {
      Literal: (node) => typeof node.value === 'string' && check(node, node.value),
      TemplateElement: (node) => check(node, node.value.raw),
      JSXText: (node) => check(node, node.value.trim()),
    }
  },
})

const CONTROLS = {
  select: 'OptionSelect or Select',
  progress: 'ProgressBar',
  checkbox: 'Checkbox',
  radio: 'RadioGroup',
  range: 'Slider',
  file: 'FileInput',
}

const HIDDEN = /(?<!\S)(?:hidden|sr-only)(?!\S)/

const sharedControls = {
  meta: { type: 'problem', schema: [], messages: { found: 'Use {{shared}} from src/components/ui instead of a native {{native}}.' } },
  create: (context) => ({
    JSXOpeningElement(node) {
      const attribute = (name) => node.attributes.find((item) => item.name?.name === name)
      let native = node.name.name
      if (native === 'input') native = attribute('type')?.value?.value
      // A hidden file field behind a button is how every upload here works.
      if (native === 'file' && (attribute('hidden') || HIDDEN.test(attribute('className')?.value?.value))) return
      if (Object.hasOwn(CONTROLS, native)) {
        context.report({ node, messageId: 'found', data: { native, shared: CONTROLS[native] } })
      }
    },
  }),
}

export default {
  meta: {
    name: 'ui-style',
    // ESLint keys its cache on this, so an edited rule checks every file again.
    version: createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex'),
  },
  rules: {
    'theme-colours': inStrings(
      classes(`(?:${COLOURED})-(?:(?:${PALETTE})-\\d{2,3}|\\[(?:#|rgb|hsl|oklch)[^\\]]*\\])(?:/\\d+)?|text-(?:white|black)(?:/\\d+)?`),
      "'{{found}}' is the same in both themes. Use a colour from src/index.css, such as text-warning.",
    ),
    'no-faded-text': inStrings(
      classes('text-(?:(?:[a-z]+-)?foreground|primary|success|warning|destructive)/\\d+'),
      "'{{found}}' is too faint in the light theme. Use text-muted-foreground.",
    ),
    scale: inStrings(
      classes('text-\\[(?!10px\\])[\\d.]+(?:px|rem|em)\\]|-?(?:[pm][trblxyse]?|gap(?:-[xy])?|space-[xy])-\\[[\\d.]+(?:px|rem|em)\\]'),
      "'{{found}}' is off the scale. Use text-xs or larger (text-[10px] for a count) and the spacing scale.",
    ),
    layers: inStrings(
      classes('z-(?:[4-9]\\d|\\d{3,}|\\[[^\\]]+\\])'),
      "'{{found}}' skips the layers. Use z-rail, z-float, z-modal or z-popover, or z-10 to z-30 inside a view.",
    ),
    ellipsis: inStrings(/(?<=\p{L})\.\.\.$/gu, 'Write one ellipsis character (…), not three dots.'),
    'shared-controls': sharedControls,
  },
}
