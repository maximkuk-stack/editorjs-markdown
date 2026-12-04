/**
 * Lossy export: Editor.js data → CommonMark/GFM for reading, downloads and AI.
 *
 * Unlike `blocksToMarkdown`, it never throws on content: every block gets the
 * closest Markdown form, inline markup without a Markdown analogue keeps its
 * text, and blocks with no form at all become a placeholder (listed in
 * `unsupported`). It is one-way: do not feed the result back to
 * `markdownToBlocks` expecting the same document.
 */

export interface ExportOptions {
  /**
   * Text for a block that has no Markdown form. Return '' to drop the block.
   * Default: an HTML comment `<!-- editorjs: <type> -->` (invisible when rendered).
   */
  placeholder?: (type: string, data: unknown) => string;
  /**
   * Prefix for relative URLs of links, images and files (e.g. 'https://kb.example').
   * Absolute URLs, `mailto:` and `#anchors` are left as is.
   */
  baseUrl?: string;
}

export interface ExportResult {
  markdown: string;
  /** Block types replaced by the placeholder, unique, in order of appearance. */
  unsupported: string[];
}

interface Ctx {
  opts: ExportOptions;
  unsupported: Set<string>;
  depth: number;
}

const newCtx = (opts: ExportOptions): Ctx => ({ opts, unsupported: new Set(), depth: 0 });

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const MAX_DEPTH = 16;
/** Wider tables are cut: one wide row would otherwise pad every empty row to its width. */
const MAX_TABLE_COLUMNS = 64;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

// ───────────── text and URLs ─────────────

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** Decodes the entities Editor.js emits. Unknown ones stay as text (and are escaped on output). */
function decodeEntities(text: string, nbspToSpace = true): string {
  const decoded = text.replace(/&(#x[0-9a-f]{1,8}|#\d{1,9}|[a-z]{2,8});/gi, (raw, key: string) => {
    if (key[0] !== '#') return NAMED[key.toLowerCase()] ?? raw;
    const hex = key[1].toLowerCase() === 'x';
    const n = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : raw;
  });
  return nbspToSpace ? decoded.replace(/\u00a0/g, ' ') : decoded;
}

const WORD = /[\p{L}\p{N}]/u;

/**
 * Escapes characters that would start Markdown or HTML syntax inside a line.
 * Every `<` is escaped (a text chunk may end right before a tag that is dropped),
 * `&` before a possible entity, `!` at the end of a chunk (a link may follow).
 */
function escapeText(text: string): string {
  return text
    .replace(/[\\`*[\]~|]/g, '\\$&')
    .replace(/&(?=#|[A-Za-z])/g, '\\&')
    // an entity, not `\<`: a GFM autolink would swallow the backslash and leave a raw `<`
    .replace(/<(?![\s\d=])/g, '&lt;')
    .replace(/!(?=\\\[|$)/g, '\\!')
    .replace(/\\\]\(/g, '\\]\\(') // marked turns an escaped [x](url) inside a link label into a link
    .replace(/_/g, (u, i: number, all: string) => (WORD.test(all[i - 1] ?? '') && WORD.test(all[i + 1] ?? '') ? u : '\\_'));
}

/** Escapes what only matters at the start of a line (block syntax). */
function escapeLineStart(line: string): string {
  return line
    .replace(/^(\s*)>/, '$1\\>')
    .replace(/^(\s*)([#+-])(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)(#{1,6})(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/, '$1$2\\$3')
    .replace(/^(\s*)(=+|-{2,}|_{3,})(\s*)$/, '$1\\$2$3');
}

const SAFE_SCHEME = /^(?:https?|mailto|tel|ftp):/i;

/**
 * URL for a link or image destination, or null when it must be dropped.
 * Allow-list of schemes; anything that looks like an unknown scheme after the
 * browser's own clean-up (control chars, tabs, newlines removed) is dropped.
 * The result is safe to put in `(...)`: `&` and `\` cannot form an entity or an
 * escape that the Markdown renderer would decode into a different URL.
 */
function safeUrl(raw: unknown, ctx: Ctx): string | null {
  const url = decodeEntities(str(raw), false).trim();
  if (!url) return null;
  // ':' before the first '/' or '?' is a scheme for the browser unless the URL is an #anchor;
  // '&' there may be an entity some renderer decodes into ':' — treat it the same way
  const scheme = !url.startsWith('#') && (/^[^/?#]*:/.test(url) || /^[^/?]*&/.test(url));
  if (scheme && !SAFE_SCHEME.test(url)) return null;
  const base = ctx.opts.baseUrl;
  const relative = !scheme && !url.startsWith('//') && !url.startsWith('#');
  const full = relative && base ? base.replace(/\/+$/, '') + (url.startsWith('/') ? '' : '/') + url : url;
  // '\\' is '/' for browsers in http(s) URLs; whitespace and brackets are percent-encoded (UTF-8)
  return full
    .replace(/\\/g, '/')
    .replace(/[\s()<>`\u2028\u2029]/g, (ch) => (ch === '(' ? '%28' : ch === ')' ? '%29' : encodeURIComponent(ch)))
    .replace(/&/g, '&amp;');
}

