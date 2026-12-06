const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const Module = require('node:module');
const { getSchema, Editor } = require('@tiptap/core');
const { DOMParser } = require('@tiptap/pm/model');

const originalLoad = Module._load;
const mockObsidian = {
  setIcon() {},
  getLanguage: () => 'zh-CN',
  Platform: { isMac: true },
  Notice: class {},
  Modal: class {},
  Setting: class {},
  Menu: class {},
  TFolder: class {},
  TFile: class {},
  normalizePath: value => value.replace(/\/+/g, '/').replace(/^\/|\/$/g, ''),
  parseLinktext: value => ({ path: value, subpath: '' }),
};
Module._load = function(request, parent, main) {
  if (request === 'obsidian') return mockObsidian;
  return originalLoad.call(this, request, parent, main);
};
const { DocumentCodec } = require('../src/visual-editor/codec');
const { editorExtensions } = require('../src/visual-editor/schema');
const { VisualSurface, shouldParsePastedMarkdown } = require('../src/visual-editor/surface');
Module._load = originalLoad;

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const app = { metadataCache: { getFirstLinkpathDest() { return null; } } };
const schema = getSchema(editorExtensions(app, ''));
const parser = DOMParser.fromSchema(schema);

function editText(json, from, to) {
  let changed = false;
  const visit = node => {
    if (node.type === 'text' && node.text?.includes(from) && !changed) {
      node.text = node.text.replace(from, to);
      changed = true;
    }
    (node.content || []).forEach(visit);
  };
  visit(json);
  assert(changed, `missing editable text: ${from}`);
}

function verify(name, source, from, to, expectations) {
  const codec = new DocumentCodec(dom.window.document);
  const html = codec.parse(source);
  const host = dom.window.document.createElement('div');
  host.innerHTML = html;
  const json = parser.parse(host).toJSON();
  codec.bind(json);
  assert.equal(codec.serialize(json), source, `${name}: opening must preserve the exact source`);
  const edited = structuredClone(json);
  editText(edited, from, to);
  const output = codec.serialize(edited);
  for (const expected of expectations) assert(output.includes(expected), `${name}: missing ${JSON.stringify(expected)}\n${output}`);
  assert(!output.includes('data-fe-inline-id'), `${name}: editor metadata leaked into Markdown`);
  console.log(`PASS ${name}`);
}

verify('inline source and Markdown bold', '前 __粗体__ 后\n', '后', '修改', ['前 __粗体__ 修改']);
verify('heading levels', '##### 五级\n\n###### 六级\n', '六级', '六级改', ['##### 五级', '###### 六级改']);
verify('nested and mixed lists', '- 普通\n  - 子项\n- [ ] 任务\n', '普通', '普通改', ['- 普通改\n\n  - 子项\n- [ ] 任务']);
verify('inline image and title', '文字 ![图](image.png "标题") 后\n', '后', '修改', ['![图](image.png "标题")']);
verify('table alignment and escaped pipes', '| 左 | 中 | 右 |\n| :--- | :---: | ---: |\n| a\\|b | c | d |\n', 'c', '修改', ['| :--- | :---: | ---: |', 'a\\|b']);
verify('code info string', '```js title="x"\nconst a = 1;\n```\n', 'const', 'let', ['```js title="x"\nlet a = 1;\n```']);
verify('highlight and multiline footnote', '==高亮== 与脚注[^n]\n\n[^n]: 第一条\n  续行\n', '高亮', '高亮改', ['==高亮改==', '[^n]: 第一条\n  续行']);
verify('soft and hard breaks', '第一行\n第二行  \n第三行 修改\n', '修改', '已改', ['第一行\n第二行  \n第三行 已改']);
verify('Markdown link output', '[链接](https://example.com)\n', '链接', '新链接', ['[新链接](https://example.com)']);
verify('reference link output', '[Obsidian][ref]\n\n[ref]: https://obsidian.md\n', 'Obsidian', '新名称', ['[新名称][ref]', '[ref]: https://obsidian.md']);

// CJK punctuation-adjacent **bold** on file open & edit round-trip
for (const sample of [
  '测试**中文：**后面 尾注\n',
  '测试**“引号”**后面 尾注\n',
  '测试**（括号）**后面 尾注\n',
  '清洗，**剥离具体画面主体**（如 尾注\n',
  '多个**甲：**和**乙：**结束 尾注\n',
]) {
  const openCodec = new DocumentCodec(dom.window.document);
  const openHtml = openCodec.parse(sample);
  assert(/<strong\b/.test(openHtml), `expected <strong> in ${openHtml}`);
  verify('cjk strong round-trip', sample, '尾注', '已改', ['**']);
}

