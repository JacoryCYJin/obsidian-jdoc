const { NodeSelection, TextSelection } = require('@tiptap/pm/state');
const { setIcon } = require('obsidian');
const { getTableHeaderState, toggleTableHeader, distributeColumnWidths } = require('./table-interaction');

const HEADINGS = 'h1,h2,h3,h4,h5,h6';
const BLOCK_SELECTOR = `p,${HEADINGS},.fe-rich-code-block,pre,blockquote,ul,ol,table,hr,aside.fe-rich-callout,section.fe-rich-columns-host,figure.fe-rich-image`;
const TYPE_ICONS = { paragraph: 'type', heading: 'heading-1', codeBlock: 'code-square', blockquote: 'quote', bulletList: 'list', orderedList: 'list-ordered', taskList: 'list-checks', callout: 'square-pen', columns: 'columns-2', table: 'table-2', image: 'image', horizontalRule: 'minus' };
const CONVERSIONS = [
  ['正文', 'type', 'paragraph', null], ['H1', null, 'heading', 1], ['H2', null, 'heading', 2], ['H3', null, 'heading', 3], ['H4', null, 'heading', 4], ['引用', 'quote', 'blockquote', null],
  ['有序', 'list-ordered', 'orderedList', null], ['无序', 'list', 'bulletList', null], ['任务', 'list-checks', 'taskList', null], ['代码', 'code-square', 'codeBlock', null], ['高亮块', 'square-pen', 'callout', null],
];
function expectedTypes(element) {
  if (element.matches(HEADINGS)) return ['heading'];
  if (element.matches('.fe-rich-code-block,pre')) return ['codeBlock'];
  if (element.matches('blockquote')) return ['blockquote'];
  if (element.matches('ul')) return [element.dataset.type === 'taskList' ? 'taskList' : 'bulletList'];
  if (element.matches('ol')) return ['orderedList'];
  if (element.matches('table')) return ['table'];
  if (element.matches('hr')) return ['horizontalRule'];
  if (element.matches('aside.fe-rich-callout')) return ['callout'];
  if (element.matches('section.fe-rich-columns-host')) return ['columns'];
  if (element.matches('figure.fe-rich-image')) return ['image'];
  return ['paragraph'];
}
class BlockControls {
  constructor(surface) {
    this.surface = surface; this.editor = surface.editor; this.root = surface.root; this.target = null; this.menu = null; this.hideTimer = 0;
    this.handle = this.root.createDiv({ cls: 'fe-rich-block-handle' }); this.handle.hidden = true;
    this.type = this.handle.createEl('button', { cls: 'fe-rich-block-type clickable-icon', attr: { type: 'button', 'aria-label': '当前块操作', title: '当前块操作' } });
    this.grip = this.handle.createEl('button', { cls: 'fe-rich-block-grip clickable-icon', attr: { type: 'button', 'aria-label': '块操作菜单或拖动排序', title: '点击打开块操作，按住拖动排序' } }); setIcon(this.grip, 'grip-vertical');
    this.dropIndicator = this.root.createDiv({ cls: 'fe-rich-block-drop-indicator' }); this.dropIndicator.hidden = true;
    for (const button of [this.type, this.grip]) {
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        if (button === this.grip && this.suppressGripClick) { this.suppressGripClick = false; return; }
        this.openMenu();
      });
    }
    this.grip.addEventListener('pointerdown', event => this.startDrag(event));
    this.dragPointerMove = event => this.dragMove(event);
    this.dragPointerUp = event => this.finishDrag(event);
    this.dragPointerCancel = event => {
      if (event.pointerId === this.drag?.pointerId) this.cleanupDrag();
    };
    this.pointerMove = event => {
      if (this.handle.contains(event.target) || this.menu || this.drag) { this.cancelHide(); return; }
      if (!this.handle.hidden && this.target && this.target.type !== 'table' && this.target.element.closest('td,th')) {
        const handleRect = this.handle.getBoundingClientRect();
        const targetRect = this.target.element.getBoundingClientRect();
        const inCorridor = event.clientX >= handleRect.left - 8
          && event.clientX <= Math.max(handleRect.right + 12, targetRect.left + 20)
          && event.clientY >= handleRect.top - 12
          && event.clientY <= handleRect.bottom + 12;
        if (inCorridor) { this.cancelHide(); return; }
      }
      const inGutter = event.target.closest('.fe-rich-table-column-gutter,.fe-rich-table-gutter');
      const inCell = !inGutter && event.target.closest('td,th');
      const table = !inGutter && !inCell ? event.target.closest('.tableWrapper')?.querySelector(':scope > table') : null;
      const element = this.findElement(table || event.target);
      if (element) this.show(element); else this.scheduleHide();
    };
    this.scroll = () => { this.cleanupDrag(); this.hide(); };
    this.root.addEventListener('pointermove', this.pointerMove, true);
    this.surface.scroller.addEventListener('scroll', this.scroll, { passive: true });
  }
  findElement(target) {
    if (!this.editor.view.dom.contains(target) || target.closest('.fe-rich-callout-controls,.fe-rich-columns-controls,.fe-rich-column-handles,.fe-rich-image-resize')) return null;
    const task = target.closest('ul[data-type="taskList"] > li[data-checked]');
    const label = task?.querySelector(':scope > label');
    const firstParagraph = task?.querySelector(':scope > div > p:first-child');
    const taskLine = task && (task === target || label?.contains(target) || firstParagraph?.contains(target));
    const raw = taskLine ? null : target.closest(BLOCK_SELECTOR);
    const listItem = raw?.matches('p') && raw.parentElement?.matches('ol > li, ul:not([data-type="taskList"]) > li')
      ? raw.parentElement
      : null;
    const element = taskLine ? task.parentElement : listItem ? listItem.parentElement : raw;
    if (!element || !this.editor.view.dom.contains(element) || target.closest('.fe-rich-callout') && element.matches(':not(aside.fe-rich-callout)')) return null;
    const anchorDom = element.matches('.fe-rich-code-block') ? element.querySelector('code') || element : element;
    const inside = this.editor.view.posAtDOM(anchorDom, 0);
    if (inside < 0) return null;
    const $inside = this.editor.state.doc.resolve(inside), expected = expectedTypes(element);
    const nodeAfter = $inside.nodeAfter;
    if (nodeAfter?.isLeaf && expected.includes(nodeAfter.type.name) && this.editor.view.nodeDOM(inside) === element) {
      return { element, pos: inside, type: nodeAfter.type.name };
    }
    for (let depth = $inside.depth; depth > 0; depth--) {
      if (expected.includes($inside.node(depth).type.name)) {
        return { element, pos: $inside.before(depth), type: $inside.node(depth).type.name, taskLabel: taskLine ? label : null, listAnchor: listItem ? raw : null };
      }
    }
    return null;
  }
  show(target) {
    this.cancelHide(); this.target = target; this.handle.hidden = false;
    const column = target.type === 'table' ? null : target.element.closest('.fe-rich-column');
    const cell = target.type === 'table' ? null : target.element.closest('td,th');
    this.handle.classList.toggle('is-in-cell', Boolean(cell));
    this.handle.dataset.blockType = target.type;
    const icon = target.type === 'heading' ? `heading-${target.element.tagName.slice(1)}` : TYPE_ICONS[target.type] || 'type';
    if (icon !== this.currentIcon) {
      this.currentIcon = icon;
      setIcon(this.type, icon);
    }
    const root = this.root.getBoundingClientRect(), rect = target.element.getBoundingClientRect();
    const lane = cell || column || this.editor.view.dom;
    const laneLeft = lane.getBoundingClientRect().left - root.left;
    const columnPadding = column ? parseFloat(getComputedStyle(column).paddingInlineStart) : 0;
    const extraHeadingOffset = target.type === 'heading' ? 16 : 0;
    const offset = cell
      ? this.handle.offsetWidth - 8 + extraHeadingOffset
      : column
        ? this.handle.offsetWidth + 1 - columnPadding + extraHeadingOffset
        : 68 + extraHeadingOffset;
    this.handle.style.left = `${Math.max(2, laneLeft - offset)}px`;
    const anchor = target.type === 'table'
      ? target.element.closest('.tableWrapper')?.querySelector(':scope > .fe-rich-table-column-gutter')
      : target.type === 'taskList'
        ? target.taskLabel || target.element.querySelector(':scope > li > label')
        : null;
    const anchorRect = anchor?.getBoundingClientRect();
    const firstLineEl = target.listAnchor || (target.element.matches('ul,ol') ? (target.element.querySelector(':scope > li > p, :scope > li') || target.element) : target.element);
    const firstRect = firstLineEl.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(firstLineEl).lineHeight) || 24;
    const handleHeight = this.handle.offsetHeight || 28;
    const top = anchorRect
      ? anchorRect.top + (anchorRect.height - handleHeight) / 2
      : firstRect.top + (Math.min(firstRect.height, lineHeight) - handleHeight) / 2;
    this.handle.style.top = `${top - root.top}px`;
  }
  startDrag(event, target = this.target, handle = this.grip) {
    if (event.button !== 0 || !target) return;
    event.preventDefault(); event.stopPropagation();
    this.closeMenu(); this.target = target;
    this.drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, target, handle, moving: false, drop: null };
    const { ownerDocument } = this.root;
    ownerDocument.addEventListener('pointermove', this.dragPointerMove, true);
    ownerDocument.addEventListener('pointerup', this.dragPointerUp, true);
    ownerDocument.addEventListener('pointercancel', this.dragPointerCancel, true);
    handle.setPointerCapture(event.pointerId); this.cancelHide();
  }
  dragMove(event) {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
    if (!drag.moving) {
      drag.moving = true; this.handle.classList.add('is-dragging'); drag.handle.classList.add('is-dragging'); drag.target.element.classList.add('fe-rich-block-dragging');
    }
    const target = this.findElement(document.elementFromPoint(event.clientX, event.clientY));
    drag.drop = null;
    if (target && target.pos !== drag.target.pos) {
      const doc = this.editor.state.doc, sourceNode = doc.nodeAt(drag.target.pos), targetNode = doc.nodeAt(target.pos);
      if (sourceNode && targetNode && doc.resolve(drag.target.pos).parent === doc.resolve(target.pos).parent) {
        const rect = target.element.getBoundingClientRect(), before = event.clientY < rect.top + rect.height / 2;
        const raw = before ? target.pos : target.pos + targetNode.nodeSize;
        if (raw !== drag.target.pos && raw !== drag.target.pos + sourceNode.nodeSize) drag.drop = { target, before, raw, rect };
      }
    }
    this.dropIndicator.hidden = !drag.drop;
    if (drag.drop) {
      const { rect, before } = drag.drop, root = this.root.getBoundingClientRect();
      this.dropIndicator.style.left = `${rect.left - root.left}px`; this.dropIndicator.style.width = `${rect.width}px`;
      this.dropIndicator.style.top = `${(before ? rect.top : rect.bottom) - root.top - 1}px`;
    }
    event.preventDefault();
  }
  finishDrag(event) {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moving && drag.drop) {
      const source = drag.target, node = this.editor.state.doc.nodeAt(source.pos);
      if (node) {
        const insertPos = drag.drop.raw > source.pos ? drag.drop.raw - node.nodeSize : drag.drop.raw;
        const tr = this.editor.state.tr.delete(source.pos, source.pos + node.nodeSize).insert(insertPos, node);
        tr.setSelection(NodeSelection.create(tr.doc, insertPos)); this.editor.view.dispatch(tr); this.syncRootOrder(); this.editor.commands.focus();
      }
    }
    this.cleanupDrag();
  }
  cleanupDrag() {
    const drag = this.drag; if (!drag) return;
    const { ownerDocument } = this.root;
    ownerDocument.removeEventListener('pointermove', this.dragPointerMove, true);
    ownerDocument.removeEventListener('pointerup', this.dragPointerUp, true);
    ownerDocument.removeEventListener('pointercancel', this.dragPointerCancel, true);
    this.suppressGripClick = drag.moving;
    drag.target.element.classList.remove('fe-rich-block-dragging'); this.handle.classList.remove('is-dragging'); drag.handle.classList.remove('is-dragging'); this.dropIndicator.hidden = true;
    if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    this.drag = null; if (drag.moving) this.hide();
  }
  cancelHide() { window.clearTimeout(this.hideTimer); this.hideTimer = 0; }
  scheduleHide() { this.cancelHide(); this.hideTimer = window.setTimeout(() => this.hide(), 140); }
  hide() { this.cancelHide(); if (!this.menu && !this.drag?.moving) { this.handle.hidden = true; this.target = null; } }
  select() {
    if (!this.target) return null;
    const node = this.editor.state.doc.nodeAt(this.target.pos);
    if (!node) return null;
    this.editor.view.dispatch(this.editor.state.tr.setSelection(NodeSelection.create(this.editor.state.doc, this.target.pos)));
    this.editor.commands.focus(); return node;
  }
  convert(type, level) {
    if (!this.target) return;
    const pos = this.target.pos, node = this.editor.state.doc.nodeAt(pos);
    if (!node) return;
    if (node.isTextblock) {
      this.select();
    } else {
      const from = Math.min(pos + 1, pos + node.nodeSize - 1);
      const to = Math.max(from, pos + node.nodeSize - 1);
      this.editor.view.dispatch(this.editor.state.tr.setSelection(TextSelection.create(this.editor.state.doc, from, to)));
      this.editor.commands.focus();
    }
    let chain = this.editor.chain().focus();
    if (type === 'paragraph') {
      if (node.type.name === 'orderedList' || node.type.name === 'bulletList') chain.toggleList(node.type.name, 'listItem').run();
      else if (node.type.name === 'taskList') chain.toggleTaskList().run();
      else if (node.type.name === 'blockquote') chain.toggleBlockquote().run();
      else chain.setParagraph().run();
    } else if (type === 'heading') {
      if (node.type.name === 'orderedList' || node.type.name === 'bulletList') chain = chain.toggleList(node.type.name, 'listItem');
      else if (node.type.name === 'taskList') chain = chain.toggleTaskList();
      else if (node.type.name === 'blockquote') chain = chain.toggleBlockquote();
      chain.toggleHeading({ level }).run();
    } else if (type === 'callout') chain.setCallout({ kind: 'jdoc-light-gray', icon: 'info' }).run();
    else {
      const command = { bulletList: 'toggleBulletList', orderedList: 'toggleOrderedList', taskList: 'toggleTaskList', blockquote: 'toggleBlockquote', codeBlock: 'toggleCodeBlock' }[type];
      if (command) chain[command]().run();
    }
  }
  syncRootOrder() {
    const codec = this.surface.codec, tokens = codec.rootTokens;
    if (!tokens.length) return;
    const byId = new Map(tokens.filter(token => token.sourceId).map(token => [token.sourceId, token]));
    const ordered = this.editor.getJSON().content.map(node => byId.get(node.attrs?.sourceId)).filter(Boolean);
    if (ordered.length !== byId.size) return;
    let index = 0;
    codec.rootTokens = tokens.map(token => token.sourceId ? ordered[index++] : token);
    codec.rootBody = codec.prefix + codec.rootTokens.map(token => token.raw || '').join('');
  }
  move(direction) {
    if (!this.target) return;
    const { doc } = this.editor.state, pos = this.target.pos, node = doc.nodeAt(pos); if (!node) return;
    const $pos = doc.resolve(pos), index = $pos.index(), sibling = direction < 0 ? $pos.parent.child(index - 1) : index + 1 < $pos.parent.childCount ? $pos.parent.child(index + 1) : null;
    if (!sibling) return;
    const insertPos = direction < 0 ? pos - sibling.nodeSize : pos + sibling.nodeSize;
    const tr = this.editor.state.tr.delete(pos, pos + node.nodeSize).insert(insertPos, node);
    tr.setSelection(NodeSelection.create(tr.doc, insertPos)); this.editor.view.dispatch(tr); this.syncRootOrder(); this.editor.commands.focus();
  }
  addBelow() {
    if (!this.target) return;
    const node = this.editor.state.doc.nodeAt(this.target.pos); if (!node) return;
    this.editor.chain().focus().insertContentAt(this.target.pos + node.nodeSize, { type: 'paragraph' }).run();
  }
  action(name, value) {
    const target = this.target;
    this.closeMenu(); this.target = target;
    if (name === 'convert') this.convert(value[0], value[1]);
    else if (name === 'align') { if (this.select()) this.editor.chain().focus().setTextAlign(value).run(); }
    else if (name === 'move') this.move(value);
    else if (name === 'add') this.addBelow();
    else if (name === 'delete') { if (this.select()) this.editor.chain().focus().deleteSelection().run(); }
    else if (name === 'cut' || name === 'copy') { if (this.select()) this.root.ownerDocument.execCommand(name); }
  }
  menuButton(parent, label, iconName, run, className = '') {
    const button = parent.createEl('button', { cls: `fe-rich-block-menu-button clickable-icon ${className}`, attr: { type: 'button', 'aria-label': label, title: label } });
    if (iconName) setIcon(button, iconName); else button.appendText(label);
    button.addEventListener('mousedown', event => event.preventDefault()); button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); run(); }); return button;
  }
  openMenu(anchor = this.handle) {
    if (!this.target) return;
    this.closeMenu(); this.cancelHide(); this.menuAnchor = anchor; anchor.classList.add('is-active');
    const menu = document.body.createDiv({ cls: 'fe-rich-block-menu', attr: { role: 'dialog', 'aria-label': '块操作' } }); this.menu = menu;
    const isTable = this.target.type === 'table';
    const inTableCell = !isTable && Boolean(this.target.element.closest('td,th'));
    if (!isTable) {
      const quick = menu.createDiv({ cls: 'fe-rich-block-quick' });
      for (const [label, icon, type, level] of CONVERSIONS) {
        if (inTableCell && type === 'callout') continue;
        this.menuButton(quick, label, icon, () => this.action('convert', [type, level]));
      }
    }
    const actions = menu.createDiv({ cls: 'fe-rich-block-actions' });
    if (isTable) {
      const tableNode = this.editor.state.doc.nodeAt(this.target.pos);
      const headerState = getTableHeaderState(tableNode);
      const settings = menu.createDiv({ cls: 'fe-rich-table-block-settings' });
      actions.appendChild(settings);
      const addToggle = (label, iconName, checked, axis) => {
        const btn = this.menuButton(settings, label, iconName, () => {
          const targetPos = this.target?.pos;
          const targetEl = this.target?.element;
          toggleTableHeader(this.editor, targetPos, axis);
          const updated = targetPos != null ? this.editor.state.doc.nodeAt(targetPos) : null;
          const next = getTableHeaderState(updated);
          const on = axis === 'column' ? next.headerColumn : next.headerRow;
          btn.classList.toggle('is-active', on);
          sw.classList.toggle('is-checked', on);
          btn.setAttribute('aria-pressed', String(on));
          if (targetEl) this.surface.tableInteractions?.updateGutters();
        }, 'fe-rich-block-toggle');
        btn.classList.toggle('is-active', checked);
        btn.setAttribute('aria-pressed', String(checked));
        btn.createSpan({ cls: 'fe-rich-block-toggle-label', text: label });
        const sw = btn.createSpan({ cls: `fe-rich-switch${checked ? ' is-checked' : ''}` });
      };
      addToggle('标题行', 'panel-top', headerState.headerRow, 'row');
      addToggle('标题列', 'panel-left', headerState.headerColumn, 'column');
      const eq = this.menuButton(settings, '均分列宽', 'columns-2', () => {
        const targetPos = this.target?.pos, targetEl = this.target?.element;
        this.closeMenu();
        distributeColumnWidths(this.editor, targetPos, targetEl);
      });
      eq.appendText('均分列宽');
    } else {
      const alignment = this.menuButton(actions, '对齐方式', 'align-left', () => submenu.classList.toggle('is-open'));
      alignment.appendText('对齐方式');
      const submenu = menu.createDiv({ cls: 'fe-rich-block-submenu' });
      for (const [label, icon, value] of [['左对齐', 'align-left', 'left'], ['居中', 'align-center', 'center'], ['右对齐', 'align-right', 'right']]) this.menuButton(submenu, label, icon, () => this.action('align', value));
      submenu.classList.toggle('is-disabled', !['paragraph', 'heading'].includes(this.target.type));
    }
    for (const [label, icon, name, value] of [['剪切', 'scissors', 'cut'], ['复制', 'copy', 'copy'], ['删除', 'trash-2', 'delete'], ['上移', 'arrow-up', 'move', -1], ['下移', 'arrow-down', 'move', 1], ['在下方添加', 'plus', 'add']]) {
      const button = this.menuButton(actions, label, icon, () => this.action(name, value), name === 'delete' ? 'is-danger' : ''); button.appendText(label);
      if (name === 'move') {
        const $pos = this.editor.state.doc.resolve(this.target.pos), index = $pos.index();
        button.disabled = value < 0 ? index === 0 : index + 1 >= $pos.parent.childCount;
      }
    }
    const pointerdown = event => { if (!menu.contains(event.target) && !this.handle.contains(event.target)) this.closeMenu(); };
    const keydown = event => { if (event.key === 'Escape') this.closeMenu(); };
    const resize = () => this.closeMenu();
    const scroll = event => { if (!menu.contains(event.target)) this.closeMenu(); };
    document.addEventListener('pointerdown', pointerdown, true); document.addEventListener('keydown', keydown, true); window.addEventListener('resize', resize); document.addEventListener('scroll', scroll, true);
    menu.removeListeners = () => { document.removeEventListener('pointerdown', pointerdown, true); document.removeEventListener('keydown', keydown, true); window.removeEventListener('resize', resize); document.removeEventListener('scroll', scroll, true); };
    const anchorRect = anchor.getBoundingClientRect(), rect = menu.getBoundingClientRect(), left = anchorRect.left - rect.width - 8, beside = left >= 8;
    menu.style.left = beside ? `${left}px` : `${Math.max(8, Math.min(anchorRect.left, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = beside
      ? `${Math.max(8, Math.min(anchorRect.top, window.innerHeight - rect.height - 8))}px`
      : `${Math.max(8, anchorRect.bottom + 6 + rect.height <= window.innerHeight ? anchorRect.bottom + 6 : anchorRect.top - rect.height - 6)}px`;
  }
  closeMenu() {
    this.menuAnchor?.classList.remove('is-active'); this.menuAnchor = null;
    if (!this.menu) return;
    this.menu.removeListeners?.(); this.menu.remove(); this.menu = null; this.hide();
  }
  destroy() {
    this.closeMenu(); this.cleanupDrag(); this.cancelHide(); this.root.removeEventListener('pointermove', this.pointerMove, true); this.surface.scroller.removeEventListener('scroll', this.scroll); this.handle.remove(); this.dropIndicator.remove();
  }
}
module.exports = { BlockControls };
