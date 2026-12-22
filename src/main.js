const { Plugin, MarkdownRenderChild, MarkdownRenderer, Notice, Setting, normalizePath, getIcon } = require("obsidian");
const { EditorView, ViewPlugin, Decoration } = require("@codemirror/view");
const { StateField } = require("@codemirror/state");
const { editorInfoField, editorLivePreviewField } = require("obsidian");
const { button } = require("./editor/button");
const { tableAt } = require("./tables/model");
const { GridEditor } = require("./tables/grid");
const { findColumns, columnMarkdown, ColumnBlock } = require("./columns/render");
const { installColumnResizers } = require("./columns/resizing");
const { installColumnEditing } = require("./columns/editing");
const resizing = require("./tables/resizing");
const { content } = require("./imports/content");
const { registerTableMenu } = require("./tables/context-menu");
const { moveBlock } = require("./editor/blocks");
const { WebCardModal } = require("./cards/web-card");
const { chooseTemplate } = require("./templates/picker");
const { registerReminders, localDay } = require("./reminders");
const { decorateCallouts } = require("./callouts/icons");
const { registerVisualEditor } = require("./visual-editor");
const { registerJDocTree } = require("./tree/view");
const { t } = require("./i18n");
const { AttachmentRelocator } = require('./attachments/relocation');

const COLORS = {
  "light-gray": "#f2f3f5",
  "light-blue": "#e1eaff",
  "light-yellow": "#fdf6d8",
  "light-orange": "#ffe7d0",
  "light-green": "#d9f5d6",
  "light-red": "#fde2e2",
  "light-purple": "#e6ddff",
  purple: "#e6ddff",
  blue: "#cfe3ff",
  green: "#cdf5c9",
  yellow: "#f9edb8",
};
const ACCENT_OPTIONS = [
  ["obsidian", "跟随 Obsidian", "Follow Obsidian"],
  ["blue", "克莱因蓝", "Klein Blue"],
  ["red", "朱砂红", "Cinnabar Red"],
  ["orange", "落日橙", "Sunset Orange"],
  ["yellow", "赭石黄", "Ochre Yellow"],
  ["green", "松石绿", "Turquoise Green"],
  ["purple", "鸢尾紫", "Iris Purple"],
  ["gray", "石墨灰", "Graphite Gray"],
];
const ACCENT_KEYS = new Set(ACCENT_OPTIONS.slice(1).map(([key]) => key));

/** Apply the configured JDoc accent key to document.body for scoped CSS variables. */
function applyJDocAccent(color) {
  if (typeof document === "undefined" || !document.body) return;
  if (ACCENT_KEYS.has(color)) document.body.dataset.jdocAccent = color;
  else delete document.body.dataset.jdocAccent;
}

/** Apply JDoc image/table caption layout and auto-numbering flags to document.body. */
function applyJDocCaptionPrefs(data) {
  if (typeof document === "undefined" || !document.body) return;
  document.body.dataset.jdocTableCaptionPos = data?.tableCaptionPosition === "bottom" ? "bottom" : "top";
  document.body.dataset.jdocCaptionNumbering = data?.captionNumbering ? "true" : "false";
}

