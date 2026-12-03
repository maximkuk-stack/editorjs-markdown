import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blocksToMarkdown, markdownToBlocks, isBlocksConvertible, isMarkdownConvertible,
  normalizeMarkdown, inlineHtmlToMarkdown, renderMarkdown, NotConvertibleError,
} from '../src/index';
import { mdEsc } from '../src/render';

const NC = /not convertible/;

// ───────────── part 1: normalizeMarkdown ─────────────
const cases: Array<[string, string]> = [
  ['', ''], ['Ошибка 500', 'Ошибка 500'], ['line\r\ntail', 'line\ntail'],
  ['line\rtail', 'line\ntail'], ['answer  \t', 'answer'], ['\n\n', '\n\n'],
  ['\nanswer\n', '\nanswer\n'], ['  indent', '  indent'], ['a\t b', 'a\t b'],
  ['* step', '- step'], ['- step', '- step'], ['  * step', '  - step'],
  ['1) open', '1. open'], ['5. close', '5. close'], ['01) step', '01. step'],
  ['1. open\n1. click\n7. check', '1. open\n1. click\n7. check'],
  ['*   step', '- step'], ['9)\tstep', '9. step'], ['* ', '-'], ['1) ', '1.'],
  ['**important**', '**important**'], ['*italic*', '*italic*'], ['`E_AUTH`', '`E_AUTH`'],
  ['**bold *italic* text**', '**bold *italic* text**'],
  ['https://qa.example/a?x=1&y=2', 'https://qa.example/a?x=1&y=2'],
  ['@Ivan check', '@Ivan check'], ['@[Anna](id)', '@[Anna](id)'],
  ['| Name |\n|---|\n| Ivan |', '| Name |\n|---|\n| Ivan |'],
  ['| a\\|b |\n|---|\n| \\--- |', '| a\\|b |\n|---|\n| \\--- |'],
  ['```\n* literal\n```', '```\n* literal\n```'],
  ['```js\n1) literal\n```', '```js\n1) literal\n```'],
  ['```\n* literal', '```\n* literal'],
  ['  ```js\n* literal\n  ```\n* step', '  ```js\n* literal\n  ```\n- step'],
  ['```\ncode  \n```', '```\ncode\n```'],
  ['```js\r\nx\r\n```', '```js\nx\n```'],
  ['text ```\n* step', 'text ```\n- step'],
  ['```\n```tail\n* step', '```\n```tail\n- step'],
  ['# heading', '# heading'], ['> quote', '> quote'],
  ['<script>alert(1)</script>', '<script>alert(1)</script>'],
  ['[x](javascript:alert(1))', '[x](javascript:alert(1))'],
  ['a*b', 'a*b'], ['1000000000) text', '1000000000) text'],
  ['\t* step\n\nresult  ', '\t- step\n\nresult'],
];

for (const [input, expected] of cases) {
  test(`normalize ${JSON.stringify(input)}`, () => {
    assert.equal(normalizeMarkdown(input), expected);
    assert.equal(normalizeMarkdown(expected), expected, 'idempotent');
  });
}

test('dialect: indentation does not nest, first number is significant', () => {
  assert.equal(renderMarkdown('- step\n  - nested'), '<ul><li>step</li><li>nested</li></ul>');
  assert.equal(renderMarkdown(normalizeMarkdown('5) step\n8) tail')), '<ol start="5"><li>step</li><li>tail</li></ol>');
});

test('seed 0x5eed: combined fields keep the canonical form', () => {
  let seed = 0x5eed;
  const pick = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  const closed = cases.filter(([s]) => !s.includes('```') && !s.endsWith(' '));
  for (let n = 0; n < 300; n++) {
    const chosen = Array.from({ length: 1 + pick() % 8 }, () => closed[pick() % closed.length]);
    const input = chosen.map(([s]) => s).join('\n\nTotal:\n');
    const expected = chosen.map(([, s]) => s).join('\n\nTotal:\n');
    assert.equal(normalizeMarkdown(input), expected, `n=${n}`);
    assert.equal(normalizeMarkdown(normalizeMarkdown(input)), expected);
  }
});

