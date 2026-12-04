import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marked } from 'marked';
import { exportMarkdown, inlineHtmlToMarkdownLossy } from '../src/index';

const md = (blocks: unknown[], opts = {}) => exportMarkdown({ blocks }, opts).markdown;
const p = (text: string) => ({ type: 'paragraph', data: { text } });
const html = (s: string) => marked.parse(s, { async: false, gfm: true }) as string;

// ───────────── inline ─────────────
const inline: Array<[string, string]> = [
  ['', ''],
  ['Привет <b>мир</b>', 'Привет **мир**'],
  ['<strong>a</strong> <em>b</em> <i>c</i> <s>d</s>', '**a** *b* *c* ~~d~~'],
  ['<b> отступ </b>x', ' **отступ** x'.trim()],
  ['<b></b>пусто', 'пусто'],
  ['<a href="https://x.ru/a_b">ссылка</a>', '[ссылка](https://x.ru/a_b)'],
  ['<a href="https://x.ru">с <b>жирным</b></a>', '[с **жирным**](https://x.ru)'],
  ['<a href="javascript:alert(1)">клик</a>', 'клик'],
  ['<a href="  JaVaScRiPt:alert(1)">клик</a>', 'клик'],
  ['<a href="data:text/html,x">клик</a>', 'клик'],
  ['<a>без href</a>', 'без href'],
  ['<a href="https://x.ru/a b(c)">t</a>', '[t](https://x.ru/a%20b%28c%29)'],
  ['<code>a*b</code>', '`a*b`'],
  ['<code>a`b</code>', 'a\\`b'],
  ['<code>&lt;div&gt;</code>', '&lt;div>'],
  ['<code><b>x</b></code>', '`x`'],
  ['<u>подчёркнутый</u> <mark>маркер</mark> <span style="color:red">цвет</span>', 'подчёркнутый маркер цвет'],
  ['<font color="red">старый</font>', 'старый'],
  ['a<br>b', 'a\\\nb'],
  ['a<br/><br>b', 'a\\\n\\\nb'],
  ['<br>a<br>', 'a'],
  ['2 * 3 = [6]', '2 \\* 3 = \\[6\\]'],
  ['snake_case и _курсив_', 'snake_case и \\_курсив\\_'],
  ['&lt;script&gt;alert(1)&lt;/script&gt;', '&lt;script>alert(1)&lt;/script>'],
  ['<script>alert(1)</script>текст', 'текст'],
  ['<style>p{}</style>текст', 'текст'],
  ['a&nbsp;b &amp; c &#169; &#x41;', 'a b & c © A'],
  ['&unknown; &#0;', '\\&unknown; \\&#0;'],
  ['# не заголовок', '\\# не заголовок'],
  ['## тоже', '\\## тоже'],
  ['- не список', '\\- не список'],
  ['1. не нумерация', '1\\. не нумерация'],
  ['> не цитата', '\\> не цитата'],
  ['---', '\\---'],
  ['<b>незакрытый', '**незакрытый**'],
  ['лишний</b> тег', 'лишний тег'],
  ['<!-- комментарий -->текст', 'текст'],
  ['<img src="https://x.ru/i.png">', '![](https://x.ru/i.png)'],
  ['<img src="javascript:x">', ''],
  ['строка\nс переводом', 'строка с переводом'],
];
for (const [src, want] of inline) {
  test('inline: ' + JSON.stringify(src), () => assert.equal(inlineHtmlToMarkdownLossy(src), want));
}

test('inline line mode: <br> becomes a space', () => {
  assert.equal(inlineHtmlToMarkdownLossy('a<br>b', 'line'), 'a b');
});

// ───────────── blocks ─────────────
test('header levels, clamped', () => {
  assert.equal(md([{ type: 'header', data: { text: 'Раздел', level: 2 } }]), '## Раздел');
  assert.equal(md([{ type: 'header', data: { text: 'X', level: 9 } }]), '###### X');
  assert.equal(md([{ type: 'header', data: { text: 'X', level: 0 } }]), '## X');
  assert.equal(md([{ type: 'header', data: { text: 'a<br>b', level: 1 } }]), '# a b');
  assert.equal(md([{ type: 'header', data: { text: '', level: 1 } }]), '');
});

test('blocks are separated by a blank line, empty ones are skipped', () => {
  assert.equal(md([p('a'), p(''), p('<br>'), p('b')]), 'a\n\nb');
});

test('list 2.x: unordered, ordered with start, nested', () => {
  const items = [
    { content: 'один', meta: {}, items: [{ content: 'вложенный', meta: {}, items: [] }] },
    { content: 'два', meta: {}, items: [] },
  ];
  assert.equal(md([{ type: 'list', data: { style: 'unordered', meta: {}, items } }]), '- один\n  - вложенный\n- два');
  assert.equal(md([{ type: 'list', data: { style: 'ordered', meta: { start: 9 }, items } }]),
    '9. один\n   1. вложенный\n10. два');
});

