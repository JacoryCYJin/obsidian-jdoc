const assert = require('node:assert/strict');
const Module = require('node:module');
const { JSDOM } = require('jsdom');
const { getSchema, Editor } = require('@tiptap/core');
const { DOMParser } = require('@tiptap/pm/model');

const originalLoad = Module._load;
const mockObsidian = {
  setIcon() {},
  getLanguage: () => 'zh-CN',
  Platform: { isMac: true },
  Notice: class {},
  Modal: class {},
  Setting: class {},
  Menu: class {},
  TFolder: class {},
  TFile: class {},
  normalizePath: value => value.replace(/\/+/g, '/').replace(/^\/|\/$/g, ''),
  parseLinktext: value => ({ path: value, subpath: '' }),
};
Module._load = function(request, parent, main) {
  if (request === 'obsidian') return mockObsidian;
  return originalLoad.call(this, request, parent, main);
};
const { fitImageWidth, openImagePreview, closeImagePreview } = require('../src/visual-editor/media');
const { DocumentCodec } = require('../src/visual-editor/codec');
const { editorExtensions } = require('../src/visual-editor/schema');
Module._load = originalLoad;

assert.equal(fitImageWidth(1988, 500), 500);
assert.equal(fitImageWidth(1982, 500), 500);
assert.equal(fitImageWidth(376, 500), 376);
assert.equal(fitImageWidth(null, 500), null);
assert.equal(fitImageWidth(1988, 0), 1988);
console.log('PASS oversized image widths clamp to the current column without changing source widths');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const app = {
  vault: {
    configDir: '.obsidian',
    getResourcePath: file => `app://vault/${file.path}`,
    adapter: { getResourcePath: p => p },
    getFileByPath: () => null,
  },
  metadataCache: {
    getFirstLinkpathDest: target => ({ path: target }),
  },
};

// 1. Image alignment serialization & reopen round-trip
{
  const schema = getSchema(editorExtensions(app, 'note.md'));
  const parser = DOMParser.fromSchema(schema);
  const codec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });

  const baseMd = '![示例图](assets/pic.png)\n';
  const host = dom.window.document.createElement('div');
  host.innerHTML = codec.parse(baseMd);
  const json = parser.parse(host).toJSON();
  codec.bind(json);
  assert.equal(codec.serialize(json), baseMd);

  // Center without width
  const centerJson = structuredClone(json);
  centerJson.content[0].attrs.sourceAlign = 'center';
  const centerMd = codec.serialize(centerJson);
  assert.equal(centerMd.trim(), '<p style="text-align:center"><img src="assets/pic.png" alt="示例图"></p>');
  assert(!centerMd.includes('data-fe-src') && !centerMd.includes('data-fe-image-align'), centerMd);
  assert(!centerMd.includes('width='), centerMd);

  // Reopen center image and verify attrs preserved
  const reopenCodec = new DocumentCodec(dom.window.document, { sourcePath: 'note.md' });
  const reopenHost = dom.window.document.createElement('div');
  reopenHost.innerHTML = reopenCodec.parse(centerMd);
  const reopenedCenter = parser.parse(reopenHost).toJSON();
  assert.equal(reopenedCenter.content[0].attrs.sourceAlign, 'center');
  assert.equal(reopenedCenter.content[0].attrs.width, null);

  // Right with width
  const rightJson = structuredClone(json);
  rightJson.content[0].attrs.sourceAlign = 'right';
  rightJson.content[0].attrs.width = 320;
  const rightMd = codec.serialize(rightJson);
  assert.equal(rightMd.trim(), '<p style="text-align:right"><img src="assets/pic.png" alt="示例图" width="320"></p>');

  const reopenRightHost = dom.window.document.createElement('div');
  reopenRightHost.innerHTML = reopenCodec.parse(rightMd);
  const reopenedRight = parser.parse(reopenRightHost).toJSON();
  assert.equal(reopenedRight.content[0].attrs.sourceAlign, 'right');
  assert.equal(reopenedRight.content[0].attrs.width, 320);

  // Width only (default left alignment) omits wrapper and private attributes
  const widthJson = structuredClone(json);
  widthJson.content[0].attrs.sourceAlign = null;
  widthJson.content[0].attrs.width = 320;
  const widthMd = codec.serialize(widthJson);
  assert.equal(widthMd.trim(), '<img src="assets/pic.png" alt="示例图" width="320">');
  const reopenWidthHost = dom.window.document.createElement('div');
  reopenWidthHost.innerHTML = reopenCodec.parse(widthMd);
  const reopenedWidth = parser.parse(reopenWidthHost).toJSON();
  assert.equal(reopenedWidth.content[0].attrs.sourceAlign, null);
  assert.equal(reopenedWidth.content[0].attrs.width, 320);

  // Backward-compatible parse of legacy data-fe-src & data-fe-image-align
  const legacyHost = dom.window.document.createElement('div');
  legacyHost.innerHTML = reopenCodec.parse('<img src="assets/pic.png" data-fe-src="assets/pic.png" alt="示例图" width="320" data-fe-image-align="right">\n');
  const legacyJson = parser.parse(legacyHost).toJSON();
  assert.equal(legacyJson.content[0].attrs.sourceAlign, 'right');
  assert.equal(legacyJson.content[0].attrs.width, 320);

  // Resetting back to left without width outputs pure Markdown
  const leftJson = structuredClone(reopenedRight);
  leftJson.content[0].attrs.sourceAlign = null;
  leftJson.content[0].attrs.width = null;
  assert.equal(reopenCodec.serialize(leftJson).trim(), '![示例图](assets/pic.png)');
  console.log('PASS image alignment serialization & reopen round-trip');
}

