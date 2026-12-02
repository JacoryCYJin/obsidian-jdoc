const { Node, mergeAttributes } = require('@tiptap/core');
const { NodeSelection } = require('@tiptap/pm/state');
const { setIcon } = require('obsidian');

function fitImageWidth(width, available) { return width && available ? Math.min(width, available) : width; }

function resolveResource(app, source, sourcePath) {
  if (/^(?:https?:|data:|app:|blob:)/i.test(source || '')) return source;
  let decoded = source || ''; try { decoded = decodeURIComponent(decoded); } catch { /* Retain the original local path. */ }
  const file = app.metadataCache.getFirstLinkpathDest(decoded, sourcePath);
  return file ? app.vault.getResourcePath(file) : '';
}
function imageExtension(app, sourcePath) {
  return Node.create({
    name: 'image', group: 'block', atom: true, draggable: true,
    addAttributes() { return {
      src: { default: '', parseHTML: el => el.getAttribute('data-fe-src') || el.getAttribute('src') || '' },
      alt: { default: '', parseHTML: el => el.getAttribute('alt') || '' },
      title: { default: '', parseHTML: el => el.getAttribute('title') || '' },
      width: { default: null, parseHTML: el => Number(el.getAttribute('width')) || null },
      crop: {
        default: null,
        parseHTML: el => {
          try {
            const box = JSON.parse(el.getAttribute('data-fe-crop'));
            return Array.isArray(box) && box.length === 4 && box.every(x => Number.isFinite(x) && x >= 0 && x <= 1) && box[2] > box[0] && box[3] > box[1] ? box : null;
          } catch { return null; }
        },
        renderHTML: attrs => attrs.crop ? { 'data-fe-crop': JSON.stringify(attrs.crop) } : {},
      },
      sourceAlign: {
        default: null,
        parseHTML: el => ['left','center','right'].includes(el.getAttribute('data-fe-image-align')) ? el.getAttribute('data-fe-image-align') : null,
        renderHTML: attrs => attrs.sourceAlign ? { 'data-fe-image-align': attrs.sourceAlign } : {},
      },
    }; },
    parseHTML() { return [{ tag: 'img[src][data-fe-source-id]' }, { tag: 'img[src]:not([data-fe-inline-id])' }]; },
    renderHTML({ HTMLAttributes }) { return ['img', mergeAttributes(HTMLAttributes, { 'data-fe-src': HTMLAttributes.src })]; },
    addCommands() { return { setImage: attributes => ({ commands }) => commands.insertContent({ type: 'image', attrs: attributes }) }; },
    addNodeView() { return ({ node, editor, getPos }) => {
      const dom = document.createElement('figure'); dom.className = 'fe-rich-image';
      const viewport = dom.appendChild(document.createElement('div')); viewport.className = 'fe-rich-image-viewport';
      const img = viewport.appendChild(document.createElement('img')); img.draggable = false;
      const missing = dom.appendChild(document.createElement('span')); missing.className = 'fe-rich-image-missing'; missing.textContent = '图片暂时无法加载，请检查附件是否存在。'; missing.hidden = true;
      const handle = dom.appendChild(document.createElement('div')); handle.className = 'fe-rich-image-resize'; handle.contentEditable = 'false'; handle.role = 'separator'; handle.tabIndex = 0; handle.setAttribute('aria-label', '调整图片宽度');
      let current = node, drag = null;
      const size = width => {
        const crop = current.attrs.crop;
        const boxWidth = crop ? crop[2] - crop[0] : 1;
        const boxHeight = crop ? crop[3] - crop[1] : 1;
        const available = dom.parentElement?.clientWidth || 0;
        const resolved = fitImageWidth(width, available);
        dom.dataset.sourceAlign = current.attrs.sourceAlign || '';
        viewport.style.width = resolved ? resolved * boxWidth + 'px' : '';
        viewport.style.aspectRatio = crop && img.naturalWidth && img.naturalHeight ? img.naturalWidth * boxWidth + ' / ' + img.naturalHeight * boxHeight : '';
        viewport.classList.toggle('is-cropped', !!crop);
        img.style.width = crop ? 100 / boxWidth + '%' : (resolved ? '100%' : '');
        img.style.left = crop ? -100 * crop[0] / boxWidth + '%' : '';
        img.style.top = crop ? -100 * crop[1] / boxHeight + '%' : '';
      };
      const resizeObserver = new ResizeObserver(() => size(current.attrs.width));
      requestAnimationFrame(() => {
        size(current.attrs.width);
        if (dom.parentElement) resizeObserver.observe(dom.parentElement);
      });
      const paint = () => {
        const resource = resolveResource(app, current.attrs.src, sourcePath);
        if (img.getAttribute('src') !== resource) img.src = resource;
        img.alt = current.attrs.alt || ''; img.title = current.attrs.title || '';
        size(current.attrs.width); missing.hidden = !!resource;
      };
      img.addEventListener('error', () => { missing.hidden = false; }); img.addEventListener('load', () => { size(current.attrs.width); missing.hidden = true; });
      const commit = width => { const pos = getPos(); if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, width: Math.max(40, Math.round(width)) })); };
      handle.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation(); drag = { id: event.pointerId, x: event.clientX, width: current.attrs.width || img.getBoundingClientRect().width }; handle.setPointerCapture(event.pointerId); });
      handle.addEventListener('pointermove', event => { if (drag?.id === event.pointerId) size(Math.max(40, drag.width + event.clientX - drag.x)); });
      handle.addEventListener('pointerup', event => { if (drag?.id !== event.pointerId) return; const value = drag; drag = null; handle.releasePointerCapture(event.pointerId); commit(value.width + event.clientX - value.x); });
      handle.addEventListener('pointercancel', () => { drag = null; paint(); });
      handle.addEventListener('keydown', event => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); commit((current.attrs.width || img.getBoundingClientRect().width) + (event.key === 'ArrowLeft' ? -8 : 8)); } });
      paint();
      return { dom, update(next) { if (next.type !== current.type) return false; current = next; if (!drag) paint(); return true; }, selectNode() { dom.classList.add('is-selected'); }, deselectNode() { dom.classList.remove('is-selected'); },
        stopEvent: event => handle.contains(event.target), ignoreMutation: () => true, destroy() { resizeObserver.disconnect(); } };
    }; },
  });
}
function inlineImageExtension(app, sourcePath) {
  return Node.create({
    name: 'inlineImage', inline: true, group: 'inline', atom: true,
    addAttributes() { return {
      src: { default: '', parseHTML: el => el.getAttribute('data-fe-src') || el.getAttribute('src') || '' },
      alt: { default: '', parseHTML: el => el.getAttribute('alt') || '' },
      title: { default: '', parseHTML: el => el.getAttribute('title') || '' },
      sourceInlineId: { default: null, parseHTML: el => el.getAttribute('data-fe-inline-id'), renderHTML: () => ({}) },
    }; },
    parseHTML() { return [{ tag: 'img[src][data-fe-inline-id]:not([data-fe-source-id])' }]; },
    renderHTML({ HTMLAttributes }) { return ['img', HTMLAttributes]; },
    addNodeView() { return ({ node }) => {
      const dom = document.createElement('span'); dom.className = 'fe-rich-inline-image';
      const img = dom.appendChild(document.createElement('img'));
      const paint = current => {
        img.src = resolveResource(app, current.attrs.src, sourcePath);
        img.alt = current.attrs.alt || ''; img.title = current.attrs.title || '';
      };
      paint(node);
      return {
        dom,
        update(next) {
          if (next.type.name !== 'inlineImage') return false;
          node = next; paint(node); return true;
        },
      };
    }; },
  });
}
const PreservedBlock = Node.create({
  name: 'preservedBlock', group: 'block', atom: true,
  addAttributes() { return { raw: { default: '', parseHTML: el => el.getAttribute('data-fe-preserved') || '' } }; },
  parseHTML() { return [{ tag: 'section[data-fe-preserved]' }]; },
  renderHTML({ node }) { return ['section', { 'data-fe-preserved': node.attrs.raw }]; },
  addNodeView() { return () => {
    const dom = document.createElement('div'); dom.className = 'fe-rich-preserved'; dom.contentEditable = 'false';
    const icon = dom.appendChild(document.createElement('span')); setIcon(icon, 'file-lock-2');
    const label = dom.appendChild(document.createElement('span')); label.textContent = '这部分暂未支持可视化编辑，原内容已完整保留。';
    return { dom };
  }; },
});
module.exports = { imageExtension, inlineImageExtension, PreservedBlock, resolveResource, fitImageWidth };