test('list 1.x string items and checklist style', () => {
  assert.equal(md([{ type: 'list', data: { style: 'ordered', items: ['a', 'b'] } }]), '1. a\n2. b');
  assert.equal(md([{ type: 'list', data: { style: 'checklist', meta: {}, items: [
    { content: 'готово', meta: { checked: true }, items: [] },
    { content: 'нет', meta: { checked: false }, items: [] },
  ] } }]), '- [x] готово\n- [ ] нет');
  assert.equal(md([{ type: 'checklist', data: { items: [{ text: 'a', checked: true }, { text: 'b' }] } }]),
    '- [x] a\n- [ ] b');
});

test('list item with a line break keeps the continuation indented', () => {
  assert.equal(md([{ type: 'list', data: { style: 'unordered', items: [{ content: 'a<br>b', meta: {}, items: [] }] } }]),
    '- a\\\n  b');
  const out = html(md([{ type: 'list', data: { style: 'unordered', items: [{ content: 'a<br>b', meta: {}, items: [] }] } }]));
  assert.match(out, /<li>a<br>\s*b<\/li>/);
});

test('quote with caption, warning and alert as GFM callouts', () => {
  assert.equal(md([{ type: 'quote', data: { text: 'Цитата', caption: 'Автор', alignment: 'left' } }]),
    '> Цитата\n>\n> — Автор');
  assert.equal(md([{ type: 'warning', data: { title: 'Важно', message: 'Не <b>удалять</b>' } }]),
    '> [!WARNING]\n> **Важно**\n> Не **удалять**');
  assert.equal(md([{ type: 'alert', data: { type: 'danger', message: 'Стоп' } }]), '> [!CAUTION]\n> Стоп');
  assert.equal(md([{ type: 'alert', data: { type: 'что-то', message: 'x' } }]), '> [!NOTE]\n> x');
});

test('code: language from language or languageCode, fence longer than content', () => {
  assert.equal(md([{ type: 'code', data: { code: 'echo 1\n', languageCode: 'bash' } }]), '```bash\necho 1\n```');
  assert.equal(md([{ type: 'code', data: { code: 'a', language: 'js"><x' } }]), '```jsx\na\n```');
  assert.equal(md([{ type: 'code', data: { code: '```\ninner\n```' } }]), '````\n```\ninner\n```\n````');
  assert.equal(md([{ type: 'mermaid', data: { code: 'graph TD; A-->B', caption: '' } }]), '```mermaid\ngraph TD; A-->B\n```');
});

test('table with and without headings, pipes escaped, ragged rows left to GFM', () => {
  assert.equal(md([{ type: 'table', data: { withHeadings: true, content: [['Имя', 'a|b'], ['Иван']] } }]),
    '| Имя | a\\|b |\n| --- | --- |\n| Иван |');
  assert.equal(md([{ type: 'table', data: { withHeadings: false, content: [['1', '2']] } }]),
    '|  |  |\n| --- | --- |\n| 1 | 2 |');
  assert.equal(md([{ type: 'table', data: { content: [] } }]), '');
  const out = html(md([{ type: 'table', data: { withHeadings: true, content: [['H'], ['a<br>b']] } }]));
  assert.match(out, /<td>a b<\/td>/);
});

test('media: image, drawio, gallery, video, attaches, embed, iframe, snippet, linkTool', () => {
  assert.equal(md([{ type: 'image', data: { file: { url: 'https://x.ru/a.png' }, caption: 'Схема [1]' } }]),
    '![Схема \\[1\\]](https://x.ru/a.png)');
  assert.equal(md([{ type: 'image', data: { file: { url: 'javascript:x' } } }]), '');
  assert.equal(md([{ type: 'drawio', data: { file: { url: '/f/d.svg' } } }], { baseUrl: 'https://kb.ru/' }),
    '![](https://kb.ru/f/d.svg)');
  assert.equal(md([{ type: 'gallery', data: { files: [{ url: 'https://x/1.png' }, { file: { url: 'https://x/2.png' } }] } }]),
    '![](https://x/1.png)\n\n![](https://x/2.png)');
  assert.equal(md([{ type: 'gallery', data: { urls: ['https://x/1.png'] } }]), '![](https://x/1.png)');
  assert.equal(md([{ type: 'video', data: { file: { url: 'https://x/v.mp4' }, caption: 'Обзор' } }]), '[Обзор](https://x/v.mp4)');
  assert.equal(md([{ type: 'video', data: { file: { url: 'https://x/v.mp4' } } }]), '[video](https://x/v.mp4)');
  assert.equal(md([{ type: 'attaches', data: { file: { url: 'https://x/f.pdf', name: 'f.pdf' }, title: '' } }]),
    '[f.pdf](https://x/f.pdf)');
  assert.equal(md([{ type: 'embed', data: { service: 'youtube', source: 'https://youtu.be/1', embed: 'https://y/1' } }]),
    '[youtube](https://youtu.be/1)');
  assert.equal(md([{ type: 'iframe', data: { url: 'https://x/frame', caption: 'Карта' } }]), '[Карта](https://x/frame)');
  assert.equal(md([{ type: 'snippet', data: { articleUrl: '/kb/1', articleTitle: 'Статья_1' } }]), '[Статья_1](/kb/1)');
  assert.equal(md([{ type: 'linkTool', data: { link: 'https://x', meta: { title: 'X' } } }]), '[X](https://x)');
});