/**
 * `\]` (a text bracket: odd number of `\` before it) followed by `(`: marked reads
 * an escaped `[x](url)` inside a link label as a nested link. Escape that `(`.
 * Run on assembled output, so tags between `]` and `(` cannot hide the pair.
 */
function guardBracketParen(md: string): string {
  return md.replace(/(?<!\\)(\\+)\]\(/g, (m, bs: string) => (bs.length % 2 ? bs + ']\\(' : m));
}

function link(text: string, url: string): string {
  const label = guardBracketParen(text.replace(/\s+/g, ' ').trim());
  return '[' + (label || escapeText(url.replace(/&amp;/g, '&'))) + '](' + url + ')';
}

function plain(html: unknown): string {
  return decodeEntities(stripHidden(str(html)).replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function longestRun(text: string, ch: string): number {
  let best = 0;
  let run = 0;
  for (const c of text) {
    run = c === ch ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

// ───────────── inline HTML → Markdown ─────────────

type Mode = 'block' | 'line';

const WRAP: Record<string, string> = { b: '**', strong: '**', i: '*', em: '*', s: '~~', del: '~~', strike: '~~' };
/** Deeper inline nesting is flattened: keeps the work linear on hostile input. */
const MAX_INLINE_DEPTH = 32;
const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n';

/**
 * Inline code. Some renderers fail to recognise a code span next to other markup
 * (autolinks, `~~`, `**`, adjacent spans, table pipes); its content is then read
 * as Markdown. So a span is written only for content that cannot form markup
 * (allow-list below); other code is written as escaped text — the content is
 * kept, only the code formatting is lost.
 */
// no `<`, brackets, parens, backticks, `\` or `|`: even read as Markdown it cannot become HTML, a link or a table
const CODE_SAFE = /^[\p{L}\p{N}\p{Zs} .,:;=+\-/@%#'"?{}$^&*_~!]*$/u;

function codeSpan(text: string): string {
  if (!CODE_SAFE.test(text)) return escapeText(text);
  const fence = '`'.repeat(longestRun(text, '`') + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return text ? fence + pad + text + pad + fence : '';
}

/** Removes comments and `<script>`/`<style>` with their content in one pass; an unclosed one runs to the end. */
function stripHidden(html: string): string {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let i = 0;
  // next '-->' / '--!>' positions, searched again only when passed: keeps the scan linear
  let dash = -2;
  let bang = -2;
  const next = (pos: number, at: number, what: string) => (pos === -1 || pos >= at ? pos : lower.indexOf(what, at));
  for (;;) {
    const lt = lower.indexOf('<', i);
    if (lt < 0) break;
    let end = -1;
    if (lower.startsWith('<!--', lt)) {
      const empty = /^<!--(?:>|->)/.exec(lower.slice(lt, lt + 6)); // <!--> and <!---> are complete comments
      if (empty) {
        end = lt + empty[0].length;
      } else {
        dash = next(dash, lt + 4, '-->');
        bang = next(bang, lt + 4, '--!>');
        const close = dash < 0 ? bang : bang < 0 ? dash : Math.min(dash, bang);
        end = close < 0 ? html.length : close + (close === bang ? 4 : 3);
      }
    } else {
      const m = /^<(script|style)(?=[\s/>]|$)/.exec(lower.slice(lt, lt + 8));
      if (m) {
        const close = lower.indexOf('</' + m[1], lt);
        const gt = close < 0 ? -1 : lower.indexOf('>', close);
        end = gt < 0 ? html.length : gt + 1;
      }
    }
    if (end < 0) { out.push(html.slice(i, lt + 1)); i = lt + 1; continue; }
    out.push(html.slice(i, lt));
    i = end;
  }
  out.push(html.slice(i));
  return out.join('');
}

/**
 * Editor.js inline HTML → Markdown. Known tags become Markdown, others keep their
 * text. In 'line' mode (header, table cell) line breaks become spaces; in 'block'
 * mode they become hard breaks (`\` + newline). Linear in the input size.
 */
export function inlineHtmlToMarkdownLossy(html: unknown, mode: Mode = 'block', ctx?: Ctx): string {
  const c: Ctx = ctx ?? newCtx({});
  const source = stripHidden(str(html));
  // `pending`: closing marker of the last emphasis, held back so <i>a</i><i>b</i> becomes *ab*, not *a**b*
  // `raw`: decoded text not yet escaped. Tags without Markdown (span, u, mark…) do not split it, so
  // escaping sees `]` + `(`, `&` + `lt;` etc. together even when such a tag stood between them.
  type Frame = { tag: string; parts: string[]; raw: string[]; href: string | null; pending: string };
  const frame = (tag: string, href: string | null): Frame => ({ tag, parts: [], raw: [], href, pending: '' });
  const stack: Frame[] = [frame('', null)];
  const open = new Map<string, number>();
  let code: string[] | null = null; // text of the open <code>, if any
  const top = () => stack[stack.length - 1];
  const flush = (f: Frame) => { if (f.pending) { f.parts.push(f.pending); f.pending = ''; } };
  const flushRaw = (f: Frame) => {
    if (!f.raw.length) return;
    const out = escapeText(f.raw.join(''));
    f.raw = [];
    glue(f, out);
    f.parts.push(out);
  };
  const body = (f: Frame) => { flushRaw(f); flush(f); return f.parts.join(''); };
  const rawText = (t: string) => { const f = top(); flush(f); f.raw.push(t); };
  const glue = (t: Frame, out: string) => {
    const last = t.parts[t.parts.length - 1];
    if (last && last.endsWith('`') && out.startsWith('`')) t.parts.push(' '); // `a``b` would be one span
  };
  const append = (out: string) => { const t = top(); flushRaw(t); flush(t); if (out) { glue(t, out); t.parts.push(out); } };
  const emphasis = (inner: string, marker: string) => {
    let s = 0;
    let e = inner.length;
    while (s < e && isSpace(inner[s])) s++;
    while (e > s && isSpace(inner[e - 1])) e--;
    if (s === e) { append(inner); return; }
    const t = top();
    flushRaw(t);
    if (s === 0 && t.pending === marker) {
      glue(t, inner);
      t.parts.push(inner.slice(0, e)); // continue the previous run of the same emphasis
    } else {
      flush(t);
      t.parts.push(inner.slice(0, s), marker, inner.slice(s, e));
    }
    t.pending = marker;
    if (e < inner.length) { flush(t); t.parts.push(inner.slice(e)); }
  };
  const text = (raw: string) => {
    if (!raw) return;
    const t = decodeEntities(raw).replace(/\r\n?|\n/g, ' ');
    if (code !== null) { code.push(t); return; }
    rawText(t);
  };
  const close = () => {
    const f = stack.pop()!;
    open.set(f.tag, (open.get(f.tag) ?? 1) - 1);
    if (f.tag === 'code') {
      const t = (code ?? []).join('');
      code = null;
      if (CODE_SAFE.test(t)) append(codeSpan(t));
      else rawText(t); // code that could form markup is plain text, escaped together with its neighbours
      return;
    }
    const inner = body(f);
    if (f.tag === 'a') append(f.href ? link(inner, f.href) : inner);
    // <s><s>x</s></s> would give ~~~~ (a code fence); the outer markers already cover it
    else if (has(WRAP, f.tag) && !stack.some((x) => has(WRAP, x.tag) && WRAP[x.tag] === WRAP[f.tag])) {
      emphasis(inner, WRAP[f.tag]);
    }
    else append(inner);
  };
  // attribute values stop at '<', so a stray quote cannot make the scan quadratic
  const tokens = /<\/?[a-z][^<>"']*(?:(?:"[^"<>]*"|'[^'<>]*')[^<>"']*)*>/gi;
  let from = 0;
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(source))) {
    text(source.slice(from, token.index));
    from = tokens.lastIndex;
    const tag = /^<(\/?)([a-z][\w:-]*)([\s\S]*?)\/?>$/i.exec(token[0])!;
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      if (!open.get(name)) continue;
      while (stack.length > 1 && top().tag !== name) close();
      if (stack.length > 1) close();
      continue;
    }
    if (name === 'br') {
      if (code !== null) code.push(' ');
      // a hard break inside a link or emphasis would leave a dangling `\` that breaks its syntax
      else append(mode === 'block' && stack.length === 1 ? '\\\n' : ' ');
      continue;
    }
    if (code !== null) continue; // no markup inside code: its text only
    if (name === 'img') {
      const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[3]);
      const url = src ? safeUrl(src[1] ?? src[2] ?? src[3], c) : null;
      if (url) append('![](' + url + ')');
      continue;
    }
    if (/^(?:area|base|col|embed|hr|input|link|meta|source|track|wbr)$/.test(name)) continue;
    if (stack.length > MAX_INLINE_DEPTH) continue;
    if (name === 'a' && open.get('a')) continue; // links cannot nest
    if (name !== 'a' && name !== 'code' && !has(WRAP, name)) continue; // no Markdown for it: keep its text only
    let href: string | null = null;
    if (name === 'a') {
      const h = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[3]);
      href = h ? safeUrl(h[1] ?? h[2] ?? h[3], c) : null;
    }
    if (name === 'code') code = [];
    open.set(name, (open.get(name) ?? 0) + 1);
    stack.push(frame(name, href));
  }
  text(source.slice(from));
  while (stack.length > 1) close();
  const lines = guardBracketParen(body(stack[0])).replace(/[ \t]+/g, ' ').split('\\\n').map((l) => l.trim());
  let s = 0;
  let e = lines.length;
  while (s < e && !lines[s]) s++;
  while (e > s && !lines[e - 1]) e--;
  return lines.slice(s, e).join('\\\n').split('\n').map(escapeLineStart).join('\n');
}

