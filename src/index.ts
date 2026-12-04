import { mdEsc, mdInline, mdInlineEsc, mdReadTable, mdRender, mdTableBlock } from './render';

export { mdRender as renderMarkdown } from './render';

/** Compatible subset of Editor.js 2.x output / @editorjs/list 2.x. */
export interface ListItem {
  content: string;
  meta: Record<string, unknown>;
  items: ListItem[];
}

export type Block = { id?: string } & (
  | { type: 'paragraph'; data: { text: string } }
  | { type: 'list'; data: {
      style: 'ordered' | 'unordered';
      meta: Record<string, unknown>;
      items: ListItem[];
    } }
  | { type: 'code'; data: { code: string; language?: string } }
  | { type: 'table'; data: { withHeadings: boolean; content: string[][] } }
);

export interface OutputData {
  time?: number;
  blocks: Block[];
  version?: string;
}

/** Thrown when a document cannot be converted without loss. */
export class NotConvertibleError extends RangeError {
  constructor(what: string) {
    super(what + ' is not convertible');
    this.name = 'NotConvertibleError';
  }
}

const fail = (what: string): never => { throw new NotConvertibleError(what); };

/**
 * Canonical form used for comparison. NOT sanitisation and NOT a support check.
 * CRLF/CR → LF, trailing spaces/tabs are removed (code included).
 * Outside fences: `*` bullet → `-`, `1)` → `1.`, exactly one space after the marker.
 * Numbers and indentation are kept (the first number is significant).
 * Blank lines, fence language and an unclosed fence are kept. Fence boundaries
 * are recognised exactly as the renderer does. Tables, escapes and inline
 * markup are not rewritten.
 */
export function normalizeMarkdown(md: string): string {
  let fenced = false;
  return md.replace(/\r\n?/g, '\n').split('\n').map((line) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
    } else if (!fenced) {
      line = line.replace(/^(\s*)[-*]\s+/, '$1- ')
        .replace(/^(\s*)(\d{1,9})[.)]\s+/, '$1$2. ');
    }
    return line.replace(/[\t ]+$/, '');
  }).join('\n');
}

// ───────────── inline: Editor.js HTML ↔ Markdown, no DOM required ─────────────

function inlineEntities(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (raw, key: string) => {
    if (key[0] !== '#') return named[key.toLowerCase()];
    const hex = key[1].toLowerCase() === 'x';
    const n = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : raw;
  });
}

