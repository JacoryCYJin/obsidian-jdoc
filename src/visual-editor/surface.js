const { Editor } = require('@tiptap/core');
const { CellSelection } = require('@tiptap/pm/tables');
const { TextSelection } = require('@tiptap/pm/state');
const { Menu, Notice, setIcon, parseLinktext } = require('obsidian');
const { editorExtensions } = require('./schema');
const { DocumentCodec, fingerprint } = require('./codec');
const { buildToolbar, control, TextPrompt, showFormatMenu, openTextColorPopover, closeTextColorPopovers, alignmentMenu } = require('./toolbar');
const { BlockControls } = require('./block-controls');
const { TableInteractions, CELL_BG_COLORS, getTableHeaderState, distributeColumnWidths, setSelectedCellsAttr, getActiveCellAttrs } = require('./table-interaction');
const { DocumentOutline } = require('./outline');
const { FOLD_KEY } = require('./heading-fold');
const { openDatePicker } = require('./date-picker');
const { createBoard } = require('../board/document');

class VisualSurface {
  constructor(view, plugin, source) {
    this.view = view; this.plugin = plugin; this.app = plugin.app; this.path = view.file.path;
    this.root = view.contentEl; this.root.empty(); this.root.classList.add('fe-rich-view');
    this.codec = new DocumentCodec(this.root.ownerDocument, { sourcePath: this.path });
    const html = this.codec.parse(source);
    this.toolbar = this.root.createDiv({ cls: 'fe-rich-toolbar', attr: { role: 'toolbar', 'aria-label': '文档格式', hidden: 'true' } });
    this.status = this.root.createEl('button', { cls: 'fe-rich-save-status', text: '已保存', attr: { type: 'button', 'aria-live': 'polite' } }); this.status.addEventListener('click', () => this.view.conflict && this.view.showConflict());
    this.scroller = this.root.createDiv({ cls: 'fe-rich-scroll' });
    const document = this.scroller.createDiv({ cls: 'fe-rich-document' });
    const title = document.createEl('h1', { cls: 'fe-rich-document-title', text: view.file.basename });
    const mount = document.createDiv({ cls: 'fe-rich-editor' });
    this.floating = this.root.createDiv({ cls: 'fe-rich-floating', attr: { role: 'toolbar', 'aria-label': '选中文字格式' } }); this.floating.hidden = true;
    this.slash = this.root.createDiv({ cls: 'fe-rich-slash', attr: { role: 'listbox', 'aria-label': '插入内容' } }); this.slash.hidden = true; this.slashIndex = 0;
    this.loading = true;
    this.editor = new Editor({
      element: mount, extensions: editorExtensions(this.app, this.path), content: html || '<p></p>', injectCSS: false, enableContentCheck: false,
      editorProps: {
        attributes: { class: 'fe-rich-prose', spellcheck: 'false' },
        handleDOMEvents: {
          contextmenu: (_, event) => this.contextMenu(event),
          click: (_, event) => {
            if (event.button !== 0) return false;
            const link = event.target.closest?.('a[href]');
            if (!link) return false;
            if (!link.dataset.feWiki) {
              if (!this.editor.state.selection.empty) return false;
              const href = link.getAttribute('href')?.trim();
              if (!href || !/^(?:https?:|mailto:|obsidian:)/i.test(href)) return false;
              event.preventDefault();
              window.open(href, '_blank', 'noopener,noreferrer');
              return true;
            }
            event.preventDefault();
            void (async () => {
              const { path, subpath } = parseLinktext(link.dataset.feWiki);
              const targetFile = this.app.metadataCache.getFirstLinkpathDest(path, this.path);
              void this.app.workspace.openLinkText(link.dataset.feWiki, this.path, event.metaKey || event.ctrlKey);
              if (!subpath || !targetFile) return;
              for (let attempt = 0; attempt < 20; attempt++) {
                let targetLeaf = null;
                this.app.workspace.iterateAllLeaves(leaf => { if (leaf.view.file?.path === targetFile.path) targetLeaf = leaf; });
                if (targetLeaf) { targetLeaf.setEphemeralState({ ...targetLeaf.getEphemeralState(), subpath }); return; }
                await new Promise(resolve => window.setTimeout(resolve, 50));
              }
            })();
            return true;
          },
        },
        handleKeyDown: (_, event) => this.slashKey(event),
        handlePaste: (_, event) => this.pasteFiles(event),
        handleDrop: (_, event) => this.pasteFiles(event, true),
      },
      onUpdate: () => { if (!this.loading) { this.setStatus('保存中…'); view.requestSave(); this.updateSlash(); this.outline?.scheduleRefresh(); } },
      onSelectionUpdate: () => { this.updateTools(); this.updateFloating(); this.tableInteractions?.updateSelection(); },
      onFocus: () => { this.updateTools(); this.updateFloating(); },
      onBlur: () => this.updateFloating(),
      onTransaction: ({ transaction }) => {
        if (transaction.docChanged || transaction.selectionSet) this.blockControls?.hide();
        if (transaction.getMeta(FOLD_KEY)) this.outline?.scheduleRefresh();
        if (transaction.storedMarksSet || (transaction.docChanged && !transaction.selectionSet)) this.updateTools();
      },
    });
    this.codec.bind(this.editor.getJSON()); this.loading = false; this.loadedSource = source;
    this.updateMain = buildToolbar(this, this.toolbar); this.updateBubble = buildToolbar(this, this.floating, true); this.updateTools();
    this.blockControls = new BlockControls(this);
    this.tableInteractions = new TableInteractions(this);
    this.outline = new DocumentOutline(this);
    this.scrollFrame = 0;
    this.scrollListener = () => {
      this.blockControls.hide();
      this.tableInteractions?.hideToolbar?.();
      this.outline?.scheduleActiveUpdate();
      if (this.scrollFrame) return;
      this.scrollFrame = window.requestAnimationFrame(() => {
        this.scrollFrame = 0;
        if (!this.editor || this.editor.isDestroyed) return;
        if (!this.floating.hidden) this.updateFloating();
        if (!this.slash.hidden) this.updateSlashPosition();
      });
    };
    this.scroller.addEventListener('scroll', this.scrollListener, { passive: true });
    this.resizeObserver = new ResizeObserver(() => { this.updateFloating(); this.updateSlashPosition(); this.blockControls.hide(); this.outline?.updateLayout(); }); this.resizeObserver.observe(this.root);
    this.shortcutListener = event => this.handleFormatShortcut(event);
    this.root.addEventListener('keydown', this.shortcutListener, true);
    if (this.codec.unsupported.length) this.setStatus('部分内容已原样保留');
  }