// Non-bold edge cases remain unbolded and triple-marker still works
{
  const edgeCodec = new DocumentCodec(dom.window.document);
  const codeHtml = edgeCodec.parseFragment('代码 `**不是粗体**` 和转义 \\**不是粗体** 与 ***斜粗体*** 结束');
  assert(codeHtml.includes('<code>**不是粗体**</code>'), codeHtml);
  assert(!codeHtml.includes('<strong>不是粗体</strong>'), codeHtml);
  assert(codeHtml.includes('<em><strong>斜粗体</strong></em>'), codeHtml);
  assert(!codeHtml.includes('data-fe-source-id') && !codeHtml.includes('data-fe-inline-id'), 'parseFragment must not emit source tracking attributes');
  assert.equal(edgeCodec.sources.size, 0, 'parseFragment must not mutate codec sources map');
  console.log('PASS CJK bold edge cases and parseFragment source isolation');
}

// Heuristic checks for external Markdown paste detection
assert.equal(shouldParsePastedMarkdown('', ''), false);
assert.equal(shouldParsePastedMarkdown('普通纯文本段落', ''), false);
assert.equal(shouldParsePastedMarkdown('## 标题\n\n正文', ''), true);
assert.equal(shouldParsePastedMarkdown('测试**中文：**后面', '<span>测试**中文：**后面</span>'), true);
assert.equal(shouldParsePastedMarkdown('**bold**', '<p><strong>bold</strong></p>'), false);
assert.equal(shouldParsePastedMarkdown('| A | B |\n| :--- | ---: |\n| 1 | 2 |', '<div><p>| A | B |</p></div>'), true);
assert.equal(shouldParsePastedMarkdown('* **阶段目标：**完成初稿', '<p>* **阶段目标：**完成初稿</p>'), true);
assert.equal(shouldParsePastedMarkdown('```js\nconst x = 1;\n```', '<pre><code>```js\nconst x = 1;\n```</code></pre>'), true);
console.log('PASS shouldParsePastedMarkdown heuristic cases');