test('baseUrl leaves absolute, mailto and anchors alone', () => {
  const o = { baseUrl: 'https://kb.ru' };
  assert.equal(md([p('<a href="https://a.ru">a</a> <a href="mailto:x@y.ru">m</a> <a href="#h">h</a> <a href="p">r</a>')], o),
    '[a](https://a.ru) [m](mailto:x@y.ru) [h](#h) [r](https://kb.ru/p)');
});

test('columns and spoiler are flattened recursively', () => {
  const doc = [
    { type: 'columns', data: { cols: [{ blocks: [p('лево')] }, { blocks: [p('право')] }] } },
    { type: 'spoiler', data: { title: 'Подробнее', items: { blocks: [p('скрыто')] } } },
  ];
  assert.equal(md(doc), 'лево\n\nправо\n\n**Подробнее**\n\nскрыто');
});

test('deep nesting stops at a placeholder instead of recursing forever', () => {
  let b: any = p('дно');
  for (let i = 0; i < 40; i++) b = { type: 'columns', data: { cols: [{ blocks: [b] }] } };
  const r = exportMarkdown({ blocks: [b] });
  assert.deepEqual(r.unsupported, ['columns']);
  assert.ok(!r.markdown.includes('дно'));
});

test('unsupported blocks: default HTML comment, custom placeholder, unique list', () => {
  const r = exportMarkdown({ blocks: [{ type: 'chart', data: {} }, p('x'), { type: 'chart', data: {} }, { data: {} }] });
  assert.equal(r.markdown, '<!-- editorjs: chart -->\n\nx\n\n<!-- editorjs: chart -->\n\n<!-- editorjs: unknown -->');
  assert.deepEqual(r.unsupported, ['chart', 'unknown']);
  const r2 = exportMarkdown({ blocks: [{ type: 'chart', data: {} }] }, { placeholder: (t) => '> [Блок «' + t + '»]' });
  assert.equal(r2.markdown, '> [Блок «chart»]');
  const r3 = exportMarkdown({ blocks: [{ type: 'chart', data: {} }, p('x')] }, { placeholder: () => '' });
  assert.equal(r3.markdown, 'x');
  assert.equal(exportMarkdown({ blocks: [{ type: 'x-->y', data: {} }] }).markdown, '<!-- editorjs: x--y -->');
});

test('input: JSON string, bad JSON, null, bare array, garbage blocks', () => {
  assert.equal(exportMarkdown(JSON.stringify({ blocks: [p('a')] })).markdown, 'a');
  assert.equal(exportMarkdown('{не json').markdown, '');
  assert.equal(exportMarkdown(null).markdown, '');
  assert.equal(exportMarkdown([p('a')]).markdown, 'a');
  assert.equal(exportMarkdown({ blocks: [null, 1, 'x', p('b'), { type: 'paragraph' }] }).markdown, 'b');
});

test('rendered output: escaped text stays text, no raw HTML or javascript links', () => {
  const doc = [
    p('1. не список <b>а</b> # и &lt;img src=x onerror=alert(1)&gt;'),
    p('<a href="javascript:alert(1)">клик</a>'),
    { type: 'header', data: { text: '<img src=x onerror=alert(1)>Заголовок', level: 2 } },
  ];
  const out = html(md(doc));
  assert.ok(!/<img[^>]*onerror|<ol|javascript:/i.test(out), out);
  assert.match(out, /<p>1\. не список <strong>а<\/strong>/);
});

// ───────────── never throws ─────────────
test('fuzz: 20 000 random documents never throw and never emit javascript: links', () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const pieces = ['<b>', '</b>', '<i>', '</i>', '<a href="https://x.ru">', '<a href="javascript:x">', '</a>', '<code>',
    '</code>', '<br>', '&lt;', '&amp;', '*', '_', '`', '[', ']', '|', '#', '- ', '1. ', '\n', ' ', 'текст', '<u>', '</u>',
    '<script>', '</script>', '<!--', '-->', '"', "'", '<', '>', '\\'];
  const text = () => Array.from({ length: rnd(12) }, () => pieces[rnd(pieces.length)]).join('');
  const types = ['paragraph', 'header', 'list', 'quote', 'warning', 'alert', 'code', 'table', 'image', 'columns',
    'spoiler', 'checklist', 'gallery', 'embed', 'chart', 'raw', ''];
  const anyVal = (): unknown => [text(), null, 42, [], {}, [text()], { url: text() }][rnd(7)];
  for (let i = 0; i < 20000; i++) {
    const blocks = Array.from({ length: rnd(5) }, () => {
      const type = types[rnd(types.length)];
      return { type, data: {
        text: text(), level: anyVal(), style: ['ordered', 'unordered', 'checklist', 5][rnd(4)],
        items: rnd(2) ? [{ content: text(), meta: {}, items: [{ content: text(), meta: {}, items: [] }] }, text()] : anyVal(),
        content: rnd(2) ? [[text(), text()], [text()]] : anyVal(), withHeadings: rnd(2) === 1,
        code: text(), message: text(), title: text(), caption: text(), file: { url: text() }, files: anyVal(),
        cols: rnd(2) ? [{ blocks: [{ type: 'paragraph', data: { text: text() } }] }] : anyVal(),
      } };
    });
    const r = exportMarkdown({ blocks });
    assert.equal(typeof r.markdown, 'string');
    assert.ok(!/\]\(\s*javascript:/i.test(r.markdown), r.markdown);
  }
});

