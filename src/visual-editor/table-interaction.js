const { CellSelection, TableMap, cellAround, moveTableRow } = require('@tiptap/pm/tables');
const { Selection, TextSelection } = require('@tiptap/pm/state');
const { setIcon } = require('obsidian');
const { createColorButton, closeTextColorPopovers } = require('./toolbar');

const CELL_BG_COLORS = [
  ['无填充', null],
  ['浅克莱因蓝', '#D6DEF1'], ['浅朱砂红', '#F6E0DF'], ['浅落日橙', '#F9E7DC'], ['浅赭石黄', '#F6EDD9'], ['浅松石绿', '#D9E7E5'], ['浅鸢尾紫', '#E5E0F6'], ['浅石墨灰', '#E2E4E6'],
  ['克莱因蓝', '#002FA7'], ['朱砂红', '#C83E37'], ['落日橙', '#D96B27'], ['赭石黄', '#C89214'], ['松石绿', '#146C5E'], ['鸢尾紫', '#5B3CC4'], ['石墨灰', '#4B5563'],
];

function getTableHeaderState(tableNode) {
  if (!tableNode) return { headerRow: false, headerColumn: false };
  const map = TableMap.get(tableNode);
  if (!map.width || !map.height) return { headerRow: false, headerColumn: false };
  const row0 = new Set(), col0 = new Set();
  for (let col = 0; col < map.width; col++) row0.add(map.map[col]);
  for (let row = 0; row < map.height; row++) col0.add(map.map[row * map.width]);
  const headerRow = [...row0].every(offset => tableNode.nodeAt(offset)?.type.name === 'tableHeader');
  const headerColumn = [...col0].every(offset => tableNode.nodeAt(offset)?.type.name === 'tableHeader');
  return { headerRow, headerColumn };
}

function toggleTableHeader(editor, tablePos, axis) {
  if (tablePos == null) return;
  const sel = editor.state.selection;
  const inTargetTable = sel instanceof CellSelection
    ? sel.$anchorCell.before(-1) === tablePos
    : cellAround(sel.$from)?.before(-1) === tablePos;
  let chain = editor.chain().focus();
  if (!inTargetTable) {
    const tableNode = editor.state.doc.nodeAt(tablePos);
    if (!tableNode) return;
    const map = TableMap.get(tableNode);
    const firstOffset = map.map[0];
    if (firstOffset === undefined) return;
    chain = chain.setTextSelection(tablePos + 1 + firstOffset + 1);
  }
  chain[axis === 'column' ? 'toggleHeaderColumn' : 'toggleHeaderRow']().run();
}

function distributeColumnWidths(editor, tablePos, tableEl) {
  const tableNode = tablePos != null ? editor.state.doc.nodeAt(tablePos) : null;
  if (!tableNode) return;
  const map = TableMap.get(tableNode);
  if (!map.width) return;
  const rectW = tableEl?.getBoundingClientRect().width || 0;
  const parentW = tableEl?.parentElement?.getBoundingClientRect().width || 720;
  const totalW = rectW > 0 ? rectW : parentW;
  const colW = Math.max(48, Math.floor(totalW / map.width));
  const start = tablePos + 1;
  const seen = new Set();
  const tr = editor.state.tr;
  for (let row = 0; row < map.height; row++) {
    for (let col = 0; col < map.width; col++) {
      const offset = map.map[row * map.width + col];
      if (seen.has(offset)) continue;
      seen.add(offset);
      const cell = tableNode.nodeAt(offset);
      if (!cell) continue;
      const colspan = cell.attrs.colspan || 1;
      tr.setNodeMarkup(start + offset, null, { ...cell.attrs, colwidth: Array(colspan).fill(colW) });
    }
  }
  editor.view.dispatch(tr);
}

function getSelectedCellPositions(state) {
  const { selection } = state;
  if (selection instanceof CellSelection) {
    const table = selection.$anchorCell.node(-1);
    const start = selection.$anchorCell.start(-1);
    const map = TableMap.get(table);
    const rect = map.rectBetween(selection.$anchorCell.pos - start, selection.$headCell.pos - start);
    const seen = new Set();
    const cells = [];
    for (let row = rect.top; row < rect.bottom; row++) {
      for (let col = rect.left; col < rect.right; col++) {
        const offset = map.map[row * map.width + col];
        if (seen.has(offset)) continue;
        seen.add(offset);
        const node = table.nodeAt(offset);
        if (node) cells.push({ node, pos: start + offset });
      }
    }
    return cells;
  }
  const $cell = cellAround(selection.$from);
  if (!$cell) return [];
  const node = state.doc.nodeAt($cell.pos);
  return node ? [{ node, pos: $cell.pos }] : [];
}