// 2. Lightbox preview open, zoom, wheel, Escape & backdrop dismissal, and listener cleanup
{
  const ctrl = openImagePreview(dom.window.document, 'app://vault/assets/pic.png', '示例图');
  assert(ctrl, 'openImagePreview must return controller');
  const dialog = dom.window.document.querySelector('.fe-rich-image-lightbox');
  assert(dialog);
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.querySelector('.fe-rich-image-lightbox-zoom').textContent, '100%');

  dialog.querySelector('button[aria-label="放大"]').click();
  assert.equal(ctrl.getScale(), 1.25);
  assert.equal(dialog.querySelector('.fe-rich-image-lightbox-zoom').textContent, '125%');

  dialog.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
  assert.equal(ctrl.getScale(), 1.4);

  dialog.querySelector('button[aria-label="重置缩放"]').click();
  assert.equal(ctrl.getScale(), 1);

  dialog.querySelector('button[aria-label="缩小"]').click();
  assert.equal(ctrl.getScale(), 0.75);

  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(dom.window.document.querySelector('.fe-rich-image-lightbox'), null, 'Escape must close lightbox');

  const ctrl2 = openImagePreview(dom.window.document, 'app://vault/assets/pic.png', '示例图');
  assert(dom.window.document.querySelector('.fe-rich-image-lightbox'));
  ctrl2.overlay.click();
  assert.equal(dom.window.document.querySelector('.fe-rich-image-lightbox'), null, 'Backdrop click must close lightbox');
  closeImagePreview(dom.window.document);
  console.log('PASS image lightbox preview zoom, Escape and backdrop dismissal');
}

