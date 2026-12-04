const { normalizePath } = require('obsidian');

const documents = new WeakMap();
function emptyScene() {
  return { type: 'excalidraw', version: 2, source: 'JDoc', elements: [], appState: { viewBackgroundColor: '#ffffff', gridSize: null }, files: {} };
}
function parseScene(source) {
  const value = JSON.parse(source);
  if (value?.type !== 'excalidraw' || !Array.isArray(value.elements) || !value.appState || typeof value.appState !== 'object' || Array.isArray(value.appState)) {
    throw new Error('文件不是有效的 Excalidraw 画板。');
  }
  return { ...value, files: value.files || {} };
}
async function createBoard(app, sourceFile) {
  const parent = sourceFile.parent?.path;
  const folder = normalizePath(`${parent && parent !== '/' ? parent + '/' : ''}assets`);
  if (!app.vault.getAbstractFileByPath(folder)) {
    try { await app.vault.createFolder(folder); }
    catch (error) { if (!app.vault.getAbstractFileByPath(folder)) throw error; }
  }
  const title = `${sourceFile.basename.replace(/[\\/:*?"<>|\[\]#]/g, '-') || '文档'} 画板`;
  let path = `${folder}/${title}.excalidraw`, index = 1;
  while (app.vault.getAbstractFileByPath(path)) path = `${folder}/${title} ${index++}.excalidraw`;
  return app.vault.create(path, JSON.stringify(emptyScene(), null, 2) + '\n');
}

// One save queue per file, shared by all its embedded editors.
class BoardDocument {
  constructor(app, file, onIdle = null) {
    this.app = app; this.file = file; this.listeners = new Set(); this.queue = Promise.resolve();
    this.onIdle = onIdle;
    this.source = null; this.latest = null; this.error = null; this.timer = null;
    this.ready = app.vault.read(file).then(source => { parseScene(source); this.source = this.latest = source; });
    this.event = app.vault.on('modify', changed => {
      if (changed === file) void this.reload().catch(error => this.fail(error));
    });
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        clearTimeout(this.timer);
        void this.flush().then(() => {
          if (!this.listeners.size && this.onIdle) {
            this.app.vault.offref(this.event); this.onIdle();
          }
        }).catch(() => {});
      }
    };
  }
  notify(origin = null) {
    for (const listener of this.listeners) listener({ source: this.latest, error: this.error, saving: this.latest !== this.source, origin });
  }
  stage(source, origin) {
    parseScene(source);
    if (source === this.latest) return;
    this.latest = source;
    this.notify(origin);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush().catch(() => {}), 400);
  }
  async reload() {
    await this.ready;
    // Wait for our pending writes before interpreting Vault modify notifications.
    await this.queue.catch(() => {});
    const disk = await this.app.vault.read(this.file);
    if (disk === this.source || disk === this.latest) return;
    parseScene(disk);
    if (this.latest !== this.source) {
      await this.fail(new Error('画板在别处发生修改，已暂停保存，未覆盖原文件。'));
      return;
    }
    this.source = this.latest = disk; this.error = null; this.notify();
  }
  async fail(error) {
    this.error = error;
    this.notify();
    // Keep the unsaved scene recoverable even when a view closes after a conflict.
    if (this.latest && this.latest !== this.source) {
      const folder = normalizePath(`${this.app.vault.configDir}/plugins/jdoc/recovery`);
      try {
        if (!await this.app.vault.adapter.exists(folder)) await this.app.vault.adapter.mkdir(folder);
        const name = encodeURIComponent(this.file.path);
        await this.app.vault.adapter.write(`${folder}/${name}.latest.excalidraw`, this.latest);
      } catch (recoveryError) { console.error('JDoc board recovery:', recoveryError); }
    }
  }
  flush() {
    clearTimeout(this.timer); this.timer = null;
    const run = async () => {
      await this.ready;
      while (this.latest !== this.source) {
        const expected = this.source, next = this.latest;
        try {
          await this.app.vault.process(this.file, current => {
            if (current !== expected && current !== next) throw new Error('画板在别处发生修改，已暂停保存，未覆盖原文件。');
            return next;
          });
          this.source = next; this.error = null; this.notify();
        } catch (error) { await this.fail(error); throw error; }
      }
    };
    this.queue = this.queue.catch(() => {}).then(run);
    return this.queue;
  }
}
function boardDocument(app, file) {
  let byFile = documents.get(app);
  if (!byFile) { byFile = new WeakMap(); documents.set(app, byFile); }
  let value = byFile.get(file);
  if (!value) { value = new BoardDocument(app, file, () => { if (byFile.get(file) === value) byFile.delete(file); }); byFile.set(file, value); }
  return value;
}
module.exports = { emptyScene, parseScene, createBoard, BoardDocument, boardDocument };