class JDoc extends Plugin {
  async onload() {
    const stored = (await this.loadData()) || {};
    this.data = {
      widths: {},
      docIcon: "file-text",
      autoOpenTree: true,
      defaultOutlinePinned: true,
      treeHidden: ["assets"],
      treeWatchEnabled: false,
      treeWatches: [],
      treeWatchSeen: {},
      accentColor: "obsidian",
      tableCaptionPosition: "top",
      captionNumbering: false,
      ...stored,
    };
    applyJDocAccent(this.data.accentColor);
    applyJDocCaptionPrefs(this.data);
    this.tableRecords = new Map();
    this.tableResizeObserver = new ResizeObserver(() => this.queuePosition());
    this.windows = new Map();
    this.editorUpdates = new WeakMap();
    this.positionFrame = 0;
    this.commands = this.buildCommands();
    this.renderers = new Map();

    this.addCommand({ id: "insert", name: t("插入内容", "Insert block"), editorCallback: editor => this.showMenu(editor) });
    this.addCommand({ id: "table-grid", name: t("编辑表格网格", "Edit table grid"), editorCallback: editor => new GridEditor(this.app, editor, tableAt(editor)).open() });
    this.addCommand({ id: "import", name: t("导入飞书 Markdown", "Import Feishu Markdown"), editorCallback: (editor, view) => this.openImport(editor, view.file) });
    this.addSettingTab(new JDocSettings(this.app, this));

    registerTableMenu(this);
    registerReminders(this);
    registerVisualEditor(this);
    registerJDocTree(this);
    this.attachmentRelocator = new AttachmentRelocator(this);
    this.attachmentRelocator.register();
    this.registerEditorExtension(this.editorExtension());
    this.registerMarkdownPostProcessor((element, context) => {
      this.readingColumns(element, context);
      decorateCallouts(element);
    });
    this.registerEvent(this.app.workspace.on("editor-paste", (event, editor, view) => this.onPaste(event, editor, view)));
    this.registerEvent(this.app.workspace.on("editor-drop", (event, editor, view) => this.onDrop(event, editor, view)));
    for (const name of ["active-leaf-change", "layout-change", "file-open"]) {
      this.registerEvent(this.app.workspace.on(name, () => this.queueScan()));
    }
    this.registerDomEvent(document, "keydown", event => {
      if (this.menu?.cm?.dom.contains(event.target) && this.onMenuKey(event)) event.stopImmediatePropagation();
    }, true);
    this.registerDomEvent(document, "pointermove", event => this.moveDrag(event));
    this.registerDomEvent(document, "pointerup", event => this.finishDrag(event));
    this.registerDomEvent(document, "pointercancel", event => this.finishDrag(event, true));
    this.registerDomEvent(document, "scroll", () => this.queuePosition(), true);
    this.registerDomEvent(window, "resize", () => this.queuePosition());
    this.app.workspace.onLayoutReady(() => this.queueScan());
  }

  onunload() {
    this.unloading = true;
    if (typeof document !== "undefined" && document.body) {
      delete document.body.dataset.jdocAccent;
      delete document.body.dataset.jdocTableCaptionPos;
      delete document.body.dataset.jdocCaptionNumbering;
    }
    window.clearTimeout(this.scanTimer);
    if (this.positionFrame) window.cancelAnimationFrame(this.positionFrame);
    this.closeMenu();
    this.finishDrag(null, true);
    this.tableResizeObserver.disconnect();
    for (const state of this.windows.values()) this.detachView(state);
    for (const record of this.tableRecords.values()) this.detachTable(record);
    for (const groups of this.renderers.values()) {
      for (const group of groups.values()) this.disposeReadingGroup(group);
    }
  }

  editorExtension() {
    const plugin = this;
    const compute = state => {
      if (!state.field(editorLivePreviewField, false)) return Decoration.none;
      if (!state.doc.toString().includes("col-start")) return Decoration.none;
      const path = state.field(editorInfoField, false)?.file?.path || "";
      const ranges = findColumns(state.doc.toString()).filter(block =>
        !state.selection.ranges.some(range => range.from < block.to && range.to > block.from));
      return Decoration.set(ranges.map(block => Decoration.replace({
        block: true, widget: new ColumnBlock(plugin, block, path),
      }).range(block.from, block.to)));
    };
    const columns = StateField.define({
      create: compute,
      update(value, transaction) {
        if (transaction.docChanged || transaction.selection ||
            transaction.startState.field(editorLivePreviewField, false) !== transaction.state.field(editorLivePreviewField, false)) {
          return compute(transaction.state);
        }
        return value;
      },
      provide: field => EditorView.decorations.from(field),
    });
    const interfaceView = ViewPlugin.define(() => ({
      update(update) {
        if (update.docChanged || update.selectionSet || update.focusChanged) {
          plugin.queueEditorUpdate(update.view, update.docChanged);
        }
        if (update.docChanged || update.viewportChanged) plugin.queueScan();
        if (update.geometryChanged || update.selectionSet) plugin.queuePosition();
      },
    }));
    return [columns, interfaceView];
  }

