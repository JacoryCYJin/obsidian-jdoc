const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (request, parent, main) {
  if (request === 'obsidian') return { Notice: class {} };
  return originalLoad.call(this, request, parent, main);
};
const { AttachmentRelocator, attachmentFolder, references, resolveReference, rewriteReferences } = require('../src/attachments/relocation');
Module._load = originalLoad;

function environment() {
  const files = new Map(), views = [], listeners = {}, cleanup = [], trashed = [];
  function refresh() {
    for (const folder of files.values()) if (folder.children) folder.children = [];
    for (const file of files.values()) {
      const parent = files.get(file.path.split('/').slice(0, -1).join('/'));
      if (parent?.children) parent.children.push(file);
    }
  }
  function folder(path) {
    if (files.has(path)) return files.get(path);
    const parent = path.split('/').slice(0, -1).join('/'); if (parent) folder(parent);
    const file = { path, name: path.split('/').at(-1), children: [] }; files.set(path, file); refresh(); return file;
  }
  function add(path, text = '') {
    const parent = path.split('/').slice(0, -1).join('/'); if (parent) folder(parent);
    const name = path.split('/').at(-1), file = { path, name, extension: name.split('.').at(-1), text, bytes: Buffer.from(text) };
    files.set(path, file); refresh(); return file;
  }
  const app = {
    vault: {
      on: (event, callback) => { listeners[event] = callback; return {}; },
      getAbstractFileByPath: path => files.get(path) || null,
      getMarkdownFiles: () => [...files.values()].filter(f => f.extension === 'md'),
      getFiles: () => [...files.values()].filter(f => !f.children),
      createFolder: async path => { if (files.has(path)) throw Error('exists'); return folder(path); },
      read: async file => file.text,
      readBinary: async file => file.bytes,
      createBinary: async (path, bytes) => { if (files.has(path)) throw Error('exists'); const file = add(path); file.bytes = Buffer.from(bytes); return file; },
      rename: async (file, path) => {
        if (files.has(path)) throw Error('exists');
        const old = file.path;
        files.delete(old); file.path = path; file.name = path.split('/').at(-1); files.set(path, file); refresh();
        listeners.rename?.(file, old);
      },
      process: async (file, update) => { file.text = update(file.text); },
      trash: async file => { assert(!file.children?.length); files.delete(file.path); trashed.push(file); refresh(); },
    },
    metadataCache: {
      resolvedLinks: {},
      getFirstLinkpathDest: (target, source) => {
        const path = require('node:path').posix;
        return files.get(target) || files.get(path.normalize(path.join(path.dirname(source), target)))
          || [...files.values()].find(f => f.name === target) || null;
      },
    },
    workspace: { iterateAllLeaves: callback => views.forEach(view => callback({ view })) },
  };
  const plugin = { app, registerEvent() {}, register: callback => cleanup.push(callback) };
  return { app, plugin, files, views, listeners, cleanup, add, folder, trashed, manager: new AttachmentRelocator(plugin) };
}

