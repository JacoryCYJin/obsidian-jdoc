const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const Module = require("node:module");
const { JSDOM } = require("jsdom");

const rootDir = path.resolve(__dirname, "..");

function walkJs(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkJs(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) results.push(full);
  }
  return results;
}

// 1. Manifest & versions.json checks
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(rootDir, "versions.json"), "utf8"));
assert.strictEqual(manifest.id, "jdoc");
assert.strictEqual(manifest.author, "JacoryCYJin");
assert.strictEqual(versions[manifest.version], manifest.minAppVersion);

// 2. Static compliance checks
const forbidden = [/innerHTML|outerHTML/, /localStorage\.(getItem|setItem|removeItem)/, /\belectron\b/];
for (const file of walkJs(path.join(rootDir, "src"))) {
  const content = fs.readFileSync(file, "utf8");
  for (const pattern of forbidden) {
    assert.ok(!pattern.test(content), `Forbidden pattern ${pattern} in ${file}`);
  }
}

// 3. Mock Obsidian & DOM for functional checks
let mockLang = "zh-CN";
let mockIsMac = true;
let shownTreeMenu = null;
const MockNotice = class {};
const MockModal = class {};
const MockSetting = class {};
const MockTFolder = class {};
const MockTFile = class {};
const MockTextFileView = class { constructor(leaf) { this.leaf = leaf; this.contentEl = {}; } registerEvent() {} };
const MockItemView = class { constructor(leaf) { this.leaf = leaf; } };
const MockMenu = class {
  constructor() { this.items = []; }
  addItem(build) {
    const item = {
      setTitle(value) { this.title = value; return this; },
      setIcon(value) { this.icon = value; return this; },
      onClick(value) { this.action = value; return this; },
    };
    build(item); this.items.push(item); return this;
  }
  showAtMouseEvent(event) { this.event = event; shownTreeMenu = this; }
};
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === "obsidian") {
    return {
      getLanguage: () => mockLang,
      Platform: { get isMac() { return mockIsMac; } },
      Notice: MockNotice,
      Modal: MockModal,
      Setting: MockSetting,
      Menu: MockMenu,
      setIcon() {},
      normalizePath: value => value.replace(/\/+/g, '/').replace(/^\/|\/$/g, ''),
      TFolder: MockTFolder,
      TFile: MockTFile,
      TextFileView: MockTextFileView,
      ItemView: MockItemView,
      resolveSubpath: () => null,
    };
  }
  return origLoad.apply(this, arguments);
};

const { t, formatShortcut, isZh } = require(path.join(rootDir, "src/i18n.js"));
assert.strictEqual(isZh(), true);
assert.strictEqual(t("加粗", "Bold"), "加粗");
assert.strictEqual(formatShortcut("⌘B", "Ctrl+B"), "⌘B");
mockLang = "en";
mockIsMac = false;
assert.strictEqual(isZh(), false);
assert.strictEqual(t("加粗", "Bold"), "Bold");
assert.strictEqual(formatShortcut("⌘B", "Ctrl+B"), "Ctrl+B");

const { extractVisibleHeadings } = require(path.join(rootDir, "src/visual-editor/outline.js"));
const mockNodes = [
  { pos: 0, node: { type: { name: "heading" }, attrs: { level: 1 }, textContent: "Intro" } },
  { pos: 10, node: { type: { name: "heading" }, attrs: { level: 1 }, textContent: "Section" } },
  { pos: 20, node: { type: { name: "heading" }, attrs: { level: 4 }, textContent: "ChildH4" } },
  { pos: 35, node: { type: { name: "heading" }, attrs: { level: 5 }, textContent: "IgnoredH5" } },
  { pos: 50, node: { type: { name: "heading" }, attrs: { level: 2 }, textContent: "NextSection" } },
];
const visible = extractVisibleHeadings({ descendants: cb => mockNodes.forEach(item => cb(item.node, item.pos)) }, [[20, 50]]);
assert.deepStrictEqual(visible.map(h => h.text), ["Intro", "Section", "NextSection"]);

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const { DocumentCodec } = require(path.join(rootDir, "src/visual-editor/codec.js"));
const codec = new DocumentCodec(dom.window.document, { sourcePath: "test.md" });
const parsedEmpty = codec.parse("<p></p>\n");
assert.ok(parsedEmpty.includes('data-fe-empty="true"') && !parsedEmpty.includes("xmlns="));
const parsedImg = codec.parse('<img src="a.png" alt="x">\n');
assert.ok(parsedImg.includes("<img") && parsedImg.includes("data-fe-source-id="));

// 4. Visual markdown & media test suites
execFileSync(process.execPath, [path.join(__dirname, "verify-visual-markdown.cjs")], { stdio: "inherit" });
execFileSync(process.execPath, [path.join(__dirname, "verify-visual-media.cjs")], { stdio: "inherit" });
execFileSync(process.execPath, [path.join(__dirname, "verify-board.cjs")], { stdio: "inherit" });

