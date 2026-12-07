/**
 * Minimal Markdown dialect and its HTML renderer.
 *
 * This renderer is the *oracle* of the library: a conversion between Markdown
 * and Editor.js blocks is accepted only when both sides render to exactly the
 * same HTML here. Anything the dialect cannot express is rejected instead of
 * being silently changed.
 *
 * Supported: paragraphs (line by line), `inline code`, **bold**, *italic*,
 * bare http(s) autolinks, `-`/`*` bullet lists, `1.`/`1)` numbered lists
 * (the first number is kept as `start`), fenced code blocks and pipe tables.
 *
 * Security rule: raw HTML is never rendered. The source is escaped first and
 * markup is built only from the renderer's own tags.
 */

export function mdEsc(s: unknown): string {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);
}

/** Inline markup of an ALREADY ESCAPED single line. */
export function mdInlineEsc(esc: string): string {
  let v = esc;
  v = v.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold is parsed before italic and its body may contain single stars:
  // "**bold *and italic* inside**" must stay one bold run.
  v = v.replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>');
  v = v.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  v = v.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  return v;
}

/** Inline markup of one raw line (escapes first). */
export function mdInline(s: string): string {
  return mdInlineEsc(mdEsc(s));
}

/** Splits a table row. `\|` is a literal pipe, `\-` a literal dash. */
export function mdSplitRow(line: string): string[] | null {
  const t = line.trim();
  if (t.length < 2 || t.charAt(0) !== '|' || t.charAt(t.length - 1) !== '|') return null;
  const cells: string[] = [];
  let cur = '';
  const body = t.slice(1, -1);
  for (let k = 0; k < body.length; k++) {
    const ch = body.charAt(k);
    if (ch === '\\' && body.charAt(k + 1) === '|') { cur += '|'; k += 1; continue; }
    if (ch === '\\' && body.charAt(k + 1) === '-') { cur += '-'; k += 1; continue; }
    if (ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/** Separator row is detected on the RAW line, so an escaped `\---` cell is not a separator. */
export function mdIsSep(line: string): boolean {
  return /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(line);
}

/** Reads a table starting at line i; width is defined by the separator row. */
export function mdReadTable(lines: string[], i: number): { head: string[]; rows: string[][]; next: number } | null {
  const head = mdSplitRow(lines[i]);
  const sep = lines[i + 1] || '';
  const columns = head && mdIsSep(sep) ? mdSplitRow(sep) : null;
  if (!head || !columns) return null;
  const fit = (row: string[]): string[] => columns.map((_, k) => row[k] || '');
  const rows: string[][] = [];
  let next = i + 2;
  while (next < lines.length) {
    const row = mdSplitRow(lines[next]);
    if (!row || mdIsSep(lines[next]) || (next + 1 < lines.length && mdIsSep(lines[next + 1]))) break;
    rows.push(fit(row));
    next += 1;
  }
  return { head: fit(head), rows, next };
}

/** Writes a canonical pipe table. */
export function mdTableBlock(head: string[], rows: string[][]): string {
  const line = (cells: string[]): string => '| ' + cells.map((cell) =>
    cell.replace(/\r\n|[\r\n]/g, ' ').replace(/\\(?=-)/g, '\\\\').replace(/\|/g, '\\|').replace(/^(\s*:?)-/, (m, p: string) =>
      /^\s*:?-{3,}:?\s*$/.test(cell) ? p + '\\-' : m)).join(' | ') + ' |';
  return [line(head), '|' + head.map(() => '---|').join(''), ...rows.map(line)].join('\n');
}

/**
 * Renders a multi-line field to HTML.
 *
 * The output is meant for a container with `white-space: pre-wrap`: line breaks
 * between plain lines are kept as `\n`, block elements (`<pre>`, lists, tables)
 * are not surrounded by extra newlines. An unclosed code fence runs to the end
 * of the text. List numbers are not values: `1. 1. 3.` renders 1-2-3, only the
 * first number becomes `start`. Indentation does not create nested lists.
 */
export function mdRender(src: unknown): string {
  const lines = String(src == null ? '' : src).split('\n');
  let out = '';
  let prevPlain = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const buf: string[] = [];
      let j = i + 1;
      while (j < lines.length && !/^\s*```/.test(lines[j])) {
        buf.push(lines[j]);
        j += 1;
      }
      out += '<pre><code>' + mdEsc(buf.join('\n')) + '</code></pre>';
      prevPlain = false;
      i = j + 1;
      continue;
    }
    const table = mdReadTable(lines, i);
    if (table) {
      const { head, rows, next } = table;
      let html = '<table class="md-table"><thead><tr>';
      for (const cell of head) html += '<th>' + mdInline(cell) + '</th>';
      html += '</tr></thead><tbody>';
      for (const row of rows) {
        html += '<tr>';
        for (let k = 0; k < head.length; k++) html += '<td>' + mdInline(row[k] ?? '') + '</td>';
        html += '</tr>';
      }
      html += '</tbody></table>';
      out += '<div class="md-table-wrap">' + html + '</div>';
      prevPlain = false;
      i = next;
      continue;
    }
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = ul ? null : /^\s*(\d{1,9})[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      const ordered = !!ol;
      const items: string[] = [];
      const start = ordered ? parseInt(ol![1], 10) : 1;
      let j = i;
      while (j < lines.length) {
        const mu = /^\s*[-*]\s+(.*)$/.exec(lines[j]);
        const mo = mu ? null : /^\s*(\d{1,9})[.)]\s+(.*)$/.exec(lines[j]);
        if (ordered ? !mo : !mu) break;
        items.push('<li>' + mdInline(ordered ? mo![2] : mu![1]) + '</li>');
        j += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      const startAttr = ordered && start !== 1 ? ' start="' + start + '"' : '';
      out += '<' + tag + startAttr + '>' + items.join('') + '</' + tag + '>';
      prevPlain = false;
      i = j;
      continue;
    }
    out += (prevPlain ? '\n' : '') + mdInline(line);
    prevPlain = true;
    i += 1;
  }
  return out;
}
