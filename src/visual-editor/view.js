const { TextFileView, Menu, Notice, normalizePath, resolveSubpath } = require('obsidian');
const { VisualSurface } = require('./surface');
const VIEW_TYPE = 'jdoc-visual-editor';

class VisualEditorView extends TextFileView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.surface = null; this.loadedSource = ''; this.conflict = false; this.pendingSave = null; this.saveQueue = Promise.resolve();
    this.navigationState = {}; this.navigationVersion = 0;
    this.requestSave = () => { window.clearTimeout(this.pendingSave); this.pendingSave = window.setTimeout(() => { this.pendingSave = null; void this.save(false).catch(error => { console.error('JDoc visual editor save:', error); }); }, 500); };
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return this.file?.basename || '可视化文档'; }
  getIcon() { return 'file-pen-line'; }
  getEphemeralState() { return { ...this.navigationState, scroll: this.surface?.scroller.scrollTop || 0 }; }
  setEphemeralState(state) { this.navigationState = state || {}; this.applyEphemeralState(); }
  applyEphemeralState() {
    const state = this.navigationState, version = ++this.navigationVersion;
    window.clearTimeout(this.navigationTimer);
    if (!this.surface) return;
    if (state.subpath) {
      const locate = (attempt = 0) => {
        if (version !== this.navigationVersion || !this.surface || !this.file) return;
        const cache = this.app.metadataCache.getFileCache(this.file);
        const result = cache && resolveSubpath(cache, state.subpath);
        if (result?.type === 'heading') {
          const index = cache.headings.indexOf(result.current);
          const target = this.surface.editor.view.dom.querySelectorAll('h1,h2,h3,h4,h5,h6')[index];
          if (target) {
            target.scrollIntoView({ block: 'start' });
            const position = this.surface.editor.view.posAtDOM(target, 0);
            if (Number.isFinite(position)) this.surface.editor.commands.setTextSelection(Math.min(position + 1, this.surface.editor.state.doc.content.size));
            return;
          }
        }
        if (attempt < 20) this.navigationTimer = window.setTimeout(() => locate(attempt + 1), 50);
      };
      locate(); return;
    }
    if (Number.isFinite(state.scroll)) this.surface.scroller.scrollTop = state.scroll;
  }
  resolvePageWidth() {
    const perFile = this.file?.path ? this.plugin.data.pageWidths?.[this.file.path] : null;
    const width = perFile || this.plugin.data.pageWidth || 'default';
    return ['default', 'wide', 'full'].includes(width) ? width : 'default';
  }
  applyPageWidth() {
    this.contentEl.dataset.pageWidth = this.resolvePageWidth();
    this.surface?.outline?.updateLayout?.();
  }
  async onOpen() {
    this.contentEl.classList.add('fe-rich-view');
    this.applyPageWidth();
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (!file || file !== this.file) return;
      if (oldPath && oldPath !== file.path && this.plugin?.data?.pageWidths
        && Object.prototype.hasOwnProperty.call(this.plugin.data.pageWidths, oldPath)) {
        this.plugin.data.pageWidths[file.path] = this.plugin.data.pageWidths[oldPath];
        delete this.plugin.data.pageWidths[oldPath];
        void this.plugin.saveData?.(this.plugin.data);
      }
      this.applyPageWidth();
      this.surface?.syncFile(file);
      this.leaf?.updateHeader?.();
    }));
  }
  setPageWidth(width) {
    if (!['default', 'wide', 'full'].includes(width)) return;
    if (this.file?.path) {
      this.plugin.data.pageWidths ||= {};
      this.plugin.data.pageWidths[this.file.path] = width;
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view?.file?.path === this.file.path) {
          leaf.view.contentEl.dataset.pageWidth = width;
          leaf.view.surface?.outline?.updateLayout?.();
        }
      }
    } else {
      this.plugin.data.pageWidth = width;
      this.contentEl.dataset.pageWidth = width;
      this.surface?.outline?.updateLayout?.();
    }
    void this.plugin.saveData(this.plugin.data);
  }
  getViewData() { return this.surface?.serialize() ?? this.data ?? ''; }
  setViewData(source, clear) {
    if (!this.file) { this.data = source; return; }
    this.applyPageWidth();
    if (this.surface && !clear) {
      if (source === this.loadedSource) return;
      if (source === this.surface.serialize()) { this.loadedSource = source; this.data = source; this.surface.markSaved(source); return; }
      if (this.surface.dirty) { this.conflict = true; this.externalSource = source; this.surface.setStatus('文件已在别处修改，点击处理', true); return; }
    }
    this.surface?.destroy(); this.surface = null; this.data = source; this.loadedSource = source; this.conflict = false;
    try { this.surface = new VisualSurface(this, this.plugin, source); this.applyEphemeralState(); }
    catch (error) {
      this.contentEl.empty(); this.contentEl.createEl('p', { text: '这篇笔记暂时无法进入可视化编辑，原文件未被修改。' });
      this.contentEl.createEl('p', { text: error.message }); console.error('JDoc visual editor load:', error);
    }
  }
  save(clear = false) {
    const file = this.file;
    const run = async () => {
      if (!file || !this.surface || this.file !== file) return;
      const { source, docFingerprint } = this.surface.captureSnapshot();
      if (source === this.loadedSource) {
        if (clear && !this.surface.dirty) this.clear();
        return;
      }
      if (this.conflict) throw new Error('文件存在外部修改，自动保存已暂停。');
      const disk = await this.app.vault.read(file);
      if (disk !== this.loadedSource && disk !== source) {
        this.conflict = true; this.externalSource = disk;
        this.surface?.setStatus('文件已在别处修改，点击处理', true);
        throw new Error('文件存在外部修改，自动保存已暂停。');
      }
      // Compare inside the vault operation as well, so a late external edit is never overwritten.
      const expected = this.loadedSource;
      try {
        await this.app.vault.process(file, current => {
          if (current !== expected && current !== source) throw new Error('文件在保存前发生变化。');
          return source;
        });
        if (!this.surface || this.file !== file) return;
        this.data = source; this.loadedSource = source;
        const converged = this.surface.markSaved(source, docFingerprint);
        if (!converged || this.surface.dirty) {
          if (!clear) this.requestSave();
        } else if (clear) {
          this.clear();
        }
      } catch (error) {
        this.surface?.setStatus('保存失败，点击重试', true);
        this.lastError = error;
        throw error;
      }
    };
    const pending = this.saveQueue.catch(() => {}).then(run);
    this.saveQueue = pending;
    return pending;
  }
  clear() { window.clearTimeout(this.pendingSave); this.pendingSave = null; this.surface?.destroy(); this.surface = null; this.data = ''; }
  async onClose() {
    window.clearTimeout(this.pendingSave); this.pendingSave = null;
    window.clearTimeout(this.navigationTimer); this.navigationVersion++;
    try { await this.surface?.flushBoards(); }
    catch (error) { new Notice('画板保存失败，已保留恢复副本：' + error.message); }
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        await this.save(false);
        if (!this.surface?.dirty || this.conflict) break;
      }
    } catch { if (this.surface?.dirty) await this.recoverDraft(); }
    this.surface?.destroy(); this.surface = null;
  }
  async recoverDraft() {
    const folder = normalizePath(`${this.app.vault.configDir}/plugins/jdoc/recovery`);
    if (!await this.app.vault.adapter.exists(folder)) await this.app.vault.adapter.mkdir(folder);
    const name = (this.file?.basename || 'document').replace(/[\\/:*?"<>|]/g, '-');
    const path = `${folder}/${name}-${Date.now()}.md`;
    await this.app.vault.adapter.write(path, this.getViewData());
    new Notice('未保存的编辑已保留在插件 recovery 文件夹，原笔记未覆盖。', 8000);
  }
  showConflict() {
    if (!this.conflict) { void this.save(false).catch(error => new Notice(error.message)); return; }
    const menu = new Menu();
    menu.addItem(item => item.setTitle('将当前编辑另存为副本').setIcon('copy-plus').onClick(async () => {
      const original = this.file, folder = original.parent?.path && original.parent.path !== '/' ? original.parent.path + '/' : '';
      let path = folder + original.basename + '（编辑副本）.md', index = 1;
      while (this.app.vault.getAbstractFileByPath(path)) path = folder + original.basename + `（编辑副本 ${index++}）.md`;
      const copy = await this.app.vault.create(path, this.getViewData());
      this.surface.markSaved(this.loadedSource); this.conflict = false;
      await this.leaf.setViewState({ type: VIEW_TYPE, state: { file: copy.path } });
    }));
    menu.addItem(item => item.setTitle('备份当前编辑并加载外部版本').setIcon('refresh-cw').onClick(async () => {
      await this.recoverDraft(); const source = await this.app.vault.read(this.file); this.surface?.destroy(); this.surface = null; this.setViewData(source, true);
    }));
    const rect = this.surface.status.getBoundingClientRect(); menu.showAtPosition({ x: rect.left, y: rect.bottom });
  }
}
module.exports = { VisualEditorView, VIEW_TYPE };
