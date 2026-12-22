const { Node, mergeAttributes } = require('@tiptap/core');
const { NodeSelection } = require('@tiptap/pm/state');
const { setIcon } = require('obsidian');

const activeLightboxes = new WeakMap();

function fitImageWidth(width, available) { return width && available ? Math.min(width, available) : width; }

function resolveResource(app, source, sourcePath) {
  if (/^(?:https?:|data:|app:|blob:)/i.test(source || '')) return source;
  let decoded = source || ''; try { decoded = decodeURIComponent(decoded); } catch { /* Retain the original local path. */ }
  const file = app.metadataCache.getFirstLinkpathDest(decoded, sourcePath);
  return file ? app.vault.getResourcePath(file) : '';
}

function closeImagePreview(ownerDoc) {
  if (!ownerDoc) return;
  const existing = activeLightboxes.get(ownerDoc);
  existing?.close();
}

function openImagePreview(ownerDoc, src, alt = '') {
  if (!ownerDoc?.body || !src) return null;
  closeImagePreview(ownerDoc);

  const overlay = ownerDoc.createElement('div');
  overlay.className = 'fe-rich-image-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '图片预览');

  const stage = overlay.appendChild(ownerDoc.createElement('div'));
  stage.className = 'fe-rich-image-lightbox-stage';

  const img = stage.appendChild(ownerDoc.createElement('img'));
  img.className = 'fe-rich-image-lightbox-img';
  img.src = src;
  img.alt = alt || '';
  img.draggable = false;

  const bar = overlay.appendChild(ownerDoc.createElement('div'));
  bar.className = 'fe-rich-image-lightbox-bar';

  let scale = 1;
  let closed = false;
  const zoomReadout = ownerDoc.createElement('span');
  zoomReadout.className = 'fe-rich-image-lightbox-zoom';

  const setScale = next => {
    scale = Math.max(0.25, Math.min(4, Math.round(next * 100) / 100));
    img.style.transform = `scale(${scale})`;
    zoomReadout.textContent = `${Math.round(scale * 100)}%`;
  };

  const makeButton = (label, iconName, onClick) => {
    const btn = ownerDoc.createElement('button');
    btn.type = 'button';
    btn.className = 'fe-rich-image-lightbox-btn clickable-icon';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    setIcon(btn, iconName);
    btn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    return btn;
  };

  const close = () => {
    if (closed) return;
    closed = true;
    ownerDoc.removeEventListener('keydown', onKeyDown, true);
    overlay.removeEventListener('wheel', onWheel);
    overlay.removeEventListener('click', onOverlayClick);
    overlay.remove();
    if (activeLightboxes.get(ownerDoc)?.overlay === overlay) activeLightboxes.delete(ownerDoc);
  };

  const onWheel = event => {
    event.preventDefault();
    setScale(scale + (event.deltaY < 0 ? 0.15 : -0.15));
  };

  const onOverlayClick = event => {
    if (event.target === overlay || event.target === stage) close();
  };

  const onKeyDown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      setScale(scale + 0.25);
    } else if (event.key === '-') {
      event.preventDefault();
      setScale(scale - 0.25);
    } else if (event.key === '0') {
      event.preventDefault();
      setScale(1);
    }
  };

  bar.appendChild(makeButton('缩小', 'zoom-out', () => setScale(scale - 0.25)));
  bar.appendChild(zoomReadout);
  bar.appendChild(makeButton('放大', 'zoom-in', () => setScale(scale + 0.25)));
  bar.appendChild(makeButton('重置缩放', 'rotate-ccw', () => setScale(1)));
  bar.appendChild(makeButton('关闭预览', 'x', close));

  setScale(1);
  overlay.addEventListener('wheel', onWheel, { passive: false });
  overlay.addEventListener('click', onOverlayClick);
  ownerDoc.addEventListener('keydown', onKeyDown, true);
  ownerDoc.body.appendChild(overlay);

  const controller = { overlay, close, setScale, getScale: () => scale };
  activeLightboxes.set(ownerDoc, controller);
  return controller;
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
      caption: {
        default: '',
        parseHTML: el => el.getAttribute('data-fe-caption') || '',
        renderHTML: attrs => attrs.caption ? { 'data-fe-caption': attrs.caption } : {},
      },
    }; },
    parseHTML() { return [{ tag: 'img[src][data-fe-source-id]' }, { tag: 'img[src]:not([data-fe-inline-id])' }]; },
    renderHTML({ HTMLAttributes }) { return ['img', mergeAttributes(HTMLAttributes, { 'data-fe-src': HTMLAttributes.src })]; },
    addCommands() { return { setImage: attributes => ({ commands }) => commands.insertContent({ type: 'image', attrs: attributes }) }; },
    addNodeView() { return ({ node, editor, getPos, view }) => {
      const ownerDoc = view?.dom?.ownerDocument || editor?.view?.dom?.ownerDocument || document;
      const dom = ownerDoc.createElement('figure'); dom.className = 'fe-rich-image';
      const toolbar = dom.appendChild(ownerDoc.createElement('div'));
      toolbar.className = 'fe-rich-image-toolbar';
      toolbar.contentEditable = 'false';
      toolbar.setAttribute('role', 'toolbar');
      toolbar.setAttribute('aria-label', '图片操作');

      const viewport = dom.appendChild(ownerDoc.createElement('div')); viewport.className = 'fe-rich-image-viewport';
      const img = viewport.appendChild(ownerDoc.createElement('img')); img.draggable = false;
      const missing = dom.appendChild(ownerDoc.createElement('span')); missing.className = 'fe-rich-image-missing'; missing.textContent = '图片暂时无法加载，请检查附件是否存在。'; missing.hidden = true;
      const captionEl = dom.appendChild(ownerDoc.createElement('figcaption')); captionEl.className = 'fe-rich-image-caption'; captionEl.contentEditable = 'false'; captionEl.hidden = true;
      const captionPrefix = captionEl.appendChild(ownerDoc.createElement('span')); captionPrefix.className = 'fe-rich-caption-prefix'; captionPrefix.setAttribute('aria-hidden', 'true');
      const captionText = captionEl.appendChild(ownerDoc.createElement('span')); captionText.className = 'fe-rich-caption-text'; captionText.title = '点击编辑题注';
      const captionInput = captionEl.appendChild(ownerDoc.createElement('input')); captionInput.type = 'text'; captionInput.className = 'fe-rich-image-caption-input'; captionInput.placeholder = '输入图片题注...'; captionInput.setAttribute('aria-label', '图片题注');
      const handle = dom.appendChild(ownerDoc.createElement('div')); handle.className = 'fe-rich-image-resize'; handle.contentEditable = 'false'; handle.role = 'separator'; handle.tabIndex = 0; handle.setAttribute('aria-label', '调整图片宽度');
      let current = node, drag = null, activePreview = null, suppressPreviewUntil = 0, editingCaption = false;

      const openPreview = () => {
        const resource = img.getAttribute('src') || resolveResource(app, current.attrs.src, sourcePath);
        if (!resource) return;
        activePreview = openImagePreview(ownerDoc, resource, current.attrs.alt || '');
      };

      const setAlign = align => {
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const nextAlign = align === 'center' || align === 'right' ? align : null;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, sourceAlign: nextAlign }));
      };

      const syncCaption = () => {
        const value = (current.attrs.caption || '').trim();
        const has = !!value;
        dom.classList.toggle('has-caption', has);
        dom.dataset.hasCaption = has ? 'true' : 'false';
        captionEl.classList.toggle('is-editing', editingCaption);
        captionEl.hidden = !has && !editingCaption;
        captionText.textContent = value;
        if (ownerDoc.activeElement !== captionInput && captionInput.value !== value) captionInput.value = value;
      };

      const commitCaption = () => {
        const next = captionInput.value.trim();
        editingCaption = false;
        if (next !== (current.attrs.caption || '').trim()) {
          const pos = getPos();
          if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, caption: next }));
        }
        syncCaption();
        syncToolbar();
      };

      const openCaptionEditor = () => {
        editingCaption = true;
        captionInput.value = (current.attrs.caption || '').trim();
        syncCaption();
        syncToolbar();
        requestAnimationFrame(() => {
          captionInput.focus();
          captionInput.select();
        });
      };

      captionText.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
      captionText.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); openCaptionEditor(); });
      captionInput.addEventListener('mousedown', event => event.stopPropagation());
      captionInput.addEventListener('click', event => event.stopPropagation());
      captionInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          captionInput.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          captionInput.value = (current.attrs.caption || '').trim();
          editingCaption = false;
          captionInput.blur();
        }
      });
      captionInput.addEventListener('blur', commitCaption);

      const makeToolBtn = (label, iconName, onClick, align = null) => {
        const btn = toolbar.appendChild(ownerDoc.createElement('button'));
        btn.type = 'button';
        btn.className = 'fe-rich-image-tool';
        btn.setAttribute('aria-label', label);
        btn.title = label;
        if (align) btn.dataset.align = align;
        setIcon(btn, iconName);
        if (!btn.querySelector('svg') && iconName === 'captions') {
          setIcon(btn, 'subtitles');
          if (!btn.querySelector('svg')) setIcon(btn, 'text');
        }
        btn.addEventListener('mousedown', event => event.preventDefault());
        btn.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          onClick();
        });
        return btn;
      };

      makeToolBtn('预览大图', 'zoom-in', openPreview);
      const captionBtn = makeToolBtn('题注', 'captions', openCaptionEditor);
      const alignButtons = [
        { align: 'left', btn: makeToolBtn('左对齐', 'align-left', () => setAlign(null), 'left') },
        { align: 'center', btn: makeToolBtn('居中', 'align-center', () => setAlign('center'), 'center') },
        { align: 'right', btn: makeToolBtn('右对齐', 'align-right', () => setAlign('right'), 'right') },
      ];

      const syncToolbar = () => {
        const activeAlign = current.attrs.sourceAlign === 'center' || current.attrs.sourceAlign === 'right'
          ? current.attrs.sourceAlign
          : 'left';
        for (const { btn, align } of alignButtons) {
          const active = align === activeAlign;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        }
        const hasCap = !!(current.attrs.caption || '').trim() || editingCaption;
        captionBtn.classList.toggle('is-active', hasCap);
        captionBtn.setAttribute('aria-pressed', String(hasCap));
      };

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
        syncCaption();
        syncToolbar();
        size(current.attrs.width); missing.hidden = !!resource;
      };
      img.addEventListener('error', () => { missing.hidden = false; }); img.addEventListener('load', () => { size(current.attrs.width); missing.hidden = true; });
      img.addEventListener('dblclick', event => {
        if (drag || Date.now() < suppressPreviewUntil) return;
        event.preventDefault();
        event.stopPropagation();
        openPreview();
      });
      const commit = width => { const pos = getPos(); if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, width: Math.max(40, Math.round(width)) })); };
      handle.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation(); drag = { id: event.pointerId, x: event.clientX, width: current.attrs.width || img.getBoundingClientRect().width }; handle.setPointerCapture(event.pointerId); });
      handle.addEventListener('pointermove', event => { if (drag?.id === event.pointerId) size(Math.max(40, drag.width + event.clientX - drag.x)); });
      handle.addEventListener('pointerup', event => { if (drag?.id !== event.pointerId) return; const value = drag; drag = null; suppressPreviewUntil = Date.now() + 300; handle.releasePointerCapture(event.pointerId); commit(value.width + event.clientX - value.x); });
      handle.addEventListener('pointercancel', () => { drag = null; suppressPreviewUntil = Date.now() + 300; paint(); });
      handle.addEventListener('keydown', event => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); commit((current.attrs.width || img.getBoundingClientRect().width) + (event.key === 'ArrowLeft' ? -8 : 8)); } });
      paint();
      return { dom, update(next) { if (next.type !== current.type) return false; current = next; if (!drag) paint(); return true; }, selectNode() { dom.classList.add('is-selected'); }, deselectNode() { dom.classList.remove('is-selected'); },
        stopEvent: event => handle.contains(event.target) || toolbar.contains(event.target) || captionEl.contains(event.target) || (event.type === 'dblclick' && img.contains(event.target)),
        ignoreMutation: () => true,
        destroy() { resizeObserver.disconnect(); activePreview?.close(); activePreview = null; } };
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
    addNodeView() { return ({ node, view }) => {
      const ownerDoc = view?.dom?.ownerDocument || document;
      const dom = ownerDoc.createElement('span'); dom.className = 'fe-rich-inline-image';
      const img = dom.appendChild(ownerDoc.createElement('img'));
      let current = node, activePreview = null;
      const paint = target => {
        img.src = resolveResource(app, target.attrs.src, sourcePath);
        img.alt = target.attrs.alt || ''; img.title = target.attrs.title || '';
      };
      img.addEventListener('dblclick', event => {
        event.preventDefault();
        event.stopPropagation();
        const resource = img.getAttribute('src') || resolveResource(app, current.attrs.src, sourcePath);
        if (resource) activePreview = openImagePreview(ownerDoc, resource, current.attrs.alt || '');
      });
      paint(current);
      return {
        dom,
        stopEvent: event => event.type === 'dblclick' && img.contains(event.target),
        update(next) {
          if (next.type.name !== 'inlineImage') return false;
          current = next; paint(current); return true;
        },
        destroy() { activePreview?.close(); activePreview = null; },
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
module.exports = { imageExtension, inlineImageExtension, PreservedBlock, resolveResource, fitImageWidth, openImagePreview, closeImagePreview };