  get dirty() { return this.serialize() !== this.loadedSource; }
  serialize() { return this.codec.serialize(this.editor.getJSON()); }
  async flushBoards() { await Promise.all([...this.editor.storage.board.controllers].map(controller => controller.flush())); }
  captureSnapshot() {
    const json = this.editor.getJSON();
    return { source: this.codec.serialize(json), docFingerprint: fingerprint(json) };
  }
  markSaved(source, savedFingerprint = null) {
    this.loadedSource = source;
    this.codec.original = source;
    const currentFingerprint = fingerprint(this.editor.getJSON());
    this.codec.baseline = savedFingerprint ?? currentFingerprint;
    const converged = !savedFingerprint || currentFingerprint === savedFingerprint;
    this.setStatus(converged ? '已保存' : '保存中…');
    return converged;
  }
  setStatus(text, error = false) { this.status.textContent = text; this.status.classList.toggle('is-error', error); }
  updateTools() { if (!this.editor || this.editor.isDestroyed) return; this.updateMain?.(); this.updateBubble?.(); }

  updateFloating() {
    if (!this.editor || this.editor.isDestroyed) return;
    const selection = this.editor.state.selection;
    const show = !selection.empty && !(selection instanceof CellSelection) && this.editor.isFocused;
    this.floating.hidden = !show; if (!show) return;
    const a = this.editor.view.coordsAtPos(selection.from), b = this.editor.view.coordsAtPos(selection.to), box = this.root.getBoundingClientRect();
    this.floating.style.left = `${Math.max(8, Math.min(box.width - this.floating.offsetWidth - 8, (a.left + b.right) / 2 - box.left - this.floating.offsetWidth / 2))}px`;
    this.floating.style.top = `${Math.max(8, a.top - box.top - this.floating.offsetHeight - 8)}px`;
  }