// ───────────── blocks ─────────────

function placeholder(type: string, data: unknown, ctx: Ctx): string {
  // The type comes from stored data: keep only name characters, so it cannot close the comment or inject markup.
  const name = type.replace(/[^\w.:-]/g, '').slice(0, 64) || 'unknown';
  ctx.unsupported.add(name);
  return ctx.opts.placeholder ? ctx.opts.placeholder(name, data) : '<!-- editorjs: ' + name + ' -->';
}

function indentLines(text: string, prefix: string, first = prefix): string {
  return text.split('\n').map((l, i) => (l ? (i ? prefix : first) + l : l)).join('\n');
}

function quoteLines(text: string): string {
  return text.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n');
}

function listItems(items: unknown, style: string, ctx: Ctx, start: number): string[] {
  if (!Array.isArray(items)) return [];
  const lines: string[] = [];
  let n = start;
  for (const item of items) {
    const content = isObj(item) ? item.content ?? item.text : item;
    const checked = isObj(item) && isObj(item.meta) && item.meta.checked === true;
    const marker = style === 'ordered' ? Math.min(n, 999999999) + '.' : style === 'checklist' ? '- [' + (checked ? 'x' : ' ') + ']' : '-';
    const pad = ' '.repeat(style === 'ordered' ? String(n).length + 2 : 2);
    const text = inlineHtmlToMarkdownLossy(content, 'block', ctx);
    lines.push(text ? indentLines(text, pad, marker + ' ') : style === 'checklist' ? marker + ' &nbsp;' : marker);
    if (isObj(item) && Array.isArray(item.items) && item.items.length) {
      const child = ctx.depth < MAX_DEPTH
        ? listItems(item.items, style, { ...ctx, depth: ctx.depth + 1 }, 1).join('\n')
        : placeholder('list', item.items, ctx);
      lines.push(indentLines(child, pad));
    }
    n++;
  }
  return lines;
}