function getActiveCellAttrs(editor) {
  const cells = getSelectedCellPositions(editor.state);
  if (!cells.length) return { sourceTextAlign: null, sourceVerticalAlign: null, sourceFill: null };
  const attrs = cells[0].node.attrs || {};
  return {
    sourceTextAlign: attrs.sourceTextAlign || attrs.align || null,
    sourceVerticalAlign: attrs.sourceVerticalAlign || null,
    sourceFill: attrs.sourceFill || null,
  };
}

function setSelectedCellsAttr(editor, attrName, value) {
  const cells = getSelectedCellPositions(editor.state);
  if (!cells.length) return false;
  const tr = editor.state.tr;
  for (const { node, pos } of cells) {
    const nextAttrs = attrName === 'sourceTextAlign'
      ? { ...node.attrs, sourceTextAlign: value ?? null, align: value ?? null }
      : { ...node.attrs, [attrName]: value ?? null };
    tr.setNodeMarkup(pos, null, nextAttrs);
    if (attrName === 'sourceTextAlign') {
      let childPos = pos + 1;
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        if (child.attrs?.textAlign && ['paragraph', 'heading'].includes(child.type.name)) {
          tr.setNodeMarkup(childPos, null, { ...child.attrs, textAlign: null });
        }
        childPos += child.nodeSize;
      }
    }
  }
  editor.view.dispatch(tr);
  return true;
}

