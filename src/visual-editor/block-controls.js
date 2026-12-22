const { NodeSelection, Selection, TextSelection } = require('@tiptap/pm/state');
const { setIcon } = require('obsidian');
const { BLOCK_HOVER_KEY } = require('./schema');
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

function measureBlockContentRight(element, targetRect) {
  if (!element || !targetRect) return targetRect?.right ?? null;
  if (!element.matches?.('p,h1,h2,h3,h4,h5,h6,blockquote,li')) return targetRect.right;
  const text = (element.textContent || '').trim();
  if (!text) return targetRect.left;
  const ownerDoc = element.ownerDocument;
  if (typeof ownerDoc?.createRange !== 'function') return targetRect.right;
  try {
    const range = ownerDoc.createRange();
    range.selectNodeContents(element);
    const rect = range.getBoundingClientRect();
    if (!rect || !Number.isFinite(rect.right) || rect.width <= 0) return targetRect.right;
    return Math.max(targetRect.left, Math.min(targetRect.right, rect.right));
  } catch {
    return targetRect.right;
  }
}

function resolveBlockDropTarget({ doc, sourcePos, target, clientX, clientY, startX, targetRect, contentRight, editorRect, rootRect }) {
  if (!target || target.pos === sourcePos || !targetRect) return null;
  const sourceNode = doc.nodeAt(sourcePos);
  const targetNode = doc.nodeAt(target.pos);
  if (!sourceNode || !targetNode) return null;
  const $source = doc.resolve(sourcePos);
  const $target = doc.resolve(target.pos);
  if ($source.parent !== $target.parent) return null;

  const isTopLevel = $source.depth === 0 && $target.depth === 0;
  const targetAcceptsColumn = targetNode.type.name !== 'columns' || targetNode.childCount < 4;
  const draggedRightEnough = clientX - startX >= 80;
  const blockRightStart = targetRect.left + targetRect.width * 0.6;
  const hasShortContent = Number.isFinite(contentRight)
    && contentRight > targetRect.left
    && contentRight < targetRect.left + targetRect.width * 0.5;
  const rightZoneStart = hasShortContent
    ? Math.min(blockRightStart, Math.max(contentRight + 24, targetRect.left + 96))
    : blockRightStart;
  const inRightEdgeZone = clientX >= rightZoneStart;
  const maxRightBound = Math.max(targetRect.right, editorRect?.right || 0, rootRect?.right || 0) + 48;
  const withinOuterRightBound = clientX <= maxRightBound;
  const verticalPad = targetRect.height <= 64 ? 0 : Math.min(16, targetRect.height * 0.12);
  const inVerticalMiddle = clientY >= targetRect.top + verticalPad && clientY <= targetRect.bottom - verticalPad;

  if (isTopLevel && sourceNode.type.name !== 'columns' && targetAcceptsColumn && draggedRightEnough && inRightEdgeZone && withinOuterRightBound && inVerticalMiddle) {
    return { mode: 'column-right', target, rect: targetRect };
  }

  const before = clientY < targetRect.top + targetRect.height / 2;
  const raw = before ? target.pos : target.pos + targetNode.nodeSize;
  if (raw !== sourcePos && raw !== sourcePos + sourceNode.nodeSize) {
    return { mode: 'vertical', target, before, raw, rect: targetRect };
  }
  return null;
}