// Full VisualSurface.prototype.pasteMarkdown integration test with synthetic fixture, Cmd+Z undo, codeBlock bypass, and round-trip
{
  const prevGlobals = Object.fromEntries(['window', 'document', 'navigator', 'Node', 'HTMLElement', 'getComputedStyle', 'DOMParser', 'ResizeObserver'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    for (const k of Object.keys(prevGlobals)) {
      Object.defineProperty(globalThis, k, {
        configurable: true,
        value: k === 'window' ? dom.window
          : k === 'document' ? dom.window.document
          : k === 'ResizeObserver' ? class { observe() {} disconnect() {} }
          : dom.window[k],
      });
    }
    const syntheticMarkdown = [
      '## 项目里程碑',
      '',
      '| 阶段 | 负责人 | 状态 |',
      '| :--- | :---: | ---: |',
      '| **第一阶段：**调研 | 甲方 | 完成 |',
      '| **“第二阶段”：**验证 | 乙方 | 进行中 |',
      '',
      '* **关键任务：**整理测试**（含边界）**样本',
      '* 补充说明与`inline_flag`配置',
      '',
      '1. 准备环境',
      '   1. 检查依赖版本',
      '   2. 启动本地验证',
      '',
      '---',
      '',
      '```js',
      'const status = "ready";',
      '```',
    ].join('\n');

    const editor = new Editor({
      element: dom.window.document.createElement('div'),
      extensions: editorExtensions({ metadataCache: { getFirstLinkpathDest: () => null } }, 'note.md'),
      content: '<p></p>',
      injectCSS: false,
    });
    const surface = Object.create(VisualSurface.prototype);
    surface.root = dom.window.document.createElement('div');
    surface.path = 'note.md';
    surface.editor = editor;

    const pasteEvent = (text, html = '') => {
      let prevented = false;
      return {
        clipboardData: { getData: type => (type === 'text/plain' ? text : type === 'text/html' ? html : '') },
        preventDefault() { prevented = true; },
        get defaultPrevented() { return prevented; },
      };
    };

    // 1. Multi-block paste at empty paragraph
    const multiEvent = pasteEvent(syntheticMarkdown, '<div>' + syntheticMarkdown + '</div>');
    assert.equal(surface.pasteMarkdown(multiEvent), true);
    assert.equal(multiEvent.defaultPrevented, true);
    const contentNodes = editor.getJSON().content;
    const meaningfulNodes = contentNodes.filter((n, i) => !(i === contentNodes.length - 1 && n.type === 'paragraph' && !(n.content || []).length));
    assert.deepStrictEqual(meaningfulNodes.map(n => n.type), ['heading', 'table', 'bulletList', 'orderedList', 'horizontalRule', 'codeBlock']);

    // Check CJK bold inside bulletList item
    const bulletText = JSON.stringify(editor.getJSON().content[2]);
    assert(bulletText.includes('"type":"bold"') && bulletText.includes('关键任务：') && bulletText.includes('（含边界）'), bulletText);

    // Check nested ordered list structure
    const ordered = editor.getJSON().content[3];
    assert.equal(ordered.content[0].content[1].type, 'orderedList');

    // Serialize + reopen round-trip
    const saveCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
    const serialized = saveCodec.serialize(editor.getJSON());
    assert(serialized.includes('## 项目里程碑'));
    assert(serialized.includes('| :--- | :---: | ---: |'));
    assert(serialized.includes('**关键任务：**'));
    assert(serialized.includes('**（含边界）**'));
    assert(serialized.includes('---'));
    assert(serialized.includes('```js\nconst status = "ready";\n```'));

    const reopenCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
    const reopenedHtml = reopenCodec.parse(serialized);
    const reopenHost = dom.window.document.createElement('div');
    reopenHost.innerHTML = reopenedHtml;
    const reopenedJson = parser.parse(reopenHost).toJSON();
    assert.deepStrictEqual(reopenedJson.content.map(n => n.type), ['heading', 'table', 'bulletList', 'orderedList', 'horizontalRule', 'codeBlock']);

    // Single-step Cmd+Z undo reverts the whole multi-block paste
    assert.equal(editor.commands.undo(), true);
    assert.deepStrictEqual(editor.getJSON().content.map(n => n.type), ['paragraph']);
    assert.equal(editor.getText(), '');

    // 2. Single-paragraph inline paste inside non-empty paragraph does NOT split paragraph
    editor.commands.setContent('<p>前缀后缀</p>');
    editor.commands.setTextSelection(3);
    const inlineEvent = pasteEvent('**中文：**');
    assert.equal(surface.pasteMarkdown(inlineEvent), true);
    assert.equal(editor.getJSON().content.length, 1, 'inline paste must not split paragraph');
    assert.equal(editor.getText(), '前缀中文：后缀');

    // 3. Paste inside codeBlock must be bypassed
    editor.commands.setContent('<pre><code>const a = 1;</code></pre>');
    editor.commands.setTextSelection(2);
    const codeEvent = pasteEvent('## 不应解析为标题\n\n**加粗**');
    assert.equal(surface.pasteMarkdown(codeEvent), false);
    assert.equal(codeEvent.defaultPrevented, false);

    // 4. Opened whitespace-only or existing file replaced by multi-block paste preserves block separation and omits redundant fe-table-meta
    for (const initialSource of ['\n', '# 旧标题\n\n旧正文\n']) {
      const openCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
      const initialHtml = openCodec.parse(initialSource);
      const replaceEditor = new Editor({
        element: dom.window.document.createElement('div'),
        extensions: editorExtensions({ metadataCache: { getFirstLinkpathDest: () => null } }, 'note.md'),
        content: initialHtml || '<p></p>',
        injectCSS: false,
      });
      openCodec.bind(replaceEditor.getJSON());
      const replaceSurface = Object.create(VisualSurface.prototype);
      replaceSurface.root = dom.window.document.createElement('div');
      replaceSurface.path = 'note.md';
      replaceSurface.editor = replaceEditor;

      replaceEditor.commands.selectAll();
      const replaceEvent = pasteEvent(syntheticMarkdown, '');
      assert.equal(replaceSurface.pasteMarkdown(replaceEvent), true);
      const saved = openCodec.serialize(replaceEditor.getJSON());
      assert(!saved.includes('旧标题') && !saved.includes('旧正文'), saved);
      assert(!saved.includes('fe-table-meta') && !saved.includes('jdoc:table'), `standard GFM table should not emit table metadata:\n${saved}`);
      assert(saved.includes('## 项目里程碑\n\n| 阶段 |'), saved);
      assert(saved.includes('\n\n---\n\n```js'), saved);

      const checkCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
      const checkHost = dom.window.document.createElement('div');
      checkHost.innerHTML = checkCodec.parse(saved);
      const checkJson = parser.parse(checkHost).toJSON();
      assert.deepStrictEqual(checkJson.content.map(n => n.type), ['heading', 'table', 'bulletList', 'orderedList', 'horizontalRule', 'codeBlock']);
      replaceEditor.destroy();
    }

    // 5. Per-cell alignment override differing from column GFM alignment emits unified jdoc:table comment
    {
      const overrideSource = '| A | B |\n| :--- | :--- |\n| 1 | 2 |\n';
      const overrideCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
      const overrideHost = dom.window.document.createElement('div');
      overrideHost.innerHTML = overrideCodec.parse(overrideSource);
      const overrideJson = parser.parse(overrideHost).toJSON();
      overrideCodec.bind(overrideJson);
      const editedTable = structuredClone(overrideJson);
      editedTable.content[0].content[1].content[0].attrs.sourceTextAlign = 'right';
      const out = overrideCodec.serialize(editedTable);
      assert(out.includes('<!-- jdoc:table '), out);
      assert(!out.includes('fe-table-meta'), out);
      assert(out.includes('"1:0":{"a":"right"}'), out);
    }

    // 6. Converged empty paragraph & unified table metadata round-trip + legacy backward compatibility
    {
      const emptyCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
      const emptyDoc = { type: 'doc', content: [
        { type: 'paragraph', content: [{ type: 'text', text: '上一段' }] },
        { type: 'paragraph', content: [] },
        { type: 'paragraph', content: [{ type: 'text', text: '下一段' }] },
      ] };
      const emptyMd = emptyCodec.serialize(emptyDoc);
      assert(emptyMd.includes('上一段\n\n<p><br></p>\n\n下一段'), emptyMd);
      assert(!emptyMd.includes('fe-source-empty'), emptyMd);

      for (const emptySample of [emptyMd, '上一段\n\n<p class="fe-source-empty"><br></p>\n\n下一段\n']) {
        const reopen = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
        const host = dom.window.document.createElement('div');
        host.innerHTML = reopen.parse(emptySample);
        const parsed = parser.parse(host).toJSON();
        assert.equal(parsed.content.length, 3, emptySample);
        assert.equal(parsed.content[1].type, 'paragraph');
      }

      const unifiedTableCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
      const tableDoc = {
        type: 'doc',
        content: [{
          type: 'table',
          content: [
            { type: 'tableRow', content: [
              { type: 'tableCell', attrs: { colwidth: [180] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] },
              { type: 'tableCell', attrs: { colwidth: [220] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] },
            ] },
            { type: 'tableRow', content: [
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }] },
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '2' }] }] },
            ] },
          ],
        }],
      };
      const tableMd = unifiedTableCodec.serialize(tableDoc);
      assert(tableMd.includes('<!-- jdoc:table {"w":[180,220],"hr":false} -->\n| A | B |'), tableMd);
      assert(!tableMd.includes('fe-table-meta') && !tableMd.includes('fe-table-widths'), tableMd);

      for (const tableSample of [tableMd, '<!-- fe-table-meta:{"hr":false} -->\n<!-- fe-table-widths:[180,220] -->\n| A | B |\n| --- | --- |\n| 1 | 2 |\n']) {
        const reopenTable = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
        const host = dom.window.document.createElement('div');
        host.innerHTML = reopenTable.parse(tableSample);
        const parsed = parser.parse(host).toJSON();
        const firstRow = parsed.content[0].content[0];
        assert.equal(firstRow.content[0].type, 'tableCell');
        assert.deepStrictEqual(firstRow.content[0].attrs.colwidth, [180]);
        assert.deepStrictEqual(firstRow.content[1].attrs.colwidth, [220]);
      }
    }

    // 7. Table cells with inline code containing <br>, callouts, or columns markers do not split or trigger preservedBlock/callout
    {
      const docTableSource = [
        '| 功能 | 写法 | 多行说明 |',
        '| --- | --- | --- |',
        '| 空段落 | `<p><br></p>` 与 `<p class="fe-source-empty"><br></p>` | 第一行<br>第二行 |',
        '| Callout | `> [!jdoc-light-gray\\|icon\\|text:#...] 标题` | `%% col-start %%` |',
        '',
      ].join('\n');
      const docCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
      const html = docCodec.parse(docTableSource);
      assert(!html.includes('data-fe-preserved'), html);
      assert(!html.includes('data-fe-callout'), html);
      assert(html.includes('&lt;p&gt;&lt;br&gt;&lt;/p&gt;'), html);
      assert(html.includes('&gt; [!jdoc-light-gray|icon|text:#...] 标题'), html);
      const host = dom.window.document.createElement('div');
      host.innerHTML = html;
      const docJson = parser.parse(host).toJSON();
      docCodec.bind(docJson);
      const row1 = docJson.content[0].content[1];
      assert.equal(row1.content[2].content.length, 2, 'non-code <br> must still split cell into 2 paragraphs');
      assert.equal(docCodec.serialize(docJson), docTableSource);
    }

    editor.destroy();
    console.log('PASS external Markdown paste, CJK bold, single-step undo, codeBlock bypass, and round-trip');
  } finally {
    for (const [k, d] of Object.entries(prevGlobals)) {
      if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
    }
  }
}

console.log('PASS visual Markdown source preservation and write-back suite');