class TableInteractions {
  constructor(surface) {
    this.surface = surface;
    this.editor = surface.editor;
    this.root = surface.root;
    this.rowDrag = null;
    this.popover = null;
    this.editingTableCaptions = new WeakSet();
    this.toolbar = document.body.createDiv({ cls: 'fe-rich-table-toolbar', attr: { role: 'toolbar', 'aria-label': '表格操作' } });
    this.toolbar.hidden = true;
    this.onPointerDown = this.pointerDown.bind(this);
    this.onPointerMove = this.pointerMove.bind(this);
    this.onClick = this.click.bind(this);
    this.onOutside = this.outside.bind(this);
    this.onPointerUp = this.pointerUp.bind(this);
    this.onPointerCancel = this.pointerCancel.bind(this);
    this.root.addEventListener('pointerdown', this.onPointerDown, true);
    this.root.addEventListener('pointermove', this.onPointerMove, true);
    this.root.addEventListener('click', this.onClick, true);
    this.root.addEventListener('pointerdown', this.onOutside, true);
    document.addEventListener('pointerup', this.onPointerUp, true);
    document.addEventListener('pointercancel', this.onPointerCancel, true);
    this.gutterFrame = 0;
    this.resizeFrame = 0;
    this.observedElements = new WeakSet();
    this.observer = new MutationObserver(records => {
      const relevant = records.some(record => {
        const targetEl = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        if (targetEl?.closest('.fe-rich-table-gutter,.fe-rich-table-column-gutter,.fe-rich-table-caption')) return false;
        const ownNodesOnly = [...record.addedNodes, ...record.removedNodes].every(node =>
          node.nodeType === 1 && node.matches?.('.fe-rich-table-gutter,.fe-rich-table-column-gutter,.fe-rich-table-caption')
        );
        if (targetEl?.matches?.('.tableWrapper') && (record.addedNodes.length || record.removedNodes.length) && ownNodesOnly) return false;
        if (targetEl?.closest('.tableWrapper')) return true;
        for (const nodes of [record.addedNodes, record.removedNodes]) {
          for (const node of nodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches?.('.tableWrapper,table') || node.querySelector?.('.tableWrapper,table')) return true;
          }
        }
        return false;
      });
      if (!relevant || this.gutterFrame) return;
      this.gutterFrame = requestAnimationFrame(() => {
        this.gutterFrame = 0;
        this.updateGutters();
      });
    });
    this.observer.observe(this.editor.view.dom, { childList: true, subtree: true });
    this.resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = requestAnimationFrame(() => this.syncControls());
    });
    this.updateGutters();
    this.updateSelection();
  }
  info(cell) {
    const $cell = cellAround(this.editor.state.doc.resolve(this.editor.view.posAtDOM(cell, 0)));
    if (!$cell) return null;
    const table = $cell.node(-1), start = $cell.start(-1), map = TableMap.get(table);
    return { position: $cell.pos, table, start, map, tablePosition: $cell.before(-1), rect: map.findCell($cell.pos - start) };
  }
  selectRange(anchor, head, kind) {
    const doc = this.editor.state.doc;
    const selection = kind === 'row'
      ? CellSelection.rowSelection(doc.resolve(anchor), doc.resolve(head))
      : kind === 'column'
        ? CellSelection.colSelection(doc.resolve(anchor), doc.resolve(head))
        : CellSelection.create(doc, anchor, head);
    this.editor.view.dispatch(this.editor.state.tr.setSelection(selection));
    this.editor.view.focus();
    this.updateSelection();
  }
  pointerDown(event) {
    if (event.button !== 0) return;
    const handle = event.target.closest('.fe-rich-table-row-handle');
    if (handle) {
      const source = Number(handle.dataset.row), wrapper = handle.closest('.tableWrapper');
      const info = this.info(wrapper.querySelectorAll('tr')[source]?.querySelector('td,th'));
      if (!info) return;
      this.rowDrag = { handle, wrapper, source, target: source, tablePosition: info.tablePosition, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
      handle.setPointerCapture?.(event.pointerId);
      return;
    }
    if (this.editor.view.dom.classList.contains('resize-cursor')) {
      const table = event.target.closest('table');
      if (table && this.editor.view.dom.contains(table)) this.lockColumnWidths(table);
    }
  }
  pointerMove(event) {
    const drag = this.rowDrag;
    if (drag) {
      if (drag.pointerId !== event.pointerId) return;
      if (!drag.moving && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
      drag.moving = true;
      drag.handle.classList.add('is-dragging');
      this.root.classList.add('is-row-dragging');
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.fe-rich-table-row-handle');
      for (const handle of drag.wrapper.querySelectorAll('.fe-rich-table-row-handle')) handle.classList.toggle('is-drag-over', handle === target);
      if (target && target.closest('.tableWrapper') === drag.wrapper) drag.target = Number(target.dataset.row);
      event.preventDefault();
      event.stopPropagation();
    }
  }
  pointerUp(event) {
    const drag = this.rowDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moving) {
      event.preventDefault();
      event.stopPropagation();
      this.suppressRowClick = true;
      window.setTimeout(() => { this.suppressRowClick = false; }, 0);
      this.moveRow(drag.source, drag.target);
    }
    this.finishRowDrag();
  }
  pointerCancel() { this.finishRowDrag(); }
  finishRowDrag() {
    const drag = this.rowDrag;
    if (!drag) return;
    drag.handle.classList.remove('is-dragging');
    this.root.classList.remove('is-row-dragging');
    for (const handle of drag.wrapper.querySelectorAll('.is-drag-over')) handle.classList.remove('is-drag-over');
    if (drag.handle.hasPointerCapture?.(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    this.rowDrag = null;
  }
  click(event) {
    if (event.button !== 0) return;
    const handle = event.target.closest('.fe-rich-table-row-handle');
    if (handle) {
      event.preventDefault();
      event.stopPropagation();
      if (!this.suppressRowClick) this.selectRow(handle, event);
      this.suppressRowClick = false;
      return;
    }
    const column = event.target.closest('.fe-rich-table-column-handle');
    if (column) {
      event.preventDefault();
      event.stopPropagation();
      this.selectColumnAt(column.closest('.tableWrapper'), Number(column.dataset.column), event);
    }
  }
  selectRow(handle, event) {
    const index = Number(handle.dataset.row), row = handle.closest('.tableWrapper').querySelectorAll('tr')[index];
    const cells = row?.querySelectorAll('td,th');
    if (!cells?.length) return;
    const first = this.info(cells[0]), last = this.info(cells[cells.length - 1]);
    if (!first || !last) return;
    const selection = this.editor.state.selection;
    const anchor = event.shiftKey && selection instanceof CellSelection && selection.$anchorCell.node(-1) === first.table
      ? selection.$anchorCell.pos
      : first.position;
    this.selectRange(anchor, last.position, 'row');
  }
  selectColumnAt(wrapper, column, event) {
    const firstCell = wrapper.querySelector(':scope > table td,:scope > table th');
    const info = firstCell && this.info(firstCell);
    if (!info || column < 0 || column >= info.map.width) return;
    const offset = info.map.map[column];
    if (offset === undefined) return;
    const head = this.editor.state.doc.resolve(info.start + offset);
    const selection = this.editor.state.selection;
    const anchor = event.shiftKey && selection instanceof CellSelection && selection.$anchorCell.node(-1) === info.table
      ? selection.$anchorCell.pos
      : head.pos;
    this.selectRange(anchor, head.pos, 'column');
  }
  outside(event) {
    const selection = this.editor.state.selection;
    if (!(selection instanceof CellSelection) || event.target.closest('.tableWrapper,.fe-rich-block-handle[data-block-type="table"],.fe-rich-table-toolbar,.fe-rich-table-popover')) return;
    const tablePosition = selection.$anchorCell.before(-1);
    this.editor.view.dispatch(this.editor.state.tr.setSelection(Selection.near(this.editor.state.doc.resolve(tablePosition), -1)));
    this.updateSelection();
  }
  hideToolbar() {
    this.closePopover();
    closeTextColorPopovers();
    if (this.toolbar) this.toolbar.hidden = true;
  }
  closePopover() {
    if (!this.popover) return;
    this.popover.removeListeners?.();
    this.popover.remove();
    this.popover = null;
  }
  toolbarButton(parent, label, iconName, run, { active = false, danger = false, text = '' } = {}) {
    const btn = parent.createEl('button', {
      cls: `fe-rich-tool clickable-icon${active ? ' is-active' : ''}${danger ? ' is-danger' : ''}`,
      attr: { type: 'button', 'aria-label': label, title: label },
    });
    if (iconName) {
      setIcon(btn, iconName);
      if (!btn.querySelector('svg') && iconName === 'captions') {
        setIcon(btn, 'subtitles');
        if (!btn.querySelector('svg')) setIcon(btn, 'text');
      }
    }
    if (text) btn.createSpan({ text });
    btn.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
    btn.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); run(event, btn); });
    return btn;
  }
  focusTableCaption(tablePos) {
    if (tablePos == null) return;
    let targetWrapper = null;
    const dom = this.editor.view.nodeDOM(tablePos);
    if (dom?.matches?.('.tableWrapper')) targetWrapper = dom;
    else if (dom?.closest) targetWrapper = dom.closest('.tableWrapper');
    if (!targetWrapper) {
      for (const wrapper of this.root.querySelectorAll('.tableWrapper')) {
        const firstCell = wrapper.querySelector(':scope > table td, :scope > table th');
        if (firstCell && this.info(firstCell)?.tablePosition === tablePos) {
          targetWrapper = wrapper;
          break;
        }
      }
    }
    if (!targetWrapper) return;
    this.openTableCaption(targetWrapper);
  }
  openTableCaption(wrapper) {
    this.editingTableCaptions.add(wrapper);
    this.updateGutters();
    const captionEl = wrapper.querySelector(':scope > .fe-rich-table-caption');
    const input = captionEl?.querySelector('.fe-rich-table-caption-input');
    if (!captionEl || !input) return;
    captionEl.hidden = false;
    captionEl.classList.add('is-editing');
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }
  openAlignPopover(anchor) {
    const wasSame = this.popover?.dataset.kind === 'align';
    this.closePopover();
    if (wasSame) return;
    const pop = document.body.createDiv({ cls: 'fe-rich-table-popover fe-rich-table-align-menu', attr: { role: 'dialog', 'aria-label': '单元格对齐方式', 'data-kind': 'align' } });
    this.popover = pop;
    const active = getActiveCellAttrs(this.editor);
    const addSection = (title, items, attrName, current) => {
      pop.createDiv({ cls: 'fe-rich-table-popover-label', text: title });
      for (const [label, iconName, value] of items) {
        const isCurrent = current === value;
        const btn = pop.createEl('button', {
          cls: `fe-rich-table-align-item clickable-icon${isCurrent ? ' is-selected' : ''}`,
          attr: { type: 'button' },
        });
        const iconSpan = btn.createSpan({ cls: 'fe-rich-table-align-icon' });
        setIcon(iconSpan, iconName);
        btn.createSpan({ cls: 'fe-rich-table-align-text', text: label });
        if (isCurrent) {
          const check = btn.createSpan({ cls: 'fe-rich-table-align-check' });
          setIcon(check, 'check');
        }
        btn.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
        btn.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          setSelectedCellsAttr(this.editor, attrName, isCurrent ? null : value);
          this.closePopover();
          this.updateToolbar();
        });
      }
    };
    addSection('水平对齐', [['左对齐', 'align-left', 'left'], ['居中对齐', 'align-center', 'center'], ['右对齐', 'align-right', 'right']], 'sourceTextAlign', active.sourceTextAlign);
    pop.createDiv({ cls: 'fe-rich-table-popover-sep' });
    addSection('垂直对齐', [['顶部对齐', 'arrow-up', 'top'], ['垂直居中', 'minus', 'middle'], ['底部对齐', 'arrow-down', 'bottom']], 'sourceVerticalAlign', active.sourceVerticalAlign);
    this.positionPopover(pop, anchor);
  }
  openColorPopover(anchor) {
    const wasSame = this.popover?.dataset.kind === 'color';
    this.closePopover();
    if (wasSame) return;
    const pop = document.body.createDiv({ cls: 'fe-rich-table-popover fe-rich-table-color-popover', attr: { role: 'dialog', 'aria-label': '单元格背景颜色', 'data-kind': 'color' } });
    this.popover = pop;
    pop.createDiv({ cls: 'fe-rich-table-popover-label', text: '单元格背景颜色' });
    const active = getActiveCellAttrs(this.editor);
    const grid = pop.createDiv({ cls: 'fe-rich-table-color-grid' });
    for (const [name, color] of CELL_BG_COLORS) {
      const swatch = grid.createEl('button', {
        cls: `fe-rich-table-color-swatch${color ? '' : ' is-transparent'}${active.sourceFill === color ? ' is-selected' : ''}`,
        attr: { type: 'button', 'aria-label': name, title: name },
      });
      if (color) swatch.style.setProperty('--fe-cell-swatch', color);
      swatch.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
      swatch.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        setSelectedCellsAttr(this.editor, 'sourceFill', color);
        this.closePopover();
        this.updateToolbar();
      });
    }
    const reset = pop.createEl('button', { cls: 'fe-rich-table-color-reset clickable-icon', text: '恢复默认', attr: { type: 'button' } });
    reset.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
    reset.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      setSelectedCellsAttr(this.editor, 'sourceFill', null);
      this.closePopover();
      this.updateToolbar();
    });
    this.positionPopover(pop, anchor);
  }
  positionPopover(pop, anchor) {
    const rect = anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popRect.width - 8));
    const top = rect.bottom + 6 + popRect.height <= window.innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - popRect.height - 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    const pointerdown = event => { if (!pop.contains(event.target) && !this.toolbar.contains(event.target)) this.closePopover(); };
    const keydown = event => { if (event.key === 'Escape') this.closePopover(); };
    document.addEventListener('pointerdown', pointerdown, true);
    document.addEventListener('keydown', keydown, true);
    pop.removeListeners = () => {
      document.removeEventListener('pointerdown', pointerdown, true);
      document.removeEventListener('keydown', keydown, true);
    };
  }
  updateToolbar() {
    if (!this.toolbar || this.editor.isDestroyed) return;
    const selection = this.editor.state.selection;
    if (!(selection instanceof CellSelection)) {
      this.hideToolbar();
      return;
    }
    const table = selection.$anchorCell.node(-1);
    const start = selection.$anchorCell.start(-1);
    const map = TableMap.get(table);
    const rect = map.rectBetween(selection.$anchorCell.pos - start, selection.$headCell.pos - start);
    const headerState = getTableHeaderState(table);
    const isRowSel = selection.isRowSelection();
    const isColSel = selection.isColSelection();

    this.toolbar.replaceChildren();
    if (isRowSel && rect.top === 0) {
      this.toolbarButton(this.toolbar, '标题行', 'panel-top', () => this.editor.chain().focus().toggleHeaderRow().run(), { active: headerState.headerRow, text: '标题行' });
    }
    if (isColSel && rect.left === 0) {
      this.toolbarButton(this.toolbar, '标题列', 'panel-left', () => this.editor.chain().focus().toggleHeaderColumn().run(), { active: headerState.headerColumn, text: '标题列' });
    }
    if (this.editor.can().mergeCells()) {
      this.toolbarButton(this.toolbar, '合并单元格', 'combine', () => this.editor.chain().focus().mergeCells().run());
    }
    if (this.editor.can().splitCell()) {
      this.toolbarButton(this.toolbar, '拆分单元格', 'split', () => this.editor.chain().focus().splitCell().run());
    }
    this.toolbarButton(this.toolbar, '单元格背景颜色', 'paint-bucket', (_, btn) => this.openColorPopover(btn), { active: !!getActiveCellAttrs(this.editor).sourceFill });
    this.toolbarButton(this.toolbar, '对齐方式', 'align-left', (_, btn) => this.openAlignPopover(btn));
    this.toolbarButton(this.toolbar, '题注', 'captions', () => this.focusTableCaption(selection.$anchorCell.before(-1)), { active: !!table.attrs?.sourceCaption });

    this.toolbar.createDiv({ cls: 'fe-rich-table-toolbar-sep' });
    for (const [label, iconName, cmd, markType] of [
      ['加粗', 'bold', 'toggleBold', 'bold'],
      ['删除线', 'strikethrough', 'toggleStrike', 'strike'],
      ['斜体', 'italic', 'toggleItalic', 'italic'],
      ['下划线', 'underline', 'toggleUnderline', 'underline'],
      ['行内代码', 'code', 'toggleCode', 'code'],
    ]) {
      this.toolbarButton(this.toolbar, label, iconName, () => this.editor.chain().focus()[cmd]().run(), { active: this.editor.isActive(markType) });
    }
    const colorControl = createColorButton(this.toolbar, this.editor);
    colorControl.update();

    if (isRowSel || isColSel) {
      this.toolbar.createDiv({ cls: 'fe-rich-table-toolbar-sep' });
      if (isRowSel) this.toolbarButton(this.toolbar, '删除当前行', 'trash-2', () => this.editor.chain().focus().deleteRow().run(), { danger: true });
      else if (isColSel) this.toolbarButton(this.toolbar, '删除当前列', 'trash-2', () => this.editor.chain().focus().deleteColumn().run(), { danger: true });
    }

    let minLeft = Infinity, minTop = Infinity, maxRight = -Infinity;
    const seen = new Set();
    for (let r = rect.top; r < rect.bottom; r++) {
      for (let c = rect.left; c < rect.right; c++) {
        const offset = map.map[r * map.width + c];
        if (seen.has(offset)) continue;
        seen.add(offset);
        const dom = this.editor.view.nodeDOM(start + offset);
        if (!dom?.getBoundingClientRect) continue;
        const box = dom.getBoundingClientRect();
        if (!box.width && !box.height) continue;
        minLeft = Math.min(minLeft, box.left);
        minTop = Math.min(minTop, box.top);
        maxRight = Math.max(maxRight, box.right);
      }
    }
    if (!Number.isFinite(minLeft)) {
      this.hideToolbar();
      return;
    }
    this.toolbar.hidden = false;
    const tbRect = this.toolbar.getBoundingClientRect();
    const left = Math.max(8, Math.min((minLeft + maxRight) / 2 - tbRect.width / 2, window.innerWidth - tbRect.width - 8));
    const top = Math.max(8, minTop - tbRect.height - 10);
    this.toolbar.style.left = `${left}px`;
    this.toolbar.style.top = `${top}px`;
  }
  updateSelection() {
    const selection = this.editor.state.selection;
    for (const handle of this.root.querySelectorAll('.fe-rich-table-row-handle,.fe-rich-table-column-handle')) handle.classList.remove('is-selected');
    if (selection instanceof CellSelection) {
      const table = selection.$anchorCell.node(-1), start = selection.$anchorCell.start(-1), map = TableMap.get(table);
      const rect = map.rectBetween(selection.$anchorCell.pos - start, selection.$headCell.pos - start);
      for (const wrapper of this.root.querySelectorAll('.tableWrapper')) {
        const firstCell = wrapper.querySelector('td,th');
        if (!firstCell || this.info(firstCell)?.table !== table) continue;
        if (selection.isRowSelection()) {
          const handles = wrapper.querySelectorAll('.fe-rich-table-row-handle');
          for (let row = rect.top; row < rect.bottom; row++) handles[row]?.classList.add('is-selected');
        }
        if (selection.isColSelection()) {
          const handles = wrapper.querySelectorAll('.fe-rich-table-column-handle');
          for (let column = rect.left; column < rect.right; column++) handles[column]?.classList.add('is-selected');
        }
      }
    }
    this.updateToolbar();
  }
  lockColumnWidths(tableEl) {
    const firstCell = tableEl.querySelector('td,th');
    const info = firstCell && this.info(firstCell);
    if (!info) return;
    const cols = [...tableEl.querySelectorAll(':scope > colgroup > col')];
    if (cols.length !== info.map.width) return;
    const measured = cols.map(col => Math.max(48, Math.round(col.getBoundingClientRect().width)));
    const seen = new Set();
    const tr = this.editor.state.tr;
    let changed = false;
    for (let row = 0; row < info.map.height; row++) {
      for (let col = 0; col < info.map.width; col++) {
        const offset = info.map.map[row * info.map.width + col];
        if (seen.has(offset)) continue;
        seen.add(offset);
        const cell = info.table.nodeAt(offset);
        if (!cell) continue;
        const colspan = cell.attrs.colspan || 1;
        const existing = Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth : null;
        if (existing && existing.length === colspan && existing.every(w => w > 0)) continue;
        const nextWidths = Array.from({ length: colspan }, (_, i) => (existing?.[i] > 0 ? existing[i] : measured[col + i] || 120));
        tr.setNodeMarkup(info.start + offset, null, { ...cell.attrs, colwidth: nextWidths });
        changed = true;
      }
    }
    if (changed) this.editor.view.dispatch(tr);
  }
  moveRow(source, target) {
    const drag = this.rowDrag;
    if (!drag || source === target) return;
    moveTableRow({ from: source, to: target, select: true, pos: drag.tablePosition + 1 })(this.editor.state, this.editor.view.dispatch);
    this.updateGutters();
    this.updateSelection();
  }
  observeElement(element) {
    if (!element || this.observedElements.has(element)) return;
    this.resizeObserver.observe(element);
    this.observedElements.add(element);
  }
  updateGutters() {
    if (this.editor.isDestroyed) return;
    for (const wrapper of this.root.querySelectorAll('.tableWrapper')) {
      const table = wrapper.querySelector(':scope > table');
      if (!table) continue;
      this.observeElement(table);
      const firstCell = table.querySelector('td, th');
      const tableInfo = firstCell ? this.info(firstCell) : null;
      const captionValue = (tableInfo?.table?.attrs?.sourceCaption || '').trim();
      let captionEl = wrapper.querySelector(':scope > .fe-rich-table-caption');
      if (!captionEl) {
        captionEl = document.createElement('div');
        captionEl.className = 'fe-rich-table-caption';
        captionEl.contentEditable = 'false';
        const prefix = document.createElement('span');
        prefix.className = 'fe-rich-caption-prefix';
        prefix.setAttribute('aria-hidden', 'true');
        const textSpan = document.createElement('span');
        textSpan.className = 'fe-rich-caption-text';
        textSpan.title = '点击编辑表格题注';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'fe-rich-table-caption-input';
        input.placeholder = '输入表格题注...';
        input.setAttribute('aria-label', '表格题注');
        captionEl.append(prefix, textSpan, input);
        wrapper.insertBefore(captionEl, wrapper.firstChild);
        const stop = event => event.stopPropagation();
        captionEl.addEventListener('pointerdown', stop);
        captionEl.addEventListener('mousedown', stop);
        textSpan.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          this.openTableCaption(wrapper);
        });
        input.addEventListener('click', stop);
        input.addEventListener('keydown', event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            input.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            const fc = wrapper.querySelector(':scope > table td, :scope > table th');
            const inf = fc ? this.info(fc) : null;
            input.value = (inf?.table?.attrs?.sourceCaption || '').trim();
            this.editingTableCaptions.delete(wrapper);
            input.blur();
          }
        });
        input.addEventListener('blur', () => {
          this.editingTableCaptions.delete(wrapper);
          const fc = wrapper.querySelector(':scope > table td, :scope > table th');
          const inf = fc ? this.info(fc) : null;
          const next = input.value.trim() || null;
          if (inf && next !== (inf.table.attrs?.sourceCaption || null)) {
            this.editor.view.dispatch(this.editor.state.tr.setNodeMarkup(inf.tablePosition, null, { ...inf.table.attrs, sourceCaption: next }));
            this.updateGutters();
            return;
          }
          const finalCap = inf ? (next || '') : '';
          wrapper.classList.toggle('has-caption', !!finalCap);
          textSpan.textContent = finalCap;
          captionEl.classList.remove('is-editing');
          captionEl.hidden = !finalCap;
          this.syncControls();
        });
      }
      const captionInput = captionEl.querySelector('.fe-rich-table-caption-input');
      const captionText = captionEl.querySelector('.fe-rich-caption-text');
      const isEditing = this.editingTableCaptions.has(wrapper) || document.activeElement === captionInput;
      const hasCap = !!captionValue;
      wrapper.classList.toggle('has-caption', hasCap);
      captionEl.classList.toggle('is-editing', isEditing);
      captionEl.hidden = !hasCap && !isEditing;
      if (captionText && captionText.textContent !== captionValue) captionText.textContent = captionValue;
      if (captionInput && document.activeElement !== captionInput && captionInput.value !== captionValue) captionInput.value = captionValue;
      let columnGutter = wrapper.querySelector(':scope > .fe-rich-table-column-gutter');
      if (!columnGutter) {
        columnGutter = document.createElement('div');
        columnGutter.className = 'fe-rich-table-column-gutter';
        wrapper.insertBefore(columnGutter, table);
      }
      const columns = table.querySelectorAll(':scope > colgroup > col');
      for (const column of columns) this.observeElement(column);
      for (const row of table.rows) this.observeElement(row);
      if (columnGutter.children.length !== columns.length) {
        columnGutter.replaceChildren();
        for (let index = 0; index < columns.length; index++) {
          const handle = document.createElement('button');
          handle.type = 'button'; handle.className = 'fe-rich-table-column-handle clickable-icon'; handle.dataset.column = String(index);
          handle.setAttribute('aria-label', `选择第 ${index + 1} 列`); handle.title = `第 ${index + 1} 列：点击选择`;
          columnGutter.appendChild(handle);
        }
      }
      let gutter = wrapper.querySelector(':scope > .fe-rich-table-gutter');
      if (!gutter) {
        gutter = document.createElement('div');
        gutter.className = 'fe-rich-table-gutter';
        wrapper.insertBefore(gutter, table);
      }
      if (gutter.children.length !== table.rows.length) {
        gutter.replaceChildren();
        for (let index = 0; index < table.rows.length; index++) {
          const handle = document.createElement('button');
          handle.type = 'button';
          handle.className = 'fe-rich-table-row-handle clickable-icon';
          handle.dataset.row = String(index);
          handle.setAttribute('aria-label', `选择第 ${index + 1} 行，拖动可排序`);
          handle.title = `第 ${index + 1} 行：点击选择，拖动排序`;
          gutter.appendChild(handle);
        }
      }
    }
    this.syncControls();
    this.updateSelection();
  }
  syncControls() {
    const plans = [];
    for (const wrapper of this.root.querySelectorAll('.tableWrapper')) {
      const table = wrapper.querySelector(':scope > table');
      if (!table) continue;
      const gutter = wrapper.querySelector(':scope > .fe-rich-table-gutter');
      const bar = wrapper.querySelector(':scope > .fe-rich-table-column-gutter');
      const caption = wrapper.querySelector(':scope > .fe-rich-table-caption');
      if (!gutter || !bar) continue;
      const tableRect = table.getBoundingClientRect();
      const gutterRect = gutter.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      const handles = gutter.children;
      const rowRects = handles.length === table.rows.length
        ? [...table.rows].map(row => row.getBoundingClientRect())
        : null;
      const columns = table.querySelectorAll(':scope > colgroup > col');
      const colRects = bar.children.length === columns.length
        ? [...columns].map(column => column.getBoundingClientRect())
        : null;
      plans.push({ gutter, bar, caption, tableRect, gutterRect, barRect, handles, rowRects, colRects });
    }
    for (const plan of plans) {
      const { gutter, bar, caption, tableRect, gutterRect, barRect, handles, rowRects, colRects } = plan;
      gutter.style.height = `${tableRect.height}px`;
      if (caption && tableRect.width > 0) caption.style.width = `${tableRect.width}px`;
      if (rowRects) {
        for (let index = 0; index < rowRects.length; index++) {
          const rect = rowRects[index];
          handles[index].style.top = `${rect.top - gutterRect.top}px`;
          handles[index].style.height = `${rect.height}px`;
        }
      }
      if (colRects) {
        bar.style.width = `${tableRect.width}px`;
        const barHandles = bar.children;
        for (let index = 0; index < colRects.length; index++) {
          const rect = colRects[index];
          barHandles[index].style.left = `${rect.left - barRect.left}px`;
          barHandles[index].style.width = `${rect.width}px`;
        }
      }
    }
  }
  destroy() {
    this.finishRowDrag();
    this.hideToolbar();
    this.toolbar?.remove();
    this.toolbar = null;
    this.observer.disconnect();
    this.resizeObserver.disconnect();
    cancelAnimationFrame(this.gutterFrame);
    cancelAnimationFrame(this.resizeFrame);
    this.root.removeEventListener('pointerdown', this.onPointerDown, true);
    this.root.removeEventListener('pointermove', this.onPointerMove, true);
    this.root.removeEventListener('click', this.onClick, true);
    this.root.removeEventListener('pointerdown', this.onOutside, true);
    document.removeEventListener('pointerup', this.onPointerUp, true);
    document.removeEventListener('pointercancel', this.onPointerCancel, true);
  }
}
module.exports = { TableInteractions, CELL_BG_COLORS, getTableHeaderState, toggleTableHeader, distributeColumnWidths, setSelectedCellsAttr, getActiveCellAttrs };
