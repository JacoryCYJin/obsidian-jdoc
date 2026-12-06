const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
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
const { boardExtension, resolveBoardFile, resolveBoardAssetPath } = require('../src/board/extension');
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
  assert.equal(editor.view.dom.querySelector('iframe'), null);
  assert.ok(editor.view.dom.querySelector('.fe-rich-board-canvas'));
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

  // Verify direct-mount build compliance: no iframe/srcdoc in extension.js, no !important in dist/styles.css, syntax-valid dist/main.js, and fonts-only dist/board.
  const rootDir = path.resolve(__dirname, '..');
  const extSource = fs.readFileSync(path.join(rootDir, 'src', 'board', 'extension.js'), 'utf8');
  assert(!/\biframe\b|\bsrcdoc\b/i.test(extSource), 'src/board/extension.js must not use iframe or srcdoc');
  const distStylesPath = path.join(rootDir, 'dist', 'styles.css');
  const distMainPath = path.join(rootDir, 'dist', 'main.js');
  const distBoardDir = path.join(rootDir, 'dist', 'board');
  assert(fs.existsSync(distStylesPath), 'dist/styles.css must exist');
  assert(!fs.readFileSync(distStylesPath, 'utf8').includes('!important'), 'dist/styles.css must not contain !important');
  assert(fs.existsSync(distMainPath), 'dist/main.js must exist');
  execFileSync(process.execPath, ['--check', distMainPath]);
  assert(fs.existsSync(path.join(distBoardDir, 'fonts')), 'dist/board/fonts must exist');
  assert(!fs.existsSync(path.join(distBoardDir, 'index.html')), 'obsolete dist/board/index.html must be removed');
  assert(!fs.existsSync(path.join(distBoardDir, 'editor.js')), 'obsolete dist/board/editor.js must be removed');
  console.log('PASS direct-mount build compliance (no iframe/srcdoc, no !important, valid dist/main.js, fonts-only dist/board)');

  // Verify URL-decoded file fallback and assetPath resolution.
  const boardFile = { path: '学习/assets/a b.excalidraw', extension: 'excalidraw' };
  const resolved = resolveBoardFile({
    vault: { getFileByPath: p => (p === '学习/assets/a b.excalidraw' ? boardFile : null) },
    metadataCache: { getFirstLinkpathDest: () => null },
  }, '学习/assets/a%20b.excalidraw', '学习/note.md');
  assert.equal(resolved, boardFile);
  assert.equal(
    resolveBoardAssetPath({ vault: { configDir: '.obsidian', adapter: { getResourcePath: p => `app://vault/${p}?t=1` } } }),
    'app://vault/.obsidian/plugins/jdoc/board/',
  );
  console.log('PASS URL-decoded board file lookup and assetPath resolution');

  // Verify direct container mount lifecycle, edit/view gating, synchronous flush snapshot, theme sync, click-outside exit, and destroy cleanup.
  const prevGlobals = Object.fromEntries(['window', 'document', 'navigator', 'Node', 'HTMLElement', 'getComputedStyle'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    for (const k of Object.keys(prevGlobals)) {
      Object.defineProperty(globalThis, k, { configurable: true, value: k === 'window' ? dom.window : k === 'document' ? dom.window.document : dom.window[k] });
    }
    const multiScene = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      source: 'JDoc',
      elements: [
        { id: 'r1', type: 'rectangle', x: 10, y: 20, width: 100, height: 60 },
        { id: 'a1', type: 'arrow', x: 110, y: 50, width: 80, height: 0 },
        { id: 't1', type: 'text', x: 25, y: 35, text: '示例文本' },
      ],
      appState: { viewBackgroundColor: '#ffffff', gridSize: null },
      files: {},
    }, null, 2) + '\n';
    let processCount = 0;
    let diskContent = multiScene;
    const mockApp = {
      vault: {
        configDir: '.obsidian',
        on: () => ({}),
        offref: () => {},
        read: async () => diskContent,
        process: async (_file, updater) => { processCount++; diskContent = updater(diskContent); },
        getFileByPath: p => (p === boardFile.path ? boardFile : null),
        adapter: { getResourcePath: p => `app://vault/${p}?t=1` },
      },
      metadataCache: { getFirstLinkpathDest: () => null },
    };

    const mountCalls = [];
    const updateCalls = [];
    let snapshotSource = multiScene;
    let destroyedCount = 0;
    const fakeMount = (container, opts) => {
      mountCalls.push({ container, opts });
      return {
        update: next => updateCalls.push(next),
        updateScene: () => {},
        getSnapshot: () => snapshotSource,
        destroy: () => { destroyedCount++; },
      };
    };

    const mount = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(mount);
    const exts = editorExtensions(mockApp, '学习/note.md').filter(ext => ext.name !== 'board');
    exts.push(boardExtension(mockApp, '学习/note.md', { mountBoard: fakeMount }));
    const editor = new Editor({
      element: mount,
      extensions: exts,
      content: '<section data-fe-board="学习/assets/a%20b.excalidraw"></section>',
      injectCSS: false,
    });

    await new Promise(resolve => setImmediate(resolve));
    assert.equal(mount.querySelector('iframe'), null);
    const canvasHost = mount.querySelector('.fe-rich-board-canvas');
    assert.ok(canvasHost, '.fe-rich-board-canvas must exist');
    assert.equal(mountCalls.length, 1);
    assert.equal(mountCalls[0].container, canvasHost);
    assert.equal(mountCalls[0].opts.assetPath, 'app://vault/.obsidian/plugins/jdoc/board/');
    assert.equal(mountCalls[0].opts.scene.elements.length, 3);
    assert.deepEqual(mountCalls[0].opts.scene.elements.map(e => e.id), ['r1', 'a1', 't1']);

    const statusBtn = mount.querySelector('.fe-rich-board-status');
    const editBtn = mount.querySelector('.fe-rich-board-edit');
    assert.equal(editBtn.disabled, false);
    assert.equal(statusBtn.textContent, '已保存');
    assert.equal(processCount, 0, 'opening board must not write disk');
    assert.equal(diskContent, multiScene);

    // onActivate enters editing mode; onChange stages changes; theme MutationObserver syncs theme
    mountCalls[0].opts.onActivate();
    assert.equal(editBtn.textContent, '完成编辑');
    assert.equal(updateCalls.at(-1).editing, true);

    dom.window.document.body.classList.add('theme-dark');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(updateCalls.at(-1).theme, 'dark');
    dom.window.document.body.classList.remove('theme-dark');

    const editedScene = JSON.stringify({
      ...JSON.parse(multiScene),
      elements: [...JSON.parse(multiScene).elements, { id: 'r2', type: 'rectangle', x: 50, y: 50, width: 40, height: 40 }],
    }, null, 2) + '\n';
    snapshotSource = editedScene;
    mountCalls[0].opts.onChange(editedScene);
    assert.equal(statusBtn.textContent, '保存中…');

    // Click outside exits edit mode and flushes snapshot to disk
    const outsideEl = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(outsideEl);
    outsideEl.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(editBtn.textContent, '编辑画板');
    assert.equal(parseScene(diskContent).elements.length, 4);

    // controller.flush() synchronously grabs latest snapshot and persists it
    const flushedScene = JSON.stringify({
      ...JSON.parse(editedScene),
      elements: [...JSON.parse(editedScene).elements, { id: 'r3', type: 'rectangle', x: 90, y: 90, width: 30, height: 30 }],
    }, null, 2) + '\n';
    snapshotSource = flushedScene;
    await Promise.all([...editor.storage.board.controllers].map(ctrl => ctrl.flush()));
    assert.equal(parseScene(diskContent).elements.length, 5);

    editor.destroy();
    assert.equal(destroyedCount, 1);
    outsideEl.remove();
    mount.remove();
    console.log('PASS direct container mount lifecycle, synchronous flush, theme sync, click-outside exit, and multi-element preservation');
  } finally {
    for (const [k, d] of Object.entries(prevGlobals)) {
      if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
