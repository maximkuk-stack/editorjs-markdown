# editorjs-markdown

Lossless converter between Markdown and [Editor.js](https://editorjs.io) 2.x output data: it round-trips exactly or throws — it never silently changes your content.

[![CI](https://github.com/maximkuk-stack/editorjs-markdown/actions/workflows/ci.yml/badge.svg)](https://github.com/maximkuk-stack/editorjs-markdown/actions/workflows/ci.yml)

## Why

- **Store Markdown, edit with Editor.js.** Keep plain Markdown in your database (diffs, CSV export, search, other clients) and still give users a block editor.
- **No silent loss.** If a text cannot be represented exactly, you get a `NotConvertibleError` and can fall back to a plain `<textarea>` instead of corrupting the field.
- **Zero dependencies, no DOM.** Works in Node.js ≥ 18 and in the browser. ESM, CommonJS and TypeScript types included.

## Install

The package is published to GitHub Packages (npmjs.com release is coming):

```sh
# .npmrc in your project; GitHub Packages needs a token with read:packages even for public packages
echo "@maximkuk-stack:registry=https://npm.pkg.github.com" >> .npmrc
echo "//npm.pkg.github.com/:_authToken=\${GITHUB_TOKEN}" >> .npmrc

npm install @maximkuk-stack/editorjs-markdown
```

Or install straight from a release tag, no token required:

```sh
npm install github:maximkuk-stack/editorjs-markdown#v1.0.0
```

## Usage

```ts
import EditorJS from '@editorjs/editorjs';
import { markdownToBlocks, blocksToMarkdown, NotConvertibleError } from '@maximkuk-stack/editorjs-markdown';

async function open(md: string, editor: EditorJS, textarea: HTMLTextAreaElement) {
  try {
    await editor.render(markdownToBlocks(md));
    return 'editor' as const;
  } catch (e) {
    if (!(e instanceof NotConvertibleError)) throw e;
    textarea.value = md;          // not representable as blocks — edit as text
    return 'textarea' as const;
  }
}

async function save(editor: EditorJS): Promise<string> {
  return blocksToMarkdown(await editor.save()); // throws NotConvertibleError on unsupported blocks
}
```

```ts
const md = 'Steps:\n1. Open\n2. Click **Save**';
markdownToBlocks(md);
// [ { type: 'paragraph', data: { text: 'Steps:' } },
//   { type: 'list', data: { style: 'ordered', meta: {},
//       items: [ { content: 'Open', meta: {}, items: [] },
//                { content: 'Click <b>Save</b>', meta: {}, items: [] } ] } } ]
blocksToMarkdown(markdownToBlocks(md)) === md; // true

markdownToBlocks('- a\n  - b'); // throws NotConvertibleError: nested lists are not supported
```

## How it works

The package ships a small Markdown dialect renderer, `renderMarkdown(md)`, which acts as the **oracle**. A conversion is accepted only when both sides render to identical HTML; `markdownToBlocks` additionally checks that `blocksToMarkdown(result) === normalizeMarkdown(input)`. Anything else throws.

## Supported subset

| Markdown | Editor.js block |
| --- | --- |
| Plain lines (each line is a paragraph) | `paragraph`, `data.text` — inline HTML |
| `` `code` ``, `**bold**`, `*italic*`, bare `http(s)://` links | inline `<code>`, `<b>`, `<i>`, `<a href>` |
| `-` / `*` bullet list | `list`, `style: 'unordered'` |
| `1.` / `1)` numbered list (first number kept) | `list`, `style: 'ordered'`, `meta.start` |
| Fenced code block, optional language | `code`, `data.code`, `data.language` |
| Pipe table with a header row (`\|` is a literal pipe) | `table`, `withHeadings: true`, `content: string[][]` |

Lists use the [@editorjs/list](https://github.com/editor-js/list) 2.x data format (`items: [{ content, meta: {}, items: [] }]`). `data.language` is an extra field: the stock `@editorjs/code` tool ignores it, so keep it if you need the fence language back.

The renderer joins consecutive plain lines with `\n` — show its output in a container with `white-space: pre-wrap`.

## API

| Export | Description |
| --- | --- |
| `markdownToBlocks(md): OutputData` | Markdown → Editor.js data, verified round trip |
| `blocksToMarkdown(doc): string` | Editor.js data → Markdown |
| `isMarkdownConvertible(md): boolean` | `true` if `markdownToBlocks` would succeed |
| `isBlocksConvertible(doc): boolean` | `true` if `blocksToMarkdown` would succeed |
| `normalizeMarkdown(md): string` | Canonical form: CRLF → LF, trailing whitespace removed, `*` bullet → `-`, `1)` → `1.` |
| `inlineHtmlToMarkdown(html): string` | One piece of Editor.js inline HTML → Markdown |
| `renderMarkdown(md): string` | The dialect renderer (oracle) → HTML |
| `exportMarkdown(doc, options?)` | Lossy export for reading → `{ markdown, unsupported }`, never throws on content |
| `inlineHtmlToMarkdownLossy(html, mode?)` | Inline part of the export; `mode: 'line'` turns `<br>` into a space |
| `NotConvertibleError` | Extends `RangeError`; message `"… is not convertible"` |
| `Block`, `ListItem`, `OutputData` | TypeScript types |

## Security

- `renderMarkdown` never renders raw HTML: the source is escaped first and only the renderer's own tags are emitted (`strong`, `em`, `code`, `a` with `target="_blank" rel="noopener"`, `ul`/`ol`/`li`, `pre`, `table.md-table` inside `div.md-table-wrap`).
- Editor.js inline HTML is parsed with an allow-list: `b`/`strong`, `i`/`em`, `code`, `br`, `a href`. Only `http(s)` and `mailto` links are accepted; other tags stay literal text, attributes are dropped.
- The test suite (~200 tests) covers XSS payloads in both directions and seeded random documents.

## Limitations

This is a deliberately small dialect, not a general Markdown converter. Not supported: headings, quotes, images, `[text](url)` links, nested lists, checklists, tables without a header row. Such input throws `NotConvertibleError` — or, for constructs the dialect simply shows as text (e.g. `# heading`), stays plain text in a paragraph.

## Export for reading (lossy)

`blocksToMarkdown` refuses anything it cannot round-trip. When you only need Markdown to read, download or feed to an AI, use `exportMarkdown`: it never throws on content and gives every block its closest Markdown form.

```ts
import { exportMarkdown } from '@maximkuk-stack/editorjs-markdown';

const { markdown, unsupported } = exportMarkdown(await editor.save(), {
  baseUrl: 'https://kb.example',                 // for relative links and images
  placeholder: (type) => `> [${type} block is not exported]`, // default: <!-- editorjs: type -->
});
```

| Editor.js block | Markdown |
| --- | --- |
| `paragraph` | text; `<b>`, `<i>`, `<s>`, `<code>` (a code span only when its content cannot form markup — letters, digits, spaces and `.,:;=+-/@%#'"?{}$^&*_~!`; otherwise escaped text), `<a href>` → Markdown, other tags keep their text, `<br>` → hard break |
| `header` | `#` … `######` |
| `list` (1.x and 2.x: unordered, ordered with `start`, checklist, nested), `checklist` | `-`, `1.`, `- [x]` |
| `quote` | `> text` + `— caption` |
| `warning`, `alert` | GFM callout `> [!WARNING]`, `> [!NOTE]` … |
| `code`, `mermaid` | fenced code block |
| `table` | GFM table (empty header row when `withHeadings` is false), up to 64 columns |
| `delimiter` | `---` |
| `image`, `simpleImage`, `drawio`, `gallery` | `![caption](url)` |
| `video`, `attaches`, `embed`, `iframe`, `linkTool`, `snippet` | `[title](url)` |
| `columns`, `spoiler` | inner blocks, flattened (spoiler title in bold) |
| anything else | placeholder, type added to `unsupported` |

Text is escaped so it stays text (`1. x`, `# x`, `==` under a line, `*`, `_`, `~`, `[`, `!`, `|`, `&` before a name, `<` before a letter or `/` as `&lt;`; a lone CR is a space; `<br>` inside a link or emphasis is a space; nested same emphasis gives one pair of markers). Image captions are also safe inside the `alt` attribute (quotes encoded). Link and image URLs pass an allow-list of schemes (`http`, `https`, `mailto`, `tel`, `ftp`, relative, `#anchor`) checked the way a browser sees them; `&` and `\` in a URL are encoded so a Markdown renderer cannot decode them into something else. `<script>`/`<style>` content is removed. Big or hostile input (200k table rows, megabytes of nested or unclosed tags, comments, `<script>`) is handled in linear time without stack overflows; tables are cut to 64 columns and body rows are not padded. Inline code with `<`, brackets, parentheses, backticks, `\` or `|` is written as escaped text, not as a code span: renderers do not always recognise a code span next to other markup, and its content would then be read as Markdown (HTML, links). Raw `<` appears in the output only inside fenced code blocks, in our own `<!-- -->` comments, or before a space, digit or `=`. Fenced code blocks keep `<` as is. The export is one-way: `markdownToBlocks` will not give the same document back.

Callouts use GitHub syntax (`> [!WARNING]`); renderers without it show `[!WARNING]` as the first line of a quote. Two list blocks in a row are separated by an empty HTML comment `<!-- -->`, otherwise Markdown would merge them into one list.

## License

[MIT](LICENSE) © Maxim Kukushkin
