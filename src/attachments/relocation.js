const { Notice } = require('obsidian');
const path = require('node:path').posix;

function attachmentFolder(notePath) {
  const dir = path.dirname(notePath);
  return ['assets', dir === '.' ? '' : dir, path.basename(notePath, '.md')].filter(Boolean).join('/');
}
const within = (file, folder) => file.startsWith(folder + '/');
const decode = value => { try { return decodeURIComponent(value); } catch { return value; } };
const unescapeHTML = value => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Keep offsets intact while excluding examples in code and HTML comments.
function maskCode(source) {
  let fence = null;
  let masked = source.split(/(?<=\n)/).map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    const inside = !!fence;
    if (marker && !fence) fence = marker[1];
    else if (marker && fence && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}(?:`+|~+)\s*$/.test(line.trimEnd())) fence = null;
    return inside || marker ? line.replace(/[^\n]/g, ' ') : line;
  }).join('');
  masked = masked.replace(/<!--[^]*?-->/g, value => value.replace(/[^\n]/g, ' '));
  return masked.replace(/(`+)([^]*?)\1(?!`)/g, value => value.replace(/[^\n]/g, ' '));
}

function references(source) {
  const masked = maskCode(source), result = [], occupied = [];
  const add = (start, end, style) => {
    if (occupied.some(([a, b]) => start < b && end > a)) return;
    const raw = source.slice(start, end);
    let target = style === 'html' ? unescapeHTML(raw) : raw.replace(/\\([()\[\] <>])/g, '$1');
    let openURL = false;
    if (/^obsidian:\/\/open\?/i.test(target)) {
      const match = target.match(/[?&]file=([^&#]*)/);
      if (!match) return;
      target = match[1]; openURL = true;
    } else if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(target)) return;
    const hash = target.indexOf('#');
    const suffix = hash < 0 ? '' : target.slice(hash);
    target = decode(hash < 0 ? target : target.slice(0, hash));
    if (!target) return;
    result.push({ start, end, raw, target, suffix, style, openURL }); occupied.push([start, end]);
  };
  for (const match of masked.matchAll(/!?\[\[([^\]\n]+)\]\]/g)) {
    const start = match.index + match[0].indexOf('[[') + 2;
    const length = match[1].split('|')[0].length;
    add(start, start + length, 'wiki');
  }
  for (const match of masked.matchAll(/!?\[[^\]\n]*\]\(\s*/g)) {
    let start = match.index + match[0].length, end = start;
    if (masked[start] === '<') {
      start++; end = masked.indexOf('>', start);
      if (end < 0) continue;
    } else {
      let depth = 0;
      while (end < masked.length) {
        const char = masked[end];
        if (char === '\\') { end += 2; continue; }
        if (char === '(') depth++;
        if (char === ')') { if (!depth) break; depth--; }
        if (/\s/.test(char) && !depth) break;
        end++;
      }
    }
    if (end > start) add(start, end, 'markdown');
  }
  for (const match of masked.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]+)>|([^\s\n]+))/gm)) {
    const destination = match[1] || match[2];
    const start = match.index + match[0].indexOf(destination, match[0].indexOf(':') + 1);
    add(start, start + destination.length, 'markdown');
  }
  for (const tag of masked.matchAll(/<(?:img|a|audio|video|source|iframe|section)\b[^>]*>/gi)) {
    for (const attr of tag[0].matchAll(/\b(?:src|href|data-fe-src|data-fe-asset)\s*=\s*(["'])(.*?)\1/gi)) {
      const start = tag.index + attr.index + attr[0].indexOf(attr[1]) + 1;
      add(start, start + attr[2].length, 'html');
    }
  }
  return result.sort((a, b) => a.start - b.start);
}

function resolveReference(app, ref, sourcePaths) {
  const value = ref.target.replace(/^\//, '');
  const direct = app.vault.getAbstractFileByPath(value);
  if (direct && !direct.children) return direct;
  for (const source of sourcePaths) {
    const relative = path.normalize(path.join(path.dirname(source), value));
    if (value.startsWith('.') && !relative.startsWith('../')) {
      const file = app.vault.getAbstractFileByPath(relative);
      if (file && !file.children) return file;
    }
    const resolved = app.metadataCache.getFirstLinkpathDest(ref.target, source);
    if (resolved && !resolved.children) return resolved;
  }
  return null;
}

function replacement(ref, destination) {
  if (ref.openURL) {
    const original = ref.style === 'html' ? unescapeHTML(ref.raw) : ref.raw;
    const result = original.replace(/([?&]file=)[^&#]*/, (_, prefix) => prefix + encodeURIComponent(destination + ref.suffix));
    return ref.style === 'html' ? result.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;') : result;
  }
  if (ref.style === 'wiki') return destination.replace(/[%#^|[\]]/g, char => encodeURIComponent(char)) + ref.suffix;
  const encoded = destination.split('/').map(encodeURIComponent).join('/').replace(/[()']/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return encoded + ref.suffix;
}

function rewriteReferences(source, resolved, destinations) {
  let result = source;
  for (const ref of [...resolved].sort((a, b) => b.start - a.start)) {
    const destination = destinations.get(ref.filePath);
    if (destination) result = result.slice(0, ref.start) + replacement(ref, destination) + result.slice(ref.end);
  }
  return result;
}

class AttachmentRelocator {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.pending = new Map(); this.queue = Promise.resolve(); this.stopped = false;
  }
  register() {
    this.plugin.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (file.path === 'assets' || file.path.startsWith('assets/')) return;
      if (file.extension === 'md') this.schedule(file, oldPath);
      else if (file.children) {
        for (const note of this.app.vault.getMarkdownFiles()) {
          if (within(note.path, file.path)) this.schedule(note, oldPath + note.path.slice(file.path.length));
        }
      }
    }));
    this.plugin.register(() => { this.stopped = true; clearTimeout(this.timer); this.pending.clear(); });
  }
  schedule(file, oldPath) {
    if (this.stopped || this.plugin.unloading || !oldPath.endsWith('.md')) return;
    if (!this.pending.has(file)) this.pending.set(file, new Set());
    this.pending.get(file).add(oldPath);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.drain(); }, 100);
  }
  drain() {
    const jobs = [...this.pending]; this.pending.clear();
    this.queue = this.queue.catch(() => {}).then(async () => {
      for (const [file, oldPaths] of jobs) {
        if (this.stopped || this.plugin.unloading) return;
        try { await this.relocate(file, [...oldPaths]); }
        catch (error) {
          if (error.code === 'NOTE_MOVED') for (const oldPath of oldPaths) this.schedule(file, oldPath);
          else { console.error('JDoc attachment relocation:', error); new Notice('附件整理未完成：' + error.message); }
        }
      }
    });
    return this.queue;
  }
  async ensureFolder(folder) {
    let current = '';
    for (const part of folder.split('/')) {
      current = current ? current + '/' + part : part;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (existing && !existing.children) throw new Error('附件目录位置已被文件占用：' + current);
      if (!existing) {
        try { await this.app.vault.createFolder(current); }
        catch (error) { if (!this.app.vault.getAbstractFileByPath(current)?.children) throw error; }
      }
    }
  }
  availablePath(folder, name) {
    const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
    for (let index = 0; ; index++) {
      const candidate = folder + '/' + base + (index ? '-' + index : '') + ext;
      if (!this.app.vault.getAbstractFileByPath(candidate)) return candidate;
    }
  }
  liveSharedPaths(owner, candidates) {
    const shared = new Set();
    this.app.workspace.iterateAllLeaves(({ view }) => {
      if (!view.file || view.file === owner) return;
      const source = view.surface?.serialize?.() ?? view.editor?.getValue?.();
      if (typeof source === 'string') for (const ref of references(source)) {
        const file = resolveReference(this.app, ref, [view.file.path]);
        if (file && candidates.has(file.path)) shared.add(file.path);
      }
      // Canvas drafts have no public Markdown editor API. Preserve originals
      // conservatively while a Canvas is open, rather than risk its unsaved links.
      if (view.file.extension === 'canvas') for (const target of candidates) shared.add(target);
    });
    return shared;
  }
  async sharedPaths(owner, candidates) {
    const shared = this.liveSharedPaths(owner, candidates);
    const cached = this.app.metadataCache.resolvedLinks || {};
    for (const [source, links] of Object.entries(cached)) {
      if (source === owner.path) continue;
      // Ignore stale cache entries for notes which no longer exist.
      if (!this.app.vault.getAbstractFileByPath(source)) continue;
      for (const target of candidates) if (links[target]) shared.add(target);
    }
    if (shared.size === candidates.size) return shared;
    for (const note of this.app.vault.getMarkdownFiles()) {
      if (note === owner) continue;
      const source = await this.app.vault.read(note);
      for (const ref of references(source)) {
        const file = resolveReference(this.app, ref, [note.path]);
        if (file && candidates.has(file.path)) shared.add(file.path);
      }
      if (shared.size === candidates.size) return shared;
    }
    // Canvas references are files too, even when absent from Markdown link caches.
    for (const canvas of this.app.vault.getFiles().filter(file => file.extension === 'canvas')) {
      const data = JSON.parse(await this.app.vault.read(canvas));
      for (const node of data.nodes || []) {
        if (candidates.has(node.file)) shared.add(node.file);
        if (typeof node.text === 'string') for (const ref of references(node.text)) {
          const file = resolveReference(this.app, ref, [canvas.path]);
          if (file && candidates.has(file.path)) shared.add(file.path);
        }
      }
    }
    return shared;
  }
  async lockViews(note) {
    const locks = [];
    try {
      const views = [];
      this.app.workspace.iterateAllLeaves(leaf => { if (leaf.view.file === note) views.push(leaf.view); });
      for (const view of views) {
        if (view.surface) {
          const editor = view.surface.editor;
          const lock = { view, editable: editor.isEditable, state: view.getEphemeralState?.() };
          locks.push(lock); editor.setEditable(false, false);
          clearTimeout(view.pendingSave); view.pendingSave = null;
          await view.save(false);
          if (view.surface.dirty) throw new Error('笔记仍有未保存的编辑，请保存后重试。');
        } else if (view.editor) {
          if (typeof view.save === 'function') await view.save();
          const disk = await this.app.vault.read(note);
          if (view.editor.getValue() !== disk) throw new Error('原生编辑器仍有未保存内容，请保存后重试。');
        }
      }
      return {
        refresh: source => {
          for (const lock of locks) {
            lock.view.setViewData(source, true);
            if (lock.state) lock.view.setEphemeralState?.(lock.state);
          }
        },
        release: () => { for (const lock of locks) lock.view.surface?.editor.setEditable(lock.editable, false); },
      };
    } catch (error) {
      for (const lock of locks) lock.view.surface?.editor.setEditable(lock.editable, false);
      throw error;
    }
  }
  async relocate(note, oldPaths) {
    if (!this.app.vault.getAbstractFileByPath(note.path)) return;
    const expectedPath = note.path, destination = attachmentFolder(expectedPath);
    const oldFolders = new Set(oldPaths.map(attachmentFolder).filter(folder => folder !== destination));
    if (!oldFolders.size) return;
    const check = () => {
      if (note.path !== expectedPath) { const error = new Error('笔记再次移动，稍后重试。'); error.code = 'NOTE_MOVED'; throw error; }
      if (this.stopped || this.plugin.unloading) throw new Error('插件已关闭。');
    };
    const locked = await this.lockViews(note), completed = [];
    let committed = false;
    try {
      check();
      const source = await this.app.vault.read(note), resolved = [];
      for (const ref of references(source)) {
        const file = resolveReference(this.app, ref, [...oldPaths, expectedPath]);
        if (file && [...oldFolders].some(folder => within(file.path, folder))) resolved.push({ ...ref, filePath: file.path });
      }
      const candidates = new Set(resolved.map(ref => ref.filePath));
      if (!candidates.size) { check(); locked.refresh(source); return; }
      const shared = await this.sharedPaths(note, candidates); check();
      if (await this.app.vault.read(note) !== source) throw new Error('整理前笔记内容变化，已取消本次整理。');
      const destinations = new Map();
      if (candidates.size) await this.ensureFolder(destination);
      for (const oldPath of candidates) {
        check();
        const file = this.app.vault.getAbstractFileByPath(oldPath);
        if (!file || file.children) throw new Error('附件位置已发生变化：' + oldPath);
        const target = this.availablePath(destination, file.name);
        if (shared.has(oldPath) || this.liveSharedPaths(note, new Set([oldPath])).has(oldPath)) {
          const bytes = await this.app.vault.readBinary(file); check();
          const copy = await this.app.vault.createBinary(target, bytes);
          completed.push({ file: copy, oldPath, target, copy: true });
        } else {
          await this.app.vault.rename(file, target);
          completed.push({ file, oldPath, target, copy: false });
        }
        destinations.set(oldPath, target);
      }
      check();
      const next = rewriteReferences(source, resolved, destinations);
      if (next !== source) await this.app.vault.process(note, current => {
        check();
        if (current !== source) throw new Error('整理期间笔记内容变化，已取消本次整理。');
        return next;
      });
      committed = true;
      if (!this.stopped && !this.plugin.unloading) locked.refresh(next);
      // Only remove empty former leaf directories. Unreferenced/shared files stay put.
      for (const folderPath of oldFolders) {
        if (this.stopped || this.plugin.unloading) break;
        const folder = this.app.vault.getAbstractFileByPath(folderPath);
        if (folder?.children?.length === 0) await this.app.vault.trash(folder, false);
      }
    } catch (error) {
      if (!committed) {
        const failures = [];
        for (const item of completed.reverse()) {
          try {
            if (item.copy) await this.app.vault.trash(item.file, false);
            else if (!this.app.vault.getAbstractFileByPath(item.oldPath)) await this.app.vault.rename(item.file, item.oldPath);
            else failures.push(item.oldPath);
          } catch { failures.push(item.oldPath); }
        }
        if (failures.length) throw new Error('附件副本仍保留在新目录，需要核对：' + failures.join('、'));
      }
      throw error;
    } finally { locked.release(); }
  }
}

module.exports = { AttachmentRelocator, attachmentFolder, references, resolveReference, rewriteReferences };