function table(data: Record<string, any>, ctx: Ctx): string {
  const rows = (Array.isArray(data.content) ? data.content : []).filter(Array.isArray) as unknown[][];
  if (!rows.length) return '';
  let width = 0;
  for (const r of rows) if (r.length > width) width = r.length;
  width = Math.min(width, MAX_TABLE_COLUMNS);
  if (!width) return '';
  // text already has `\|`; a pipe inside a code span still needs it in a GFM table
  // every `|` must be preceded by an odd number of `\` (text already has `\|`; code spans do not)
  const cell = (v: unknown) => inlineHtmlToMarkdownLossy(v, 'line', ctx)
    .replace(/(?<!\\)(\\*)\|/g, (m, bs: string) => (bs.length % 2 ? m : bs + '\\|')); // lookbehind: linear on long `\` runs
  // body rows are not padded to the width (GFM fills missing cells): output stays proportional to input
  const line = (r: unknown[], n: number) => '| ' + Array.from({ length: n }, (_, i) => cell(r[i])).join(' | ') + ' |';
  const head = data.withHeadings ? rows.shift()! : [];
  const body = rows.map((r) => line(r, Math.max(1, Math.min(r.length, width))));
  return [line(head, width), '|' + ' --- |'.repeat(width), ...body].join('\n');
}

