const assert = require('node:assert/strict');
const Module = require('node:module');
const { JSDOM } = require('jsdom');
const { getSchema, Editor } = require('@tiptap/core');
const { DOMParser } = require('@tiptap/pm/model');
const originalLoad = Module._load;
Module._load = function(request, parent, main) {
  if (request === 'obsidian') return { setIcon() {}, normalizePath: value => value.replace(/\/+/g, '/') };
  return originalLoad.call(this, request, parent, main);
};
const { DocumentCodec } = require('../src/visual-editor/codec');
const { editorExtensions } = require('../src/visual-editor/schema');
const { emptyScene, parseScene, BoardDocument, createBoard } = require('../src/board/document');
Module._load = originalLoad;

const dom = new JSDOM('<!doctype html><body></body>');
const parser = DOMParser.fromSchema(getSchema(editorExtensions({}, '学习/笔记.md')));
const codec = new DocumentCodec(dom.window.document);
const source = '前文\n\n![[学习/assets/笔记 画板.excalidraw]]\n\n后文\n';
const host = dom.window.document.createElement('div');
host.innerHTML = codec.parse(source);
const json = parser.parse(host).toJSON(); codec.bind(json);
assert.equal(json.content[1].type, 'board');
assert.equal(json.content[1].attrs.src, '学习/assets/笔记 画板.excalidraw');
assert.equal(codec.serialize(json), source);
json.content[2].content[0].text = '修改后的正文';
assert.equal(codec.serialize(json), source.replace('后文', '修改后的正文'));
assert.equal(codec.render({ type: 'board', attrs: { src: 'assets/新画板.excalidraw' } }), '![[assets/新画板.excalidraw]]');
console.log('PASS board references round-trip without altering surrounding Markdown');

// Loading a saved board constructs its NodeView before editor.view is available.
const previous = Object.fromEntries(['window', 'document', 'navigator', 'Node', 'HTMLElement', 'getComputedStyle'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
try {
  for (const key of Object.keys(previous)) Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? dom.window : key === 'document' ? dom.window.document : dom.window[key] });
  const app = { vault: { configDir: '.obsidian', adapter: { getResourcePath: () => 'about:blank' }, getFileByPath: () => null }, metadataCache: { getFirstLinkpathDest: () => null } };
  const editor = new Editor({ element: document.createElement('div'), extensions: editorExtensions(app, 'note.md'), content: '<section data-fe-board="assets/test.excalidraw"></section>', injectCSS: false });
  assert.equal(editor.view.dom.querySelector('iframe').title, 'Excalidraw 画板');
  const controllers = editor.storage.board.controllers;
  assert.equal(controllers.size, 1);
  editor.destroy();
  assert.equal(controllers.size, 0);
  console.log('PASS a saved board mounts during editor construction and releases its controllers');
} finally {
  for (const [key, descriptor] of Object.entries(previous)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
}

(async () => {
  const encode = value => JSON.stringify({ ...emptyScene(), elements: [{ id: value }] }, null, 2) + '\n';
  let disk = encode('initial'), release, delay = false;
  const recovery = new Map();
  const file = { path: 'assets/test.excalidraw', extension: 'excalidraw' };
  const app = { vault: {
    configDir: '.obsidian', on() { return {}; }, read: async () => disk,
    process: async (_, updater) => { if (delay) { delay = false; await new Promise(resolve => { release = resolve; }); } disk = updater(disk); },
    adapter: { exists: async () => true, write: async (path, content) => recovery.set(path, content) },
  } };
  const session = new BoardDocument(app, file); await session.ready;
  delay = true; session.stage(encode('first'), 'a');
  const saving = session.flush();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  session.stage(encode('latest'), 'a'); release(); await saving;
  assert.equal(parseScene(disk).elements[0].id, 'latest');
  console.log('PASS edits arriving during a save are drained to the latest scene');

  session.stage(encode('local'), 'a'); disk = encode('external');
  await assert.rejects(session.flush(), /别处发生修改/);
  assert.equal(parseScene(disk).elements[0].id, 'external');
  assert.equal(parseScene([...recovery.values()][0]).elements[0].id, 'local');
  console.log('PASS external edits are preserved and the unsaved local scene gets a recovery copy');

  const files = new Map([['学习/assets', {}], ['学习/assets/笔记 画板.excalidraw', {}]]);
  const created = await createBoard({ vault: {
    getAbstractFileByPath: path => files.get(path),
    create: async (path, content) => { files.set(path, content); return { path }; },
  } }, { parent: { path: '学习' }, basename: '笔记' });
  assert.equal(created.path, '学习/assets/笔记 画板 1.excalidraw');
  assert.equal(parseScene(files.get(created.path)).elements.length, 0);
  assert.throws(() => parseScene('{"type":"other","elements":[]}'));
  console.log('PASS new boards use the note assets folder and never replace an existing file');
})().catch(error => { console.error(error); process.exitCode = 1; });