function inlineHref(attributes: string): string | null {
  // The whole attribute tail is parsed: partially recognised or repeated href is rejected.
  const attr = /\s+([a-z][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/giy;
  let href: string | null = null;
  let offset = 0;
  while (offset < attributes.length) {
    if (!attributes.slice(offset).trim()) break;
    attr.lastIndex = offset;
    const match = attr.exec(attributes);
    if (!match) return null;
    offset = attr.lastIndex;
    if (match[1].toLowerCase() !== 'href') continue;
    if (href !== null) return null;
    href = inlineEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return href !== null && /^(?:https?:\/\/|mailto:)[^\s<>"'`]+$/i.test(href) ? href : null;
}

/** 'block' — paragraph (rendered by mdRender, line breaks allowed); 'cell' — list item / table cell (one line). */
type InlineCtx = 'block' | 'cell';

/**
 * Editor.js inline HTML → Markdown by an allow-list parser.
 * Unknown or unclosed tags are kept as literal text; formatting attributes are
 * dropped. The result is checked against the expected HTML through the renderer.
 */
function inlineFromHtml(html: unknown, ctx: InlineCtx): { md: string; expected: string } {
  if (typeof html !== 'string') return fail('Inline HTML');
  type Frame = { tag: string; open: string; body: string; expected: string; href: string | null };
  const stack: Frame[] = [{ tag: '', open: '', body: '', expected: '', href: null }];
  const top = () => stack[stack.length - 1];
  const literal = (raw: string) => {
    const text = inlineEntities(raw);
    top().body += text;
    top().expected += mdEsc(text);
  };
  const tokens = /<!--[\s\S]*?-->|<\/?[a-z][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/gi;
  let from = 0;
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(html))) {
    literal(html.slice(from, token.index));
    from = tokens.lastIndex;
    const raw = token[0];
    const tag = /^<(\/?)([a-z][\w:-]*)([\s\S]*?)>$/i.exec(raw);
    if (!tag) { literal(raw); continue; }
    const name = tag[2].toLowerCase();
    const closing = tag[1] === '/';
    if (top().tag === 'code' && !(closing && name === 'code' && !tag[3].trim())) {
      fail('Nested HTML inside <code>');
    }
    if (closing) {
      if (top().tag !== name || tag[3].trim()) { literal(raw); continue; }
      const frame = stack.pop()!;
      const body = frame.body;
      if (name === 'b' || name === 'strong') top().body += '**' + body + '**';
      else if (name === 'i' || name === 'em') top().body += '*' + body + '*';
      else if (name === 'code') top().body += '`' + body + '`';
      else top().body += frame.href;
      const htmlTag = name === 'b' ? 'strong' : name === 'i' ? 'em' : name;
      top().expected += name === 'a'
        ? '<a href="' + mdEsc(frame.href!) + '" target="_blank" rel="noopener">' + frame.expected + '</a>'
        : '<' + htmlTag + '>' + frame.expected + '</' + htmlTag + '>';
      continue;
    }
    if (name === 'br' && /^\s*\/?\s*$/.test(tag[3])) { top().body += '\n'; top().expected += '\n'; continue; }
    const href = name === 'a' ? inlineHref(tag[3]) : null;
    if (!['b', 'strong', 'i', 'em', 'code', 'a'].includes(name) || (name === 'a' && href === null)) {
      literal(raw); continue;
    }
    stack.push({ tag: name, open: raw, body: '', expected: '', href });
  }
  literal(html.slice(from));
  while (stack.length > 1) {
    const frame = stack.pop()!;
    top().body += frame.open + frame.body;
    top().expected += mdEsc(frame.open) + frame.expected;
  }
  const body = top().body;
  if (ctx === 'cell' && body.includes('\n')) fail('Line break in a list item or table cell');
  if ((ctx === 'cell' ? mdInline(body) : mdRender(body)) !== top().expected) {
    fail('Inline HTML');
  }
  return { md: body, expected: top().expected };
}

/** Converts one piece of Editor.js inline HTML (paragraph text) to Markdown. */
export function inlineHtmlToMarkdown(html: string): string {
  return inlineFromHtml(html, 'block').md;
}

/**
 * Markdown line → Editor.js inline HTML: the candidate is built from the
 * renderer's own inline pass and verified by parsing it back.
 */
function inlineToHtml(line: string, ctx: InlineCtx): string {
  const html = mdInlineEsc(mdEsc(line))
    .replace(/<(\/?)strong>/g, '<$1b>').replace(/<(\/?)em>/g, '<$1i>')
    .replace(/<a href="([^"]*)" target="_blank" rel="noopener">/g, '<a href="$1">');
  let back: string;
  try { back = inlineFromHtml(html, ctx).md; } catch { return fail('Line'); }
  if (back !== line) fail('Line');
  return html;
}

// ───────────── block level ─────────────

const FENCE = /^\s*```/;
const LANG = /^[A-Za-z0-9_+#.-]{0,32}$/;
const MAX_START = 999999999;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const noKeys = (v: unknown): boolean => v === undefined || (isObj(v) && Object.keys(v).length === 0);

interface Piece { md: string; html: string; plain: boolean }

function paragraphPiece(data: unknown): Piece {
  if (!isObj(data)) return fail('Block');
  const { md, expected } = inlineFromHtml(data.text, 'block');
  return { md, html: expected, plain: true };
}

function listPiece(data: unknown): Piece {
  if (!isObj(data) || (data.style !== 'ordered' && data.style !== 'unordered')) return fail('List');
  const ordered = data.style === 'ordered';
  let start = 1;
  const meta = data.meta;
  if (!ordered) { if (!noKeys(meta)) fail('List'); }
  else if (meta !== undefined) {
    if (!isObj(meta) || Object.keys(meta).some((k) => k !== 'start' && k !== 'counterType')) fail('List');
    if (meta.counterType !== undefined && meta.counterType !== 'numeric') fail('List counter type');
    if (meta.start !== undefined) {
      if (!Number.isInteger(meta.start) || meta.start < 0 || meta.start > MAX_START) fail('List start');
      start = meta.start;
    }
  }
  if (!Array.isArray(data.items) || data.items.length === 0) fail('Empty list');
  const lines: string[] = [];
  let li = '';
  (data.items as unknown[]).forEach((item, k) => {
    if (!isObj(item) || !noKeys(item.meta)) return fail('List item');
    const { md, expected } = inlineFromHtml(item.content, 'cell');
    if (md.trim() === '' || md !== md.trim()) fail('Empty list item');
    lines.push((ordered ? (start + k) + '. ' : '- ') + md);
    li += '<li>' + expected + '</li>';
    // The dialect renders indented items flat, so nesting cannot be represented.
    if (item.items !== undefined && (!Array.isArray(item.items) || item.items.length > 0)) fail('Nested list');
  });
  const tag = ordered ? 'ol' : 'ul';
  return { md: lines.join('\n'), html: '<' + tag + (ordered && start !== 1 ? ' start="' + start + '"' : '') + '>' + li + '</' + tag + '>', plain: false };
}

function codePiece(data: unknown): Piece {
  if (!isObj(data) || typeof data.code !== 'string') return fail('Code');
  const lang = data.language;
  if (lang !== undefined && (typeof lang !== 'string' || !LANG.test(lang))) fail('Code language');
  const body = data.code === '' ? [] : data.code.split('\n');
  if (data.code.includes('\r') || body.some((l: string) => FENCE.test(l))) fail('Code');
  return { md: ['```' + (lang ?? ''), ...body, '```'].join('\n'), html: '<pre><code>' + mdEsc(data.code) + '</code></pre>', plain: false };
}

function tablePiece(data: unknown): Piece {
  if (!isObj(data) || data.withHeadings !== true || !Array.isArray(data.content) || data.content.length === 0) return fail('Table');
  const width = Array.isArray(data.content[0]) ? data.content[0].length : 0;
  if (width < 1) fail('Table');
  const cells = (data.content as unknown[]).map((row) => {
    if (!Array.isArray(row) || row.length !== width) return fail('Table');
    return (row as unknown[]).map((c) => inlineFromHtml(c, 'cell'));
  });
  const [head, ...rows] = cells;
  const md = mdTableBlock(head.map((c) => c.md), rows.map((r) => r.map((c) => c.md)));
  const tr = (tag: string, row: typeof head) => '<tr>' + row.map((c) => '<' + tag + '>' + c.expected + '</' + tag + '>').join('') + '</tr>';
  const html = '<div class="md-table-wrap"><table class="md-table"><thead>' + tr('th', head) + '</thead><tbody>'
    + rows.map((r) => tr('td', r)).join('') + '</tbody></table></div>';
  return { md, html, plain: false };
}

/** Editor.js → Markdown. Any divergence from the renderer oracle throws NotConvertibleError. */
export function blocksToMarkdown(doc: OutputData): string {
  if (!isObj(doc) || !Array.isArray(doc.blocks)) return fail('Document');
  const parts: string[] = [];
  let expected = '';
  let prevPlain = false;
  for (const block of doc.blocks as unknown[]) {
    if (!isObj(block)) return fail('Block');
    const make = block.type === 'paragraph' ? paragraphPiece : block.type === 'list' ? listPiece
      : block.type === 'code' ? codePiece : block.type === 'table' ? tablePiece : null;
    if (!make) return fail('Block type ' + JSON.stringify(block.type));
    const piece = make(block.data);
    parts.push(piece.md);
    expected += (piece.plain && prevPlain ? '\n' : '') + piece.html;
    prevPlain = piece.plain;
  }
  const md = parts.join('\n');
  if (normalizeMarkdown(md) !== md || mdRender(md) !== expected) return fail('Document');
  return md;
}

/** Markdown → Editor.js. Whatever cannot be converted without loss throws NotConvertibleError. */
export function markdownToBlocks(md: string): OutputData {
  if (typeof md !== 'string') return fail('Markdown');
  const lines = md === '' ? [] : md.split('\n');
  const blocks: Block[] = [];
  const ulRe = /^\s*[-*]\s+(.*)$/;
  const olRe = /^\s*(\d{1,9})[.)]\s+(.*)$/;
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (FENCE.test(line)) {
      const open = /^```([A-Za-z0-9_+#.-]{0,32})$/.exec(line);
      let j = i + 1;
      while (j < lines.length && !FENCE.test(lines[j])) j += 1;
      if (!open || j >= lines.length || lines[j] !== '```') return fail('Code fence');
      const code = lines.slice(i + 1, j).join('\n');
      blocks.push({ type: 'code', data: open[1] ? { code, language: open[1] } : { code } });
      i = j + 1;
      continue;
    }
    const table = mdReadTable(lines, i);
    if (table) {
      const cell = (c: string) => inlineToHtml(c, 'cell');
      blocks.push({ type: 'table', data: { withHeadings: true, content: [table.head.map(cell), ...table.rows.map((r) => r.map(cell))] } });
      i = table.next;
      continue;
    }
    const ul = ulRe.exec(line);
    const ol = ul ? null : olRe.exec(line);
    if (ul || ol) {
      const ordered = !!ol;
      const items: ListItem[] = [];
      let j = i;
      for (; j < lines.length; j++) {
        const mu = ulRe.exec(lines[j]);
        const mo = mu ? null : olRe.exec(lines[j]);
        if (ordered ? !mo : !mu) break;
        // The renderer draws indented items flat; a nested editor list would show a different structure.
        if (/^ +/.test(lines[j])) fail('Nested list');
        const text = ordered ? mo![2] : mu![1];
        if (text.trim() === '') fail('Empty list item');
        items.push({ content: inlineToHtml(text, 'cell'), meta: {}, items: [] });
      }
      const start = ordered ? parseInt(ol![1], 10) : 1;
      blocks.push({ type: 'list', data: { style: ordered ? 'ordered' : 'unordered', meta: ordered && start !== 1 ? { start } : {}, items } });
      i = j;
      continue;
    }
    blocks.push({ type: 'paragraph', data: { text: inlineToHtml(line, 'block') } });
    i += 1;
  }
  const doc: OutputData = { blocks };
  // Final check: the same Markdown must come back (blocksToMarkdown verifies against the oracle itself).
  if (blocksToMarkdown(doc) !== normalizeMarkdown(md)) return fail('Markdown');
  return doc;
}

/** True when markdownToBlocks(md) succeeds. */
export function isMarkdownConvertible(md: string): boolean {
  try { markdownToBlocks(md); return true; } catch { return false; }
}

/** True when blocksToMarkdown(doc) succeeds. */
export function isBlocksConvertible(doc: OutputData): boolean {
  try { blocksToMarkdown(doc); return true; } catch { return false; }
}

export { exportMarkdown, inlineHtmlToMarkdownLossy } from './export';
export type { ExportOptions, ExportResult } from './export';
