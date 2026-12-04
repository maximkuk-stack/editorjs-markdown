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
  unsupported: string[];
  depth: number;
}

const MAX_DEPTH = 16;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

// ───────────── text and URLs ─────────────

function decodeEntities(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (raw, key: string) => {
    if (key[0] !== '#') return named[key.toLowerCase()] ?? raw;
    const hex = key[1].toLowerCase() === 'x';
    const n = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : raw;
  }).replace(/ /g, ' ');
}

/** Escapes characters that would start Markdown syntax inside a line. */
function escapeText(text: string): string {
  return text
    .replace(/[\\`*[\]]/g, '\\$&')
    .replace(/_/g, (u, i: number, all: string) => (/[\p{L}\p{N}]/u.test(all[i - 1] ?? '') && /[\p{L}\p{N}]/u.test(all[i + 1] ?? '') ? u : '\\_'))
    .replace(/<(?=[A-Za-z/!?])/g, '\\<');
}

/** Escapes what only matters at the start of a line (block syntax). */
function escapeLineStart(line: string): string {
  return line
    .replace(/^(\s*)([#>+-])(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)(#{1,6})(?=\s)/, '$1\\$2')
    .replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/, '$1$2\\$3')
    .replace(/^(\s*)(={3,}|-{3,}|_{3,}|\*{3,})\s*$/, '$1\\$2');
}

const UNSAFE_URL = /^\s*(?:javascript|vbscript|data|file):/i;

function safeUrl(raw: unknown, ctx: Ctx): string | null {
  const url = decodeEntities(str(raw)).trim();
  if (!url || UNSAFE_URL.test(url)) return null;
  const base = ctx.opts.baseUrl;
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//') || url.startsWith('#');
  const full = !absolute && base ? base.replace(/\/+$/, '') + (url.startsWith('/') ? '' : '/') + url : url;
  return full.replace(/[\s()<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
}

function linkLabel(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function link(text: string, url: string): string {
  return '[' + (linkLabel(text) || escapeText(url)) + '](' + url + ')';
}

function plain(html: unknown): string {
  return decodeEntities(str(html).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

// ───────────── inline HTML → Markdown ─────────────

type Mode = 'block' | 'line';

const WRAP: Record<string, string> = { b: '**', strong: '**', i: '*', em: '*', s: '~~', del: '~~', strike: '~~' };

/** Puts the markers around the text, leaving outer spaces outside (`** a **` is not bold). */
function wrap(body: string, marker: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(body)!;
  return m[2] ? m[1] + marker + m[2] + marker + m[3] : body;
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return text ? fence + pad + text + pad + fence : '';
}

/**
 * Editor.js inline HTML → Markdown. Known tags become Markdown, others keep their
 * text. In 'line' mode (header, table cell) line breaks become spaces; in 'block'
 * mode they become hard breaks (`\` + newline).
 */
export function inlineHtmlToMarkdownLossy(html: unknown, mode: Mode = 'block', ctx?: Ctx): string {
  const c: Ctx = ctx ?? { opts: {}, unsupported: [], depth: 0 };
  const source = str(html).replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '');
  type Frame = { tag: string; body: string; href: string | null; code: string };
  const stack: Frame[] = [{ tag: '', body: '', href: null, code: '' }];
  const top = () => stack[stack.length - 1];
  const inCode = () => stack.some((f) => f.tag === 'code');
  const text = (raw: string) => {
    if (!raw) return;
    const t = decodeEntities(raw).replace(/\r?\n/g, ' ');
    if (inCode()) { stack.find((f) => f.tag === 'code')!.code += t; return; }
    top().body += escapeText(t);
  };
  const close = () => {
    const f = stack.pop()!;
    let out: string;
    if (f.tag === 'code') out = codeSpan(f.code);
    else if (f.tag === 'a') out = f.href ? link(f.body, f.href) : f.body;
    else if (WRAP[f.tag]) out = wrap(f.body, WRAP[f.tag]);
    else out = f.body;
    if (inCode()) stack.find((x) => x.tag === 'code')!.code += f.tag === 'code' ? f.code : f.body;
    else top().body += out;
  };
  const tokens = /<!--[\s\S]*?-->|<\/?[a-z][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/gi;
  let from = 0;
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(source))) {
    text(source.slice(from, token.index));
    from = tokens.lastIndex;
    const tag = /^<(\/?)([a-z][\w:-]*)([\s\S]*?)\/?>$/i.exec(token[0]);
    if (!tag) continue; // comment
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      const at = stack.map((f) => f.tag).lastIndexOf(name);
      if (at > 0) while (stack.length > at) close();
      continue;
    }
    if (name === 'br') {
      if (inCode()) stack.find((f) => f.tag === 'code')!.code += ' ';
      else top().body += mode === 'block' ? '\\\n' : ' ';
      continue;
    }
    if (name === 'img') {
      const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[3]);
      const url = src ? safeUrl(src[1] ?? src[2] ?? src[3], c) : null;
      if (url && !inCode()) top().body += '![](' + url + ')';
      continue;
    }
    if (/^(?:area|base|col|embed|hr|input|link|meta|source|track|wbr)$/.test(name)) continue;
    let href: string | null = null;
    if (name === 'a') {
      const h = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[3]);
      href = h ? safeUrl(h[1] ?? h[2] ?? h[3], c) : null;
    }
    stack.push({ tag: name, body: '', href, code: '' });
  }
  text(source.slice(from));
  while (stack.length > 1) close();
  let out = stack[0].body.replace(/[ \t]+/g, ' ');
  out = out.replace(/ ?\\\n ?/g, '\\\n').replace(/^(?:\\\n)+|(?:\\\n)+$/g, '');
  out = out.trim();
  return out.split('\n').map(escapeLineStart).join('\n');
}

// ───────────── blocks ─────────────

function placeholder(type: string, data: unknown, ctx: Ctx): string {
  const name = type || 'unknown';
  if (!ctx.unsupported.includes(name)) ctx.unsupported.push(name);
  return ctx.opts.placeholder ? ctx.opts.placeholder(name, data) : '<!-- editorjs: ' + name.replace(/-->/g, '') + ' -->';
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
    const marker = style === 'ordered' ? n + '.' : style === 'checklist' ? '- [' + (checked ? 'x' : ' ') + ']' : '-';
    const pad = ' '.repeat(style === 'ordered' ? String(n).length + 2 : 2);
    const text = inlineHtmlToMarkdownLossy(content, 'block', ctx);
    lines.push(indentLines(text || '', pad, marker + ' ').replace(/^$/, marker));
    if (isObj(item) && Array.isArray(item.items) && item.items.length && ctx.depth < MAX_DEPTH) {
      const child = listItems(item.items, style, { ...ctx, depth: ctx.depth + 1 }, 1).join('\n');
      lines.push(indentLines(child, pad));
    }
    n++;
  }
  return lines;
}

function table(data: Record<string, any>, ctx: Ctx): string {
  const rows = (Array.isArray(data.content) ? data.content : []).filter(Array.isArray) as unknown[][];
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  if (!width) return '';
  const cell = (v: unknown) => inlineHtmlToMarkdownLossy(v, 'line', ctx).replace(/\|/g, '\\|');
  const line = (r: unknown[]) => '| ' + Array.from({ length: width }, (_, i) => cell(r[i])).join(' | ') + ' |';
  const head = data.withHeadings ? rows.shift()! : [];
  return [line(head), '|' + ' --- |'.repeat(width), ...rows.map(line)].join('\n');
}

function code(source: unknown, lang: unknown): string {
  const body = str(source).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const language = str(lang).replace(/[^A-Za-z0-9_+#.-]/g, '').slice(0, 32);
  const longest = Math.max(2, ...(body.match(/`{3,}/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  return fence + language + '\n' + body + '\n' + fence;
}

function image(url: unknown, caption: unknown, ctx: Ctx): string {
  const u = safeUrl(url, ctx);
  if (!u) return '';
  const alt = plain(caption).replace(/[[\]\\]/g, '\\$&');
  return '![' + alt + '](' + u + ')';
}

function fileLink(url: unknown, title: unknown, ctx: Ctx): string {
  const u = safeUrl(url, ctx);
  if (!u) return '';
  return link(escapeText(plain(title)), u);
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
      const text = inline(d.text, 'line');
      return text ? '#'.repeat(level) + ' ' + text : '';
    }
    case 'list': {
      const style = d.style === 'ordered' || d.style === 'checklist' ? d.style : 'unordered';
      const start = Number.parseInt(str(isObj(d.meta) ? d.meta.start : d.start), 10);
      return listItems(d.items, style, ctx, start > 0 ? start : 1).join('\n');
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
      return callout(ALERT[str(d.type)] ?? 'NOTE', '', inline(d.message ?? d.text));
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

function blocks(list: unknown, ctx: Ctx): string {
  if (!Array.isArray(list)) return '';
  return list.map((b) => block(b, ctx)).filter((s) => s.trim() !== '').join('\n\n');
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
  const ctx: Ctx = { opts: options, unsupported: [], depth: 0 };
  const markdown = blocks(isObj(data) ? data.blocks : Array.isArray(data) ? data : [], ctx);
  return { markdown, unsupported: ctx.unsupported };
}