  async renderColumns(host, block, path, component) {
    host.classList.add("fe-columns-host");
    const layout = host.createDiv({ cls: "fe-columns markdown-rendered" });
    layout.style.gridTemplateColumns = block.columns.map(column => `minmax(0, ${column.width}fr)`).join(" ");
    for (const column of block.columns) {
      const target = layout.createDiv({ cls: "fe-column" });
      try {
        await MarkdownRenderer.render(this.app, column.lines.join("\n").trim(), target, path, component);
        installColumnEditing(this, target, column, path, component);
      } catch (error) {
        console.error("JDoc Editor: render column", error);
        target.setText(column.lines.join("\n").trim());
      }
    }
    installColumnResizers(this, layout, block, path, component);
    this.queueScan();
  }

  readingColumns(element, context) {
    if (element.closest(".fe-columns-host,.markdown-source-view")) return;
    const section = context.getSectionInfo(element);
    const container = element.closest(".markdown-preview-view");
    if (!section || !container || !section.text.includes("col-start")) return;
    const block = findColumns(section.text).find(item =>
      section.lineStart >= item.start && section.lineEnd <= item.end);
    if (block) this.mountReadingSection(container, element, block, context.sourcePath);
  }

  scanReadingColumns(view, container) {
    // A mode switch can reuse cached reading sections without running the postprocessor again.
    const renderer = view.previewMode?.renderer;
    if (!renderer?.text?.includes("col-start") || !Array.isArray(renderer.sections)) return;
    const blocks = findColumns(renderer.text);
    let start = 0;
    for (const { el, lines } of renderer.sections) {
      if (!Number.isInteger(lines) || lines <= 0) continue;
      const end = start + lines - 1;
      const block = blocks.find(item => start >= item.start && end <= item.end + 1);
      if (block && el?.isConnected && container.contains(el)) {
        this.mountReadingSection(container, el, block, view.file.path);
      }
      start += lines;
    }
  }

  disposeReadingGroup(group) {
    group.component.unload();
    group.host.remove();
    for (const element of group.hidden) element.classList.remove("fe-reading-hidden");
  }

  mountReadingSection(container, element, block, path) {
    const key = `${path}:${block.start}`;
    const signature = JSON.stringify(block.columns);
    let groups = this.renderers.get(container);
    if (!groups) {
      groups = new Map();
      this.renderers.set(container, groups);
    }
    let group = groups.get(key);
    if (!group || !group.host.isConnected || group.signature !== signature) {
      if (group) this.disposeReadingGroup(group);
      const host = element.createDiv();
      const component = new MarkdownRenderChild(host);
      component.load();
      group = { host, component, signature, hidden: new Set() };
      groups.set(key, group);
      for (const child of Array.from(element.children)) {
        if (child === host) continue;
        child.classList.add("fe-reading-hidden");
        group.hidden.add(child);
      }
      void this.renderColumns(host, block, path, component);
    } else if (!element.contains(group.host)) {
      element.classList.add("fe-reading-hidden");
      group.hidden.add(element);
    }
  }

  activeViewFor(editor) {
    return this.app.workspace.getLeavesOfType("markdown").find(leaf => leaf.view.editor === editor)?.view;
  }

  queueEditorUpdate(cm, docChanged) {
    const pending = this.editorUpdates.get(cm);
    if (pending) {
      pending.docChanged ||= docChanged;
      return;
    }
    const next = { docChanged };
    this.editorUpdates.set(cm, next);
    queueMicrotask(() => {
      this.editorUpdates.delete(cm);
      if (!this.unloading && !cm.destroyed) this.editorChanged(cm, next.docChanged);
    });
  }

