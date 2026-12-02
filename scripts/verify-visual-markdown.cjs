const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const Module = require('node:module');
const { getSchema } = require('@tiptap/core');
const { DOMParser } = require('@tiptap/pm/model');

const originalLoad = Module._load;
Module._load = function(request, parent, main) {
  if (request === 'obsidian') return { setIcon() {} };
  return originalLoad.call(this, request, parent, main);
};
const { DocumentCodec } = require('../src/visual-editor/codec');
const { editorExtensions } = require('../src/visual-editor/schema');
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
console.log('PASS visual Markdown source preservation and write-back suite');
