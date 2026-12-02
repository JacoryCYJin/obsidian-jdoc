const { Node, mergeAttributes } = require('@tiptap/core');
const { TextSelection } = require('@tiptap/pm/state');
const { Menu, setIcon } = require('obsidian');

function columnContext(state) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type.name === 'columns') return { node: $from.node(depth), pos: $from.before(depth), index: $from.index(depth) };
  return null;
}
function resizePair(widths, index, delta, available) {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const next = widths.map(width => width / total * 100);
  const pair = next[index] + next[index + 1], min = Math.min(80 / Math.max(1, available) * 100, pair * 0.35);
  next[index] = Math.max(min, Math.min(pair - min, next[index] + delta / Math.max(1, available) * 100)); next[index + 1] = pair - next[index];
  return next;
}
const Column = Node.create({
  name: 'column', content: 'block+', isolating: true,
  addAttributes() { return { width: { default: 50, parseHTML: el => Number(el.getAttribute('data-width')) || 50 } }; },
  parseHTML() { return [{ tag: 'section[data-fe-column]' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['section', mergeAttributes(HTMLAttributes, { 'data-fe-column': '', 'data-width': node.attrs.width, class: 'fe-rich-column' }), 0]; },
});
const Columns = Node.create({
  name: 'columns', group: 'block', content: 'column{2,4}', defining: true, isolating: true,
  parseHTML() { return [{ tag: 'section[data-fe-columns]' }]; },
  renderHTML({ HTMLAttributes }) { return ['section', mergeAttributes(HTMLAttributes, { 'data-fe-columns': '' }), 0]; },
  addCommands() { return {
    insertColumns: (count = 2) => ({ state, dispatch }) => {
      if (columnContext(state)) return false;
      const { $from, $to } = state.selection;
      const from = $from.depth ? $from.before(1) : $from.pos, to = $to.depth ? $to.after(1) : $to.pos;
      const content = state.doc.slice(from, to).content;
      const children = Array.from({ length: Math.max(2, Math.min(4, count)) }, (_, index) => state.schema.nodes.column.create({ width: 100 / count }, index === 0 && content.childCount ? content : state.schema.nodes.paragraph.create()));
      if (dispatch) { const tr = state.tr.replaceWith(from, to, state.schema.nodes.columns.create(null, children)); tr.setSelection(TextSelection.near(tr.doc.resolve(from + 3))); dispatch(tr); }
      return true;
    },
    addColumn: () => ({ state, dispatch }) => {
      const ctx = columnContext(state); if (!ctx || ctx.node.childCount >= 4) return false;
      const children = []; ctx.node.forEach(node => children.push(node)); children.splice(ctx.index + 1, 0, state.schema.nodes.column.create({ width: 100 / (children.length + 1) }, state.schema.nodes.paragraph.create()));
      const total = children.reduce((sum, child) => sum + child.attrs.width, 0);
      if (dispatch) dispatch(state.tr.replaceWith(ctx.pos, ctx.pos + ctx.node.nodeSize, ctx.node.type.create(ctx.node.attrs, children.map(child => child.type.create({ ...child.attrs, width: child.attrs.width / total * 100 }, child.content)))));
      return true;
    },
    removeColumn: () => ({ state, dispatch }) => {
      const ctx = columnContext(state); if (!ctx) return false;
      const children = []; ctx.node.forEach((node, _, index) => { if (index !== ctx.index) children.push(node); });
      // Keep all contents when removing the layout: deleting text remains an ordinary explicit edit.
      const removed = ctx.node.child(ctx.index);
      const recipient = Math.min(ctx.index, children.length - 1);
      children[recipient] = children[recipient].type.create(children[recipient].attrs, children[recipient].content.append(removed.content));
      if (dispatch) dispatch(state.tr.replaceWith(ctx.pos, ctx.pos + ctx.node.nodeSize, children.length === 1 ? children[0].content : ctx.node.type.create(ctx.node.attrs, children)));
      return true;
    },
    removeColumns: () => ({ state, dispatch }) => {
      const ctx = columnContext(state); if (!ctx) return false;
      let content = state.schema.nodes.paragraph.create().content; ctx.node.forEach(column => { content = content.append(column.content); });
      if (dispatch) dispatch(state.tr.replaceWith(ctx.pos, ctx.pos + ctx.node.nodeSize, content)); return true;
    },
  }; },
  addNodeView() { return ({ node, editor, getPos }) => {
    const dom = document.createElement('section'); dom.className = 'fe-rich-columns-host';
    const controls = dom.appendChild(document.createElement('div')); controls.className = 'fe-rich-columns-controls'; controls.contentEditable = 'false';
    const options = controls.appendChild(document.createElement('button')); options.type = 'button'; options.setAttribute('aria-label', '分栏设置'); setIcon(options, 'columns-2');
    const body = dom.appendChild(document.createElement('div')); body.className = 'fe-rich-columns';
    const overlay = dom.appendChild(document.createElement('div')); overlay.className = 'fe-rich-column-handles'; overlay.contentEditable = 'false';
    let current = node, drag = null;
    const weights = () => { const result = []; current.forEach(child => result.push(child.attrs.width)); return result; };
    const place = () => {
      const rect = dom.getBoundingClientRect(), columns = [...body.children];
      [...overlay.children].forEach((handle, index) => { const a = columns[index]?.getBoundingClientRect(), b = columns[index + 1]?.getBoundingClientRect(); if (a && b) { handle.style.left = `${(a.right + b.left) / 2 - rect.left}px`; handle.style.top = `${body.getBoundingClientRect().top - rect.top}px`; handle.style.height = `${body.getBoundingClientRect().height}px`; } });
    };
    const preview = widths => { body.style.gridTemplateColumns = widths.map(width => `minmax(0, ${width}fr)`).join(' '); place(); };
    const commit = widths => {
      const pos = getPos(); if (typeof pos !== 'number') return;
      const actual = editor.state.doc.nodeAt(pos); if (actual?.type.name !== 'columns' || actual.childCount !== widths.length) return;
      const tr = editor.state.tr; let offset = pos + 1;
      actual.forEach((column, _, index) => { tr.setNodeMarkup(offset, undefined, { ...column.attrs, width: Number(widths[index].toFixed(4)) }); offset += column.nodeSize; });
      editor.view.dispatch(tr); editor.commands.focus();
    };
    const rebuild = () => {
      overlay.replaceChildren();
      for (let index = 0; index < current.childCount - 1; index++) {
        const handle = overlay.appendChild(document.createElement('div')); handle.className = 'fe-rich-column-handle'; handle.tabIndex = 0; handle.role = 'separator'; handle.setAttribute('aria-orientation', 'vertical'); handle.setAttribute('aria-label', `调整第 ${index + 1} 和第 ${index + 2} 栏宽度`);
        handle.addEventListener('pointerdown', event => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); const gap = parseFloat(getComputedStyle(body).columnGap) || 0; drag = { pointer: event.pointerId, start: event.clientX, original: weights(), available: body.clientWidth - gap * (current.childCount - 1) }; handle.setPointerCapture(event.pointerId); dom.classList.add('is-resizing'); });
        handle.addEventListener('pointermove', event => { if (drag?.pointer === event.pointerId) { drag.next = resizePair(drag.original, index, event.clientX - drag.start, drag.available); preview(drag.next); } });
        const finish = event => { if (drag?.pointer !== event.pointerId) return; const value = drag; drag = null; dom.classList.remove('is-resizing'); if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId); if (event.type === 'pointerup' && value.next) commit(value.next); else preview(value.original); };
        handle.addEventListener('pointerup', finish); handle.addEventListener('pointercancel', finish);
        handle.addEventListener('keydown', event => { if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return; event.preventDefault(); commit(resizePair(weights(), index, body.clientWidth * (event.key === 'ArrowLeft' ? -.02 : .02), body.clientWidth)); });
      }
    };
    options.addEventListener('mousedown', event => event.preventDefault());
    options.addEventListener('click', event => {
      event.stopPropagation(); const pos = getPos(); if (typeof pos !== 'number') return;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos + 3))));
      const menu = new Menu(); menu.addItem(item => item.setTitle('增加一栏').setIcon('columns-3').setDisabled(current.childCount >= 4).onClick(() => editor.chain().focus().addColumn().run()));
      menu.addItem(item => item.setTitle('移除当前栏，保留内容').setIcon('columns-2').onClick(() => editor.chain().focus().removeColumn().run()));
      menu.addItem(item => item.setTitle('取消分栏，保留内容').setIcon('square').onClick(() => editor.chain().focus().removeColumns().run())); menu.showAtMouseEvent(event);
    });
    rebuild(); preview(weights());
    const observer = new ResizeObserver(place); observer.observe(body);
    return { dom, contentDOM: body, update(next) { if (next.type !== current.type) return false; const changed = next.childCount !== current.childCount; current = next; if (changed) rebuild(); if (!drag) preview(weights()); return true; }, destroy() { observer.disconnect(); },
      stopEvent: event => controls.contains(event.target) || overlay.contains(event.target),
      ignoreMutation: mutation => mutation.target === dom || mutation.target === body && mutation.type === 'attributes' || controls.contains(mutation.target) || overlay.contains(mutation.target) };
  }; },
});
module.exports = { Columns, Column, columnContext, resizePair };