  editorChanged(cm, docChanged) {
    const { state } = cm;
    const info = state.field(editorInfoField, false);
    const editor = info?.editor;
    if (!editor || !cm.hasFocus) {
      if (this.menu?.cm === cm) this.closeMenu();
      return;
    }
    const cursor = state.selection.main;
    const line = state.doc.lineAt(cursor.head);
    const before = line.text.slice(0, cursor.head - line.from);
    const match = cursor.empty && before.match(/(?:^|\s)\/([^/\s]{0,34})$/);
    if (match && (docChanged || this.menu?.cm === cm)) {
      const from = cursor.head - match[1].length - 1;
      this.showMenu(editor, { cm, from, to: cursor.head, query: match[1] });
    } else if (this.menu?.cm === cm) {
      this.closeMenu();
    }

    const windowState = this.windows.get(info.view || this.activeViewFor(editor));
    if (!windowState) return;
    windowState.selection.hidden = cursor.empty || !!this.menu;
    windowState.tableBar.hidden = !tableAt(editor);
    this.queuePosition();
  }

  buildCommands() {
    const type = (name, icon, format) => ({ name, icon, run: editor => this.wrap(editor, ...format) });
    const insert = (name, icon, value, aliases = "") => ({
      name, icon, aliases, run: editor => editor.replaceSelection(value),
    });
    return [
      ...[1, 2, 3, 4, 5, 6].map(level => ({
        name: `标题 ${level}`, icon: `heading-${level}`, aliases: `h${level} bt`,
        run: editor => this.prefix(editor, `${"#".repeat(level)} `, /^#{1,6}\s+/),
      })),
      type("加粗", "bold", ["**", "**"]),
      type("斜体", "italic", ["*", "*"]),
      type("删除线", "strikethrough", ["~~", "~~"]),
      type("下划线", "underline", ["<u>", "</u>"]),
      type("行内代码", "code-xml", ["`", "`"]),
      type("文字高亮", "highlighter", ["==", "=="]),
      ...[["红色文字", "color", "#d83931"], ["灰色文字", "color", "#8f959e"], ["绿色底色", "background-color", "#d9f5d6"], ["黄色底色", "background-color", "#fdf6d8"]]
        .map(([name, style, color]) => type(name, "palette", [`<span style="${style}:${color}">`, "</span>"])),
      { name: "无序列表", icon: "list", aliases: "list wxlb", run: e => this.prefix(e, "- ") },
      { name: "有序列表", icon: "list-ordered", aliases: "numbered yxlb", run: e => this.prefix(e, "1. ") },
      { name: "任务清单", icon: "list-checks", aliases: "todo rw", run: e => this.prefix(e, "- [ ] ") },
      { name: "引用", icon: "quote", aliases: "quote yy", run: e => this.prefix(e, "> ") },
      insert("分隔线", "minus", "\n---\n", "divider fgx"),
      { name: "链接", icon: "link", aliases: "link lj", run: e => this.wrap(e, "[", "](https://)") },
      { name: "插入图片或附件", icon: "paperclip", aliases: "image file tp video", run: e => this.pickAttachments(e) },
      { consumeSlash: true, name: "表格", icon: "table", aliases: "table bg", run: e => new GridEditor(this.app, e, tableAt(e)).open() },
      { name: "两栏", icon: "columns-2", aliases: "column fl", run: e => this.insertColumns(e, 2) },
      { name: "三栏", icon: "columns-3", aliases: "column fl", run: e => this.insertColumns(e, 3) },
      ...Object.keys(COLORS).filter(c => c.startsWith("light-")).map(color => ({
        name: `${({ gray: "灰", blue: "蓝", yellow: "黄", orange: "橙", green: "绿", red: "红", purple: "紫" })[color.slice(6)]}色提示块`,
        icon: "message-square", aliases: "callout glk 高亮块",
        run: editor => {
          const text = this.slashSelection ? "" : editor.getSelection();
          editor.replaceSelection(`\n> [!jdoc-${color}]\n>\n${text.split("\n").map(line => `> ${line}`).join("\n")}\n`);
        },
      })),
      insert("代码块", "file-code", "\n```\n\n```\n", "code dmk"),
      { name: "正文", icon: "text", run: editor => this.prefix(editor, "", /^\s*(?:#{1,6}|[-*]|\d+\.|>)\s+/) },
      { consumeSlash: true, name: "块上移", icon: "arrow-up", run: editor => moveBlock(editor, -1) },
      { consumeSlash: true, name: "块下移", icon: "arrow-down", run: editor => moveBlock(editor, 1) },
      { name: "插入网页卡片", icon: "panel-top", aliases: "card url", run: editor => new WebCardModal(this.app, editor).open() },
      { name: "插入模板", icon: "files", aliases: "template mb", run: editor => chooseTemplate(this, editor) },
      { name: "日期提醒", icon: "calendar-clock", aliases: "date reminder", run: editor => editor.replaceSelection("- [ ] 事项 @" + localDay()) },
      { name: "导入飞书 Markdown", icon: "file-down", aliases: "import jdoc", run: e => this.openImport(e, this.activeViewFor(e)?.file) },
    ];
  }

  wrap(editor, left, right) {
    const selection = this.slashSelection ? "" : editor.getSelection();
    editor.replaceSelection(left + selection + right);
    if (!selection) {
      const offset = editor.posToOffset(editor.getCursor());
      editor.setCursor(editor.offsetToPos(offset - right.length));
    }
  }

  prefix(editor, prefix, strip = /^\s*(?:[-*]|\d+\.|>)\s+/) {
    const start = editor.getCursor("from");
    const end = editor.getCursor("to");
    const first = { line: start.line, ch: 0 };
    const lastLine = end.line > start.line && end.ch === 0 ? end.line - 1 : end.line;
    const last = { line: lastLine, ch: editor.getLine(lastLine).length };
    let source = editor.getRange(first, last);
    if (this.slashSelection && start.line === end.line) {
      source = source.slice(0, start.ch) + source.slice(end.ch);
    }
    const lines = source.split("\n");
    editor.replaceRange(lines.map(line => prefix + line.replace(strip, "")).join("\n"), first, last);
  }

  insertColumns(editor, count) {
    const columns = Array.from({ length: count }, (_, index) => ({
      width: Math.round(100 / count), content: index === 0 && !this.slashSelection ? editor.getSelection() : "",
    }));
    editor.replaceSelection(`\n${columnMarkdown(columns)}\n`);
  }

  showMenu(editor, slash = null) {
    const cm = slash?.cm;
    if (this.menu?.editor !== editor || this.menu?.cm !== cm) {
      this.closeMenu();
      const element = document.body.createDiv({ cls: "fe-menu" });
      element.setAttribute("role", "listbox");
      element.setAttribute("aria-label", "插入和格式化");
      const input = !cm ? element.createEl("input", { attr: { placeholder: "搜索工具", "aria-label": "搜索工具" } }) : null;
      const list = element.createDiv({ cls: "fe-menu-options" });
      this.menu = { element, editor, cm, input, list, index: 0, query: "" };
      if (input) {
        input.addEventListener("input", () => this.updateMenu(input.value));
        input.addEventListener("keydown", event => this.onMenuKey(event));
      }
      const dismiss = event => {
        if (!element.contains(event.target)) this.closeMenu();
      };
      document.addEventListener("pointerdown", dismiss, true);
      this.menu.removeListener = () => document.removeEventListener("pointerdown", dismiss, true);
      input?.focus();
    }
    if (slash) Object.assign(this.menu, { from: slash.from, to: slash.to });
    this.updateMenu(slash?.query || this.menu.input?.value || "");
    this.placeMenu();
  }

  updateMenu(query) {
    const menu = this.menu;
    if (!menu) return;
    const normalized = query.toLowerCase().trim();
    const matches = this.commands.filter(command => `${command.name} ${command.aliases || ""}`.toLowerCase().includes(normalized));
    if (menu.query !== normalized) menu.index = 0;
    menu.query = normalized;
    menu.matches = matches;
    menu.list.empty();
    if (!matches.length) {
      menu.list.createDiv({ cls: "fe-menu-empty", text: "没有匹配的工具" });
      return;
    }
    matches.forEach((command, index) => {
      const row = button(menu.list, command.name, command.icon, () => this.chooseCommand(index), !!menu.cm);
      row.createSpan({ text: command.name });
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === menu.index));
    });
  }

  placeMenu() {
    const menu = this.menu;
    if (!menu) return;
    const coords = menu.cm?.coordsAtPos(menu.to) ||
      this.activeViewFor(menu.editor)?.containerEl.querySelector(".fe-toolbar")?.getBoundingClientRect();
    if (!coords) return;
    this.placeFloating(menu.element, coords.left, coords.bottom + 6, coords.top);
  }

  placeFloating(element, left, top, above) {
    const rect = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(left, window.innerWidth - rect.width - 8))}px`;
    element.style.top = `${Math.max(8, top + rect.height <= window.innerHeight - 8 ? top : above - rect.height - 6)}px`;
  }

  onMenuKey(event) {
    const menu = this.menu;
    if (!menu || !["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key)) return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      this.closeMenu();
      menu.editor.focus();
    } else if (event.key === "Enter") this.chooseCommand(menu.index);
    else if (menu.matches.length) {
      const count = menu.matches.length;
      menu.index = (menu.index + (event.key === "ArrowDown" ? 1 : -1) + count) % count;
      Array.from(menu.list.children).forEach((row, index) => row.setAttribute("aria-selected", String(index === menu.index)));
      menu.list.children[menu.index]?.scrollIntoView({ block: "nearest" });
    }
    return true;
  }

  chooseCommand(index) {
    const menu = this.menu;
    const command = menu?.matches[index];
    if (!command) return;
    this.closeMenu();
    if (menu.cm) menu.editor.setSelection(menu.editor.offsetToPos(menu.from), menu.editor.offsetToPos(menu.to));
    if (menu.cm && command.consumeSlash) menu.editor.replaceSelection("");
    this.slashSelection = Boolean(menu.cm && !command.consumeSlash);
    try {
      command.run(menu.editor);
    } finally {
      this.slashSelection = false;
    }
  }

  closeMenu() {
    this.menu?.removeListener();
    this.menu?.element.remove();
    this.menu = null;
  }

  queueScan() {
    if (this.unloading || this.scanTimer) return;
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = 0;
      this.scanViews();
    }, 35);
  }

  scanViews() {
    const leaves = this.app.workspace.getLeavesOfType("markdown").filter(leaf => leaf.view.file && leaf.view.containerEl.isConnected);
    const views = new Set(leaves.map(leaf => leaf.view));
    for (const [view, state] of this.windows) {
      if (!views.has(view)) {
        this.detachView(state);
        this.windows.delete(view);
      }
    }
    for (const [container, groups] of this.renderers) {
      if (!container.isConnected) {
        for (const group of groups.values()) this.disposeReadingGroup(group);
        this.renderers.delete(container);
      }
    }
    for (const { view } of leaves) {
      const content = view.containerEl.querySelector(".view-content");
      if (!content) continue;
      let state = this.windows.get(view);
      if (!state) {
        state = this.attachView(view, content);
        this.windows.set(view, state);
      }
      this.scanTables(state);
    }
    this.queuePosition();
  }

  attachView(view, content) {
    const observer = new MutationObserver(entries => {
      if (entries.some(entry => !entry.target.closest?.(".fe-toolbar,.fe-table-actions,.fe-selection"))) this.queueScan();
    });
    observer.observe(content, { childList: true, subtree: true });
    const toolbar = document.createElement("div");
    toolbar.className = "fe-toolbar";
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", "文档编辑工具");
    content.prepend(toolbar);

    const editorCommand = name => () => {
      const command = this.commands.find(item => item.name === name);
      if (view.editor) command?.run(view.editor);
    };
    const format = toolbar.createDiv({ cls: "fe-tool-group" });
    button(format, "加粗", "bold", editorCommand("加粗"), true);
    button(format, "斜体", "italic", editorCommand("斜体"), true);
    button(format, "一级标题", "heading-1", editorCommand("标题 1"), true);
    button(format, "无序列表", "list", editorCommand("无序列表"), true);
    const insert = toolbar.createDiv({ cls: "fe-tool-group" });
    button(insert, "表格", "table", editorCommand("表格"), true);
    button(insert, "两栏", "columns-2", editorCommand("两栏"), true);
    button(insert, "插入内容", "plus", () => view.editor && this.showMenu(view.editor), true).addClass("fe-primary");
    const selection = document.body.createDiv({ cls: "fe-selection", attr: { role: "toolbar", "aria-label": "选中文字格式" } });
    selection.hidden = true;
    for (const [name, icon] of [["加粗", "bold"], ["斜体", "italic"], ["删除线", "strikethrough"], ["下划线", "underline"], ["行内代码", "code-xml"], ["文字高亮", "highlighter"], ["红色文字", "palette"], ["链接", "link"]]) {
      button(selection, name, icon, editorCommand(name), true);
    }
    const tableBar = toolbar.createDiv({ cls: "fe-table-actions" });
    tableBar.hidden = true;
    button(tableBar, "编辑表格网格", "grid-2x2", editorCommand("表格"), true);
    const onFocus = () => this.queueScan();
    content.addEventListener("focusin", onFocus);
    content.addEventListener("focusout", onFocus);
    return { view, content, observer, toolbar, selection, tableBar, tables: new Set(), onFocus };
  }

  detachView(state) {
    state.observer.disconnect();
    state.content.removeEventListener("focusin", state.onFocus);
    state.content.removeEventListener("focusout", state.onFocus);
    state.toolbar.remove();
    state.selection.remove();
    for (const record of state.tables) this.detachTable(record);
  }

};

class JDocSettings extends require("obsidian").PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const element = this.containerEl;
    element.empty();
    new Setting(element)
      .setName(t("主题色", "Accent color"))
      .setDesc(t("设置文档视图、左侧目录树选中栏与浮层控件的主题强调色。", "Set the accent color for JDoc views, sidebar tree selection, and popovers."))
      .addDropdown(dropdown => {
        for (const [key, zh, en] of ACCENT_OPTIONS) dropdown.addOption(key, t(zh, en));
        const current = ACCENT_KEYS.has(this.plugin.data.accentColor) ? this.plugin.data.accentColor : "obsidian";
        dropdown.setValue(current).onChange(async value => {
          this.plugin.data.accentColor = value;
          applyJDocAccent(value);
          await this.plugin.saveData(this.plugin.data);
        });
      });
    new Setting(element)
      .setName(t("启动时自动打开目录树", "Auto-open wiki tree on startup"))
      .setDesc(t("启用后，在 Obsidian 启动或重载时自动在左侧栏打开目录树。", "Automatically open the wiki tree in the left sidebar when Obsidian starts."))
      .addToggle(toggle => toggle.setValue(this.plugin.data.autoOpenTree !== false)
        .onChange(async value => {
          this.plugin.data.autoOpenTree = value;
          await this.plugin.saveData(this.plugin.data);
        }));
    new Setting(element)
      .setName(t("目录树隐藏文件夹", "Hidden folders in tree"))
      .setDesc(t("根目录中默认隐藏的文件夹名称，多个用英文逗号分隔。", "Comma-separated root folder names hidden in the wiki tree."))
      .addText(control => control.setPlaceholder("assets")
        .setValue((Array.isArray(this.plugin.data.treeHidden) ? this.plugin.data.treeHidden : ["assets"]).join(", "))
        .onChange(async value => {
          this.plugin.data.treeHidden = value.split(",").map(s => s.trim()).filter(Boolean);
          await this.plugin.saveData(this.plugin.data);
          for (const leaf of this.app.workspace.getLeavesOfType("jdoc-tree")) leaf.view?.render?.();
        }));
    new Setting(element)
      .setName(t("目录更新提醒", "Watch tree updates"))
      .setDesc(t("开启后，可在目录树右键对文件或文件夹开启更新提醒，外部写入时在图标右上角显示圆点提示。", "Allow watching files or folders in the wiki tree and show an unread dot when updated externally."))
      .addToggle(toggle => toggle.setValue(!!this.plugin.data.treeWatchEnabled)
        .onChange(async value => {
          this.plugin.data.treeWatchEnabled = value;
          await this.plugin.saveData(this.plugin.data);
          for (const leaf of this.app.workspace.getLeavesOfType("jdoc-tree")) leaf.view?.render?.();
        }));
    new Setting(element)
      .setName(t("文档目录默认常开", "Pin document outline by default"))
      .setDesc(t("未手动切换时，较宽页面下文档左上角目录默认保持常开状态。", "Keep the document outline pinned on wide panes unless toggled otherwise."))
      .addToggle(toggle => toggle.setValue(this.plugin.data.defaultOutlinePinned !== false)
        .onChange(async value => {
          this.plugin.data.defaultOutlinePinned = value;
          await this.plugin.saveData(this.plugin.data);
        }));
    new Setting(element)
      .setName(t("表格题注位置", "Table caption position"))
      .setDesc(t("设置可视化文档中表格题注显示在表格上方还是下方。", "Choose whether table captions appear above or below tables in visual view."))
      .addDropdown(dropdown => {
        dropdown.addOption("top", t("表格上方", "Above table"));
        dropdown.addOption("bottom", t("表格下方", "Below table"));
        const current = this.plugin.data.tableCaptionPosition === "bottom" ? "bottom" : "top";
        dropdown.setValue(current).onChange(async value => {
          this.plugin.data.tableCaptionPosition = value === "bottom" ? "bottom" : "top";
          applyJDocCaptionPrefs(this.plugin.data);
          await this.plugin.saveData(this.plugin.data);
          for (const leaf of this.app.workspace.getLeavesOfType("jdoc-visual-editor")) {
            leaf.view?.surface?.tableInteractions?.syncControls?.();
          }
        });
      });
    new Setting(element)
      .setName(t("题注自动编号", "Auto-number captions"))
      .setDesc(t("开启后，可视化文档自动按顺序为有题注的图片和表格显示“图 N：/ 表 N：”前缀（不改动源码）。", "Display automatic “Figure N / Table N” prefixes for captioned items in visual view without altering Markdown."))
      .addToggle(toggle => toggle.setValue(!!this.plugin.data.captionNumbering)
        .onChange(async value => {
          this.plugin.data.captionNumbering = !!value;
          applyJDocCaptionPrefs(this.plugin.data);
          await this.plugin.saveData(this.plugin.data);
        }));
    new Setting(element)
      .setName(t("模板文件夹", "Template folder"))
      .setDesc(t("输入库内存放 Markdown 模板的文件夹路径。", "Folder path containing Markdown templates in your vault."))
      .addText(control => control.setPlaceholder(t("模板", "Templates")).setValue(this.plugin.data.templatesFolder || "")
        .onChange(async value => {
          this.plugin.data.templatesFolder = value;
          await this.plugin.saveData(this.plugin.data);
        }));
    new Setting(element)
      .setName(t("图片和附件", "Images and attachments"))
      .setDesc(t("保存到 assets/笔记目录/笔记名/。", "Saved under assets/<note-folder>/<note-name>/."));
  }
}

Object.assign(JDoc.prototype, resizing, content);
module.exports = JDoc;