// 5. Save-during-edit & onClose regression tests
const { VisualEditorView } = require(path.join(rootDir, "src/visual-editor/view.js"));
const { VisualSurface } = require(path.join(rootDir, "src/visual-editor/surface.js"));
(async () => {
  const prevWindow = global.window;
  global.window = { setTimeout, clearTimeout };
  try {
    let disk = "initial";
    let releaseProcess;
    let processCalls = 0;
    const makeDoc = text => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const file = { path: "note.md", basename: "note" };
    const app = {
      vault: {
        read: async () => disk,
        process: async (_, updater) => {
          processCalls++;
          if (processCalls === 1) await new Promise(resolve => { releaseProcess = resolve; });
          disk = updater(disk);
        },
      },
    };

    const view = new VisualEditorView({}, { app, data: {} });
    view.app = app;
    view.file = file;
    view.loadedSource = disk;
    view.data = disk;
    let currentDoc = makeDoc("initial");
    const c = new DocumentCodec(dom.window.document, { sourcePath: "note.md" });
    c.parse("<p>initial</p>");
    c.original = disk;
    c.bind(currentDoc);
    const surface = Object.create(VisualSurface.prototype);
    surface.codec = c;
    surface.loadedSource = disk;
    surface.editor = { getJSON: () => currentDoc };
    surface.setStatus = text => { surface.statusText = text; };
    surface.destroy = () => { surface.destroyed = true; };
    view.surface = surface;

    // Edit to "first" and start saving
    currentDoc = makeDoc("first");
    const firstSave = view.save(false);
    while (!releaseProcess) await new Promise(resolve => setTimeout(resolve, 5));

    // Continue editing to "second" while save #1 is in flight
    currentDoc = makeDoc("second");
    releaseProcess();
    await firstSave;

    assert.strictEqual(disk, "first");
    assert.strictEqual(view.surface.dirty, true, "dirty must stay true when edited during save");

    // Closing must flush "second" cleanly
    await view.onClose();
    assert.strictEqual(disk, "second");
    assert.strictEqual(view.surface, null);
    console.log("PASS save-during-edit and onClose drain");

    // 6. Performance optimization checks
    const perfDom = new JSDOM("<!doctype html><html><body></body></html>");
    global.document = perfDom.window.document;
    global.window.requestAnimationFrame = cb => { cb(Date.now()); return 1; };
    global.window.cancelAnimationFrame = () => {};
    const installHelpers = proto => {
      proto.empty = function () { this.replaceChildren(); };
      proto.createEl = function (tag, opts = {}) {
        const el = perfDom.window.document.createElement(tag);
        if (opts.cls) el.className = opts.cls;
        if (opts.text !== undefined) el.textContent = String(opts.text);
        if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) if (v !== undefined) el.setAttribute(k, String(v));
        this.appendChild(el);
        return el;
      };
      proto.createDiv = function (opts) { return this.createEl("div", opts); };
      proto.createSpan = function (opts) { return this.createEl("span", opts); };
    };
    installHelpers(perfDom.window.HTMLElement.prototype);

    const { DocumentOutline } = require(path.join(rootDir, "src/visual-editor/outline.js"));
    const { FOLD_KEY } = require(path.join(rootDir, "src/visual-editor/heading-fold.js"));
    const outlineProto = DocumentOutline.prototype;
    let docHeadings = Array.from({ length: 50 }, (_, i) => ({
      pos: i * 100 + 10,
      node: { type: { name: "heading" }, attrs: { level: 2 }, textContent: `Heading ${i}` },
    }));
    let rectCalls = 0;
    const headingTops = docHeadings.map((_, i) => {
      if (i === 24) return -200;
      if (i === 25) return 40;
      if (i === 26) return 150;
      if (i === 27) return 520;
      return i < 24 ? (i - 24) * 200 - 400 : 520 + (i - 27) * 200;
    });
    const headingDomEls = docHeadings.map((_, i) => {
      const el = perfDom.window.document.createElement("h2");
      el.getBoundingClientRect = () => { rectCalls++; return { top: headingTops[i] }; };
      return el;
    });
    const listEl = perfDom.window.document.createElement("div");
    const scrollerEl = perfDom.window.document.createElement("div");
    scrollerEl.scrollTop = 500;
    Object.defineProperty(scrollerEl, "clientHeight", { value: 600, configurable: true });
    Object.defineProperty(scrollerEl, "scrollHeight", { value: 4500, configurable: true });
    scrollerEl.getBoundingClientRect = () => ({ top: 0, bottom: 600 });
    scrollerEl.scrollTo = () => {};
    let scrolledTargetPos = -1;
    const mockOutline = Object.create(outlineProto);
    mockOutline.rafActive = 0;
    mockOutline.rafRefresh = 0;
    mockOutline.lastSignature = "";
    mockOutline.items = [];
    mockOutline.itemEls = [];
    mockOutline.headingEls = [];
    mockOutline.activeIndex = -1;
    mockOutline.scrollLockUntil = 0;
    mockOutline.listEl = listEl;
    mockOutline.el = perfDom.window.document.createElement("div");
    mockOutline.surface = {
      root: perfDom.window.document.body,
      scroller: scrollerEl,
      view: { file: { basename: "Doc" } },
      editor: {
        isDestroyed: false,
        state: {
          doc: { descendants: cb => docHeadings.forEach(item => cb(item.node, item.pos)) },
          [FOLD_KEY.key]: { hiddenRanges: [] },
        },
        view: { nodeDOM: pos => headingDomEls[docHeadings.findIndex(h => h.pos === pos)] || null },
      },
    };
    mockOutline.resolveHeadingElement = pos => {
      const idx = docHeadings.findIndex(h => h.pos === pos);
      return idx >= 0 ? headingDomEls[idx] : null;
    };
    mockOutline.scrollToHeading = pos => { scrolledTargetPos = pos; };
    mockOutline.showTooltip = () => {};
    mockOutline.hideTooltip = () => {};
    mockOutline.ensureActiveVisible = () => {};

    // Rebuild once, then shift pos without changing heading structure -> 0 DOM rebuilds & dynamic pos on click
    const origGetState = FOLD_KEY.getState;
    FOLD_KEY.getState = () => ({ hiddenRanges: [] });
    try {
      mockOutline.refresh();
      const firstHeadingBtn = mockOutline.itemEls[1];
      docHeadings = docHeadings.map(h => ({ ...h, pos: h.pos + 35 }));
      mockOutline.refresh();
      assert.strictEqual(mockOutline.itemEls[1], firstHeadingBtn, "Pos-only edit must not rebuild outline DOM");
      firstHeadingBtn.click();
      assert.strictEqual(scrolledTargetPos, 45, "Click must scroll to updated in-place pos");

      // Viewport visible-coverage check: heading 26 [150..520] covers 370px in [0..600] => item index 27
      rectCalls = 0;
      mockOutline.updateActive();
      assert.strictEqual(mockOutline.activeIndex, 27, "Max visible height should match heading 26 (item index 27)");
      assert.ok(rectCalls < 18, `Expected O(log N + K) rect reads on 50 headings, got ${rectCalls}`);

      // Bottom-of-scroll fallback should highlight the last item
      scrollerEl.scrollTop = 3900;
      mockOutline.updateActive();
      assert.strictEqual(mockOutline.activeIndex, 50, "Bottom scroll fallback should match last heading");
    } finally {
      FOLD_KEY.getState = origGetState;
    }

    // Two-phase read/write in TableInteractions.syncControls
    const { TableInteractions } = require(path.join(rootDir, "src/visual-editor/table-interaction.js"));
    const rootEl = perfDom.window.document.createElement("div");
    const wrapperEl = rootEl.createDiv({ cls: "tableWrapper" });
    const gutterEl = wrapperEl.createDiv({ cls: "fe-rich-table-gutter" });
    const colBarEl = wrapperEl.createDiv({ cls: "fe-rich-table-column-gutter" });
    const tableEl = wrapperEl.createEl("table");
    const colgroupEl = tableEl.createEl("colgroup");
    const col0 = colgroupEl.createEl("col");
    const tr0 = tableEl.createEl("tr");
    const rowHandle0 = gutterEl.createEl("button");
    const colHandle0 = colBarEl.createEl("button");
    tableEl.getBoundingClientRect = () => ({ width: 200, height: 40 });
    gutterEl.getBoundingClientRect = () => ({ top: 100 });
    colBarEl.getBoundingClientRect = () => ({ left: 10 });
    tr0.getBoundingClientRect = () => ({ top: 105, height: 32 });
    col0.getBoundingClientRect = () => ({ left: 25, width: 120 });
    gutterEl.style.height = "99px";
    TableInteractions.prototype.syncControls.call({ root: rootEl });
    assert.strictEqual(gutterEl.style.height, "40px");
    assert.strictEqual(rowHandle0.style.top, "5px");
    assert.strictEqual(rowHandle0.style.height, "32px");
    assert.strictEqual(colBarEl.style.width, "200px");
    assert.strictEqual(colHandle0.style.left, "15px");
    assert.strictEqual(colHandle0.style.width, "120px");

    // O(1) active highlight in JDocTreeView
    const { JDocTreeView } = require(path.join(rootDir, "src/tree/view.js"));
    const treeRowA = perfDom.window.document.createElement("div");
    const treeRowB = perfDom.window.document.createElement("div");
    treeRowA.className = "fe-tree-row is-active";
    treeRowB.className = "fe-tree-row";
    let queryAllCalls = 0;
    let activeFilePath = "b.md";
    const mockTree = {
      listEl: { querySelectorAll: () => { queryAllCalls++; return []; } },
      rowByPath: new Map([["a.md", treeRowA], ["b.md", treeRowB]]),
      activeRowEl: treeRowA,
      app: { workspace: { getActiveFile: () => ({ path: activeFilePath }) } },
    };
    JDocTreeView.prototype.updateActiveHighlight.call(mockTree);
    assert.strictEqual(queryAllCalls, 0, "Tree highlight switch must not scan all rows");
    assert.strictEqual(treeRowA.classList.contains("is-active"), false);
    assert.strictEqual(treeRowB.classList.contains("is-active"), true);
    assert.strictEqual(mockTree.activeRowEl, treeRowB);

    // Root context actions belong only to tree-list blank space, including after rerenders.
    const rootTree = Object.create(JDocTreeView.prototype);
    rootTree.contentEl = perfDom.window.document.createElement('div');
    rootTree.contentEl.addClass = name => rootTree.contentEl.classList.add(name);
    rootTree.registerEvent = () => {};
    const rootListeners = [];
    rootTree.registerDomEvent = (el, type, callback) => {
      el.addEventListener(type, callback);
      rootListeners.push(() => el.removeEventListener(type, callback));
    };
    rootTree.app = { vault: { on: () => ({}) }, workspace: { on: () => ({}) } };
    rootTree.render = () => {};
    const rootCreations = [];
    rootTree.handleCreateChild = (parent, kind) => rootCreations.push([parent, kind]);
    await rootTree.onOpen();
    const context = target => {
      shownTreeMenu = null;
      const event = new perfDom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };
    assert.strictEqual(context(rootTree.listEl).defaultPrevented, true);
    assert.deepStrictEqual(shownTreeMenu.items.map(item => item.title), ['New document', 'New folder', 'New database']);
    for (const item of shownTreeMenu.items) item.action();
    assert.deepStrictEqual(rootCreations, [[null, 'md'], [null, 'folder'], [null, 'jbase']], 'Blank-space actions must target the vault root');
    const existingRow = rootTree.listEl.createDiv({ cls: 'fe-tree-row' });
    const existingLabel = existingRow.createSpan({ text: 'Existing note' });
    assert.strictEqual(context(existingLabel).defaultPrevented, false);
    assert.strictEqual(shownTreeMenu, null, 'Row descendants must not open a second root menu');
    const calendarArea = rootTree.contentEl.createDiv({ cls: 'calendar-area' });
    context(calendarArea);
    assert.strictEqual(shownTreeMenu, null, 'Areas outside the tree list must not get the root menu');
    rootTree.listEl.empty();
    const blankContent = rootTree.listEl.createDiv({ cls: 'fe-tree-content' });
    context(blankContent);
    assert.ok(shownTreeMenu, 'Blank area of .fe-tree-content must also trigger the root menu');
    rootTree.listEl.empty();
    context(rootTree.listEl);
    assert.ok(shownTreeMenu, 'Rerendering rows must retain blank-space context actions');

    // Tree horizontal/vertical scroll preservation, .fe-tree-content wrapper, is-scrolling toggle & revealActiveFile inline:'nearest'
    const scrollTree = new JDocTreeView({}, { data: {} });
    scrollTree.contentEl = perfDom.window.document.createElement('div');
    scrollTree.contentEl.addClass = name => scrollTree.contentEl.classList.add(name);
    scrollTree.registerEvent = () => {};
    scrollTree.registerDomEvent = (el, type, callback, opts) => {
      el.addEventListener(type, callback, opts);
      rootListeners.push(() => el.removeEventListener(type, callback, opts));
    };
    const mockFile = { path: 'deep/long-document-name.md', name: 'long-document-name.md', basename: 'long-document-name', extension: 'md' };
    Object.setPrototypeOf(mockFile, require('obsidian').TFile.prototype);
    const mockRootFolder = {
      path: '',
      name: '',
      isRoot: () => true,
      children: [mockFile],
    };
    scrollTree.app = {
      vault: { on: () => ({}), getRoot: () => mockRootFolder },
      workspace: { on: () => ({}), getActiveFile: () => mockFile },
    };
    await scrollTree.onOpen();
    const contentWrapper = scrollTree.listEl.querySelector('.fe-tree-content');
    assert.ok(contentWrapper, 'render() must wrap tree rows inside .fe-tree-content');
    assert.ok(contentWrapper.querySelector('.fe-tree-row'), 'rows must be inside .fe-tree-content');

    scrollTree.listEl.scrollTop = 140;
    scrollTree.listEl.scrollLeft = 75;
    scrollTree.render();
    assert.strictEqual(scrollTree.listEl.scrollTop, 140, 'render() must preserve scrollTop');
    assert.strictEqual(scrollTree.listEl.scrollLeft, 75, 'render() must preserve scrollLeft');

    scrollTree.listEl.dispatchEvent(new perfDom.window.Event('scroll'));
    assert.strictEqual(scrollTree.listEl.classList.contains('is-scrolling'), true, 'scroll must toggle .is-scrolling');
    assert.ok(scrollTree.scrollFadeTimer !== null);
    await scrollTree.onClose();
    assert.strictEqual(scrollTree.scrollFadeTimer, null, 'onClose must clear scroll fade timer');
    assert.strictEqual(scrollTree.listEl.classList.contains('is-scrolling'), false, 'onClose must clear .is-scrolling');

    let scrollIntoViewArgs = null;
    const prevCSS = global.CSS;
    global.CSS = { escape: value => value };
    try {
      const targetRow = scrollTree.listEl.querySelector('.fe-tree-row');
      targetRow.scrollIntoView = opts => { scrollIntoViewArgs = opts; };
      scrollTree.revealActiveFile();
      assert.deepStrictEqual(scrollIntoViewArgs, { block: 'center', inline: 'nearest', behavior: 'smooth' });
    } finally {
      if (prevCSS === undefined) delete global.CSS;
      else global.CSS = prevCSS;
    }

    for (const cleanup of rootListeners) cleanup();
    context(rootTree.listEl);
    assert.strictEqual(shownTreeMenu, null);
    console.log('PASS tree blank-space root context actions, row isolation, scroll wrapper and lifecycle');

    // Drag block right into columns (hit-zone classification, atomic transactions, undo & codec round-trip)
    const { Editor } = require('@tiptap/core');
    const { editorExtensions } = require(path.join(rootDir, 'src/visual-editor/schema.js'));
    const { BlockControls, resolveBlockDropTarget, applyColumnRightDrop } = require(path.join(rootDir, 'src/visual-editor/block-controls.js'));
    const prevGlobals = Object.fromEntries(['window', 'document', 'navigator', 'Node', 'HTMLElement', 'getComputedStyle', 'ResizeObserver', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
    try {
      perfDom.window.requestAnimationFrame = fn => { fn(Date.now()); return 1; };
      perfDom.window.cancelAnimationFrame = () => {};
      for (const k of Object.keys(prevGlobals)) {
        Object.defineProperty(globalThis, k, {
          configurable: true,
          value: k === 'window' ? perfDom.window
            : k === 'document' ? perfDom.window.document
            : k === 'ResizeObserver' ? class { observe() {} disconnect() {} }
            : k === 'requestAnimationFrame' ? perfDom.window.requestAnimationFrame
            : k === 'cancelAnimationFrame' ? perfDom.window.cancelAnimationFrame
            : perfDom.window[k],
        });
      }
      const mockApp = {
        vault: { configDir: '.obsidian', adapter: { getResourcePath: () => 'about:blank' }, getFileByPath: () => null },
        metadataCache: { getFirstLinkpathDest: () => null },
      };
      const testRect = { left: 100, right: 600, top: 100, bottom: 200, width: 500, height: 100 };
      const editorRect = { left: 100, right: 700, top: 80, bottom: 800, width: 600, height: 720 };

      // 2-block document: test hit-zone classification and source<target + source>target transactions
      const colCodec = new DocumentCodec(perfDom.window.document, { sourcePath: 'note.md' });
      const colMd = '第一段\n\n第二段\n';
      const colEditor = new Editor({
        element: perfDom.window.document.createElement('div'),
        extensions: editorExtensions(mockApp, 'note.md'),
        content: colCodec.parse(colMd),
        injectCSS: false,
      });
      colCodec.bind(colEditor.getJSON());
      const twoPositions = [];
      colEditor.state.doc.forEach((_, offset) => twoPositions.push(offset));

      // Left/middle/short-drag/top-edge/bottom-edge never trigger column-right
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 200, clientY: 150, startX: 100, targetRect: testRect, editorRect }).mode, 'vertical');
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 560, clientY: 150, startX: 540, targetRect: testRect, editorRect }).mode, 'vertical');
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 560, clientY: 105, startX: 400, targetRect: testRect, editorRect }), null);
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[1], target: { pos: twoPositions[0] }, clientX: 560, clientY: 105, startX: 400, targetRect: testRect, editorRect }).mode, 'vertical');
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 560, clientY: 195, startX: 400, targetRect: testRect, editorRect }).mode, 'vertical');
      // Explicit right-zone drag triggers column-right
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 560, clientY: 150, startX: 400, targetRect: testRect, editorRect }).mode, 'column-right');

      // Short <p>xxxx</p> on an 800px page & long full-width paragraph hit-zone checks
      const wideRect = { left: 100, right: 900, top: 100, bottom: 126, width: 800, height: 26 };
      const wideRoot = { left: 0, right: 1200, top: 0, bottom: 900, width: 1200, height: 900 };
      const shortContentRight = 132; // left + 32
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 230, clientY: 115, startX: 56, targetRect: wideRect, contentRight: shortContentRight, editorRect: wideRect, rootRect: wideRoot }).mode, 'column-right');
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 110, clientY: 115, startX: 56, targetRect: wideRect, contentRight: shortContentRight, editorRect: wideRect, rootRect: wideRoot }).mode, 'vertical');
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 150, clientY: 115, startX: 56, targetRect: wideRect, contentRight: shortContentRight, editorRect: wideRect, rootRect: wideRoot }).mode, 'vertical');
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 1050, clientY: 115, startX: 56, targetRect: wideRect, contentRight: shortContentRight, editorRect: wideRect, rootRect: wideRoot }).mode, 'column-right');

      // Long full-width paragraph: left 60% stays vertical, right 40% triggers column-right
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 550, clientY: 115, startX: 56, targetRect: wideRect, contentRight: 880, editorRect: wideRect, rootRect: wideRoot }).mode, 'vertical');
      assert.strictEqual(resolveBlockDropTarget({ doc: colEditor.state.doc, sourcePos: twoPositions[0], target: { pos: twoPositions[1] }, clientX: 600, clientY: 115, startX: 56, targetRect: wideRect, contentRight: 880, editorRect: wideRect, rootRect: wideRoot }).mode, 'column-right');

      // .fe-rich-block-column-target class toggles cleanly on target change and cleanupDrag
      const dragCtrl = Object.create(BlockControls.prototype);
      dragCtrl.editor = colEditor;
      dragCtrl.root = perfDom.window.document.createElement('div');
      dragCtrl.root.getBoundingClientRect = () => wideRoot;
      dragCtrl.handle = perfDom.window.document.createElement('div');
      dragCtrl.dropIndicator = perfDom.window.document.createElement('div');
      dragCtrl.columnDropEl = null;
      dragCtrl.hide = () => {};
      const pElA = perfDom.window.document.createElement('p');
      const pElB = perfDom.window.document.createElement('p');
      dragCtrl.setColumnDropTarget(pElA);
      assert.strictEqual(pElA.classList.contains('fe-rich-block-column-target'), true);
      dragCtrl.setColumnDropTarget(pElB);
      assert.strictEqual(pElA.classList.contains('fe-rich-block-column-target'), false);
      assert.strictEqual(pElB.classList.contains('fe-rich-block-column-target'), true);
      const mockGrip = perfDom.window.document.createElement('button');
      mockGrip.hasPointerCapture = () => false;
      dragCtrl.drag = { pointerId: 1, startX: 56, startY: 80, moving: true, target: { element: pElA, pos: twoPositions[0] }, handle: mockGrip, drop: null };
      dragCtrl.cleanupDrag();
      assert.strictEqual(pElB.classList.contains('fe-rich-block-column-target'), false);
      assert.strictEqual(dragCtrl.columnDropEl, null);

      // Helper to exclude TipTap's trailing empty paragraph
      const meaningfulTypes = json => json.content
        .filter((n, i, arr) => !(i === arr.length - 1 && n.type === 'paragraph' && !(n.content || []).length))
        .map(n => n.type);
      const findTopPos = (editor, predicate) => {
        let found = -1;
        editor.state.doc.forEach((n, offset) => { if (found < 0 && predicate(n)) found = offset; });
        return found;
      };

      // source < target atomic column creation (target on left, source on right)
      const tr1 = applyColumnRightDrop(colEditor.state, twoPositions[0], twoPositions[1]);
      assert.ok(tr1);
      colEditor.view.dispatch(tr1);
      const doc1 = colEditor.getJSON();
      assert.deepStrictEqual(meaningfulTypes(doc1), ['columns']);
      assert.strictEqual(doc1.content[0].content[0].content[0].content[0].text, '第二段');
      assert.strictEqual(doc1.content[0].content[1].content[0].content[0].text, '第一段');

      // Undo restores exact 2-block state
      assert.strictEqual(colEditor.commands.undo(), true);
      assert.strictEqual(colCodec.serialize(colEditor.getJSON()), colMd);

      // source > target atomic column creation
      const tr2 = applyColumnRightDrop(colEditor.state, twoPositions[1], twoPositions[0]);
      assert.ok(tr2);
      colEditor.view.dispatch(tr2);
      const serialized2 = colCodec.serialize(colEditor.getJSON());
      assert.ok(serialized2.includes('%% col-start %%') && serialized2.includes('%% col-end %%'));
      const reopen2 = new DocumentCodec(perfDom.window.document, { sourcePath: 'note.md' });
      assert.ok(reopen2.parse(serialized2).includes('data-fe-columns'));
      colEditor.destroy();

      // 3-block document: create 2-col -> append 3rd block -> 4th block -> refuse 5th column
      const threeCodec = new DocumentCodec(perfDom.window.document, { sourcePath: 'note.md' });
      const threeMd = '# 标题\n\n左侧内容\n\n右侧内容\n';
      const threeEditor = new Editor({
        element: perfDom.window.document.createElement('div'),
        extensions: editorExtensions(mockApp, 'note.md'),
        content: threeCodec.parse(threeMd),
        injectCSS: false,
      });
      threeCodec.bind(threeEditor.getJSON());
      let posList = [];
      threeEditor.state.doc.forEach((_, offset) => posList.push(offset));
      threeEditor.view.dispatch(applyColumnRightDrop(threeEditor.state, posList[2], posList[1]));
      assert.deepStrictEqual(meaningfulTypes(threeEditor.getJSON()), ['heading', 'columns']);

      // Source === columns must NOT enter column-right
      posList = [];
      threeEditor.state.doc.forEach((_, offset) => posList.push(offset));
      assert.strictEqual(resolveBlockDropTarget({ doc: threeEditor.state.doc, sourcePos: posList[1], target: { pos: posList[0] }, clientX: 560, clientY: 120, startX: 400, targetRect: testRect, editorRect }).mode, 'vertical');

      // Append 3rd column (heading into existing 2-col)
      threeEditor.view.dispatch(applyColumnRightDrop(threeEditor.state, posList[0], posList[1]));
      const threeColNode = threeEditor.getJSON().content[0];
      assert.strictEqual(threeColNode.type, 'columns');
      assert.strictEqual(threeColNode.content.length, 3);
      const sum3 = threeColNode.content.reduce((s, c) => s + c.attrs.width, 0);
      assert.ok(Math.abs(sum3 - 100) < 0.01, `expected widths sum to 100, got ${sum3}`);

      // Round-trip 3-col serialized markdown
      const serialized3 = threeCodec.serialize(threeEditor.getJSON());
      const reopen3 = new DocumentCodec(perfDom.window.document, { sourcePath: 'note.md' });
      assert.ok(reopen3.parse(serialized3).includes('data-fe-columns'));

      // Insert extra paragraph, append to 4-col, then insert another and verify 5th col is refused
      threeEditor.commands.insertContentAt(threeEditor.state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text: '第四栏' }] });
      const colPos4 = findTopPos(threeEditor, n => n.type.name === 'columns');
      const fourthPos = findTopPos(threeEditor, n => n.textContent === '第四栏');
      assert.ok(colPos4 >= 0 && fourthPos >= 0);
      threeEditor.view.dispatch(applyColumnRightDrop(threeEditor.state, fourthPos, colPos4));
      assert.strictEqual(threeEditor.getJSON().content[0].content.length, 4);

      threeEditor.commands.insertContentAt(threeEditor.state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text: '第五栏禁止' }] });
      const colPos5 = findTopPos(threeEditor, n => n.type.name === 'columns');
      const fifthPos = findTopPos(threeEditor, n => n.textContent === '第五栏禁止');
      assert.ok(colPos5 >= 0 && fifthPos >= 0);
      assert.strictEqual(resolveBlockDropTarget({ doc: threeEditor.state.doc, sourcePos: fifthPos, target: { pos: colPos5 }, clientX: 560, clientY: 120, startX: 400, targetRect: testRect, editorRect }).mode, 'vertical');
      assert.strictEqual(applyColumnRightDrop(threeEditor.state, fifthPos, colPos5), null);

      // BlockControls menu alignment on image updates sourceAlign
      const imgEditor = new Editor({
        element: perfDom.window.document.createElement('div'),
        extensions: editorExtensions(mockApp, 'note.md'),
        content: '<img src="a.png" data-fe-src="a.png">',
        injectCSS: false,
      });
      const imgControls = Object.create(BlockControls.prototype);
      imgControls.editor = imgEditor;
      imgControls.root = perfDom.window.document.createElement('div');
      imgControls.closeMenu = () => {};
      imgControls.target = { pos: 0, type: 'image', element: perfDom.window.document.createElement('figure') };
      imgControls.action('align', 'center');
      assert.strictEqual(imgEditor.getJSON().content[0].attrs.sourceAlign, 'center');
      imgControls.action('align', 'left');
      assert.strictEqual(imgEditor.getJSON().content[0].attrs.sourceAlign, null);
      imgEditor.destroy();
      threeEditor.destroy();
      console.log('PASS drag block right into columns (hit zones, atomic transactions, undo & round-trip)');

      // Columns hover CSS, target block soft-accent highlight, and Feishu-style unified handle hover-to-open
      const visualCss = fs.readFileSync(path.join(rootDir, 'src/visual-editor/styles.css'), 'utf8');
      assert.ok(visualCss.includes('.fe-rich-columns-host:hover > .fe-rich-columns > .fe-rich-column'));
      assert.ok(visualCss.includes('.fe-rich-prose .fe-rich-block-hover-highlight:not(.tableWrapper)') && visualCss.includes('--fe-accent-soft'));
      assert.ok(visualCss.includes('.fe-rich-prose .tableWrapper.fe-rich-block-hover-highlight > table :is(td, th)'));
      assert.ok(/\.fe-rich-block-handle\s*\{[^}]*gap:\s*0;[^}]*padding:\s*0;/.test(visualCss));
      assert.ok(/\.fe-rich-block-handle:hover[^{]*\{[^}]*background:\s*var\(--background-modifier-hover\)/.test(visualCss));

      if (!perfDom.window.HTMLElement.prototype.appendText) {
        perfDom.window.HTMLElement.prototype.appendText = function (text) {
          this.appendChild(this.ownerDocument.createTextNode(String(text)));
        };
      }
      const hoverRoot = perfDom.window.document.createElement('div');
      const hoverScroller = perfDom.window.document.createElement('div');
      hoverRoot.appendChild(hoverScroller);
      const hoverEditorEl = perfDom.window.document.createElement('div');
      hoverScroller.appendChild(hoverEditorEl);
      perfDom.window.document.body.appendChild(hoverRoot);
      const hoverEditor = new Editor({
        element: hoverEditorEl,
        extensions: editorExtensions(mockApp, 'note.md'),
        content: '<p>测试块高亮与悬浮菜单</p><table><tbody><tr><th>H</th></tr><tr><td>D</td></tr></tbody></table>',
        injectCSS: false,
      });
      const hoverControls = new BlockControls({ root: hoverRoot, scroller: hoverScroller, editor: hoverEditor });
      const blockEl = hoverEditor.view.dom.querySelector('p');
      assert.ok(blockEl);
      hoverControls.show({ element: blockEl, pos: 0, type: 'paragraph' });
      assert.strictEqual(hoverControls.handle.hidden, false);

      // 1. pointerenter on unified handle highlights target block via Decoration.node and persists while menu opens
      hoverControls.handle.dispatchEvent(new perfDom.window.Event('pointerenter'));
      assert.strictEqual(blockEl.classList.contains('fe-rich-block-hover-highlight'), true);
      await new Promise(resolve => setTimeout(resolve, 160));
      assert.ok(hoverControls.menu, 'hovering handle should open menu automatically');
      assert.strictEqual(hoverControls.handle.classList.contains('is-active'), true);
      assert.strictEqual(blockEl.classList.contains('fe-rich-block-hover-highlight'), true);

      // 2. pointerleave without entering menu closes menu and clears block highlight after 180ms
      hoverControls.handle.dispatchEvent(new perfDom.window.Event('pointerleave'));
      await new Promise(resolve => setTimeout(resolve, 220));
      assert.strictEqual(hoverControls.menu, null);
      assert.strictEqual(blockEl.classList.contains('fe-rich-block-hover-highlight'), false);

      // 3. table hover puts class on .tableWrapper (CSS scopes highlight strictly to > table :is(td, th))
      const tableWrapperEl = hoverEditor.view.dom.querySelector('.tableWrapper');
      const tableEl = hoverEditor.view.dom.querySelector('table');
      const tablePos = hoverEditor.state.doc.nodeAt(0).nodeSize;
      hoverControls.show({ element: tableEl, pos: tablePos, type: 'table' });
      hoverControls.handle.dispatchEvent(new perfDom.window.Event('pointerenter'));
      assert.strictEqual(tableWrapperEl.classList.contains('fe-rich-block-hover-highlight'), true);
      hoverControls.handle.dispatchEvent(new perfDom.window.Event('pointerleave'));
      assert.strictEqual(tableWrapperEl.classList.contains('fe-rich-block-hover-highlight'), false);

      // 4. dragging from unified handle cancels pending menu & clears highlight
      hoverControls.show({ element: blockEl, pos: 0, type: 'paragraph' });
      hoverControls.handle.dispatchEvent(new perfDom.window.Event('pointerenter'));
      assert.strictEqual(blockEl.classList.contains('fe-rich-block-hover-highlight'), true);
      const pd = new perfDom.window.Event('pointerdown', { bubbles: true, cancelable: true });
      pd.button = 0; pd.pointerId = 9; pd.clientX = 20; pd.clientY = 20;
      hoverControls.handle.dispatchEvent(pd);
      assert.strictEqual(blockEl.classList.contains('fe-rich-block-hover-highlight'), false);
      await new Promise(resolve => setTimeout(resolve, 160));
      assert.strictEqual(hoverControls.menu, null, 'dragging must suppress hover-open menu');
      hoverControls.cleanupDrag();
      hoverControls.destroy();
      hoverEditor.destroy();
      hoverRoot.remove();
      console.log('PASS columns hover background, block accent highlight, and Feishu-style unified handle');

      // Responsive outline push-layout & narrow-screen no-hover behavior
      const outlineCss = fs.readFileSync(path.join(rootDir, 'src/visual-editor/styles.css'), 'utf8');
      assert.ok(outlineCss.includes('.fe-rich-view.has-outline-pinned .fe-rich-scroll { padding-left: 256px; }'));
      assert.ok(/\.fe-rich-scroll\s*\{[^}]*transition:\s*padding-left/.test(outlineCss));
      assert.ok(outlineCss.includes('.fe-rich-prose span[style*="color"] code { color: inherit; }'));
      assert.ok(!outlineCss.includes('.fe-rich-source-document .fe-rich-prose span[style*="color"] code'));
      assert.ok(outlineCss.includes('.fe-rich-prose blockquote > * { opacity: .68; }'));
      assert.ok(!/\.fe-rich-prose blockquote[^{]*\{[^}]*filter\s*:/.test(outlineCss));
      assert.ok(outlineCss.includes('var(--fe-outline-active, var(--interactive-accent))'));
      assert.ok(outlineCss.includes('var(--fe-outline-hover, var(--interactive-accent-hover))'));
      assert.ok(outlineCss.includes('--fe-outline-active: #00a870;'));
      assert.ok(outlineCss.includes('--fe-outline-hover: #008858;'));

      // Inline code partial coloring stays inside one unbroken <code> element
      const codeColorEl = perfDom.window.document.createElement('div');
      const codeColorEditor = new Editor({
        element: codeColorEl,
        extensions: editorExtensions(mockApp, 'note.md'),
        content: '<p><code>让步：完整从句</code></p>',
        injectCSS: false,
      });
      codeColorEditor.chain().setTextSelection({ from: 3, to: 8 }).setColor('#002FA7').run();
      assert.strictEqual(codeColorEditor.view.dom.querySelectorAll('code').length, 1, 'partial coloring must not split inline code');
      const coloredSpan = codeColorEditor.view.dom.querySelector('code > span');
      assert.ok(coloredSpan && coloredSpan.style.color, 'colored span must reside inside single <code>');

      // Inline code color popover: defaults to red (#C83E37), clicking black applies explicit black, clicking red resets
      const { openTextColorPopover, closeTextColorPopovers } = require(path.join(rootDir, 'src/visual-editor/toolbar.js'));
      codeColorEditor.chain().setTextSelection({ from: 1, to: 3 }).run();
      const colorAnchor = perfDom.window.document.createElement('button');
      const { popover } = openTextColorPopover(codeColorEditor, colorAnchor);
      const textBtns = [...popover.querySelectorAll('.fe-rich-color-text-btn')];
      assert.strictEqual(textBtns[0].classList.contains('is-selected'), false, 'black must not be selected on default red code');
      assert.strictEqual(textBtns[2].classList.contains('is-selected'), true, 'red must be selected on default red code');
      textBtns[0].click();
      assert.strictEqual((codeColorEditor.getAttributes('textStyle').color || '').toLowerCase(), '#1f2329');
      assert.strictEqual(textBtns[0].classList.contains('is-selected'), true);
      assert.strictEqual(textBtns[2].classList.contains('is-selected'), false);
      textBtns[2].click();
      assert.ok(!codeColorEditor.getAttributes('textStyle').color, 'clicking red on inline code restores default pure Markdown code');
      assert.strictEqual(textBtns[2].classList.contains('is-selected'), true);
      closeTextColorPopovers();
      codeColorEditor.destroy();

      let outlinePaneWidth = 1360;
      const outlineRoot = perfDom.window.document.createElement('div');
      outlineRoot.dataset.pageWidth = 'default';
      Object.defineProperty(outlineRoot, 'clientWidth', { get: () => outlinePaneWidth });
      const outlineScroller = perfDom.window.document.createElement('div');
      outlineRoot.appendChild(outlineScroller);
      const outlineEditorEl = perfDom.window.document.createElement('div');
      outlineScroller.appendChild(outlineEditorEl);
      perfDom.window.document.body.appendChild(outlineRoot);
      const outlineEditor = new Editor({
        element: outlineEditorEl,
        extensions: editorExtensions(mockApp, 'note.md'),
        content: '<h1>第一章</h1><p>正文</p>',
        injectCSS: false,
      });
      let blockHideCalls = 0;
      const outlineStorage = new Map();
      const outlineSurface = {
        root: outlineRoot,
        scroller: outlineScroller,
        editor: outlineEditor,
        view: { file: { basename: '测试笔记' } },
        app: {
          loadLocalStorage: key => outlineStorage.get(key) ?? null,
          saveLocalStorage: (key, val) => outlineStorage.set(key, val),
        },
        plugin: { data: { defaultOutlinePinned: true } },
        blockControls: { hide: () => { blockHideCalls++; } },
      };
      const docOutline = new DocumentOutline(outlineSurface);
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), true);
      assert.strictEqual(docOutline.el.classList.contains('is-pinned'), true);

      // Resize wide -> insufficient left gutter (default 800 at 1100px => 150px left space < 248px): preserves global pinned state, marks narrow
      outlinePaneWidth = 1100;
      docOutline.updateLayout();
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), true);
      assert.strictEqual(docOutline.el.classList.contains('is-narrow'), true);

      // Collapsing via toggleBtn while narrow collapses and persists globally as '0'
      docOutline.toggleBtn.dispatchEvent(new perfDom.window.Event('click'));
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), false);
      assert.strictEqual(docOutline.el.classList.contains('is-collapsed'), true);
      assert.strictEqual(outlineStorage.get('jdoc:outline-pinned'), '0');

      // Hover on rail while left gutter is insufficient must NOT open outline
      docOutline.rail.dispatchEvent(new perfDom.window.Event('mouseenter'));
      assert.strictEqual(docOutline.el.classList.contains('is-hover-open'), false);

      // Click on rail while narrow expands, pushes content, and persists globally as '1'
      const prevHideCalls = blockHideCalls;
      docOutline.rail.dispatchEvent(new perfDom.window.Event('click'));
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), true);
      assert.strictEqual(docOutline.el.classList.contains('is-pinned'), true);
      assert.ok(blockHideCalls > prevHideCalls);
      assert.strictEqual(outlineStorage.get('jdoc:outline-pinned'), '1');

      // Subsequent document opens in narrow pane inherit global pinned ('1') and global collapsed ('0')
      const docOutlineCopy = new DocumentOutline(outlineSurface);
      assert.strictEqual(docOutlineCopy.effectivePinned, true);
      docOutlineCopy.toggleBtn.dispatchEvent(new perfDom.window.Event('click'));
      assert.strictEqual(outlineStorage.get('jdoc:outline-pinned'), '0');
      docOutlineCopy.destroy();
      const docOutlineCollapsedCopy = new DocumentOutline(outlineSurface);
      assert.strictEqual(docOutlineCollapsedCopy.effectivePinned, false);
      docOutlineCollapsedCopy.destroy();
      outlineStorage.set('jdoc:outline-pinned', '1');
      docOutline.userPinned = true;
      docOutline.updateLayout();
      docOutline.toggleBtn.dispatchEvent(new perfDom.window.Event('click'));
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), false);
      assert.strictEqual(docOutline.el.classList.contains('is-collapsed'), true);

      // Wide pageWidth (1060px) at 1180px pane (60px left gutter < 248px) and full width at 1600px both block hover-open when collapsed
      outlinePaneWidth = 1180;
      outlineRoot.dataset.pageWidth = 'wide';
      docOutline.updateLayout();
      assert.strictEqual(docOutline.tooNarrow, true);
      docOutline.rail.dispatchEvent(new perfDom.window.Event('mouseenter'));
      assert.strictEqual(docOutline.el.classList.contains('is-hover-open'), false);

      outlinePaneWidth = 1600;
      outlineRoot.dataset.pageWidth = 'full';
      docOutline.updateLayout();
      assert.strictEqual(docOutline.tooNarrow, true);
      docOutline.rail.dispatchEvent(new perfDom.window.Event('mouseenter'));
      assert.strictEqual(docOutline.el.classList.contains('is-hover-open'), false);

      // Returning to default pageWidth with ample left gutter (1360px => 280px) follows global state and allows hover when collapsed
      outlinePaneWidth = 1360;
      outlineRoot.dataset.pageWidth = 'default';
      docOutline.updateLayout();
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), false);
      docOutline.rail.dispatchEvent(new perfDom.window.Event('mouseenter'));
      assert.strictEqual(docOutline.el.classList.contains('is-hover-open'), true);

      // Expanding/collapsing pinned outline prefers top-visible anchor over straddling block
      outlineScroller.scrollTop = 320;
      outlineScroller.getBoundingClientRect = () => ({ top: 100, bottom: 700, height: 600 });
      const [anchorStraddlingEl, anchorVisibleEl] = outlineEditor.view.dom.children;
      anchorStraddlingEl.getBoundingClientRect = () => {
        const straddleShift = outlineRoot.classList.contains('has-outline-pinned') ? 30 : 0;
        const top = 40 + straddleShift - (outlineScroller.scrollTop - 320);
        return { top, bottom: top + 110, height: 110 };
      };
      anchorVisibleEl.getBoundingClientRect = () => {
        const reflowShift = outlineRoot.classList.contains('has-outline-pinned') ? 80 : 0;
        const top = 160 + reflowShift - (outlineScroller.scrollTop - 320);
        return { top, bottom: top + 40, height: 40 };
      };
      docOutline.rail.dispatchEvent(new perfDom.window.Event('click'));
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), true);
      assert.strictEqual(outlineScroller.scrollTop, 400);
      docOutline.toggleBtn.dispatchEvent(new perfDom.window.Event('click'));
      assert.strictEqual(outlineRoot.classList.contains('has-outline-pinned'), false);
      assert.strictEqual(outlineScroller.scrollTop, 320);

      docOutline.destroy();
      outlineEditor.destroy();
      outlineRoot.remove();
      console.log('PASS responsive outline push-layout & narrow-screen no-hover behavior');

      // Page top editable title & filename sync (task_27)
      const { renameFileFromTitle } = require(path.join(rootDir, 'src/tree/operations.js'));
      const titleRoot = { path: '', name: '', isRoot: () => true, children: [] };
      Object.setPrototypeOf(titleRoot, MockTFolder.prototype);
      const vaultEntries = new Map([['', titleRoot]]);
      const renameListeners = [];
      let renameCalls = 0;
      const makeMockFile = (filePath, parent) => {
        const name = filePath.split('/').at(-1);
        const dot = name.lastIndexOf('.');
        const file = {
          path: filePath,
          name,
          basename: dot >= 0 ? name.slice(0, dot) : name,
          extension: dot >= 0 ? name.slice(dot + 1) : '',
          parent,
        };
        Object.setPrototypeOf(file, MockTFile.prototype);
        vaultEntries.set(filePath, file);
        parent.children.push(file);
        return file;
      };
      const makeMockFolder = (folderPath, parent) => {
        const name = folderPath.split('/').at(-1);
        const folder = { path: folderPath, name, isRoot: () => false, parent, children: [] };
        Object.setPrototypeOf(folder, MockTFolder.prototype);
        vaultEntries.set(folderPath, folder);
        parent.children.push(folder);
        return folder;
      };

      const folderDocs = makeMockFolder('文档库', titleRoot);
      const activeNote = makeMockFile('文档库/旧标题.md', folderDocs);
      const existingSibling = makeMockFile('文档库/已存在.md', folderDocs);
      const renameApp = {
        vault: {
          configDir: '.obsidian',
          getRoot: () => titleRoot,
          getAbstractFileByPath: p => vaultEntries.get(p) || null,
          getMarkdownFiles: () => [],
          on: (evt, cb) => { if (evt === 'rename') renameListeners.push(cb); return {}; },
          adapter: { getResourcePath: () => 'about:blank' },
        },
        metadataCache: { getFirstLinkpathDest: () => null },
        fileManager: {
          renameFile: async (item, nextPath) => {
            renameCalls++;
            const oldPath = item.path;
            vaultEntries.delete(oldPath);
            item.path = nextPath;
            item.name = nextPath.split('/').at(-1);
            if (!(item instanceof MockTFolder)) {
              const dot = item.name.lastIndexOf('.');
              item.basename = dot >= 0 ? item.name.slice(0, dot) : item.name;
              item.extension = dot >= 0 ? item.name.slice(dot + 1) : '';
            }
            vaultEntries.set(nextPath, item);
            for (const cb of renameListeners) cb(item, oldPath);
          },
        },
      };
      const titlePlugin = {
        app: renameApp,
        data: {
          treeOrder: { '文档库': ['旧标题.md', '已存在.md'] },
          pageWidths: { '文档库/旧标题.md': 'wide' },
        },
        saveCalls: 0,
        async saveData() { this.saveCalls++; },
      };

      // Build VisualEditorView + VisualSurface instance
      let headerUpdates = 0;
      let viewSaveCalls = 0;
      const titleView = new VisualEditorView({ updateHeader() { headerUpdates++; } }, titlePlugin);
      titleView.app = renameApp;
      titleView.file = activeNote;
      titleView.contentEl = perfDom.window.document.createElement('div');
      titleView.registerEvent = () => {};
      await titleView.onOpen();
      titleView.save = async () => { viewSaveCalls++; };
      titleView.pendingSave = setTimeout(() => {}, 10000);

      titleView.setViewData('正文第一行\n', true);
      const titleSurface = titleView.surface;
      assert.strictEqual(titleSurface.titleEl.getAttribute('contenteditable'), 'true');
      assert.strictEqual(titleSurface.titleEl.getAttribute('role'), 'textbox');
      assert.strictEqual(titleSurface.titleEl.textContent, '旧标题');
      assert.strictEqual(titleSurface.outline.itemEls[0].textContent, '旧标题');

      // Empty / unchanged no-op
      titleSurface.titleEl.textContent = '   ';
      const emptyRes = await titleSurface.commitTitleRename();
      assert.deepStrictEqual(emptyRes, { ok: true, renamed: false, reason: 'empty' });
      assert.strictEqual(titleSurface.titleEl.textContent, '旧标题');
      assert.strictEqual(renameCalls, 0);

      titleSurface.titleEl.textContent = '旧标题';
      const sameRes = await titleSurface.commitTitleRename();
      assert.deepStrictEqual(sameRes, { ok: true, renamed: false, reason: 'unchanged' });
      assert.strictEqual(renameCalls, 0);

      // Invalid char rejection & revert
      titleSurface.titleEl.textContent = '非法/名称';
      const badRes = await titleSurface.commitTitleRename();
      assert.deepStrictEqual(badRes, { ok: false, renamed: false, reason: 'invalid' });
      assert.strictEqual(titleSurface.titleEl.textContent, '旧标题');
      assert.strictEqual(renameCalls, 0);

      // Duplicate file rejection & revert
      titleSurface.titleEl.textContent = existingSibling.basename;
      const dupRes = await titleSurface.commitTitleRename();
      assert.deepStrictEqual(dupRes, { ok: false, renamed: false, reason: 'duplicate' });
      assert.strictEqual(titleSurface.titleEl.textContent, '旧标题');
      assert.strictEqual(renameCalls, 0);

      // Valid rename flushes pending save and syncs filename, path, codec, outline, pageWidths, header
      viewSaveCalls = 0;
      titleView.pendingSave = setTimeout(() => {}, 10000);
      titleSurface.titleEl.textContent = '新标题';
      const okRes = await titleSurface.commitTitleRename({ focusEditor: true });
      assert.strictEqual(okRes.ok, true);
      assert.strictEqual(okRes.renamed, true);
      assert.strictEqual(viewSaveCalls, 1, 'pending body save must flush before renaming');
      assert.strictEqual(titleView.pendingSave, null);
      assert.strictEqual(activeNote.path, '文档库/新标题.md');
      assert.strictEqual(titleSurface.path, '文档库/新标题.md');
      assert.strictEqual(titleSurface.codec.sourcePath, '文档库/新标题.md');
      assert.strictEqual(titleSurface.titleEl.textContent, '新标题');
      assert.strictEqual(titleSurface.outline.itemEls[0].textContent, '新标题');
      assert.strictEqual(titlePlugin.data.pageWidths['文档库/新标题.md'], 'wide');
      assert.strictEqual(titlePlugin.data.pageWidths['文档库/旧标题.md'], undefined);
      assert.deepStrictEqual(titlePlugin.data.treeOrder['文档库'], ['新标题.md', '已存在.md']);
      assert.ok(headerUpdates >= 1);

      // Paste strips newlines into single line plain text
      titleSurface.titleEl.textContent = '前';
      const titlePaste = new perfDom.window.Event('paste', { bubbles: true, cancelable: true });
      titlePaste.clipboardData = { getData: type => (type === 'text/plain' ? '一\n二\r\n三' : '') };
      titleSurface.titleEl.dispatchEvent(titlePaste);
      assert.strictEqual(titlePaste.defaultPrevented, true);
      assert.strictEqual(titleSurface.titleEl.textContent, '前一 二 三');

      // Escape reverts to file.basename
      const escEvt = new perfDom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      titleSurface.titleEl.dispatchEvent(escEvt);
      assert.strictEqual(titleSurface.titleEl.textContent, '新标题');

      // External vault rename updates titleEl, path, codec, outline, and header
      await renameApp.fileManager.renameFile(activeNote, '文档库/外部改名.md');
      assert.strictEqual(titleSurface.titleEl.textContent, '外部改名');
      assert.strictEqual(titleSurface.path, '文档库/外部改名.md');
      assert.strictEqual(titleSurface.codec.sourcePath, '文档库/外部改名.md');
      assert.strictEqual(titleSurface.outline.itemEls[0].textContent, '外部改名');

      // Sibling folder-note rename renames both folder and note cleanly
      const fnFolder = makeMockFolder('文档库/目录笔记', folderDocs);
      const fnNote = makeMockFile('文档库/目录笔记.md', folderDocs);
      titlePlugin.data.treeOrder['文档库'].push('目录笔记');
      titlePlugin.data.pageWidths['文档库/目录笔记.md'] = 'full';
      const fnRes = await renameFileFromTitle(renameApp, titlePlugin, fnNote, '目录笔记改');
      assert.strictEqual(fnRes.ok, true);
      assert.strictEqual(fnRes.renamed, true);
      assert.strictEqual(fnFolder.path, '文档库/目录笔记改');
      assert.strictEqual(fnNote.path, '文档库/目录笔记改.md');
      assert.strictEqual(titlePlugin.data.pageWidths['文档库/目录笔记改.md'], 'full');
      assert.ok(titlePlugin.data.treeOrder['文档库'].includes('目录笔记改'));

      await titleView.onClose();
      console.log('PASS page top editable title & filename synchronization');

      // Opt-in tree update watch & hierarchical A->B->C->D unread dot propagation
      const {
        watchKeyForNode,
        isFileWatched,
        collectUnreadFilePaths,
        computeUnreadBadgeIds,
        pruneDeletedPath,
        migrateRenamedPath,
      } = require(path.join(rootDir, 'src/tree/watch.js'));
      const nodeD = { id: 'A/B/C/D.md', file: { path: 'A/B/C/D.md', stat: { mtime: 200 } }, folder: null, children: [] };
      const nodeC = { id: 'A/B/C', file: { path: 'A/B/C.md', stat: { mtime: 100 } }, folder: { path: 'A/B/C' }, children: [nodeD] };
      const nodeB = { id: 'A/B', file: null, folder: { path: 'A/B' }, children: [nodeC] };
      const nodeA = { id: 'A', file: null, folder: { path: 'A' }, children: [nodeB] };
      assert.strictEqual(watchKeyForNode(nodeC), 'A/B/C');
      const watchedSet = new Set(['A/B']);
      assert.strictEqual(isFileWatched('A/B/C/D.md', watchedSet), true);
      assert.strictEqual(isFileWatched('A/B/C.md', watchedSet), true);
      assert.strictEqual(isFileWatched('Other/Note.md', watchedSet), false);
      const seenMap = { 'A/B/C.md': 100, 'A/B/C/D.md': 150 };
      const unread = collectUnreadFilePaths([nodeA], watchedSet, seenMap);
      assert.deepStrictEqual([...unread], ['A/B/C/D.md']);
      const expanded = new Set();
      assert.deepStrictEqual([...computeUnreadBadgeIds([nodeA], expanded, unread)], ['A']);
      expanded.add('A');
      assert.deepStrictEqual([...computeUnreadBadgeIds([nodeA], expanded, unread)], ['A/B']);
      expanded.add('A/B');
      assert.deepStrictEqual([...computeUnreadBadgeIds([nodeA], expanded, unread)], ['A/B/C']);
      expanded.add('A/B/C');
      assert.deepStrictEqual([...computeUnreadBadgeIds([nodeA], expanded, unread)], ['A/B/C/D.md']);
      seenMap['A/B/C/D.md'] = 200;
      const clearedUnread = collectUnreadFilePaths([nodeA], watchedSet, seenMap);
      assert.strictEqual(clearedUnread.size, 0);
      assert.strictEqual(computeUnreadBadgeIds([nodeA], new Set(), clearedUnread).size, 0);
      assert.strictEqual(migrateRenamedPath(watchedSet, seenMap, 'A/B', 'A/B2'), true);
      assert.strictEqual(watchedSet.has('A/B2'), true);
      assert.strictEqual(seenMap['A/B2/C/D.md'], 200);
      assert.strictEqual(pruneDeletedPath(watchedSet, seenMap, 'A/B2'), true);
      assert.strictEqual(watchedSet.size, 0);
      assert.strictEqual(Object.keys(seenMap).length, 0);
      const treeCss = fs.readFileSync(path.join(rootDir, 'src/tree/styles.css'), 'utf8');
      assert.ok(treeCss.includes('.fe-tree-watch-badge'));
      assert.ok(/\.fe-tree-row\s*\{[^}]*cursor:\s*var\(--cursor,\s*default\)/.test(treeCss));
      assert.ok(/\.fe-tree-icon\s*\{[^}]*pointer-events:\s*none/.test(treeCss));
      console.log('PASS tree watch unread bubbling, folder-note matching, rename/delete migration');

      // Prevent duplicate JDoc tree leaves across reload, deferred view, placeholder, and concurrent activation
      const { TREE_VIEW_TYPE, findTreeLeaves, registerJDocTree } = require(path.join(rootDir, 'src/tree/view.js'));
      const runTreeHarness = ({ leaves = [], autoOpenTree = true, slowSetViewState = false } = {}) => {
        let getLeftLeafCalls = 0;
        let revealCalls = [];
        let layoutReadyCb = null;
        const allLeaves = leaves.slice();
        const makeLeaf = (initial = {}) => {
          let stateType = initial.stateType ?? 'empty';
          let viewType = initial.viewType ?? 'empty';
          const leaf = {
            isDeferred: Boolean(initial.isDeferred),
            view: {
              getViewType: () => viewType,
              emptyState: initial.emptyState || null,
            },
            getViewState: () => ({ type: stateType }),
            setViewState: async next => {
              if (slowSetViewState) await new Promise(r => setTimeout(r, 10));
              stateType = next.type;
              viewType = next.type;
              leaf.isDeferred = false;
              if (leaf.view) leaf.view.emptyState = null;
            },
          };
          return leaf;
        };
        const hydratedLeaves = allLeaves.map(l => makeLeaf(l));
        const workspace = {
          getLeavesOfType: type => hydratedLeaves.filter(l => l.view?.getViewType?.() === type),
          iterateAllLeaves: cb => hydratedLeaves.forEach(cb),
          getLeftLeaf: () => {
            getLeftLeafCalls += 1;
            const created = makeLeaf();
            hydratedLeaves.push(created);
            return created;
          },
          revealLeaf: leaf => { revealCalls.push(leaf); },
          onLayoutReady: cb => { layoutReadyCb = cb; },
        };
        const cleanups = [];
        const mockTreePlugin = {
          app: { workspace },
          data: { autoOpenTree },
          unloading: false,
          registerView() {},
          addCommand() {},
          register(fn) { cleanups.push(fn); },
        };
        registerJDocTree(mockTreePlugin);
        return {
          plugin: mockTreePlugin,
          hydratedLeaves,
          triggerLayoutReady: async () => {
            layoutReadyCb?.();
            await new Promise(r => setTimeout(r, 20));
          },
          getStats: () => ({ getLeftLeafCalls, revealCalls, leafCount: hydratedLeaves.length }),
        };
      };

      // 1. Existing hydrated jdoc-tree leaf
      {
        const h = runTreeHarness({ leaves: [{ viewType: TREE_VIEW_TYPE, stateType: TREE_VIEW_TYPE }] });
        assert.strictEqual(findTreeLeaves(h.plugin.app.workspace).length, 1);
        await h.triggerLayoutReady();
        assert.strictEqual(h.getStats().getLeftLeafCalls, 0);
        const reused = await h.plugin.activateTreeView();
        assert.strictEqual(reused, h.hydratedLeaves[0]);
        assert.strictEqual(h.getStats().getLeftLeafCalls, 0);
      }

      // 2. Existing deferred jdoc-tree leaf
      {
        const h = runTreeHarness({ leaves: [{ isDeferred: true, viewType: 'empty', stateType: TREE_VIEW_TYPE }] });
        assert.strictEqual(findTreeLeaves(h.plugin.app.workspace).length, 1);
        await h.triggerLayoutReady();
        assert.strictEqual(h.getStats().getLeftLeafCalls, 0);
        const reused = await h.plugin.activateTreeView();
        assert.strictEqual(reused, h.hydratedLeaves[0]);
        assert.strictEqual(h.getStats().getLeftLeafCalls, 0);
        assert.strictEqual(h.hydratedLeaves[0].isDeferred, true);
      }

      // 3. Existing unloaded placeholder leaf with emptyState.type === 'jdoc-tree'
      {
        const h = runTreeHarness({
          leaves: [{ isDeferred: false, viewType: 'empty', stateType: 'empty', emptyState: { type: TREE_VIEW_TYPE } }],
        });
        assert.strictEqual(findTreeLeaves(h.plugin.app.workspace).length, 1);
        await h.triggerLayoutReady();
        assert.strictEqual(h.getStats().getLeftLeafCalls, 0);
        const restored = await h.plugin.activateTreeView();
        assert.strictEqual(restored, h.hydratedLeaves[0]);
        assert.strictEqual(h.getStats().getLeftLeafCalls, 0);
        assert.strictEqual(h.hydratedLeaves[0].view.getViewType(), TREE_VIEW_TYPE);
      }

      // 4. Concurrent activateTreeView calls only allocate one left leaf
      {
        const h = runTreeHarness({ leaves: [], slowSetViewState: true });
        const [a, b] = await Promise.all([h.plugin.activateTreeView(), h.plugin.activateTreeView()]);
        assert.strictEqual(a, b);
        assert.strictEqual(h.getStats().getLeftLeafCalls, 1);
        assert.strictEqual(h.getStats().leafCount, 1);
      }

      // 5. No existing leaf and autoOpenTree !== false opens exactly one leaf on layout ready
      {
        const h = runTreeHarness({ leaves: [], autoOpenTree: true });
        await h.triggerLayoutReady();
        assert.strictEqual(h.getStats().getLeftLeafCalls, 1);
        assert.strictEqual(h.getStats().leafCount, 1);
      }
      console.log('PASS prevent duplicate jdoc-tree leaves across reload, deferred, placeholder, and concurrency');
    } finally {
      for (const [k, d] of Object.entries(prevGlobals)) {
        if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
      }
    }

    perfDom.window.close();
    console.log("PASS jdoc performance optimizations");

    // Document search & cross-platform shortcut tests
    {
      const { Editor } = require("@tiptap/core");
      const {
        SEARCH_KEY,
        DocumentSearch,
        findDocumentMatches,
        highlightMathTokensInElement,
        isWindowsOrLinux,
        isFindShortcut,
        isFindNextShortcut,
      } = require(path.join(rootDir, "src/visual-editor/search.js"));
      const { editorExtensions } = require(path.join(rootDir, "src/visual-editor/schema.js"));

      assert.strictEqual(isWindowsOrLinux({ platform: "MacIntel" }), false);
      assert.strictEqual(isWindowsOrLinux({ platform: "Win32" }), true);
      assert.strictEqual(isWindowsOrLinux({ platform: "Linux x86_64" }), true);
      assert.strictEqual(isWindowsOrLinux({ userAgentData: { platform: "Windows" } }), true);

      assert.strictEqual(isFindShortcut({ code: "KeyF", metaKey: true, ctrlKey: false }, { platform: "MacIntel" }), true);
      assert.strictEqual(isFindShortcut({ code: "KeyF", metaKey: false, ctrlKey: true }, { platform: "MacIntel" }), false);
      assert.strictEqual(isFindShortcut({ code: "KeyF", metaKey: false, ctrlKey: true }, { platform: "Win32" }), true);
      assert.strictEqual(isFindShortcut({ code: "KeyF", metaKey: true, ctrlKey: false }, { platform: "Win32" }), false);
      assert.strictEqual(isFindShortcut({ code: "KeyF", metaKey: false, ctrlKey: true, shiftKey: true }, { platform: "Win32" }), false);
      assert.strictEqual(isFindShortcut({ code: "KeyF", metaKey: false, ctrlKey: true, isComposing: true }, { platform: "Win32" }), false);
      assert.deepStrictEqual(isFindNextShortcut({ key: "F3", shiftKey: false }), { direction: 1 });
      assert.deepStrictEqual(isFindNextShortcut({ key: "F3", shiftKey: true }), { direction: -1 });
      assert.strictEqual(isFindNextShortcut({ key: "F3", ctrlKey: true }), null);

      const searchDom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>");
      const sPrevGlobals = {};
      for (const k of ["window", "document", "HTMLElement", "Node", "navigator", "getComputedStyle"]) {
        sPrevGlobals[k] = Object.getOwnPropertyDescriptor(globalThis, k);
        Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: searchDom.window[k] });
      }
      try {
        const root = searchDom.window.document.getElementById("root");
        const mount = searchDom.window.document.createElement("div");
        root.appendChild(mount);
        const ed = new Editor({
          element: mount,
          extensions: editorExtensions(null, "test-search.md"),
          content: "<p><strong>相</strong>似三角形与相似比</p><p>Code <code>ABC</code> and abc</p>",
        });
        const hits = findDocumentMatches(ed.state.doc, "相似");
        assert.strictEqual(hits.length, 2);
        assert.strictEqual(ed.state.doc.textBetween(hits[0].from, hits[0].to), "相似");
        assert.strictEqual(ed.state.doc.textBetween(hits[1].from, hits[1].to), "相似");
        assert.strictEqual(findDocumentMatches(ed.state.doc, "abc", { caseSensitive: false }).length, 2);
        assert.strictEqual(findDocumentMatches(ed.state.doc, "abc", { caseSensitive: true }).length, 1);

        const searchCtrl = new DocumentSearch({ root, editor: ed, toolbar: { hidden: true } });
        searchCtrl.open();
        assert.strictEqual(searchCtrl.isOpen(), true);
        searchCtrl.applyQuery("相似", { scroll: false });
        assert.strictEqual(searchCtrl.countEl.textContent, "1 / 2");
        searchCtrl.step(1);
        assert.strictEqual(searchCtrl.countEl.textContent, "2 / 2");
        searchCtrl.step(1);
        assert.strictEqual(searchCtrl.countEl.textContent, "1 / 2");
        assert.strictEqual(SEARCH_KEY.getState(ed.state).matches.length, 2);
        searchCtrl.close({ focusEditor: false });
        assert.strictEqual(searchCtrl.isOpen(), false);
        assert.strictEqual(SEARCH_KEY.getState(ed.state).matches.length, 0);

        // Math search: text + inline math + block math in document order with Decoration.node
        const mathEd = new Editor({
          element: mount,
          extensions: editorExtensions(null, "test-search-math.md"),
          content: '<p>前置 2a 文本 <span data-fe-math-inline="true" data-latex="x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}"></span></p><div data-fe-math-block="true" data-latex="x_1 + x_2 = -\\frac{b}{2a}"></div>',
        });
        const mathHits = findDocumentMatches(mathEd.state.doc, "2a");
        assert.strictEqual(mathHits.length, 3);
        assert.strictEqual(!!mathHits[0].isNode, false);
        assert.strictEqual(mathHits[1].isNode, true);
        assert.strictEqual(mathHits[2].isNode, true);
        assert.ok(mathHits[0].from < mathHits[1].from && mathHits[1].from < mathHits[2].from);

        // Token-level MathJax CHTML highlighting & fallback for structural commands
        const tokenWrap = searchDom.window.document.createElement("span");
        tokenWrap.className = "fe-rich-math-inline fe-rich-search-match is-active";
        tokenWrap.innerHTML = '<mjx-container jax="CHTML"><mjx-mn data-latex="2">2</mjx-mn><mjx-mi data-latex="a">a</mjx-mi><mjx-mi data-latex="b">b</mjx-mi></mjx-container>';
        const scopedOk = highlightMathTokensInElement(tokenWrap, "2a", { caseSensitive: false, isActive: true });
        assert.strictEqual(scopedOk, true);
        assert.strictEqual(tokenWrap.classList.contains("fe-rich-search-math-scoped"), true);
        const leaves = tokenWrap.querySelectorAll("mjx-mn, mjx-mi");
        assert.strictEqual(leaves[0].classList.contains("fe-rich-search-math-token"), true);
        assert.strictEqual(leaves[0].classList.contains("is-active"), true);
        assert.strictEqual(leaves[1].classList.contains("fe-rich-search-math-token"), true);
        assert.strictEqual(leaves[1].classList.contains("is-active"), true);
        assert.strictEqual(leaves[2].classList.contains("fe-rich-search-math-token"), false);

        const fracWrap = searchDom.window.document.createElement("span");
        fracWrap.className = "fe-rich-math-inline fe-rich-search-match";
        fracWrap.innerHTML = '<mjx-container jax="CHTML"><mjx-mn data-latex="2">2</mjx-mn><mjx-mi data-latex="a">a</mjx-mi></mjx-container>';
        const fracOk = highlightMathTokensInElement(fracWrap, "\\frac", { caseSensitive: false, isActive: false });
        assert.strictEqual(fracOk, false);
        assert.strictEqual(fracWrap.classList.contains("fe-rich-search-math-scoped"), false);
        assert.strictEqual(fracWrap.querySelectorAll(".fe-rich-search-math-token").length, 0);
        assert.strictEqual(fracWrap.querySelectorAll(".fe-rich-search-math-box").length, 0);

        // Unified per-hit bounding-box union overlay
        const boxWrap = searchDom.window.document.createElement("span");
        boxWrap.className = "fe-rich-math-inline fe-rich-search-match is-active";
        boxWrap.innerHTML = '<span class="fe-rich-math-render"><mjx-container jax="CHTML"><mjx-mn data-latex="2">2</mjx-mn><mjx-mi data-latex="a">a</mjx-mi><mjx-mi data-latex="b">b</mjx-mi></mjx-container></span>';
        const boxHost = boxWrap.querySelector(".fe-rich-math-render");
        boxHost.getBoundingClientRect = () => ({ left: 100, top: 20, right: 140, bottom: 40, width: 40, height: 20 });
        const boxLeaves = boxWrap.querySelectorAll("mjx-mn, mjx-mi");
        boxLeaves[0].getBoundingClientRect = () => ({ left: 110, top: 26, right: 118, bottom: 37, width: 8, height: 11 });
        boxLeaves[1].getBoundingClientRect = () => ({ left: 118, top: 30, right: 126, bottom: 37, width: 8, height: 7 });
        boxLeaves[2].getBoundingClientRect = () => ({ left: 126, top: 25, right: 133, bottom: 37, width: 7, height: 12 });
        const boxOk = highlightMathTokensInElement(boxWrap, "2a", { caseSensitive: false, isActive: true });
        assert.strictEqual(boxOk, true);
        assert.strictEqual(boxWrap.classList.contains("fe-rich-search-math-scoped"), true);
        const boxes = boxWrap.querySelectorAll(".fe-rich-search-math-box");
        assert.strictEqual(boxes.length, 1);
        assert.strictEqual(boxes[0].classList.contains("is-active"), true);
        assert.strictEqual(boxes[0].style.left, "8.5px");
        assert.strictEqual(boxes[0].style.top, "4px");
        assert.strictEqual(boxes[0].style.width, "19px");
        assert.strictEqual(boxes[0].style.height, "15px");
        assert.strictEqual(boxWrap.querySelectorAll(".fe-rich-search-math-token").length, 0);

        const mathSearchCtrl = new DocumentSearch({ root, editor: mathEd, toolbar: { hidden: true } });
        mathSearchCtrl.open();
        mathSearchCtrl.applyQuery("2a", { scroll: false });
        assert.strictEqual(mathSearchCtrl.countEl.textContent, "1 / 3");
        mathSearchCtrl.step(1);
        assert.strictEqual(mathSearchCtrl.countEl.textContent, "2 / 3");
        mathSearchCtrl.step(1);
        assert.strictEqual(mathSearchCtrl.countEl.textContent, "3 / 3");
        const prevRaf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 0;
        try {
          mathSearchCtrl.close({ focusEditor: true });
        } finally {
          if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
          else globalThis.requestAnimationFrame = prevRaf;
        }
        mathSearchCtrl.destroy();
        mathEd.destroy();

        searchCtrl.destroy();
        ed.destroy();
      } finally {
        for (const [k, d] of Object.entries(sPrevGlobals)) {
          if (d) Object.defineProperty(globalThis, k, d);
          else delete globalThis[k];
        }
        searchDom.window.close();
      }
      console.log("PASS document search (Cmd+F / Ctrl+F / F3 / cross-format match / case sensitivity)");
    }

    // LaTeX math parsing, round-trip & non-math isolation tests
    {
      const { Editor } = require("@tiptap/core");
      const { editorExtensions } = require(path.join(rootDir, "src/visual-editor/schema.js"));
      const mathDom = new JSDOM("<!doctype html><html><body><div id='mroot'></div></body></html>");
      const mPrevGlobals = {};
      for (const k of ["window", "document", "HTMLElement", "Node", "navigator", "getComputedStyle"]) {
        mPrevGlobals[k] = Object.getOwnPropertyDescriptor(globalThis, k);
        Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: mathDom.window[k] });
      }
      try {
        const mathSrc = [
          "普通公式 $y=ax^2+bx+c$ 与加粗 **$a\\neq 0$**。",
          "",
          "| 角度 | $\\sin\\alpha$ |",
          "| --- | --- |",
          "| $30^\\circ$ | $\\frac{1}{2}$ |",
          "",
          "$$",
          "x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}",
          "$$",
          "",
          "代码 `$HOME` 与价格 $100 到 $200 不变。",
        ].join("\n");
        const mCodec = new DocumentCodec(mathDom.window.document, { sourcePath: "math.md" });
        const mHtml = mCodec.parse(mathSrc);
        assert.strictEqual(mCodec.unsupported.length, 0);
        assert.ok(mHtml.includes('data-fe-math-inline="true"'));
        assert.ok(mHtml.includes('data-fe-math-block="true"'));
        assert.ok(!mHtml.includes('data-latex="HOME'));
        assert.ok(!mHtml.includes('data-latex="100'));

        const mount = mathDom.window.document.getElementById("mroot");
        const ed = new Editor({
          element: mount,
          extensions: editorExtensions(null, "math.md"),
          content: mHtml,
        });
        const json = ed.getJSON();
        mCodec.bind(json);
        assert.strictEqual(mCodec.serialize(json), mathSrc);

        // Verify edited formula node serializes cleanly without cached raw
        const editedJson = JSON.parse(JSON.stringify(json));
        editedJson.content[0].content[1].attrs.latex = "y=x^2";
        const editedOut = mCodec.serialize(editedJson);
        assert.ok(editedOut.includes("$y=x^2$"));
        ed.destroy();
      } finally {
        for (const [k, d] of Object.entries(mPrevGlobals)) {
          if (d) Object.defineProperty(globalThis, k, d);
          else delete globalThis[k];
        }
        mathDom.window.close();
      }
      console.log("PASS LaTeX math inline/block parsing, table support, price/code isolation & round-trip");
    }

    // Image & table caption round-trip and clear-to-clean tests
    {
      const { Editor } = require("@tiptap/core");
      const { editorExtensions } = require(path.join(rootDir, "src/visual-editor/schema.js"));
      const capDom = new JSDOM("<!doctype html><html><body><div id='croot'></div></body></html>");
      const cPrevGlobals = {};
      for (const k of ["window", "document", "HTMLElement", "Node", "navigator", "getComputedStyle"]) {
        cPrevGlobals[k] = Object.getOwnPropertyDescriptor(globalThis, k);
        Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: capDom.window[k] });
      }
      const prevResizeObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
      const prevRAF = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
      globalThis.ResizeObserver = class { observe() {} disconnect() {} };
      globalThis.requestAnimationFrame = cb => setTimeout(cb, 0);
      try {
        const capSrc = [
          '<figure style="text-align:center"><img src="a.png" alt="示例" width="420"><figcaption>图一说明</figcaption></figure>',
          "",
          '<!-- jdoc:table {"w":[120,180],"cap":"表一说明"} -->',
          "| 列1 | 列2 |",
          "| --- | --- |",
          "| A | B |",
        ].join("\n");
        const cCodec = new DocumentCodec(capDom.window.document, { sourcePath: "cap.md" });
        const cHtml = cCodec.parse(capSrc);
        assert.strictEqual(cCodec.unsupported.length, 0);
        assert.ok(cHtml.includes('data-fe-caption="图一说明"'));
        assert.ok(cHtml.includes('data-fe-image-align="center"'));
        assert.ok(cHtml.includes('data-fe-table-caption="表一说明"'));

        const mount = capDom.window.document.getElementById("croot");
        const capApp = { metadataCache: { getFirstLinkpathDest: () => null }, vault: { getResourcePath: () => "" } };
        const ed = new Editor({
          element: mount,
          extensions: editorExtensions(capApp, "cap.md"),
          content: cHtml,
        });
        const json = ed.getJSON();
        cCodec.bind(json);
        assert.strictEqual(cCodec.serialize(json), capSrc);

        // Editing captions and clearing captions should serialize cleanly
        const edited = JSON.parse(JSON.stringify(json));
        edited.content[0].attrs.caption = "更新图注";
        edited.content[1].attrs.sourceCaption = "更新表注";
        const editedOut = cCodec.serialize(edited);
        assert.ok(editedOut.includes('<figure style="text-align:center"><img src="a.png" alt="示例" width="420"><figcaption>更新图注</figcaption></figure>'));
        assert.ok(editedOut.includes('<!-- jdoc:table {"w":[120,180],"cap":"更新表注"} -->'));

        // Clearing captions reverts image to aligned <img> / markdown and strips cap from table
        const cleared = JSON.parse(JSON.stringify(json));
        cleared.content[0].attrs.caption = "";
        cleared.content[0].attrs.width = null;
        cleared.content[0].attrs.sourceAlign = null;
        cleared.content[1].attrs.sourceCaption = null;
        // Remove column widths from table cells so no metadata remains
        for (const row of cleared.content[1].content) {
          for (const cell of row.content) cell.attrs.colwidth = null;
        }
        const clearedOut = cCodec.serialize(cleared);
        assert.strictEqual(clearedOut, [
          '![示例](a.png)',
          "",
          "| 列1 | 列2 |",
          "| --- | --- |",
          "| A | B |",
        ].join("\n"));
        ed.destroy();
      } finally {
        if (prevResizeObserver) Object.defineProperty(globalThis, "ResizeObserver", prevResizeObserver);
        else delete globalThis.ResizeObserver;
        if (prevRAF) Object.defineProperty(globalThis, "requestAnimationFrame", prevRAF);
        else delete globalThis.requestAnimationFrame;
        for (const [k, d] of Object.entries(cPrevGlobals)) {
          if (d) Object.defineProperty(globalThis, k, d);
          else delete globalThis[k];
        }
        capDom.window.close();
      }
      console.log("PASS image & table caption parsing, editing, clearing & round-trip");
    }

    // Tri-state task checkbox round-trip & click cycle test
    {
      const { Editor } = require("@tiptap/core");
      const { editorExtensions } = require(path.join(rootDir, "src/visual-editor/schema.js"));
      const triDom = new JSDOM("<!doctype html><html><body><div id='troot'></div></body></html>");
      const tPrevGlobals = {};
      for (const k of ["window", "document", "HTMLElement", "Node", "navigator", "getComputedStyle"]) {
        tPrevGlobals[k] = Object.getOwnPropertyDescriptor(globalThis, k);
        Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: triDom.window[k] });
      }
      const prevResizeObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
      const prevRAF = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
      globalThis.ResizeObserver = class { observe() {} disconnect() {} };
      globalThis.requestAnimationFrame = cb => setTimeout(cb, 0);
      try {
        const triSrc = [
          "- [ ] 未勾",
          "- [x] 已勾",
          "- [?] 已知 $BD$ 平分 $\\angle ABC$ **加粗**",
        ].join("\n");
        const tCodec = new DocumentCodec(triDom.window.document, { sourcePath: "tri.md" });
        const tHtml = tCodec.parse(triSrc);
        assert.strictEqual(tCodec.unsupported.length, 0);
        assert.ok(tHtml.includes('data-type="taskList"'));
        assert.ok(tHtml.includes('data-checked="question"'));
        assert.ok(tHtml.includes('data-fe-math-inline="true"'));
        assert.ok(tHtml.includes('data-latex="BD"'));

        const mount = triDom.window.document.getElementById("troot");
        const tApp = { metadataCache: { getFirstLinkpathDest: () => null }, vault: { getResourcePath: () => "" } };
        const ed = new Editor({
          element: mount,
          extensions: editorExtensions(tApp, "tri.md"),
          content: tHtml,
        });
        const initJson = ed.getJSON();
        tCodec.bind(initJson);
        assert.strictEqual(tCodec.serialize(initJson), triSrc);

        const items = mount.querySelectorAll('ul[data-type="taskList"] > li[data-checked]');
        assert.strictEqual(items.length, 3);
        const firstInput = items[0].querySelector('input[type="checkbox"]');
        const thirdInput = items[2].querySelector('input[type="checkbox"]');
        assert.strictEqual(items[0].dataset.checked, "false");
        assert.strictEqual(firstInput.checked, false);
        assert.strictEqual(items[2].dataset.checked, "question");
        assert.strictEqual(thirdInput.checked, false);
        assert.strictEqual(thirdInput.getAttribute("aria-checked"), "mixed");

        // Click 1: false -> true
        firstInput.dispatchEvent(new triDom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
        assert.strictEqual(items[0].dataset.checked, "true");
        assert.strictEqual(firstInput.checked, true);
        assert.strictEqual(firstInput.getAttribute("aria-checked"), "true");
        assert.strictEqual(tCodec.serialize(ed.getJSON()), ["- [x] 未勾", "- [x] 已勾", "- [?] 已知 $BD$ 平分 $\\angle ABC$ **加粗**"].join("\n"));

        // Click 2: true -> question
        firstInput.dispatchEvent(new triDom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
        assert.strictEqual(items[0].dataset.checked, "question");
        assert.strictEqual(firstInput.checked, false);
        assert.strictEqual(firstInput.getAttribute("aria-checked"), "mixed");
        assert.strictEqual(tCodec.serialize(ed.getJSON()), ["- [?] 未勾", "- [x] 已勾", "- [?] 已知 $BD$ 平分 $\\angle ABC$ **加粗**"].join("\n"));

        // Click 3: question -> false
        firstInput.dispatchEvent(new triDom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
        assert.strictEqual(items[0].dataset.checked, "false");
        assert.strictEqual(firstInput.checked, false);
        assert.strictEqual(firstInput.getAttribute("aria-checked"), "false");
        assert.strictEqual(tCodec.serialize(ed.getJSON()), triSrc);

        // Toggle originally-[?] item: question -> false without duplicating "[?] "
        thirdInput.dispatchEvent(new triDom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
        assert.strictEqual(items[2].dataset.checked, "false");
        assert.strictEqual(tCodec.serialize(ed.getJSON()), ["- [ ] 未勾", "- [x] 已勾", "- [ ] 已知 $BD$ 平分 $\\angle ABC$ **加粗**"].join("\n"));

        ed.destroy();
      } finally {
        if (prevResizeObserver) Object.defineProperty(globalThis, "ResizeObserver", prevResizeObserver);
        else delete globalThis.ResizeObserver;
        if (prevRAF) Object.defineProperty(globalThis, "requestAnimationFrame", prevRAF);
        else delete globalThis.requestAnimationFrame;
        for (const [k, d] of Object.entries(tPrevGlobals)) {
          if (d) Object.defineProperty(globalThis, k, d);
          else delete globalThis[k];
        }
        triDom.window.close();
      }
      console.log("PASS tri-state task checkbox round-trip & click cycle");
    }

    // Verify CSS scanner safety and <5MB bundle size for dist/main.js
    const distStyles = fs.readFileSync(path.join(rootDir, "dist/styles.css"), "utf8");
    assert.ok(!/\bscrollbar-(width|color)\b/.test(distStyles), "Expected dist/styles.css not to use scrollbar-width/scrollbar-color");
    const distMainSize = fs.statSync(path.join(rootDir, "dist/main.js")).size;
    assert.ok(distMainSize < 5 * 1024 * 1024, `Expected dist/main.js < 5 MB, got ${distMainSize}`);
    console.log(`PASS dist/styles.css scanner safety & dist/main.js size (${(distMainSize / 1024 / 1024).toFixed(2)} MB < 5 MB)`);

    console.log("JDOC_ALL_TESTS_OK");
  } finally {
    window.clearTimeout(undefined);
    if (prevWindow === undefined) delete global.window;
    else global.window = prevWindow;
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