// 3. Image NodeView toolbar alignment, double-click preview, destroy cleanup & resize non-interference
{
  const prevGlobals = Object.fromEntries(['window', 'document', 'navigator', 'Node', 'HTMLElement', 'getComputedStyle', 'ResizeObserver', 'requestAnimationFrame'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    for (const k of Object.keys(prevGlobals)) {
      Object.defineProperty(globalThis, k, {
        configurable: true,
        value: k === 'window' ? dom.window
          : k === 'document' ? dom.window.document
          : k === 'ResizeObserver' ? class { observe() {} disconnect() {} }
          : k === 'requestAnimationFrame' ? (fn => { fn(0); return 1; })
          : dom.window[k],
      });
    }
    const mount = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(mount);
    const editor = new Editor({
      element: mount,
      extensions: editorExtensions(app, 'note.md'),
      content: '<img src="assets/pic.png" data-fe-src="assets/pic.png" alt="示例图">',
      injectCSS: false,
    });
    const figure = mount.querySelector('figure.fe-rich-image');
    assert(figure, 'image NodeView figure must mount');
    const toolbar = figure.querySelector('.fe-rich-image-toolbar');
    assert(toolbar, 'image toolbar must mount');
    const buttons = toolbar.querySelectorAll('.fe-rich-image-tool');
    assert.equal(buttons.length, 5);
    assert.equal(toolbar.querySelector('[data-align="left"]').classList.contains('is-active'), true);

    const captionBtn = toolbar.querySelector('button[aria-label="题注"]');
    assert(captionBtn, 'caption toolbar button must mount');
    captionBtn.click();
    const captionEl = figure.querySelector('.fe-rich-image-caption');
    const captionInput = figure.querySelector('.fe-rich-image-caption-input');
    assert.equal(captionEl.hidden, false);
    captionInput.value = '实测图注';
    captionInput.dispatchEvent(new dom.window.Event('blur'));
    assert.equal(editor.getJSON().content[0].attrs.caption, '实测图注');
    assert.equal(figure.classList.contains('has-caption'), true);
    captionBtn.click();
    captionInput.value = '';
    captionInput.dispatchEvent(new dom.window.Event('blur'));
    assert.equal(editor.getJSON().content[0].attrs.caption, '');
    assert.equal(captionEl.hidden, true);

    toolbar.querySelector('[data-align="center"]').click();
    assert.equal(editor.getJSON().content[0].attrs.sourceAlign, 'center');
    assert.equal(figure.dataset.sourceAlign, 'center');
    assert.equal(toolbar.querySelector('[data-align="center"]').classList.contains('is-active'), true);

    toolbar.querySelector('[data-align="right"]').click();
    assert.equal(editor.getJSON().content[0].attrs.sourceAlign, 'right');
    assert.equal(figure.dataset.sourceAlign, 'right');

    toolbar.querySelector('[data-align="left"]').click();
    assert.equal(editor.getJSON().content[0].attrs.sourceAlign, null);
    assert.equal(figure.dataset.sourceAlign, '');

    // Resize handle pointer drag must NOT trigger lightbox preview
    const resizeHandle = figure.querySelector('.fe-rich-image-resize');
    resizeHandle.setPointerCapture = () => {};
    resizeHandle.releasePointerCapture = () => {};
    const img = figure.querySelector('img');
    img.getBoundingClientRect = () => ({ width: 200 });
    const ptrDown = new dom.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 200 });
    ptrDown.pointerId = 1;
    resizeHandle.dispatchEvent(ptrDown);
    const ptrUp = new dom.window.MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 240 });
    ptrUp.pointerId = 1;
    resizeHandle.dispatchEvent(ptrUp);
    assert.equal(dom.window.document.querySelector('.fe-rich-image-lightbox'), null, 'resize drag must not open lightbox');
    assert.equal(editor.getJSON().content[0].attrs.width, 240);

    // Immediate dblclick right after resize drag is suppressed; toolbar preview button works cleanly
    img.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    assert.equal(dom.window.document.querySelector('.fe-rich-image-lightbox'), null, 'dblclick immediately after resize must be suppressed');

    toolbar.querySelector('button[aria-label="预览大图"]').click();
    assert(dom.window.document.querySelector('.fe-rich-image-lightbox'), 'toolbar preview button must open lightbox');

    editor.destroy();
    assert.equal(dom.window.document.querySelector('.fe-rich-image-lightbox'), null, 'editor.destroy() must close active image lightbox');
    mount.remove();
    console.log('PASS image NodeView toolbar, resize isolation, preview open and destroy cleanup');
  } finally {
    for (const [k, d] of Object.entries(prevGlobals)) {
      if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
    }
  }
}