(async () => {
  assert.equal(attachmentFolder('学习/A.md'), 'assets/学习/A');
  assert.equal(attachmentFolder('A.md'), 'assets/A');
  const syntax = '![说明](<assets/学习/A/a b.png> "标题")\n![[assets/学习/A/a b.png|120]]\n<img src="assets/学习/A/a%20b.png" width="200">\n[文档](obsidian://open?file=assets%2F学习%2FA%2Fa%20b.png&vault=test)\n[图]: assets/学习/A/a%20b.png\n`![[assets/学习/A/code.png]]`\n```md\n![[assets/学习/A/example.png]]\n```\n<!-- ![[assets/学习/A/comment.png]] -->';
  const refs = references(syntax);
  assert.equal(refs.length, 5);
  const rewritten = rewriteReferences(syntax, refs.map(ref => ({ ...ref, filePath: 'old' })), new Map([['old', 'assets/学习/B/a b.png']]));
  assert(rewritten.includes('![[assets/学习/B/a b.png|120]]'));
  assert(rewritten.includes('width="200"'));
  assert(rewritten.includes('a%20b.png> "标题"'));
  assert(rewritten.includes('&vault=test'));
  assert(rewritten.includes('`![[assets/学习/A/code.png]]`'));
  assert(rewritten.includes('![[assets/学习/A/example.png]]'));
  assert.equal(references('![[assets/A/x.png]]\n')[0].target, 'assets/A/x.png');
  assert.equal(references('[PDF](obsidian://open?file=assets%2FA%23B%2Fa.pdf)')[0].target, 'assets/A#B/a.pdf');
  console.log('PASS attachment reference formats, aliases, sizes, URL encoding and code/comment preservation');

  // Rename/move a note, collide with an existing destination, and leave unused files alone.
  {
    const e = environment();
    const old = 'assets/学习/A', dest = 'assets/工作/B';
    const asset = e.add(old + '/image.png', 'original bytes');
    e.add(old + '/unused.png', 'unused'); e.add(dest + '/image.png', 'destination bytes');
    const note = e.add('工作/B.md', '![[assets/学习/A/image.png|200]]\n正文不变');
    await e.manager.relocate(note, ['学习/A.md']);
    assert.equal(asset.path, dest + '/image-1.png');
    assert.equal(note.text, '![[assets/工作/B/image-1.png|200]]\n正文不变');
    assert.equal(e.files.get(dest + '/image.png').text, 'destination bytes');
    assert(e.files.has(old + '/unused.png'));
    console.log('PASS note rename + cross-folder move, collision protection and unused attachment preservation');
  }
  // Share an attachment from Markdown and Canvas: copy, do not break the other owners.
  {
    const e = environment(); const asset = e.add('assets/A/shared.png', 'shared bytes');
    const other = e.add('Other.md', '[图片](assets/A/shared.png)');
    e.add('board.canvas', JSON.stringify({ nodes: [{ type: 'file', file: asset.path }] }));
    const note = e.add('B.md', '![[assets/A/shared.png]]');
    await e.manager.relocate(note, ['A.md']);
    assert.equal(asset.path, 'assets/A/shared.png'); assert.equal(other.text, '[图片](assets/A/shared.png)');
    assert.deepEqual(e.files.get('assets/B/shared.png').bytes, asset.bytes);
    assert.equal(note.text, '![[assets/B/shared.png]]');
    console.log('PASS shared Markdown/Canvas attachments keep originals and receive an independent copy');
  }
  // Shared only by Canvas, independent of Markdown caches.
  {
    const e = environment(); const asset = e.add('assets/A/a.pdf', 'pdf');
    e.add('board.canvas', JSON.stringify({ nodes: [{ file: asset.path }] }));
    const note = e.add('B.md', '[[assets/A/a.pdf|PDF]]');
    await e.manager.relocate(note, ['A.md']);
    assert(e.files.has('assets/A/a.pdf')); assert(e.files.has('assets/B/a.pdf'));
  }
  // Unsaved references in another open editor protect shared originals too.
  {
    const e = environment(); e.add('assets/A/a.png', 'bytes');
    const other = e.add('Other.md', '尚未保存图片引用');
    e.views.push({ file: other, surface: { serialize: () => '![[assets/A/a.png]]' } });
    const note = e.add('B.md', '![[assets/A/a.png]]');
    await e.manager.relocate(note, ['A.md']);
    assert(e.files.has('assets/A/a.png')); assert(e.files.has('assets/B/a.png'));
    console.log('PASS unsaved references in other open editors protect shared files');
  }
  // A late edit must cancel the rewrite and roll back moved/copied attachments.
  {
    const e = environment(); const asset = e.add('assets/A/a.png', 'bytes');
    const note = e.add('B.md', '![[assets/A/a.png]]');
    e.app.vault.process = async (file, update) => { file.text += '\n新的编辑'; file.text = update(file.text); };
    await assert.rejects(e.manager.relocate(note, ['A.md']), /笔记内容变化/);
    assert.equal(asset.path, 'assets/A/a.png'); assert(!e.files.has('assets/B/a.png'));
    assert.equal(note.text, '![[assets/A/a.png]]\n新的编辑');
    console.log('PASS late content changes cancel relocation and restore original files');
  }
  // Canvas text nodes count as references, not just Canvas file nodes.
  {
    const e = environment(); e.add('assets/A/a.png', 'bytes');
    e.add('board.canvas', JSON.stringify({ nodes: [{ type: 'text', text: '![[assets/A/a.png]]' }] }));
    const note = e.add('B.md', '![[assets/A/a.png]]');
    await e.manager.relocate(note, ['A.md']);
    assert(e.files.has('assets/A/a.png')); assert(e.files.has('assets/B/a.png'));
  }
  // Failure halfway through a batch restores earlier moves and keeps source intact.
  {
    const e = environment(); const a = e.add('assets/A/a.png', 'a'); e.add('assets/A/b.png', 'b');
    const note = e.add('B.md', '![[assets/A/a.png]]\n![[assets/A/b.png]]');
    const rename = e.app.vault.rename;
    e.app.vault.rename = async (file, target) => { if (target === 'assets/B/b.png') throw Error('disk failure'); return rename(file, target); };
    await assert.rejects(e.manager.relocate(note, ['A.md']), /disk failure/);
    assert.equal(a.path, 'assets/A/a.png'); assert(!e.files.has('assets/B/a.png'));
    assert.equal(note.text, '![[assets/A/a.png]]\n![[assets/A/b.png]]');
    console.log('PASS partial file-operation failures roll back without rewriting the note');
  }
  // Copied shared attachments also roll back without removing their originals.
  {
    const e = environment(); const asset = e.add('assets/A/a.png', 'shared');
    e.add('Other.md', '![[assets/A/a.png]]'); const note = e.add('B.md', '![[assets/A/a.png]]');
    e.app.vault.process = async () => { throw Error('write failed'); };
    await assert.rejects(e.manager.relocate(note, ['A.md']), /write failed/);
    assert.equal(asset.path, 'assets/A/a.png'); assert(!e.files.has('assets/B/a.png'));
    assert.equal(note.text, '![[assets/A/a.png]]');
  }
  // If another plugin already moved and rewrote the attachment, leave it alone.
  {
    const e = environment(); const asset = e.add('assets/B/a.png', 'bytes'); const note = e.add('B.md', '![[assets/B/a.png]]');
    await e.manager.relocate(note, ['A.md']);
    assert.equal(asset.path, 'assets/B/a.png'); assert.equal(note.text, '![[assets/B/a.png]]');
  }
  // Flush current edits, lock the visual editor during relocation, then refresh links.
  {
    const e = environment(); e.add('assets/A/a.png', 'bytes'); const note = e.add('B.md', '![[assets/A/a.png]]');
    let saved = false, refreshed = '', editable = true;
    const editor = { get isEditable() { return editable; }, setEditable(value) { editable = value; } };
    const view = { file: note, surface: { editor, dirty: true }, pendingSave: setTimeout(() => {}, 10000),
      save: async () => { assert.equal(editable, false); note.text += '\n未保存的文字'; view.surface.dirty = false; saved = true; },
      setViewData: source => { assert(saved); refreshed = source; }, getEphemeralState: () => ({ scroll: 80 }),
      setEphemeralState: state => assert.equal(state.scroll, 80),
    };
    e.views.push(view); await e.manager.relocate(note, ['A.md']);
    assert.equal(refreshed, '![[assets/B/a.png]]\n未保存的文字'); assert.equal(editable, true); assert.equal(view.pendingSave, null);
    console.log('PASS visual editor flush/lock/refresh preserves pending text and restores editability');
  }
  // A dirty/conflicting view must prevent any file movement.
  {
    const e = environment(); const asset = e.add('assets/A/a.png', 'bytes'); const note = e.add('B.md', '![[assets/A/a.png]]');
    let editable = true; const editor = { isEditable: true, setEditable(value) { editable = value; } };
    e.views.push({ file: note, surface: { editor, dirty: true }, save: async () => { throw Error('conflict'); } });
    await assert.rejects(e.manager.relocate(note, ['A.md']), /conflict/);
    assert.equal(asset.path, 'assets/A/a.png'); assert.equal(editable, true);
  }
  // Folder events cover descendants; rapid consecutive note renames use the final path.
  {
    const e = environment(); e.manager.register();
    e.add('assets/旧/A/a.png', 'a'); e.add('assets/旧/子/B/b.png', 'b');
    const a = e.add('新/A.md', '![[assets/旧/A/a.png]]'), b = e.add('新/子/B.md', '![[assets/旧/子/B/b.png]]');
    e.listeners.rename(e.files.get('新'), '旧'); await e.manager.drain();
    assert.equal(a.text, '![[assets/新/A/a.png]]'); assert.equal(b.text, '![[assets/新/子/B/b.png]]');
    e.add('assets/X/c.png', 'c'); const c = e.add('Y.md', '![[assets/X/c.png]]');
    e.manager.schedule(c, 'X.md'); await e.app.vault.rename(c, 'Z.md'); await e.manager.drain();
    assert.equal(c.text, '![[assets/Z/c.png]]');
    e.cleanup.forEach(fn => fn()); assert.equal(e.manager.stopped, true); assert.equal(e.manager.pending.size, 0);
    console.log('PASS folder descendants, rapid renames and lifecycle cleanup');
  }
  // Explicit relative paths resolve against the original location after a note moves.
  {
    const e = environment(); e.add('assets/旧/A/a.png', 'bytes');
    const note = e.add('新/B.md', '![图](../assets/旧/A/a.png)');
    await e.manager.relocate(note, ['旧/A.md']);
    assert(note.text.includes('assets/%E6%96%B0/B/a.png'));
    assert(resolveReference(e.app, references(note.text)[0], [note.path]));
  }
  // Rename again while a copy is awaiting I/O: retry from the original location.
  {
    const e = environment(); e.manager.register();
    e.add('assets/A/a.png', 'bytes'); e.add('Other.md', '![[assets/A/a.png]]');
    const note = e.add('B.md', '![[assets/A/a.png]]');
    const read = e.app.vault.readBinary; let changed = false;
    e.app.vault.readBinary = async file => {
      if (!changed) { changed = true; await e.app.vault.rename(note, 'C.md'); }
      return read(file);
    };
    e.manager.schedule(note, 'A.md'); await e.manager.drain(); await e.manager.drain();
    assert.equal(note.text, '![[assets/C/a.png]]');
    assert(e.files.has('assets/A/a.png')); assert(!e.files.has('assets/B/a.png'));
    e.cleanup.forEach(fn => fn());
    console.log('PASS a rename during attachment I/O retries against the final note path');
  }
  console.log('JDOC_ATTACHMENT_RELOCATION_TESTS_OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