test('deeply nested list stops at the depth limit', () => {
  let item: any = { content: 'дно', meta: {}, items: [] };
  for (let i = 0; i < 40; i++) item = { content: 'у' + i, meta: {}, items: [item] };
  const out = md([{ type: 'list', data: { style: 'unordered', items: [item] } }]);
  assert.equal(out.split('\n').length, 18);
  assert.ok(!out.includes('дно'));
  assert.match(out, /<!-- editorjs: list -->$/);
});


// ───────────── regressions from the independent review (04.12) ─────────────
const parse5Like = (h: string) => /<(?:img|svg|iframe|script)\b|<[^>]*\son[a-z]+\s*=|(?:href|src)\s*=\s*"\s*(?:javascript|vbscript|data):/i.test(h);

test('encoded dangerous schemes are dropped from links and images', () => {
  const hrefs = ['&#106avascript:alert(1)', 'javascript&colon;alert(1)', 'javascript&#58alert(1)', '&Tab;javascript:alert(1)',
    'java&NewLine;script:alert(1)', '&amp;#106;avascript:alert(1)', 'javascript\\:alert(1)', 'jav\tascript:alert(1)',
    ' \u0001javascript:alert(1)', 'JaVaScRiPt:alert(1)', '&#x6A;avascript:alert(1)', 'vbscript:x', 'data:text/html,x',
    'file:///etc/passwd', 'foo:bar'];
  for (const h of hrefs) {
    const a = md([p('<a href="' + h + '">x</a>'), p('<img src="' + h + '">'), { type: 'attaches', data: { file: { url: h }, title: 't' } }]);
    const out = html(a);
    assert.ok(!/href="[^"]*:/i.test(out.replace(/href="https?:/g, '')), h + ' → ' + out);
    assert.ok(!parse5Like(out), h + ' → ' + out);
  }
});

test('URL with & and \\ renders back to the same URL', () => {
  const out = md([p('<a href="https://x.ru/a?b=1&amp;c=&#106;&amp;d=\\e">t</a>')]);
  assert.equal(out, '[t](https://x.ru/a?b=1&amp;c=j&amp;d=/e)');
  assert.match(html(out), /href="https:\/\/x\.ru\/a\?b=1&amp;c=j&amp;d=\/e"/);
});

test('&lt; split by a dropped tag or comment never becomes raw HTML', () => {
  for (const t of ['<b></b>', '<!--x-->', '<span>', '<u></u>', '<i></i>', '<a>', '<script></script>']) {
    for (const tail of ['img src=x onerror=alert(1)&gt;', 'svg onload=alert(1)&gt;', 'iframe src=javascript:x&gt;']) {
      const out = html(md([p('&lt;' + t + tail)]));
      assert.ok(!parse5Like(out), t + tail + ' → ' + out);
    }
  }
});

test('hostile block type cannot close the placeholder comment', () => {
  for (const type of ['x --!><img src=x onerror=alert(1)>', '---->><img src=x onerror=alert(1)>', 'a\n-->b']) {
    const r = exportMarkdown({ blocks: [{ type, data: {} }] });
    assert.ok(!parse5Like(html(r.markdown)), r.markdown);
    assert.match(r.markdown, /^<!-- editorjs: [\w.:-]* -->$/);
  }
});

test('big inputs do not throw (no spread into Math.max)', () => {
  const rows = Array.from({ length: 200000 }, () => ['a']);
  assert.equal(md([{ type: 'table', data: { withHeadings: true, content: rows } }]).split('\n').length, 200001);
  assert.ok(md([{ type: 'code', data: { code: '```\n'.repeat(200000) } }]).startsWith('````\n'));
  assert.ok(inlineHtmlToMarkdownLossy('<code>' + '`a'.repeat(200000) + '</code>').startsWith('\\`a'));
});

test('hostile inline input stays linear', () => {
  const cases = ['<b>x'.repeat(80000), '<b>a' + ' '.repeat(1000000) + 'a</b>', 'x' + '<br>'.repeat(250000),
    '<b>'.repeat(50000) + '</i>'.repeat(50000), ('<i>a</i>').repeat(100000)];
  for (const c of cases) {
    const t = Date.now();
    inlineHtmlToMarkdownLossy(c);
    assert.ok(Date.now() - t < 3000, c.slice(0, 20) + ' took ' + (Date.now() - t) + ' ms');
  }
});

test('setext underline, !, ~, trailing # and empty checklist stay literal', () => {
  assert.match(html(md([p('a<br>==')])), /^<p>a<br>\s*==<\/p>/);
  assert.match(html(md([p('a<br>--')])), /^<p>a<br>\s*--<\/p>/);
  assert.match(html(md([p('a<br>=')])), /^<p>a<br>\s*=<\/p>/);
  assert.equal(md([p('===')]), '\\===');
  assert.ok(!/<img/.test(html(md([p('!<a href="https://x.ru">y</a>')]))));
  assert.ok(!/<del>/.test(html(md([p('~x~ ~~y~~')]))));
  assert.match(html(md([{ type: 'header', data: { text: 'Заголовок #', level: 2 } }])), /<h2[^>]*>Заголовок #<\/h2>/);
  assert.match(html(md([{ type: 'list', data: { style: 'checklist', items: [{ content: '', meta: {}, items: [] }] } }])),
    /<input[^>]*type="checkbox"/);
});

test('adjacent same tags merge, &amp; stays literal', () => {
  assert.equal(inlineHtmlToMarkdownLossy('<i>a</i><i>b</i>'), '*ab*');
  assert.equal(inlineHtmlToMarkdownLossy('<b>a</b><b>b</b>'), '**ab**');
  assert.match(html(md([p('&amp;lt;b&amp;gt; &amp;copy;')])), /&amp;lt;b&amp;gt; &amp;copy;/);
});

test('adjacent list blocks stay separate lists', () => {
  const ul = (t: string) => ({ type: 'list', data: { style: 'unordered', items: [{ content: t, meta: {}, items: [] }] } });
  const out = html(md([ul('a'), ul('b'), { type: 'list', data: { style: 'ordered', meta: { start: 5 }, items: [{ content: 'c', meta: {}, items: [] }] } }]));
  assert.equal((out.match(/<ul>/g) ?? []).length, 2);
  assert.match(out, /<ol start="5">/);
  assert.ok(!/<li>\s*<p>/.test(out));
});

test('quote caption is escaped, code span pads edge backticks', () => {
  assert.equal(md([{ type: 'quote', data: { text: 'q', caption: '*a* [b]' } }]), '> q\n>\n> — \\*a\\* \\[b\\]');
  assert.equal(inlineHtmlToMarkdownLossy('<code>`x`</code>'), '\\`x\\`');
});

test('a stray closing tag does not close the open ones', () => {
  assert.equal(inlineHtmlToMarkdownLossy('<b>a</i>b</b>'), '**ab**');
});


// ───────────── regressions from the second review (04.12) ─────────────
test('image caption cannot break out of the alt attribute', () => {
  for (const caption of ['x" onerror="alert(1)', "x' onerror='alert(1)", '&lt;img src="x" onerror="alert(1)"&gt;',
    'a`b <img src=x onerror=alert(1)>', '`&lt;img src=x onerror=alert(1)&gt;`']) {
    const out = html(md([{ type: 'image', data: { file: { url: 'https://x/a.png' }, caption } }]));
    assert.ok(!/<[^>]*\son[a-z]+\s*=/i.test(out.replace(/"[^"]*"/g, '""')), caption + ' → ' + out);
    assert.equal((out.replace(/"[^"]*"/g, '""').match(/<img/g) ?? []).length, 1, out);
  }
});

test('lone CR is a line break for Markdown: it must not start blocks', () => {
  const out = html(md([p('a\r==\rb\r# h\r- li\r&gt; q'), { type: 'header', data: { text: 't\r# x', level: 2 } },
    { type: 'table', data: { withHeadings: true, content: [['h'], ['a\rb']] } }]));
  assert.ok(!/<h1|<ul|<blockquote/.test(out), out);
  assert.equal((out.match(/<h2/g) ?? []).length, 1);
  assert.equal((out.match(/<tr>/g) ?? []).length, 2);
});

test('hostile input stays linear (comments, script, captions, emphasis runs, types, wide tables)', () => {
  const run = (name: string, f: () => unknown) => {
    const t = Date.now();
    f();
    assert.ok(Date.now() - t < 3000, name + ' took ' + (Date.now() - t) + ' ms');
  };
  run('<!--', () => inlineHtmlToMarkdownLossy('<!--'.repeat(250000)));
  run('<script>', () => inlineHtmlToMarkdownLossy('<script>'.repeat(100000)));
  run('<style ', () => inlineHtmlToMarkdownLossy('<style '.repeat(100000)));
  run('caption <', () => md([{ type: 'image', data: { file: { url: 'https://x/a' }, caption: '<'.repeat(2000000) } }]));
  run('<b>a</b>', () => inlineHtmlToMarkdownLossy('<b>a</b>'.repeat(400000)));
  run('quotes', () => inlineHtmlToMarkdownLossy('<a "'.repeat(200000)));
  run('types', () => exportMarkdown({ blocks: Array.from({ length: 80000 }, (_, i) => ({ type: 't' + i, data: {} })) }));
  run('wide table', () => {
    const out = md([{ type: 'table', data: { content: [Array(4000).fill('x'), ...Array.from({ length: 4000 }, () => [])] } }]);
    assert.ok(out.length < 2_000_000, String(out.length));
  });
});

test('runs of the same emphasis merge without quadratic cost and stay correct', () => {
  assert.equal(inlineHtmlToMarkdownLossy('<b>a</b><b>b</b> <b>c</b>'), '**ab** **c**');
  assert.equal(inlineHtmlToMarkdownLossy('<i>a </i><i>b</i>'), '*a* *b*');
  assert.match(html(inlineHtmlToMarkdownLossy('<b>a</b>'.repeat(5))), /<strong>aaaaa<\/strong>/);
});

test('prototype names are not tags or alert kinds', () => {
  assert.equal(md([{ type: 'alert', data: { type: 'constructor', message: 'x' } }]), '> [!NOTE]\n> x');
  assert.equal(inlineHtmlToMarkdownLossy('<constructor>x</constructor><toString>y</toString>'), 'xy');
});

test('lists inside columns/spoiler do not merge with a list before them', () => {
  const ul = (t: string) => ({ type: 'list', data: { style: 'unordered', items: [{ content: t, meta: {}, items: [] }] } });
  const out = html(md([ul('a'), { type: 'columns', data: { cols: [{ blocks: [ul('b')] }] } },
    { type: 'spoiler', data: { title: '', items: { blocks: [ul('c')] } } }]));
  assert.equal((out.match(/<ul>/g) ?? []).length, 3, out);
});

test('URLs: #fragment with colon kept, U+2028 and NBSP encoded as UTF-8, big start capped', () => {
  assert.equal(md([p('<a href="page.html#sec:2">s</a>')]), '[s](page.html#sec:2)');
  assert.equal(md([p('<a href="https://x/a b&nbsp;c">s</a>')]), '[s](https://x/a%E2%80%A8b%C2%A0c)');
  assert.match(md([{ type: 'list', data: { style: 'ordered', meta: { start: 12345678901 }, items: ['a'] } }]), /^999999999\. a$/);
});

test('escaping noise: < before space or digit stays plain', () => {
  assert.equal(inlineHtmlToMarkdownLossy('a &lt; b, 1&lt;2, x&lt;=y'), 'a < b, 1<2, x<=y');
  assert.ok(!/<[a-z]/i.test(html(md([p('a &lt; b')])).replace(/<\/?p>/g, '')));
});


// ───────────── regressions from the third review (04.12) ─────────────
test('a broken link cannot let a code span leak raw HTML', () => {
  for (const src of ['<a href="/`">t<br></a><code>&lt;img src=x onerror=alert(1)&gt;</code>',
    '<a href="https://x/">a<a href="/`">b</a></a><code>&lt;img src=x onerror=alert(1)&gt;</code>',
    '<a href="/`">t</a><code>&lt;javascript:alert(1)&gt;</code>']) {
    const out = html(md([p(src)]));
    assert.ok(!parse5Like(out.replace(/"[^"]*"/g, '""')) && !/href="javascript:/i.test(out), src + ' → ' + out);
  }
  assert.equal(md([p('<a href="/a`b">t</a>')]), '[t](/a%60b)');
});

test('GFM autolinks do not swallow escaping of <', () => {
  for (const src of ['http://x&lt;img src=x onerror=alert(1)&gt;', 'www.x.ru&lt;img src=x onerror=alert(1)&gt;',
    'https://kb.example/a&lt;script&gt;alert(1)&lt;/script&gt;']) {
    const out = html(md([p(src)]));
    assert.ok(!/<(?:img|script)\b/i.test(out.replace(/"[^"]*"/g, '""')), src + ' → ' + out);
  }
});

test('nested same emphasis does not produce ~~~~ fences or ****', () => {
  assert.equal(inlineHtmlToMarkdownLossy('<s><s>Old</s></s>'), '~~Old~~');
  assert.equal(inlineHtmlToMarkdownLossy('<del><strike>x</strike></del>'), '~~x~~');
  assert.equal(inlineHtmlToMarkdownLossy('<b><b>a</b></b><b>c</b>'), '**ac**');
  assert.equal(inlineHtmlToMarkdownLossy('<i>a</i><i><i>b</i></i>'), '*ab*');
  const out = html(md([p('<s><s>Old price</s></s>'), { type: 'code', data: { code: '~~~~\n<img src=x onerror=alert(1)>' } }]));
  assert.ok(!parse5Like(out.replace(/"[^"]*"/g, '""')), out);
  const out2 = html(md([p('x <del><strike><code>&lt;img src=x onerror=alert(1)&gt;</code> y</strike></del>')]));
  assert.ok(!parse5Like(out2.replace(/"[^"]*"/g, '""')), out2);
});

test('<br> inside emphasis or a link is a space; nested <a> ignored', () => {
  assert.equal(inlineHtmlToMarkdownLossy('<b>a<br></b>b'), '**a** b');
  assert.equal(inlineHtmlToMarkdownLossy('<a href="/x">t<br></a>'), '[t](/x)');
  assert.equal(inlineHtmlToMarkdownLossy('<a href="/x">a<a href="/y">b</a></a>'), '[ab](/x)');
});

test('table body rows are not padded: output proportional to input', () => {
  const content = [Array(64).fill('x'), ...Array.from({ length: 333000 }, () => [])];
  const t = Date.now();
  const out = md([{ type: 'table', data: { withHeadings: true, content } }]);
  assert.ok(Date.now() - t < 3000 && out.length < 4_000_000, String(out.length));
});

test('more line-start and table escapes; list numbers stay list items', () => {
  assert.equal(inlineHtmlToMarkdownLossy('&gt;x'), '\\>x');
  assert.ok(!/<table/.test(html(md([p('a | b<br>-|-')]))));
  const out = html(md([{ type: 'list', data: { style: 'ordered', meta: { start: 999999999 }, items: ['a', 'b'] } }]));
  assert.equal((out.match(/<li>/g) ?? []).length, 2);
});

test('lists separated across columns and after a <br> item', () => {
  const ul = (t: string) => ({ type: 'list', data: { style: 'unordered', items: [{ content: t, meta: {}, items: [] }] } });
  const out = html(md([{ type: 'columns', data: { cols: [{ blocks: [ul('a')] }] } },
    { type: 'columns', data: { cols: [{ blocks: [ul('b')] }] } }, ul('c<br>d'), ul('e')]));
  assert.equal((out.match(/<ul>/g) ?? []).length, 4, out);
});

test('stripHidden: empty comments, --!>, script-like names', () => {
  assert.equal(inlineHtmlToMarkdownLossy('a<!-->b<!--->c<!-- x --!>d'), 'abcd');
  assert.equal(inlineHtmlToMarkdownLossy('<script-x>видно</script-x>'), 'видно');
  assert.equal(inlineHtmlToMarkdownLossy('<SCRIPT >x</script >y'), 'y');
  const t = Date.now();
  inlineHtmlToMarkdownLossy('<!-- a -->'.repeat(200000));
  assert.ok(Date.now() - t < 3000);
});

test('list inside a titled spoiler is separated from the next list; pipe in a code span in a cell', () => {
  const ul = (t: string) => ({ type: 'list', data: { style: 'unordered', items: [{ content: t, meta: {}, items: [] }] } });
  const out = html(md([{ type: 'spoiler', data: { title: 'T', items: { blocks: [ul('a')] } } }, ul('b')]));
  assert.equal((out.match(/<ul>/g) ?? []).length, 2, out);
  const t = md([{ type: 'table', data: { withHeadings: true, content: [['h'], ['<code>a|b</code>']] } }]);
  assert.equal(t.split('\n')[2], '| a\\|b |');
  assert.equal((html(t).match(/<td>/g) ?? []).length, 1);
});


// ───────────── regressions from the fourth review (04.12): raw < never leaves a code span ─────────────
const noHtml = (out: string) => !/<(?:img|svg|script|iframe)\b|<[^>]*\son[a-z]+\s*=|href="javascript:/i.test(out.replace(/"[^"]*"/g, '""'));

test('inline code with < is written as text, so no renderer can turn it into HTML', () => {
  const cases = [
    '<code>x``y</code><code>&lt;img src=x onerror=alert(1)&gt;</code>',
    '<i><code>x``y</code></i><i><code>&lt;img src=x onerror=alert(1)&gt;</code></i>',
    'docs: https://example.com/api<code>&lt;img src=x onerror=alert(1)&gt;</code>',
    'www.example.com<code>&lt;img src=x onerror=alert(1)&gt;</code>',
    '<s>old <code>a~~&lt;img src=x onerror=alert(1)&gt;</code></s>',
    '<s><code>&lt;img src=x onerror=alert(1)&gt;~~</code></s>',
    '<i><s><b>\\</b></s><code>&lt;img src=x onerror=alert(1)&gt;</code></i>',
    '<a href="https://x/">l<code>q\\\\|&lt;svg onload=alert(1)&gt;</code></a>',
  ];
  for (const c of cases) {
    const m = md([p(c)]);
    assert.ok(!/<(?!!-- )/.test(m), c + ' → raw < in ' + m);
    assert.ok(noHtml(html(m)), c + ' → ' + html(m));
  }
  const t = md([{ type: 'table', data: { content: [['<code>a\\|&lt;img src=x onerror=alert(1)&gt;</code>', 'b']] } }]);
  assert.ok(noHtml(html(t)), t);
  assert.equal(inlineHtmlToMarkdownLossy('<code>a &lt; b</code>'), 'a < b');
  assert.equal(inlineHtmlToMarkdownLossy('<code>x &amp;&amp; y</code>'), '`x && y`');
});

test('adjacent code spans stay separate', () => {
  assert.equal(inlineHtmlToMarkdownLossy('<code>a</code><code>b</code>'), '`a` `b`');
  assert.equal(inlineHtmlToMarkdownLossy('<i><code>a</code></i><i><code>b</code></i>'), '*`a` `b`*');
});

test('table pipes: escaped whatever the number of backslashes before them', () => {
  const t = md([{ type: 'table', data: { content: [['<code>a\\\\|b</code>', 'c']] } }]);
  assert.equal((html(t).match(/<td>/g) ?? []).length, 2, t);
  assert.ok(html(t).includes('<td>a\\\\|b</td>'), html(t));
});

test('file and link titles are decoded once', () => {
  assert.equal(md([{ type: 'attaches', data: { file: { url: '/f' }, title: 'Report &lt;v2&gt;' } }]), '[Report &lt;v2>](/f)');
  assert.equal(md([{ type: 'attaches', data: { file: { url: '/f' }, title: '&amp;lt;b&amp;gt;' } }]), '[\\&lt;b\\&gt;](/f)');
});


// ───────────── regressions from the fifth review (04.12) ─────────────
const noJs = (out: string) => !/href="\s*(?:javascript|data|vbscript):/i.test(out) && noHtml(out);

test('text that looks like a link inside a link label stays text', () => {
  for (const doc of [[{ type: 'linkTool', data: { link: 'https://a/', meta: { title: '[x](javascript:alert(1))' } } }],
    [{ type: 'attaches', data: { file: { url: 'https://a/' }, title: '[x](javascript:alert(1))' } }],
    [p('<a href="https://a/">[x](javascript:alert(1))</a>')], [p('[x](data:text/html,x) и ![i](javascript:x)')]]) {
    const out = html(md(doc));
    assert.ok(noJs(out), JSON.stringify(doc) + ' → ' + out);
  }
});

test('inline code: a span only for content that cannot form markup', () => {
  for (const c of ['<s>a<code>~~[x](javascript:alert(1))</code></s>', 'https://a/<code> [x](javascript:alert(1))</code>',
    'www.a.b<code>[x](javascript:alert(1))</code>', '<b><code>\\</code></b><code>**[x](javascript:alert(1))</code>',
    '<code>![i](javascript:x)</code>']) {
    const out = html(md([p(c)]));
    assert.ok(noJs(out), c + ' → ' + out);
  }
  assert.equal(inlineHtmlToMarkdownLossy('<code>git log --oneline</code>'), '`git log --oneline`');
  assert.equal(inlineHtmlToMarkdownLossy('<code>snake_case ~/dir a*b x && y</code>'), '`snake_case ~/dir a*b x && y`');
  assert.equal(inlineHtmlToMarkdownLossy('<code>fn(x)</code>'), 'fn(x)');
  assert.equal(inlineHtmlToMarkdownLossy('<code>arr[0]</code>'), 'arr\\[0\\]');
});

test('table cells with long backslash runs stay linear', () => {
  const t = Date.now();
  md([{ type: 'table', data: { content: [['\\'.repeat(1000000)], ['<code>' + '\\'.repeat(500000) + '|</code>']] } }]);
  assert.ok(Date.now() - t < 3000, String(Date.now() - t));
});

// ───────────── regressions from the sixth review (04.12): escaping sees text across tags ─────────────
test('a tag between ] and ( does not hide an escaped link from marked', () => {
  for (const c of ['<a href="/a">[x]<u></u>(javascript:alert(1))</a>', '<a href="/a">[x]<span></span>(javascript:alert(1))</a>',
    '<a href="/a">[x]<code>(</code>javascript:alert(1))</a>', '<a href="/a">[x]<mark>(javascript:alert(1))</mark></a>',
    '<a href="/a">![x]<u></u>(data:text/html,a)</a>', '<a href="/a">[]<b></b>(javascript:alert(1))</a>',
    '<a href="/a"><i>[x]<u></u>(javascript:alert(1))</i></a>']) {
    for (const doc of [[p(c)], [{ type: 'header', data: { text: c, level: 2 } }],
      [{ type: 'table', data: { content: [[c]] } }], [{ type: 'quote', data: { text: c } }],
      [{ type: 'list', data: { style: 'unordered', items: [{ content: c, meta: {}, items: [] }] } }]]) {
      const out = html(md(doc));
      assert.ok(noJs(out), c + ' → ' + out);
    }
  }
});

test('escaping across tags without Markdown: &, _ and code written as text', () => {
  assert.equal(inlineHtmlToMarkdownLossy('&amp;<u></u>lt;b'), '\\&lt;b');
  assert.equal(inlineHtmlToMarkdownLossy('snake<span>_</span>case'), 'snake_case');
  assert.equal(inlineHtmlToMarkdownLossy('<code>a\\b</code>'), 'a\\\\b');
});

test('a URL with | inside a table cell keeps the row intact', () => {
  const t = md([{ type: 'table', data: { content: [['<a href="https://x/a|b">q</a>', 'c']] } }]);
  const out = html(t);
  assert.equal((out.match(/<td>/g) ?? []).length, 2, t);
  assert.match(out, /href="https:\/\/x\/a(?:\||%7C)b"/);
});