// ───────────── part 2: inline HTML → Markdown ─────────────
const inlineCases: Array<[string, string | null]> = [
  ['<b>bold <i>italic</i></b>', null],
  ['<strong>b</strong> <em>i</em>', '**b** *i*'],
  ['<code class="inline-code">E_AUTH</code>', '`E_AUTH`'],
  ['a&nbsp;b<br>c<BR />d', 'a b\nc\nd'],
  ['&amp;&lt;&gt;&quot;&#39;', '&<>"\''],
  ['&#42;&#x2a;x&#42;&#42;', null],
  ['<a href="https://qa.example/?x=1&amp;y=2">link</a>', null],
  ['<a href="https://qa.example/">https://qa.example/</a>', 'https://qa.example/'],
  ['<a href="mailto:qa@example.org">mail</a>', null],
  ['<B title="a > b">B</B>', '**B**'],
  ['<b onclick="alert(1)">B</b>', '**B**'],
  ['<u>*text*</u>', null],
  ['<b>unclosed', '<b>unclosed'],
  ['<b><i>x</b></i>', '<b>*x</b>*'],
  ['<code>a`b</code>', null],
  ['<code><b>x</b></code>', null],
];
for (const [html, expected] of inlineCases) {
  test(`inline HTML → Markdown ${JSON.stringify(html)}`, () => {
    if (expected === null) assert.throws(() => inlineHtmlToMarkdown(html), NC);
    else assert.equal(inlineHtmlToMarkdown(html), expected);
  });
}

const paragraph = (text: string) => ({ blocks: [{ type: 'paragraph' as const, data: { text } }] });

