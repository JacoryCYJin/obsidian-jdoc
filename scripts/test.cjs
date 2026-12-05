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
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === "obsidian") {
    return {
      getLanguage: () => mockLang,
      Platform: { get isMac() { return mockIsMac; } },
      Notice: class {},
      Modal: class {},
      Setting: class {},
      Menu: class {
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
      },
      setIcon() {},
      TFolder: class {},
      TFile: class {},
      TextFileView: class { constructor(leaf) { this.leaf = leaf; this.contentEl = {}; } },
      ItemView: class { constructor(leaf) { this.leaf = leaf; } },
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
    const headingDomEls = docHeadings.map((_, i) => {
      const el = perfDom.window.document.createElement("h2");
      el.getBoundingClientRect = () => { rectCalls++; return { top: i * 80 - 2000 }; };
      return el;
    });
    const listEl = perfDom.window.document.createElement("div");
    const scrollerEl = perfDom.window.document.createElement("div");
    scrollerEl.scrollTop = 500;
    scrollerEl.getBoundingClientRect = () => ({ top: 0 });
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

      // Binary search active heading check (25 * 80 - 2000 = 0 <= 56, 26 * 80 - 2000 = 80 > 56 => item index 26)
      rectCalls = 0;
      mockOutline.updateActive();
      assert.strictEqual(mockOutline.activeIndex, 26, "Binary search should match heading 25 (item index 26)");
      assert.ok(rectCalls < 12, `Expected O(log N) rect reads on 50 headings, got ${rectCalls}`);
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
    context(rootTree.listEl);
    assert.ok(shownTreeMenu, 'Rerendering rows must retain blank-space context actions');
    for (const cleanup of rootListeners) cleanup();
    context(rootTree.listEl);
    assert.strictEqual(shownTreeMenu, null);
    console.log('PASS tree blank-space root context actions, row isolation and lifecycle');
    perfDom.window.close();
    console.log("PASS jdoc performance optimizations");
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