  editLink() {
    const initial = this.editor.getAttributes('link').href || '';
    new TextPrompt(this.app, '链接', '网页地址或笔记名', value => {
      if (!value.trim()) return this.editor.chain().focus().unsetLink().run();
      const local = this.app.metadataCache.getFirstLinkpathDest(value.trim(), this.path);
      if (local) return this.editor.chain().focus().extendMarkRange('link').setLink({ href: 'obsidian://open?file=' + encodeURIComponent(value.trim()), wikiTarget: value.trim() }).run();
      const url = /^(?:https?:|mailto:|obsidian:)/i.test(value.trim()) ? value.trim() : 'https://' + value.trim();
      this.editor.chain().focus().extendMarkRange('link').setLink({ href: url, wikiTarget: null }).run();
    }, initial).open();
  }

  insertOptions() {
    const command = (label, icon, run) => ({ label, icon, run });
    return [
      command('正文', 'type', () => this.editor.chain().focus().setParagraph().run()),
      ...[1, 2, 3, 4].map(level => command(level + ' 级标题', 'heading-' + level, () => this.editor.chain().focus().toggleHeading({ level }).run())),
      command('表格', 'table-2', () => this.editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
      command('画板', 'shapes', () => void this.insertBoard()),
      command('高亮块', 'square-pen', () => this.editor.chain().focus().setCallout({ kind: 'jdoc-light-gray', icon: 'info' }).run()),
      command('引用', 'quote', () => this.editor.chain().focus().toggleBlockquote().run()),
      command('两栏', 'columns-2', () => this.editor.chain().focus().insertColumns(2).run()),
      command('三栏', 'columns-3', () => this.editor.chain().focus().insertColumns(3).run()),
      command('任务', 'list-checks', () => this.editor.chain().focus().toggleTaskList().run()),
      command('无序列表', 'list', () => this.editor.chain().focus().toggleBulletList().run()),
      command('有序列表', 'list-ordered', () => this.editor.chain().focus().toggleOrderedList().run()),
      command('代码块', 'code-square', () => this.editor.chain().focus().toggleCodeBlock().run()),
      command('分隔线', 'minus', () => this.editor.chain().focus().setHorizontalRule().run()),
      command('图片或文件', 'image', () => this.pickFiles()),
      command('链接', 'link', () => this.editLink()),
      command('日期提醒', 'calendar-clock', () => this.pickDate()),
      command('模板', 'layout-template', () => this.pickTemplate()),
    ];
  }

  async insertBoard() {
    if (this.creatingBoard) return;
    this.creatingBoard = true;
    // Map the insertion point through edits made while Vault creates the file.
    let position = this.editor.state.selection.from;
    const map = ({ transaction }) => { position = transaction.mapping.map(position); };
    this.editor.on('transaction', map);
    try {
      const file = await createBoard(this.app, this.view.file);
      if (this.editor.isDestroyed) return;
      this.editor.chain().focus().insertContentAt(position, [
        { type: 'board', attrs: { src: file.path } }, { type: 'paragraph' },
      ]).run();
    } catch (error) { new Notice('创建画板失败：' + error.message); }
    finally { this.editor.off('transaction', map); this.creatingBoard = false; }
  }

  pickDate() {
    const pos = this.editor.state.selection.from;
    const coords = this.editor.view.coordsAtPos(pos);
    openDatePicker({ left: coords.left, bottom: coords.bottom + 4, top: coords.top - 4 }, {
      onSelect: iso => {
        if (iso) this.editor.chain().focus().insertContent('@' + iso).run();
      },
    });
  }

  pickTemplate() {
    const files = this.app.vault.getMarkdownFiles().filter(file => /(?:^|\/)(?:templates?|模板)(?:\/|$)/i.test(file.path));
    if (!files.length) return new Notice('模板文件夹里还没有笔记。');
    const menu = new Menu(); for (const file of files) menu.addItem(item => item.setTitle(file.basename).setIcon('file-text').onClick(async () => {
      const source = await this.app.vault.read(file), codec = new DocumentCodec(this.root.ownerDocument);
      this.editor.chain().focus().insertContent(codec.parse(source)).run();
    })); const box = this.editor.view.coordsAtPos(this.editor.state.selection.from); menu.showAtPosition({ x: box.left, y: box.bottom + 8 });
  }

  pickFiles() { const input = this.root.ownerDocument.createElement('input'); input.type = 'file'; input.multiple = true; input.addEventListener('change', () => this.insertFiles([...input.files])); input.click(); }
  async insertFiles(files) {
    for (const file of files) {
      const path = await this.plugin.archiveFile(this.view.file, file);
      if (file.type.startsWith('image/')) this.editor.chain().focus().setImage({ src: path, alt: file.name }).run();
      else this.editor.chain().focus().insertContent({ type: 'paragraph', content: [{ type: 'text', text: file.name, marks: [{ type: 'link', attrs: { href: 'obsidian://open?file=' + encodeURIComponent(path), wikiTarget: path } }] }] }).run();
    }
  }
  pasteFiles(event, drop = false) {
    const files = [...(drop ? event.dataTransfer?.files || [] : event.clipboardData?.files || [])]; if (!files.length) return false;
    event.preventDefault(); void this.insertFiles(files).catch(error => new Notice('插入附件失败：' + error.message)); return true;
  }

  updateSlash() {
    const { $from, empty } = this.editor.state.selection;
    const query = empty && $from.parent.type.name === 'paragraph' && $from.parent.textBetween(0, $from.parentOffset).match(/^\/([^\n/]*)$/);
    if (!query || this.editor.isActive('codeBlock')) { this.slash.hidden = true; return; }
    this.slashFrom = $from.start(); this.slashTo = $from.pos;
    this.slashOptions = this.insertOptions().filter(option => option.label.includes(query[1])); this.slashIndex = Math.min(this.slashIndex, this.slashOptions.length - 1);
    this.slash.replaceChildren(); this.slash.hidden = !this.slashOptions.length;
    this.slashOptions.forEach((option, index) => {
      const button = control(this.slash, option.label, option.icon, () => this.chooseSlash(index), option.label); button.role = 'option'; button.setAttribute('aria-selected', String(index === this.slashIndex)); button.classList.toggle('is-active', index === this.slashIndex);
    }); this.updateSlashPosition();
  }
  chooseSlash(index) { const option = this.slashOptions?.[index]; if (!option) return; this.slash.hidden = true; this.editor.chain().focus().deleteRange({ from: this.slashFrom, to: this.slashTo }).run(); option.run(); }
  updateSlashPosition() { if (this.slash.hidden || !this.editor) return; const coords = this.editor.view.coordsAtPos(this.editor.state.selection.from), box = this.root.getBoundingClientRect(); this.slash.style.left = `${Math.max(8, Math.min(box.width - 240, coords.left - box.left))}px`; this.slash.style.top = `${Math.max(8, Math.min(box.height - 260, coords.bottom - box.top + 6))}px`; }
  slashKey(event) { if (this.slash.hidden) return false; if (event.key === 'Escape') { this.slash.hidden = true; return true; } if (event.key === 'Enter') { this.chooseSlash(this.slashIndex); return true; } if (['ArrowDown', 'ArrowUp'].includes(event.key)) { this.slashIndex = (this.slashIndex + (event.key === 'ArrowDown' ? 1 : -1) + this.slashOptions.length) % this.slashOptions.length; this.updateSlash(); return true; } return false; }

  contextMenu(event) {
    event.preventDefault(); event.stopPropagation(); this.floating.hidden = true;
    const cell = event.target.closest('td,th');
    if (cell) {
      const position = this.editor.view.posAtDOM(cell, 0);
      const selected = this.editor.state.selection;
      if (!(selected instanceof CellSelection) || position < selected.from || position > selected.to) this.editor.commands.setTextSelection(Math.min(position + 1, this.editor.state.doc.content.size));
    }
    const menu = new Menu();
    for (const [title, icon, command] of [['剪切', 'scissors', 'cut'], ['复制', 'copy', 'copy'], ['粘贴', 'clipboard-paste', 'paste']]) menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(() => { this.editor.commands.focus(); this.root.ownerDocument.execCommand(command); }));
    menu.addSeparator();
    if (cell) {
      const info = this.tableInteractions?.info(cell);
      const headerState = info ? getTableHeaderState(info.table) : { headerRow: false, headerColumn: false };
      const cellAttrs = getActiveCellAttrs(this.editor);
      const commands = [ ['在上方插入行', 'arrow-up', 'addRowBefore'], ['在下方插入行', 'arrow-down', 'addRowAfter'], ['在左侧插入列', 'arrow-left', 'addColumnBefore'], ['在右侧插入列', 'arrow-right', 'addColumnAfter'], ['合并单元格', 'combine', 'mergeCells'], ['拆分单元格', 'split', 'splitCell'], ['删除当前行', 'rows-2', 'deleteRow'], ['删除当前列', 'columns-2', 'deleteColumn'] ];
      for (const [title, icon, command] of commands) menu.addItem(item => item.setTitle(title).setIcon(icon).setDisabled(!this.editor.can()[command]()).onClick(() => this.editor.chain().focus()[command]().run()));
      menu.addSeparator();
      menu.addItem(item => {
        item.setTitle('单元格水平对齐').setIcon('align-left');
        const sub = item.setSubmenu?.();
        if (sub) {
          for (const [label, icon, val] of [['左对齐', 'align-left', 'left'], ['居中对齐', 'align-center', 'center'], ['右对齐', 'align-right', 'right']]) {
            sub.addItem(si => si.setTitle(label).setIcon(icon).setChecked(cellAttrs.sourceTextAlign === val).onClick(() => setSelectedCellsAttr(this.editor, 'sourceTextAlign', cellAttrs.sourceTextAlign === val ? null : val)));
          }
        } else item.onClick(() => alignmentMenu(this.editor, event));
      });
      menu.addItem(item => {
        item.setTitle('单元格垂直对齐').setIcon('minus');
        const sub = item.setSubmenu?.();
        if (sub) {
          for (const [label, icon, val] of [['顶部对齐', 'arrow-up', 'top'], ['垂直居中', 'minus', 'middle'], ['底部对齐', 'arrow-down', 'bottom']]) {
            sub.addItem(si => si.setTitle(label).setIcon(icon).setChecked(cellAttrs.sourceVerticalAlign === val).onClick(() => setSelectedCellsAttr(this.editor, 'sourceVerticalAlign', cellAttrs.sourceVerticalAlign === val ? null : val)));
          }
        }
      });
      menu.addItem(item => {
        item.setTitle('单元格背景色').setIcon('paint-bucket');
        const sub = item.setSubmenu?.();
        if (sub) {
          for (const [label, color] of CELL_BG_COLORS) {
            sub.addItem(si => si.setTitle(label).setIcon('paint-bucket').setChecked(cellAttrs.sourceFill === color).onClick(() => setSelectedCellsAttr(this.editor, 'sourceFill', color)));
          }
        }
      });
      menu.addItem(item => item.setTitle('标题行').setIcon('panel-top').setChecked(headerState.headerRow).onClick(() => this.editor.chain().focus().toggleHeaderRow().run()));
      menu.addItem(item => item.setTitle('标题列').setIcon('panel-left').setChecked(headerState.headerColumn).onClick(() => this.editor.chain().focus().toggleHeaderColumn().run()));
      menu.addItem(item => item.setTitle('均分列宽').setIcon('columns-2').onClick(() => distributeColumnWidths(this.editor, info?.tablePosition, cell.closest('table'))));
      menu.addSeparator();
    }
    menu.addItem(item => item.setTitle('加粗').setIcon('bold').onClick(() => this.editor.chain().focus().toggleBold().run()));
    menu.addItem(item => item.setTitle('字体与背景颜色').setIcon('palette').onClick(() => openTextColorPopover(this.editor, event)));
    menu.addItem(item => item.setTitle('对齐方式').setIcon('align-left').onClick(() => alignmentMenu(this.editor, event)));
    menu.showAtMouseEvent(event); return true;
  }