function applyColumnRightDrop(state, sourcePos, targetPos) {
  if (sourcePos === targetPos) return null;
  const { doc, schema } = state;
  const sourceNode = doc.nodeAt(sourcePos);
  const targetNode = doc.nodeAt(targetPos);
  if (!sourceNode || !targetNode) return null;
  const $source = doc.resolve(sourcePos);
  const $target = doc.resolve(targetPos);
  if ($source.depth !== 0 || $target.depth !== 0 || sourceNode.type.name === 'columns') return null;

  let columnsNode;
  if (targetNode.type.name === 'columns') {
    if (targetNode.childCount >= 4) return null;
    const existing = [];
    targetNode.forEach(col => existing.push(col));
    const count = existing.length + 1;
    const newCol = schema.nodes.column.create({ width: 100 / count }, sourceNode);
    const all = [...existing, newCol];
    const total = all.reduce((sum, col) => sum + (col.attrs.width || 1), 0);
    let allocated = 0;
    const normalized = all.map((col, idx) => {
      const width = idx === all.length - 1
        ? Number((100 - allocated).toFixed(4))
        : Number(((col.attrs.width || 1) / total * 100).toFixed(4));
      allocated += width;
      return col.type.create({ ...col.attrs, width }, col.content);
    });
    columnsNode = schema.nodes.columns.create(targetNode.attrs, normalized);
  } else {
    const leftCol = schema.nodes.column.create({ width: 50 }, targetNode);
    const rightCol = schema.nodes.column.create({ width: 50 }, sourceNode);
    columnsNode = schema.nodes.columns.create(null, [leftCol, rightCol]);
  }

  const tr = state.tr;
  let columnsPos;
  if (sourcePos < targetPos) {
    tr.replaceWith(targetPos, targetPos + targetNode.nodeSize, columnsNode);
    tr.delete(sourcePos, sourcePos + sourceNode.nodeSize);
    columnsPos = targetPos - sourceNode.nodeSize;
  } else {
    tr.delete(sourcePos, sourcePos + sourceNode.nodeSize);
    tr.replaceWith(targetPos, targetPos + targetNode.nodeSize, columnsNode);
    columnsPos = targetPos;
  }
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(columnsPos + 2, tr.doc.content.size))));
  return tr;
}
class BlockControls {
  constructor(surface) {
    this.surface = surface; this.editor = surface.editor; this.root = surface.root; this.target = null; this.menu = null; this.hideTimer = 0; this.hoverOpenTimer = 0; this.hoverCloseTimer = 0; this.handleHover = false; this.menuHover = false; this.highlightedRange = null; this.columnDropEl = null;
    this.handle = this.root.createDiv({ cls: 'fe-rich-block-handle' }); this.handle.hidden = true;
    this.type = this.handle.createEl('button', { cls: 'fe-rich-block-type clickable-icon', attr: { type: 'button' } });
    this.grip = this.handle.createEl('button', { cls: 'fe-rich-block-grip clickable-icon', attr: { type: 'button' } }); setIcon(this.grip, 'grip-vertical');
    this.dropIndicator = this.root.createDiv({ cls: 'fe-rich-block-drop-indicator' }); this.dropIndicator.hidden = true;
    for (const button of [this.type, this.grip]) {
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        if (this.suppressGripClick) { this.suppressGripClick = false; return; }
        this.cancelHoverOpen();
        this.openMenu();
      });
    }
    this.handle.addEventListener('pointerdown', event => this.startDrag(event, this.target, this.handle));
    this.handle.addEventListener('pointerenter', () => {
      this.handleHover = true;
      this.cancelHide();
      this.cancelHoverClose();
      this.highlightTarget(true);
      if (!this.menu && !this.drag && this.target) {
        this.cancelHoverOpen();
        this.hoverOpenTimer = window.setTimeout(() => {
          this.hoverOpenTimer = 0;
          if (this.handleHover && !this.menu && !this.drag && this.target) this.openMenu();
        }, 120);
      }
    });
    this.handle.addEventListener('pointerleave', () => {
      this.handleHover = false;
      this.cancelHoverOpen();
      if (this.menu) this.scheduleHoverClose();
      else this.highlightTarget(false);
    });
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
    if (!this.editor.view.dom.contains(target) || target.closest('.fe-rich-callout-controls,.fe-rich-columns-controls,.fe-rich-column-handles,.fe-rich-image-resize,.fe-rich-image-toolbar,.fe-rich-board')) return null;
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
  startDrag(event, target = this.target, handle = this.handle) {
    if (event.button !== 0 || !target) return;
    event.preventDefault(); event.stopPropagation();
    this.cancelHoverOpen(); this.cancelHoverClose(); this.highlightTarget(false);
    this.closeMenu(); this.target = target;
    this.drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, target, handle, moving: false, drop: null };
    const { ownerDocument } = this.root;
    ownerDocument.addEventListener('pointermove', this.dragPointerMove, true);
    ownerDocument.addEventListener('pointerup', this.dragPointerUp, true);
    ownerDocument.addEventListener('pointercancel', this.dragPointerCancel, true);
    handle.setPointerCapture?.(event.pointerId); this.cancelHide();
  }
  setColumnDropTarget(el) {
    if (this.columnDropEl === el) return;
    this.columnDropEl?.classList?.remove('fe-rich-block-column-target');
    this.columnDropEl = el || null;
    this.columnDropEl?.classList?.add('fe-rich-block-column-target');
  }
  findDropTarget(clientX, clientY, sourcePos) {
    const hit = document.elementFromPoint(clientX, clientY);
    let target = hit ? this.findElement(hit) : null;
    if (!target) {
      const viewDom = this.editor.view.dom;
      const editorRect = viewDom.getBoundingClientRect();
      const rootRect = this.root.getBoundingClientRect();
      const minX = Math.min(editorRect.left, rootRect.left) - 24;
      const maxX = Math.max(editorRect.right, rootRect.right) + 48;
      if (clientX >= minX && clientX <= maxX) {
        let best = null;
        let bestDist = Infinity;
        for (const child of viewDom.children) {
          const rect = child.getBoundingClientRect();
          if (clientY >= rect.top - 6 && clientY <= rect.bottom + 6) {
            const dist = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
            if (dist < bestDist) {
              const probe = child.matches('.tableWrapper') ? child.querySelector(':scope > table') || child : child;
              const candidate = this.findElement(probe);
              if (candidate) {
                best = candidate;
                bestDist = dist;
                if (dist === 0) break;
              }
            }
          }
        }
        target = best;
      }
    }
    if (target) {
      const doc = this.editor.state.doc;
      const $source = doc.resolve(sourcePos);
      const $target = doc.resolve(target.pos);
      if ($source.depth === 0 && $target.depth > 0) {
        const topPos = $target.before(1);
        const topNode = doc.nodeAt(topPos);
        const topDom = this.editor.view.nodeDOM(topPos);
        if (topNode && topDom?.nodeType === 1) {
          const element = topDom.matches('.tableWrapper') ? topDom.querySelector(':scope > table') || topDom : topDom;
          target = { element, pos: topPos, type: topNode.type.name };
        }
      }
    }
    return target;
  }
  dragMove(event) {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
    if (!drag.moving) {
      drag.moving = true; this.handle.classList.add('is-dragging'); drag.handle.classList.add('is-dragging'); drag.target.element.classList.add('fe-rich-block-dragging');
    }
    const target = this.findDropTarget(event.clientX, event.clientY, drag.target.pos);
    const targetRect = target?.element.getBoundingClientRect();
    const editorRect = this.editor.view.dom.getBoundingClientRect();
    const rootRect = this.root.getBoundingClientRect();
    const contentRight = target ? measureBlockContentRight(target.element, targetRect) : null;
    drag.drop = resolveBlockDropTarget({
      doc: this.editor.state.doc,
      sourcePos: drag.target.pos,
      target,
      clientX: event.clientX,
      clientY: event.clientY,
      startX: drag.startX,
      targetRect,
      contentRight,
      editorRect,
      rootRect,
    });
    this.setColumnDropTarget(drag.drop?.mode === 'column-right' ? drag.drop.target.element : null);
    this.dropIndicator.hidden = !drag.drop;
    this.dropIndicator.classList.toggle('is-vertical', drag.drop?.mode === 'column-right');
    if (drag.drop) {
      const { rect } = drag.drop;
      if (drag.drop.mode === 'column-right') {
        const rawLeft = rect.right - rootRect.left + 4;
        const clampedLeft = rawLeft > rootRect.width - 5
          ? Math.max(0, Math.min(rootRect.width - 5, rect.right - rootRect.left - 3))
          : Math.max(0, rawLeft);
        this.dropIndicator.style.left = `${clampedLeft}px`;
        this.dropIndicator.style.top = `${rect.top - rootRect.top}px`;
        this.dropIndicator.style.height = `${rect.height}px`;
        this.dropIndicator.style.width = '';
      } else {
        this.dropIndicator.style.left = `${rect.left - rootRect.left}px`;
        this.dropIndicator.style.width = `${rect.width}px`;
        this.dropIndicator.style.top = `${(drag.drop.before ? rect.top : rect.bottom) - rootRect.top - 1}px`;
        this.dropIndicator.style.height = '';
      }
    }
    event.preventDefault();
  }
  finishDrag(event) {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moving && drag.drop) {
      const source = drag.target;
      if (drag.drop.mode === 'column-right') {
        const tr = applyColumnRightDrop(this.editor.state, source.pos, drag.drop.target.pos);
        if (tr) {
          this.editor.view.dispatch(tr);
          this.editor.commands.focus();
        }
      } else {
        const node = this.editor.state.doc.nodeAt(source.pos);
        if (node) {
          const insertPos = drag.drop.raw > source.pos ? drag.drop.raw - node.nodeSize : drag.drop.raw;
          const tr = this.editor.state.tr.delete(source.pos, source.pos + node.nodeSize).insert(insertPos, node);
          tr.setSelection(NodeSelection.create(tr.doc, insertPos)); this.editor.view.dispatch(tr); this.syncRootOrder(); this.editor.commands.focus();
        }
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
    drag.target.element.classList.remove('fe-rich-block-dragging'); this.handle.classList.remove('is-dragging'); drag.handle.classList.remove('is-dragging');
    this.setColumnDropTarget(null);
    this.dropIndicator.hidden = true;
    this.dropIndicator.classList.remove('is-vertical');
    this.dropIndicator.style.width = '';
    this.dropIndicator.style.height = '';
    if (drag.handle.hasPointerCapture?.(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    this.drag = null; if (drag.moving) this.hide();
  }
  highlightTarget(active) {
    if (!this.editor || this.editor.isDestroyed || !this.editor.view) return;
    let next = null;
    if (active && this.target && Number.isInteger(this.target.pos)) {
      const node = this.editor.state.doc.nodeAt(this.target.pos);
      if (node) next = { from: this.target.pos, to: this.target.pos + node.nodeSize };
    }
    if (this.highlightedRange?.from === next?.from && this.highlightedRange?.to === next?.to) return;
    this.highlightedRange = next;
    this.editor.view.dispatch(this.editor.state.tr.setMeta(BLOCK_HOVER_KEY, next));
  }
  cancelHoverOpen() { window.clearTimeout(this.hoverOpenTimer); this.hoverOpenTimer = 0; }
  cancelHoverClose() { window.clearTimeout(this.hoverCloseTimer); this.hoverCloseTimer = 0; }
  scheduleHoverClose() {
    this.cancelHoverClose();
    this.hoverCloseTimer = window.setTimeout(() => {
      this.hoverCloseTimer = 0;
      if (!this.handleHover && !this.menuHover) this.closeMenu();
    }, 180);
  }
  cancelHide() { window.clearTimeout(this.hideTimer); this.hideTimer = 0; }
  scheduleHide() { this.cancelHide(); this.hideTimer = window.setTimeout(() => this.hide(), 140); }
  hide() { this.cancelHide(); this.cancelHoverOpen(); this.cancelHoverClose(); if (!this.menu && !this.drag?.moving) { this.handleHover = false; this.highlightTarget?.(false); this.handle.hidden = true; this.target = null; } }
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
    else if (name === 'align') {
      if (target?.type === 'image') {
        const node = this.editor.state.doc.nodeAt(target.pos);
        if (node?.type.name === 'image') {
          const sourceAlign = value === 'center' || value === 'right' ? value : null;
          this.editor.view.dispatch(this.editor.state.tr.setNodeMarkup(target.pos, undefined, { ...node.attrs, sourceAlign }));
          this.editor.commands.focus();
        }
      } else if (this.select()) {
        this.editor.chain().focus().setTextAlign(value).run();
      }
    }
    else if (name === 'move') this.move(value);
    else if (name === 'add') this.addBelow();
    else if (name === 'delete') { if (this.select()) this.editor.chain().focus().deleteSelection().run(); }
    else if (name === 'cut' || name === 'copy') { if (this.select()) this.root.ownerDocument.execCommand(name); }
  }
  menuButton(parent, label, iconName, run, className = '') {
    const button = parent.createEl('button', { cls: `fe-rich-block-menu-button clickable-icon ${className}`, attr: { type: 'button', 'aria-label': label, title: label } });
    if (iconName) {
      setIcon(button, iconName);
      if (!button.querySelector('svg') && iconName === 'captions') {
        setIcon(button, 'subtitles');
        if (!button.querySelector('svg')) setIcon(button, 'text');
      }
    } else button.appendText(label);
    button.addEventListener('mousedown', event => event.preventDefault()); button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); run(); }); return button;
  }
  openMenu(anchor = this.handle) {
    if (!this.target) return;
    const target = this.target;
    const hadHover = this.handleHover;
    this.closeMenu();
    this.target = target;
    this.handleHover = hadHover;
    this.handle.hidden = false;
    this.cancelHide(); this.cancelHoverOpen(); this.cancelHoverClose();
    this.menuAnchor = anchor; anchor.classList.add('is-active');
    this.highlightTarget(true);
    const menu = document.body.createDiv({ cls: 'fe-rich-block-menu', attr: { role: 'dialog', 'aria-label': '块操作' } }); this.menu = menu;
    menu.addEventListener('pointerenter', () => {
      this.menuHover = true;
      this.cancelHoverClose();
      this.cancelHide();
    });
    menu.addEventListener('pointerleave', () => {
      this.menuHover = false;
      this.scheduleHoverClose();
    });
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
      const capBtn = this.menuButton(settings, '表格题注', 'captions', () => {
        const targetPos = this.target?.pos;
        this.closeMenu();
        this.surface.tableInteractions?.focusTableCaption(targetPos);
      });
      capBtn.appendText(tableNode?.attrs?.sourceCaption ? '编辑表格题注' : '添加表格题注');
    } else {
      const alignment = this.menuButton(actions, '对齐方式', 'align-left', () => submenu.classList.toggle('is-open'));
      alignment.appendText('对齐方式');
      const submenu = menu.createDiv({ cls: 'fe-rich-block-submenu' });
      for (const [label, icon, value] of [['左对齐', 'align-left', 'left'], ['居中', 'align-center', 'center'], ['右对齐', 'align-right', 'right']]) this.menuButton(submenu, label, icon, () => this.action('align', value));
      submenu.classList.toggle('is-disabled', !['paragraph', 'heading', 'image'].includes(this.target.type));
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
    const anchorRect = anchor.getBoundingClientRect(), rect = menu.getBoundingClientRect();
    const spaceBelow = window.innerHeight - anchorRect.bottom - 8;
    const spaceAbove = anchorRect.top - 8;
    const placeAbove = rect.height + 4 > spaceBelow && spaceAbove > spaceBelow;
    menu.style.left = `${Math.max(8, Math.min(anchorRect.left, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(8, placeAbove ? anchorRect.top - rect.height - 4 : anchorRect.bottom + 4)}px`;
  }
  closeMenu() {
    this.cancelHoverOpen?.(); this.cancelHoverClose?.(); this.menuHover = false;
    this.menuAnchor?.classList.remove('is-active'); this.menuAnchor = null;
    this.highlightTarget?.(false);
    if (!this.menu) return;
    this.menu.removeListeners?.(); this.menu.remove(); this.menu = null; this.hide();
  }
  destroy() {
    this.closeMenu(); this.cleanupDrag(); this.cancelHide(); this.cancelHoverOpen?.(); this.cancelHoverClose?.(); this.highlightTarget?.(false); this.root.removeEventListener('pointermove', this.pointerMove, true); this.surface.scroller.removeEventListener('scroll', this.scroll); this.handle.remove(); this.dropIndicator.remove();
  }
}
module.exports = { BlockControls, resolveBlockDropTarget, applyColumnRightDrop, measureBlockContentRight };
