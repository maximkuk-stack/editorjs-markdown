# Changelog

## 1.1.0 — 2026-12-04

- `exportMarkdown(doc, options)` — lossy one-way export Editor.js → CommonMark/GFM for reading, downloads and AI.
  Never throws on content. Headers, nested and checklist lists, quotes, warning/alert as GFM callouts, code and
  mermaid, tables, images, galleries, video/attachments/embeds as links, columns and spoilers flattened; other blocks
  become a placeholder and are listed in `unsupported`.
- `inlineHtmlToMarkdownLossy(html, mode)` — inline part of the export.
- URLs: allow-list of schemes, `&` encoded, `\` → `/`, UTF-8 percent-encoding; text escaping incl. lone CR; image alt safe in attributes; linear time on hostile input; tables cut to 64 columns.
- `exports` now includes `./package.json`.

## 1.0.0 — 2026-12-03

First public release.