function code(source: unknown, lang: unknown): string {
  const body = str(source).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const language = str(lang).replace(/[^A-Za-z0-9_+#.-]/g, '').slice(0, 32);
  const longest = Math.max(2, longestRun(body, '`'));
  const fence = '`'.repeat(longest + 1);
  return fence + language + '\n' + body + '\n' + fence;
}

function image(url: unknown, caption: unknown, ctx: Ctx): string {
  const u = safeUrl(url, ctx);
  if (!u) return '';
  // alt ends up inside an attribute: some renderers (marked) do not escape quotes there
  const alt = escapeText(plain(caption)).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return '![' + alt + '](' + u + ')';
}

function fileLink(url: unknown, title: unknown, ctx: Ctx): string {
  const u = safeUrl(url, ctx);
  if (!u) return '';
  return link(escapeText(str(title)), u); // title is already plain text: no second decode
}

const ALERT: Record<string, string> = {
  info: 'NOTE', primary: 'NOTE', secondary: 'NOTE', light: 'NOTE', dark: 'NOTE',
  success: 'TIP', warning: 'WARNING', danger: 'CAUTION',
};

function callout(kind: string, title: string, body: string): string {
  const parts = ['[!' + kind + ']'];
  if (title) parts.push('**' + title + '**');
  if (body) parts.push(body);
  return quoteLines(parts.join('\n'));
}

function block(raw: unknown, ctx: Ctx): string {
  if (!isObj(raw)) return '';
  const type = str(raw.type);
  const d: Record<string, any> = isObj(raw.data) ? raw.data : {};
  const inline = (v: unknown, mode: Mode = 'block') => inlineHtmlToMarkdownLossy(v, mode, ctx);
  switch (type) {
    case 'paragraph':
      return inline(d.text);
    case 'header': {
      const level = Math.min(6, Math.max(1, Number.parseInt(str(d.level), 10) || 2));
      // a trailing ` #` would be read as the closing sequence and dropped
      const text = inline(d.text, 'line').replace(/(^|\s)(#+)$/, '$1\\$2');
      return text ? '#'.repeat(level) + ' ' + text : '';
    }
    case 'list': {
      const style = d.style === 'ordered' || d.style === 'checklist' ? d.style : 'unordered';
      const start = Number.parseInt(str(isObj(d.meta) ? d.meta.start : d.start), 10);
      return listItems(d.items, style, ctx, start > 0 ? Math.min(start, 999999999) : 1).join('\n');
    }
    case 'checklist':
      return listItems((Array.isArray(d.items) ? d.items : []).map((i: unknown) => (isObj(i)
        ? { content: i.text, meta: { checked: i.checked === true } } : i)), 'checklist', ctx, 1).join('\n');
    case 'quote': {
      const text = inline(d.text);
      const caption = escapeText(plain(d.caption));
      const body = caption ? text + '\n\n— ' + caption : text;
      return body ? quoteLines(body) : '';
    }
    case 'warning':
      return callout('WARNING', escapeText(plain(d.title)), inline(d.message));
    case 'alert':
      return callout(has(ALERT, str(d.type)) ? ALERT[str(d.type)] : 'NOTE', '', inline(d.message ?? d.text));
    case 'code':
      return code(d.code, d.language ?? d.languageCode);
    case 'mermaid':
      return code(d.code, 'mermaid');
    case 'table':
      return table(d, ctx);
    case 'delimiter':
      return '---';
    case 'image':
    case 'simpleImage':
    case 'drawio':
      return image(isObj(d.file) ? d.file.url : d.url, d.caption, ctx);
    case 'gallery':
    case 'simpleGallery':
    case 'imageGallery': {
      const files: unknown[] = Array.isArray(d.files) ? d.files : Array.isArray(d.urls) ? d.urls
        : Array.isArray(d.images) ? d.images : [];
      return files.map((f) => (isObj(f) ? image(isObj(f.file) ? f.file.url : f.url, f.caption, ctx) : image(f, '', ctx)))
        .filter(Boolean).join('\n\n');
    }
    case 'video':
      return fileLink(isObj(d.file) ? d.file.url : d.url, plain(d.caption) || 'video', ctx);
    case 'attaches': {
      const f: Record<string, any> = isObj(d.file) ? d.file : {};
      return fileLink(f.url, plain(d.title) || plain(f.name) || 'file', ctx);
    }
    case 'embed':
      return fileLink(d.source ?? d.embed, plain(d.caption) || str(d.service), ctx);
    case 'iframe':
      return fileLink(d.url, plain(d.caption), ctx);
    case 'linkTool':
      return fileLink(d.link, isObj(d.meta) ? plain(d.meta.title) : '', ctx);
    case 'snippet':
      return fileLink(d.articleUrl, plain(d.articleTitle), ctx);
    case 'columns': {
      if (ctx.depth >= MAX_DEPTH) return placeholder(type, d, ctx);
      const cols: unknown[] = Array.isArray(d.cols) ? d.cols : [];
      return cols.map((col) => blocks(isObj(col) ? col.blocks : [], { ...ctx, depth: ctx.depth + 1 }))
        .filter(Boolean).join('\n\n');
    }
    case 'spoiler': {
      if (ctx.depth >= MAX_DEPTH) return placeholder(type, d, ctx);
      const title = escapeText(plain(d.title));
      const inner = blocks(isObj(d.items) ? d.items.blocks : d.items, { ...ctx, depth: ctx.depth + 1 });
      return [title && '**' + title + '**', inner].filter(Boolean).join('\n\n');
    }
    default:
      return placeholder(type, d, ctx);
  }
}

const LIST_LINE = /^ *(?:-|\d{1,9}\.)(?: |$)/;
const LIST_LINE_ANY = /\n *(?:-|\d{1,9}\.)(?: |$)/;

function blocks(list: unknown, ctx: Ctx): string {
  if (!Array.isArray(list)) return '';
  let out = '';
  let last = false;
  for (const b of list) {
    const md = block(b, ctx);
    if (md.trim() === '') continue;
    // a list right after a list would merge into one: an empty comment ends the first
    const merge = LIST_LINE.test(md) && last;
    out += (out ? (merge ? '\n\n<!-- -->\n\n' : '\n\n') : '') + md;
    last = LIST_LINE.test(md) || LIST_LINE_ANY.test(md);
  }
  return out;
}

/**
 * Editor.js data → Markdown for reading. Never throws on content.
 * Accepts the document object or its JSON string.
 */
export function exportMarkdown(doc: unknown, options: ExportOptions = {}): ExportResult {
  let data = doc;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { data = null; }
  }
  const ctx = newCtx(options);
  const markdown = blocks(isObj(data) ? data.blocks : Array.isArray(data) ? data : [], ctx);
  return { markdown, unsupported: [...ctx.unsupported] };
}