  /**
   * 拦截并执行飞书风格正文排版快捷键。
   * 仅在编辑器聚焦且未处于输入法组合态时生效，匹配后阻止事件继续冒泡到 Obsidian 全局快捷键。
   */
  handleFormatShortcut(event) {
    if (!event || event.isComposing || event.keyCode === 229 || !this.editor || this.editor.isDestroyed) return false;
    if (event.target?.closest?.('.fe-rich-board')) return false;
    const dom = this.editor.view?.dom;
    if (!dom || (typeof document !== 'undefined' && (!document.activeElement || !dom.contains(document.activeElement)))) return false;
    const isNonMac = typeof navigator !== 'undefined' && /win|linux/i.test(navigator.platform || '');
    const mod = isNonMac ? (event.ctrlKey && !event.metaKey) : (event.metaKey && !event.ctrlKey);
    if (!mod) return false;

    const { code, shiftKey, altKey } = event;
    let action = null;
    if (!shiftKey && !altKey) {
      const direct = { KeyB: 'toggleBold', KeyI: 'toggleItalic', KeyU: 'toggleUnderline', KeyE: 'toggleCode' }[code];
      if (code === 'KeyK') action = () => this.editLink();
      else if (direct) action = () => this.editor.chain().focus()[direct]().run();
    } else if (shiftKey && !altKey) {
      const shifted = { KeyX: 'toggleStrike', Digit7: 'toggleOrderedList', Digit8: 'toggleBulletList', Digit9: 'toggleTaskList' }[code];
      const align = { KeyL: 'left', KeyE: 'center', KeyR: 'right' }[code];
      if (code === 'KeyH') action = () => this.openColorFromShortcut();
      else if (shifted) action = () => this.editor.chain().focus()[shifted]().run();
      else if (align) action = () => this.editor.chain().focus().setTextAlign(align).run();
    } else if (!shiftKey && altKey) {
      if (code === 'Digit0') action = () => this.editor.chain().focus().setParagraph().run();
      else if (/^Digit[1-4]$/.test(code)) {
        const level = Number(code.slice(-1));
        action = () => this.editor.chain().focus().toggleHeading({ level }).run();
      }
    }

    if (!action) return false;
    event.preventDefault();
    event.stopPropagation();
    action();
    return true;
  }