const hostileHtml = [
  '<script>alert(1)</script>', '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)>', '<iframe src="javascript:alert(1)"></iframe>',
  '<a href="javascript:alert(1)">x</a>', '<a href="jav&#x61;script:alert(1)">x</a>',
  '<a href="java&#10;script:alert(1)">x</a>', '<a href="data:text/html,x">x</a>',
  '<a href="javascript:x" href="https://safe">x</a>',
  '<a href="//evil.example">x</a>', '<a href="https://safe" href="javascript:x">x</a>',
];
for (const html of hostileHtml) {
  test(`hostile HTML stays text: ${html}`, () => {
    const doc = paragraph(html);
    if (!isBlocksConvertible(doc)) { assert.throws(() => blocksToMarkdown(doc), NC); return; }
    const md = blocksToMarkdown(doc);
    assert.ok(md.startsWith('<'), md);
    assert.ok(!/<(?:script|img|svg|iframe)\b|href=["'](?:javascript|data):/i.test(renderMarkdown(md)));
  });
}

test('seed 0x51afe: combinations of independent inline fragments', () => {
  let seed = 0x51afe;
  const fragments = inlineCases.slice(0, 12).filter((e) => e[1] !== null) as Array<[string, string]>;
  for (let n = 0; n < 250; n++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const a = fragments[seed % fragments.length];
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const b = fragments[seed % fragments.length];
    const doc = paragraph(a[0] + ' / ' + b[0]);
    assert.equal(renderMarkdown(blocksToMarkdown(doc)), renderMarkdown(a[1]) + ' / ' + renderMarkdown(b[1]), `n=${n}`);
  }
});

for (const html of ['a *text* b', '<code>*x*</code>', '<code>https://qa.example/</code>',
  '<a href="https://qa.example/">label</a>', '<code><i>x</i></code>',
  '<code>a`b</code>', '<b></b>', '- item', 'a **b** c']) {
  test(`non-convertible paragraph: ${html}`, () => {
    assert.equal(isBlocksConvertible(paragraph(html)), false);
    assert.throws(() => blocksToMarkdown(paragraph(html)), NC);
  });
}
for (const [html, rendered] of [
  ['a &amp; b', 'a &amp; b'], ['<b>x</b>', '<strong>x</strong>'],
  ['<code>E_AUTH</code>', '<code>E_AUTH</code>'],
  ['<a href="https://qa.example/">https://qa.example/</a>',
    '<a href="https://qa.example/" target="_blank" rel="noopener">https://qa.example/</a>'],
  ['a \\ b ! # (x)', 'a \\ b ! # (x)'],
]) {
  test(`paragraph oracle: ${html}`, () => {
    const doc = paragraph(html);
    assert.equal(isBlocksConvertible(doc), true);
    assert.equal(renderMarkdown(blocksToMarkdown(doc)), rendered);
  });
}

test('oracle checks interaction of neighbouring paragraphs', () => {
  const doc = { blocks: ['| a |', '|---|'].map((t) => paragraph(t).blocks[0]) };
  assert.equal(isBlocksConvertible(doc), false);
  const plain = { blocks: ['a', '', 'b'].map((t) => paragraph(t).blocks[0]) };
  assert.equal(renderMarkdown(blocksToMarkdown(plain)), 'a\n\nb');
});

test('unsupported block type throws NotConvertibleError', () => {
  const doc = { blocks: [{ type: 'header', data: { text: 'x', level: 2 } }] } as never;
  assert.equal(isBlocksConvertible(doc), false);
  assert.throws(() => blocksToMarkdown(doc), (e: unknown) => e instanceof NotConvertibleError && e instanceof RangeError);
});

test('dangerous and repeated href stay literal text', () => {
  for (const html of ['<a href="javascript:x">x</a>', '<a href="mailto:x" href="mailto:y">x</a>']) {
    assert.equal(isBlocksConvertible(paragraph(html)), true);
    assert.equal(renderMarkdown(blocksToMarkdown(paragraph(html))), mdEsc(html));
  }
});

// ───────────── part 3: block level ─────────────
const same = (x: string) => {
  assert.equal(isMarkdownConvertible(x), true, 'convertible: ' + JSON.stringify(x));
  const doc = markdownToBlocks(x);
  const back = blocksToMarkdown(doc);
  assert.equal(back, normalizeMarkdown(x), 'round trip');
  assert.equal(renderMarkdown(back), renderMarkdown(x), 'same rendering');
  assert.equal(isBlocksConvertible(doc), true);
  return doc;
};

const corpus: string[] = [
  '', 'Ошибка 500', 'Open the card, click "Save"',
  'Steps:\n1. Open the bug card\n2. Click "Save"\n3. See the error',
  '5. step from the middle\n6. next\n7. one more',
  '0. zero\n1. first',
  '* star\n* more', '1) paren\n2) second',
  'Error:\n```\nTypeError: x is undefined\n    at run (app.js:10)\n```',
  '```json\n{"status": "open", "prio": 1}\n```',
  '```\n\nfirst line empty\n\n```',
  '```\n* not a list\n1. not a list\n| not | a table |\n|---|---|\n```',
  '```\n```',
  'Before\n```sql\nSELECT * FROM bugs;\n```\nAfter',
  '| Field | Value |\n|---|---|\n| status | open |\n| prio | P1 |',
  '| Имя |\n|---|\n| Иван |',
  '| a\\|b | c |\n|---|---|\n| \\--- | **x** |',
  '| Role | Login | Password |\n|---|---|---|\n| admin | `root` | https://qa.example/login |\n|  |  |  |',
  'Data:\n| Field | Value |\n|---|---|\n| id | 42 |\nTotal: error',
  'Hi @[Anna](user:42), take a look',
  '@Ivan check', 'Fails on **empty** field *Title*, code `E_AUTH`',
  '**bold *italic* text**',
  'See https://qa.example/bugs/12?x=1&y=2 for details',
  'https://qa.example/',
  'Description\n\nSecond paragraph\n\n\nThird',
  '\n\n', '\nanswer\n', 'one\ntwo\nthree',
  '  indent in paragraph', 'a*b', 'a & b < c > d "q" \'s\'', '# heading', '> quote',
  '<script>alert(1)</script>', '[x](javascript:alert(1))', 'text ```\nmore',
  '<img src=x onerror=alert(1)>',
  '- **bold** item\n- item with `code`\n- item https://qa.example/a\n- item with & and <b>',
  'Env:\n- OS: Windows 11\n- Browser: Chrome 131\n\nStack:\n```\nError\n  at a\n  at b\n```\n\n| Step | Result |\n|---|---|\n| 1 | ok |',
  '- a\n1. b\n- c', '- - nested marker\n- 1. digit in text',
  'a\n- b\nc',
];
test('corpus has at least 40 samples', () => assert.ok(corpus.length >= 40, String(corpus.length)));
corpus.forEach((x, k) => test(`round trip #${k} ${JSON.stringify(x).slice(0, 50)}`, () => { same(x); }));

test('block format: @editorjs/list 2.x', () => {
  assert.deepEqual(markdownToBlocks('5. step\n6. tail').blocks, [{ type: 'list', data: {
    style: 'ordered', meta: { start: 5 },
    items: [{ content: 'step', meta: {}, items: [] }, { content: 'tail', meta: {}, items: [] }] } }]);
  assert.throws(() => markdownToBlocks('- a\n  - b\n- c'), NC);
  assert.deepEqual((markdownToBlocks('1. a\n2. b').blocks[0] as any).data.meta, {});
});
test('block format: code, table, paragraphs, empty line', () => {
  assert.deepEqual(markdownToBlocks('```js\nx\ny\n```').blocks, [{ type: 'code', data: { code: 'x\ny', language: 'js' } }]);
  assert.deepEqual(markdownToBlocks('```\nx\n```').blocks, [{ type: 'code', data: { code: 'x' } }]);
  assert.deepEqual(markdownToBlocks('| a | b |\n|---|---|\n| 1 | **2** |').blocks,
    [{ type: 'table', data: { withHeadings: true, content: [['a', 'b'], ['1', '<b>2</b>']] } }]);
  assert.deepEqual(markdownToBlocks('a\n\nb **c**').blocks.map((b: any) => b.data.text), ['a', '', 'b <b>c</b>']);
  assert.deepEqual(markdownToBlocks('').blocks, []);
});
test('fence language lives in data.language', () => {
  const doc: any = markdownToBlocks('```ts\nlet a\n```');
  assert.equal(doc.blocks[0].data.language, 'ts');
  assert.equal(blocksToMarkdown(doc), '```ts\nlet a\n```');
  delete doc.blocks[0].data.language;
  assert.equal(blocksToMarkdown(doc), '```\nlet a\n```');
});

const negativeMd: Array<[string, string]> = [
  ['unclosed fence', '```\nx'], ['closing fence with tail', '```\nx\n```y'],
  ['indented fence', '  ```\nx\n  ```'], ['language with space', '``` js\nx\n```'],
  ['blank line instead of empty code', '```\n\n```'],
  ['tab indent', '\t- a'], ['odd indent', '- a\n   - b'], ['level jump', '- a\n    - b'],
  ['indented root', '  - a'], ['nested of other kind', '- a\n  1. b'],
  ['numbers not consecutive', '1. a\n1. b'], ['leading zero', '01. a'], ['empty item', '- \n- b'],
  ['trailing space', 'a  '], ['trailing tab', 'a\t'], ['CRLF', 'a\r\nb'], ['lone CR', 'a\rb'],
  ['table without spaces', '|a|b|\n|---|---|'], ['aligned table', '| a |\n|:---:|\n| 1 |'],
  ['row shorter than head', '| a | b |\n|---|---|\n| 1 |'],
  ['stars in code', '`*x*`'], ['URL in code', '`https://qa.example/`'],
  ['code and italic overlap', '`a*b` c*'], ['URL with angle', 'http://a>b'],
  ['URL with quote', 'http://a"b'],
  ['table wider than head', '| a |\n|---|---|\n| 1 |'], ['empty last item', '- a\n- '],
  ['nested bullets', '- a\n  - b'], ['nested numbers', '1. a\n  1. b'],
];
for (const [name, x] of negativeMd) {
  test(`markdown not convertible: ${name}`, () => {
    assert.equal(isMarkdownConvertible(x), false);
    assert.throws(() => markdownToBlocks(x), NC);
  });
}

const P = (text: string) => ({ type: 'paragraph' as const, data: { text } });
const L = (style: string, items: any[], meta: any = {}) => ({ type: 'list', data: { style, meta, items } });
const I = (content: string, items: any[] = [], meta: any = {}) => ({ content, meta, items });
const T = (content: string[][], withHeadings = true) => ({ type: 'table', data: { withHeadings, content } });
const C = (code: string, language?: string) => ({ type: 'code', data: language === undefined ? { code } : { code, language } });
const D = (...blocks: any[]) => ({ blocks }) as any;

const negativeBlocks: Array<[string, any]> = [
  ['checklist', D(L('checklist', [I('a', [], { checked: true })]))],
  ['alpha counter', D(L('ordered', [I('a')], { counterType: 'lower-alpha' }))],
  ['foreign item meta', D(L('unordered', [I('a', [], { checked: true })]))],
  ['empty list', D(L('unordered', []))],
  ['item with line break', D(L('unordered', [I('a<br>b')]))],
  ['empty item', D(L('unordered', [I('')]))],
  ['fractional start', D(L('ordered', [I('a')], { start: 1.5 }))],
  ['negative start', D(L('ordered', [I('a')], { start: -1 }))],
  ['two adjacent lists merge', D(L('unordered', [I('a')]), L('unordered', [I('b')]))],
  ['table without headings', D(T([['a'], ['b']], false))],
  ['ragged table', D(T([['a', 'b'], ['1']]))],
  ['table without rows', D(T([]))],
  ['cell with line break', D(T([['a<br>b']]))],
  ['cell with edge spaces', D(T([[' a ']]))],
  ['fence inside code', D(C('x\n```\ny'))],
  ['trailing space in code', D(C('x  '))],
  ['CR in code', D(C('a\rb'))],
  ['language with space', D(C('x', 'a b'))],
  ['language not a string', D(C('x', 5 as never))],
  ['header block', D({ type: 'header', data: { text: 'x', level: 2 } })],
  ['paragraph with bullet', D(P('- x'))], ['paragraph with number', D(P('1. x'))],
  ['paragraph with fence', D(P('```'))], ['table row + separator paragraphs', D(P('| a |'), P('|---|'))],
  ['nested HTML in code', D(P('<code><b>x</b></code>'))],
  ['nested list items', D(L('ordered', [I('a', [I('x'), I('y')]), I('b')]))],
  ['not an object', null], ['no blocks', {}], ['data not an object', { blocks: [{ type: 'paragraph' }] }],
];
for (const [name, doc] of negativeBlocks) {
  test(`blocks not convertible: ${name}`, () => {
    assert.equal(isBlocksConvertible(doc), false);
    assert.throws(() => blocksToMarkdown(doc), NC);
  });
}

test('supported editor documents', () => {
  const ok: Array<[any, string]> = [
    [D(P('a<br>b'), P(''), P('<b>c</b>')), 'a\nb\n\n**c**'],
    [D(L('ordered', [I('a'), I('b')], { start: 3, counterType: 'numeric' })), '3. a\n4. b'],
    [D(P('before'), C('x\ny', 'js'), P('after')), 'before\n```js\nx\ny\n```\nafter'],
    [D(T([['a', 'b|c'], ['<i>1</i>', '']])), '| a | b\\|c |\n|---|---|\n| *1* |  |'],
    [D(L('ordered', [I('a')]), L('unordered', [I('b')])), '1. a\n- b'],
    [D(), ''],
  ];
  for (const [doc, md] of ok) {
    assert.equal(isBlocksConvertible(doc), true, md);
    assert.equal(blocksToMarkdown(doc), md);
    assert.equal(isMarkdownConvertible(md), true);
    assert.equal(blocksToMarkdown(markdownToBlocks(md)), md);
  }
});

// ───────────── XSS in both directions ─────────────
const SAFE_TAGS = /<\/?(?:b|i|code|br)>|<a href="https?:\/\/[^\s<>"'`]+">|<\/a>/g;
const flatHtml = (doc: any): string[] => doc.blocks.flatMap((b: any) => {
  if (b.type === 'paragraph') return [b.data.text];
  if (b.type === 'table') return b.data.content.flat();
  if (b.type === 'list') return b.data.items.map((x: any) => x.content);
  return [];
});
const live = /<(?:script|img|svg|iframe|style)\b|<[^>]*\son\w+\s*=|<a\s[^>]*href=["']?(?:javascript|data):/i;
const hostile = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<svg onload=alert(1)>',
  '[x](javascript:alert(1))', '<a href="javascript:alert(1)">x</a>', 'javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>', '[x](data:text/html;base64,AAAA)',
  '"><img src=x onerror=alert(1)>', "' onmouseover='alert(1)"];
const wraps: Array<(h: string) => string> = [
  (h) => h, (h) => `- ${h}`, (h) => `| ${h} | b |\n|---|---|\n| ${h} | ${h} |`,
  (h) => '```\n' + h + '\n```', (h) => `**${h}**`,
];
test('XSS markdown → blocks: block HTML uses the allow-list only', () => {
  let supported = 0;
  for (const h of hostile) for (const w of wraps) {
    const md = w(h);
    if (!isMarkdownConvertible(md)) continue;
    supported += 1;
    const doc = markdownToBlocks(md);
    for (const html of flatHtml(doc)) {
      const rest = html.replace(SAFE_TAGS, '');
      assert.ok(!/<|>/.test(rest.replace(/&[lg]t;/g, '')), `raw tag in ${JSON.stringify(html)}`);
    }
    assert.ok(!live.test(renderMarkdown(blocksToMarkdown(doc))), md);
  }
  assert.ok(supported >= 30, 'supported=' + supported);
});
test('XSS blocks → markdown: paragraph, item and cell HTML never comes alive', () => {
  const htmls = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>',
    '<a href="data:text/html,x">x</a>', '<a href="https://ok.example/" onclick="alert(1)">https://ok.example/</a>',
    '<b onmouseover=alert(1)>x</b>', '<a href="jav&#x61;script:alert(1)">x</a>'];
  let supported = 0;
  for (const h of htmls) for (const doc of [D(P(h)), D(L('unordered', [I(h)])), D(T([[h, 'b'], ['c', h]]))]) {
    if (!isBlocksConvertible(doc)) continue;
    supported += 1;
    assert.ok(!live.test(renderMarkdown(blocksToMarkdown(doc))));
  }
  assert.ok(supported >= 15, 'supported=' + supported);
});
test('XSS: javascript:/data: hrefs are never links', () => {
  for (const href of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:alert(1)', 'vbscript:x'])
    assert.ok(!renderMarkdown(blocksToMarkdown(D(P(`<a href="${href}">x</a>`)))).includes('<a '));
});

// ───────────── deterministic random documents ─────────────
function rng(seed: number) { let s = seed >>> 0; return (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) % n; }; }
const words = ['step', 'error', 'Save', '**bold**', '*italic*', '`code`', 'https://qa.example/x?a=1&b=2', '@[Anna](user:1)',
  'a|b', 'шаг', 'ошибка', 'x', 'y', 'Open', '&amp;', '#', '"', '@Ivan', 'test', 'data', 'a & b', '<b>', '---', '\\', '*', '`', '1.', '- ', 'http://', ''];
function genDoc(r: (n: number) => number): string {
  const text = () => Array.from({ length: 1 + r(3) }, () => words[r(words.length)]).join(' ').trim() || 'x';
  const parts: string[] = [];
  for (let k = 0, n = 1 + r(6); k < n; k++) {
    switch (r(7)) {
      case 0: parts.push(text()); break;
      case 1: parts.push(''); break;
      case 2: {
        const ordered = r(2) === 0; const start = ordered ? r(8) : 1; const lines: string[] = [];
        for (let m = 0, c = 1 + r(5); m < c; m++) {
          const indent = r(4) === 0 ? '  ' : '';
          lines.push(indent + (ordered ? `${start + m}. ` : (r(5) === 0 ? '* ' : '- ')) + text());
        }
        parts.push(lines.join('\n')); break;
      }
      case 3: parts.push('```' + ['', 'js', 'json'][r(3)] + '\n' + Array.from({ length: r(4) }, text).join('\n') + '\n```'); break;
      case 4: {
        const cols = 1 + r(3); const row = () => '| ' + Array.from({ length: cols }, () => text().replace(/\|/g, '\\|')).join(' | ') + ' |';
        parts.push([row(), '|' + '---|'.repeat(cols), ...Array.from({ length: r(3) }, row)].join('\n')); break;
      }
      case 5: parts.push(r(4) === 0 ? text() + '  ' : text()); break;
      default: parts.push(text()); break;
    }
  }
  return parts.join(['\n', '\n\n', '\nTotal\n'][r(3)]);
}
test('seed 0xb10c: 400 random Markdown documents — rejected or exactly reversible', () => {
  const r = rng(0xb10c); let ok = 0; const kinds = new Set<string>();
  for (let n = 0; n < 400; n++) {
    const x = genDoc(r);
    if (!isMarkdownConvertible(x)) { assert.throws(() => markdownToBlocks(x), NC, `n=${n}`); continue; }
    ok += 1;
    const doc = markdownToBlocks(x);
    doc.blocks.forEach((b) => kinds.add(b.type));
    assert.equal(blocksToMarkdown(doc), normalizeMarkdown(x), `n=${n} ${JSON.stringify(x)}`);
    assert.equal(renderMarkdown(blocksToMarkdown(doc)), renderMarkdown(x), `n=${n}`);
    assert.equal(blocksToMarkdown(markdownToBlocks(blocksToMarkdown(doc))), blocksToMarkdown(doc), `n=${n} idempotent`);
  }
  assert.ok(ok >= 150, 'supported ' + ok);
  assert.deepEqual([...kinds].sort(), ['code', 'list', 'paragraph', 'table']);
});
test('seed 0x7ab1e: random editor documents — supported ones are reversible', () => {
  const r = rng(0x7ab1e); let ok = 0;
  const inl = ['a', '<b>x</b>', 'p &amp; q', '<i>y</i> z', '<code>E</code>', 'm|n', '- t', '1. t', '<br>', ' ', '', 'https://q.example/'];
  const item = (d: number): any => I(inl[r(inl.length)] + 'w', d < 2 && r(3) === 0 ? [item(d + 1), item(d + 1)] : []);
  for (let n = 0; n < 300; n++) {
    const blocks: any[] = [];
    for (let k = 0, c = 1 + r(5); k < c; k++) {
      const t = r(5);
      if (t === 0) blocks.push(P(inl[r(inl.length)] + (r(2) ? 'q' : '') + (r(3) === 0 ? '<br>z' : '')));
      else if (t === 1) blocks.push(L(r(2) ? 'ordered' : 'unordered', [item(0), item(0)], r(2) ? { start: r(9) } : {}));
      else if (t === 2) blocks.push(C(['x', 'a\nb', '', '* y'][r(4)], [undefined, 'js'][r(2)]));
      else if (t === 3) blocks.push(T([[inl[r(inl.length)] + 'h', 'h2'], ['c', inl[r(inl.length)] + 'd']]));
      else blocks.push(P(''));
    }
    const doc = D(...blocks);
    if (!isBlocksConvertible(doc)) { assert.throws(() => blocksToMarkdown(doc), NC); continue; }
    ok += 1;
    const md = blocksToMarkdown(doc);
    assert.equal(isMarkdownConvertible(md), true, md);
    assert.equal(blocksToMarkdown(markdownToBlocks(md)), md, md);
    assert.equal(normalizeMarkdown(md), md);
  }
  assert.ok(ok >= 100, 'supported ' + ok);
});