  /** 从快捷键打开字体与背景颜色浮层，优先锚定浮动工具栏按钮或当前光标位置。 */
  openColorFromShortcut() {
    const visibleTrigger = this.floating && !this.floating.classList?.contains('is-hidden')
      ? this.floating.querySelector?.('.fe-rich-color-trigger')
      : null;
    if (visibleTrigger) {
      openTextColorPopover(this.editor, visibleTrigger);
      return;
    }
    const pos = this.editor.state?.selection?.from ?? 0;
    const coords = this.editor.view?.coordsAtPos?.(pos);
    openTextColorPopover(this.editor, coords ? { clientX: coords.left, clientY: coords.bottom } : null);
  }

  destroy() {
    closeTextColorPopovers();
    if (this.scrollFrame) { window.cancelAnimationFrame(this.scrollFrame); this.scrollFrame = 0; }
    this.root.removeEventListener('keydown', this.shortcutListener, true);
    this.outline?.destroy();
    this.tableInteractions.destroy();
    this.blockControls.destroy();
    this.resizeObserver.disconnect();
    this.scroller.removeEventListener('scroll', this.scrollListener);
    this.editor.destroy();
    this.root.empty();
    this.root.classList.remove('fe-rich-view');
  }
}
module.exports = { VisualSurface };
