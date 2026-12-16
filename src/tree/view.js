const { ItemView, Menu, Notice, setIcon } = require("obsidian");
const { buildTreeNodes, findNodeById, ancestorIdsForFile } = require("./model");
const { moveNode, createChildItem, renameTreeNode, deleteTreeNode, convertFolderToWikiDoc } = require("./operations");
const { createSvgElement } = require("../visual-editor/svg");
const { t } = require("../i18n");
const {
  watchKeyForNode,
  isFileWatched,
  collectFilesUnderNode,
  collectUnreadFilePaths,
  computeUnreadBadgeIds,
  pruneDeletedPath,
  migrateRenamedPath,
} = require("./watch");

const TREE_VIEW_TYPE = "jdoc-tree";
const DRAG_MIME = "text/jdoc-tree-node";

class JDocTreeView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.nodes = [];
    this.mode = "wiki";
    this.expanded = new Set(Array.isArray(plugin.data.treeExpanded) ? plugin.data.treeExpanded : []);
    this.pins = new Set(Array.isArray(plugin.data.treePins) ? plugin.data.treePins : []);
    this.watches = new Set(Array.isArray(plugin.data.treeWatches) ? plugin.data.treeWatches : []);
    this.watchSeen = plugin.data.treeWatchSeen && typeof plugin.data.treeWatchSeen === "object" ? { ...plugin.data.treeWatchSeen } : {};
    this.unreadPaths = new Set();
    this.unreadBadgeIds = new Set();
    this.dragSourceId = null;
    this.dropState = null;
    this.refreshTimer = null;
    this.scrollFadeTimer = null;
    this.previewLeaf = null;
    this.rowByPath = new Map();
    this.activeRowEl = null;
  }

  findOpenLeafForFile(file) {
    let found = null;
    this.app.workspace.iterateRootLeaves(leaf => {
      if (!found && leaf.view?.file?.path === file.path) found = leaf;
    });
    return found;
  }

  markPreviewLeaf(leaf) {
    if (this.previewLeaf && this.previewLeaf !== leaf) {
      this.previewLeaf.tabHeaderEl?.classList.remove("fe-tree-preview-tab");
    }
    this.previewLeaf = leaf;
    if (leaf) leaf.tabHeaderEl?.classList.add("fe-tree-preview-tab");
  }

  isPreviewLeafAlive() {
    if (!this.previewLeaf) return false;
    let alive = false;
    this.app.workspace.iterateRootLeaves(leaf => {
      if (leaf === this.previewLeaf && !leaf.pinned) alive = true;
    });
    if (!alive) this.previewLeaf = null;
    return alive;
  }

  async openFileFromTree(file, mode = "preview") {
    const existing = this.findOpenLeafForFile(file);
    if (mode === "pin") {
      if (existing) {
        if (existing === this.previewLeaf) this.markPreviewLeaf(null);
        this.app.workspace.setActiveLeaf(existing, { focus: true });
        return existing;
      }
      const leaf = this.app.workspace.getLeaf("tab");
      await leaf.openFile(file);
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
      return leaf;
    }
    if (existing) {
      this.app.workspace.setActiveLeaf(existing, { focus: true });
      return existing;
    }
    const leaf = this.isPreviewLeafAlive() ? this.previewLeaf : this.app.workspace.getLeaf("tab");
    this.markPreviewLeaf(leaf);
    await leaf.openFile(file);
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    return leaf;
  }

  getViewType() { return TREE_VIEW_TYPE; }
  getDisplayText() { return "JDoc 目录树"; }
  getIcon() { return "folder-tree"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("fe-tree-view");

    const header = this.contentEl.createDiv({ cls: "fe-tree-header" });
    header.createSpan({ cls: "fe-tree-header-title", text: "目录" });

    const actions = header.createDiv({ cls: "fe-tree-header-actions" });

    const addBtn = actions.createEl("button", { cls: "fe-tree-icon-btn clickable-icon", attr: { type: "button", "aria-label": "新建文档", title: "新建文档" } });
    setIcon(addBtn, "file-plus");
    addBtn.addEventListener("click", () => this.handleCreateChild(null, "md"));

    const addBaseBtn = actions.createEl("button", { cls: "fe-tree-icon-btn clickable-icon", attr: { type: "button", "aria-label": "新建多维表格", title: "新建多维表格" } });
    setIcon(addBaseBtn, "table-2");
    addBaseBtn.addEventListener("click", () => this.handleCreateChild(null, "jbase"));

    const locateBtn = actions.createEl("button", { cls: "fe-tree-icon-btn clickable-icon", attr: { type: "button", "aria-label": "定位当前文件", title: "定位当前文件" } });
    setIcon(locateBtn, "crosshair");
    locateBtn.addEventListener("click", () => this.revealActiveFile());

    const collapseBtn = actions.createEl("button", { cls: "fe-tree-icon-btn clickable-icon", attr: { type: "button", "aria-label": "全部收起", title: "全部收起" } });
    setIcon(collapseBtn, "chevrons-down-up");
    collapseBtn.addEventListener("click", () => {
      this.expanded.clear();
      this.persistExpanded();
      this.render();
    });

    this.listEl = this.contentEl.createDiv({ cls: "fe-tree-list", attr: { role: "tree" } });
    this.registerDomEvent(this.listEl, "contextmenu", event => this.openRootMenu(event));
    this.registerDomEvent(this.listEl, "scroll", () => {
      this.listEl?.classList?.add("is-scrolling");
      window.clearTimeout(this.scrollFadeTimer);
      this.scrollFadeTimer = window.setTimeout(() => {
        this.scrollFadeTimer = null;
        this.listEl?.classList?.remove("is-scrolling");
      }, 800);
    }, { passive: true });

    const scheduleRender = () => {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => this.render(), 80);
    };
    this.registerEvent(this.app.vault.on("create", file => {
      if (this.isWatchEnabled() && file?.path && file.path === this.app.workspace.getActiveFile()?.path && isFileWatched(file.path, this.watches)) {
        this.markFileSeen(file, { render: false });
      }
      scheduleRender();
    }));
    this.registerEvent(this.app.vault.on("modify", file => {
      if (!this.isWatchEnabled() || !file?.path || !isFileWatched(file.path, this.watches)) return;
      if (file.path === this.app.workspace.getActiveFile()?.path) {
        this.markFileSeen(file, { render: false });
        return;
      }
      scheduleRender();
    }));
    this.registerEvent(this.app.vault.on("delete", file => {
      if (this.pins.delete(file.path)) this.persistPins();
      if (pruneDeletedPath(this.watches, this.watchSeen, file.path)) this.persistWatchState();
      scheduleRender();
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (this.pins.delete(oldPath)) {
        this.pins.add(file.path);
        this.persistPins();
      }
      if (migrateRenamedPath(this.watches, this.watchSeen, oldPath, file.path)) this.persistWatchState();
      scheduleRender();
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.handleActiveFileChange()));
    this.registerEvent(this.app.workspace.on("file-open", () => this.handleActiveFileChange()));

    this.render();
  }

  async onClose() {
    window.clearTimeout(this.refreshTimer);
    window.clearTimeout(this.scrollFadeTimer);
    this.scrollFadeTimer = null;
    this.listEl?.classList?.remove("is-scrolling");
  }

  persistExpanded() {
    this.plugin.data.treeExpanded = [...this.expanded];
    void this.plugin.saveData(this.plugin.data);
  }

  pinKey(node) {
    return node?.file?.path || node?.folder?.path || node?.id || "";
  }

  isPinned(node) {
    const key = this.pinKey(node);
    return !!key && this.pins.has(key);
  }

  persistPins() {
    this.plugin.data.treePins = [...this.pins];
    void this.plugin.saveData(this.plugin.data);
  }

  togglePin(node) {
    const key = this.pinKey(node);
    if (!key) return;
    if (this.pins.has(key)) this.pins.delete(key);
    else this.pins.add(key);
    this.persistPins();
    this.render();
  }

  toggleExpand(id) {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    this.persistExpanded();
    this.render();
  }

  isWatchEnabled() {
    return !!this.plugin?.data?.treeWatchEnabled;
  }

  persistWatchState() {
    this.plugin.data.treeWatches = [...this.watches];
    this.plugin.data.treeWatchSeen = { ...this.watchSeen };
    void this.plugin.saveData(this.plugin.data);
  }

  isWatched(node) {
    const key = watchKeyForNode(node);
    return !!key && this.watches.has(key);
  }

  toggleWatch(node) {
    const key = watchKeyForNode(node);
    if (!key) return;
    if (this.watches.has(key)) {
      this.watches.delete(key);
    } else {
      this.watches.add(key);
      for (const file of collectFilesUnderNode(node)) {
        this.watchSeen[file.path] = Math.max(this.watchSeen[file.path] || 0, file.stat?.mtime || Date.now());
      }
    }
    this.persistWatchState();
    this.render();
  }

  markFileSeen(file, { render = true } = {}) {
    if (!this.isWatchEnabled() || !file?.path || !isFileWatched(file.path, this.watches)) return false;
    const nextSeen = Math.max(file.stat?.mtime || 0, Date.now());
    const wasUnread = this.unreadPaths?.has(file.path) || (file.stat?.mtime || 0) > (this.watchSeen[file.path] || 0);
    if (Object.hasOwn(this.watchSeen, file.path) && !wasUnread && this.watchSeen[file.path] >= nextSeen) return false;
    this.watchSeen[file.path] = nextSeen;
    this.persistWatchState();
    if (render && wasUnread) this.render();
    return wasUnread;
  }

  markNodeSeen(node) {
    if (!this.isWatchEnabled()) return;
    let changed = false;
    for (const file of collectFilesUnderNode(node)) {
      if (!isFileWatched(file.path, this.watches)) continue;
      this.watchSeen[file.path] = Math.max(this.watchSeen[file.path] || 0, file.stat?.mtime || Date.now());
      changed = true;
    }
    if (!changed) return;
    this.persistWatchState();
    this.render();
  }

  handleActiveFileChange() {
    this.updateActiveHighlight();
    if (!this.isWatchEnabled() || !this.watches.size) return;
    const active = this.app.workspace.getActiveFile();
    if (active) this.markFileSeen(active, { render: true });
  }

  clearDropIndicators() {
    if (!this.listEl) return;
    for (const el of this.listEl.querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-inside")) {
      el.classList.remove("is-drop-before", "is-drop-after", "is-drop-inside");
    }
    this.dropState = null;
  }

  updateActiveHighlight() {
    if (!this.listEl) return;
    const activePath = this.app.workspace.getActiveFile()?.path || "";
    const nextRow = activePath ? (this.rowByPath?.get(activePath) || null) : null;
    if (this.activeRowEl === nextRow) return;
    this.activeRowEl?.classList?.remove("is-active");
    nextRow?.classList?.add("is-active");
    this.activeRowEl = nextRow;
  }

  revealActiveFile() {
    const active = this.app.workspace.getActiveFile();
    if (!active) return;
    const ancestors = ancestorIdsForFile(this.nodes, active.path);
    if (ancestors?.length) {
      for (const id of ancestors) this.expanded.add(id);
      this.persistExpanded();
      this.render();
    }
    const row = this.listEl?.querySelector(`.fe-tree-row[data-file-path="${CSS.escape(active.path)}"]`);
    row?.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  }

  async handleCreateChild(parentNode, kind) {
    try {
      const { file, folder, expandedId } = await createChildItem(this.app, this.plugin, parentNode, kind, this.mode);
      if (expandedId) {
        this.expanded.add(expandedId);
        this.persistExpanded();
      }
      window.clearTimeout(this.refreshTimer);
      this.render();
      if (folder) {
        const node = findNodeById(this.nodes, folder.path);
        const row = [...this.listEl.querySelectorAll(".fe-tree-row")].find(el => el.dataset.nodeId === folder.path);
        if (node && row) {
          row.scrollIntoView({ block: "nearest" });
          this.startInlineRename(node, row);
        }
      } else {
        await this.app.workspace.getLeaf(false).openFile(file);
      }
    } catch (error) {
      console.error("JDoc Tree create:", error);
      new Notice("新建失败：" + error.message);
    }
  }

  startInlineRename(node, rowEl) {
    const label = rowEl.querySelector(".fe-tree-label");
    if (!label) return;
    rowEl.draggable = false;
    const input = document.createElement("input");
    input.className = "fe-tree-rename-input";
    input.value = node.name;
    label.replaceWith(input);
    let finished = false;
    const commit = async save => {
      if (finished) return;
      finished = true;
      if (save) {
        try { await renameTreeNode(this.app, this.plugin, node, input.value, this.mode); }
        catch (error) { new Notice("重命名失败：" + error.message); }
      }
      this.render();
    };
    input.addEventListener("click", event => event.stopPropagation());
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); void commit(true); }
      if (event.key === "Escape") { event.preventDefault(); void commit(false); }
    });
    input.addEventListener("blur", () => void commit(true));
    input.focus();
    input.select();
  }

  openRootMenu(event) {
    if (event.defaultPrevented || event.target?.closest?.('.fe-tree-row')) return;
    event.preventDefault();
    const menu = new Menu();
    for (const [title, english, icon, kind] of [
      ['新建文档', 'New document', 'file-plus', 'md'],
      ['新建文件夹', 'New folder', 'folder-plus', 'folder'],
      ['新建多维表格', 'New database', 'table-2', 'jbase'],
    ]) {
      menu.addItem(item => item.setTitle(t(title, english)).setIcon(icon).onClick(() => this.handleCreateChild(null, kind)));
    }
    menu.showAtMouseEvent(event);
  }

  openNodeMenu(node, rowEl, event) {
    event.preventDefault();
    const menu = new Menu();
    if (this.mode === "wiki") {
      if (node.kind === "folder") {
        menu.addItem(item => item.setTitle(t("转为文稿节点", "Convert to folder note")).setIcon("file-pen-line").onClick(async () => {
          const created = await convertFolderToWikiDoc(this.app, this.plugin, node);
          this.render();
          if (created) await this.app.workspace.getLeaf(false).openFile(created);
        }));
      }
      menu.addItem(item => item.setTitle(t("新建子文档", "New child document")).setIcon("file-plus").onClick(() => this.handleCreateChild(node, "md")));
      menu.addItem(item => item.setTitle(t("新建文件夹", "New folder")).setIcon("folder-plus").onClick(() => this.handleCreateChild(node, "folder")));
      menu.addItem(item => item.setTitle(t("新建子多维表格", "New child database")).setIcon("table-2").onClick(() => this.handleCreateChild(node, "jbase")));
      menu.addSeparator();
    } else if (node.folder) {
      menu.addItem(item => item.setTitle(t("新建文档", "New document")).setIcon("file-plus").onClick(() => this.handleCreateChild(node, "md")));
      menu.addItem(item => item.setTitle(t("新建文件夹", "New folder")).setIcon("folder-plus").onClick(() => this.handleCreateChild(node, "folder")));
      menu.addItem(item => item.setTitle(t("新建多维表格", "New database")).setIcon("table-2").onClick(() => this.handleCreateChild(node, "jbase")));
      menu.addSeparator();
    }
    const pinned = this.isPinned(node);
    menu.addItem(item => item.setTitle(pinned ? t("取消标记", "Unpin") : t("标记", "Pin")).setIcon(pinned ? "pin-off" : "pin").onClick(() => this.togglePin(node)));
    if (this.isWatchEnabled() && watchKeyForNode(node)) {
      const watched = this.isWatched(node);
      menu.addItem(item => item.setTitle(watched ? t("取消更新提醒", "Stop watching updates") : t("关注更新", "Watch for updates")).setIcon(watched ? "bell-off" : "bell").onClick(() => this.toggleWatch(node)));
      const hasUnread = this.unreadBadgeIds?.has(node.id) || collectFilesUnderNode(node).some(file => this.unreadPaths?.has(file.path));
      if (hasUnread) {
        menu.addItem(item => item.setTitle(t("标为已读", "Mark as read")).setIcon("check").onClick(() => this.markNodeSeen(node)));
      }
    }
    if (node.file?.path || node.folder?.path) {
      menu.addItem(item => item.setTitle(t("在访达中显示", "Reveal in system explorer")).setIcon("folder-open").onClick(() => this.revealNodeInFolder(node)));
    }
    menu.addItem(item => item.setTitle(t("重命名", "Rename")).setIcon("pencil").onClick(() => this.startInlineRename(node, rowEl)));
    menu.addItem(item => item.setTitle(t("删除", "Delete")).setIcon("trash-2").onClick(() => void deleteTreeNode(this.app, node)));
    menu.showAtMouseEvent(event);
  }

  /** 在系统访达（或文件管理器）中定位并选中节点对应的文件或文件夹。 */
  revealNodeInFolder(node) {
    const targetPath = node?.file?.path || node?.folder?.path;
    if (!targetPath) return;
    this.app?.showInFolder?.(targetPath);
  }

  render() {
    if (!this.listEl) return;
    const scrollTop = this.listEl.scrollTop;
    const scrollLeft = this.listEl.scrollLeft;
    this.nodes = buildTreeNodes(this.app.vault.getRoot(), this.plugin.data.treeOrder || {}, this.mode, this.plugin.data.treeHidden);
    if (this.isWatchEnabled() && this.watches.size) {
      this.unreadPaths = collectUnreadFilePaths(this.nodes, this.watches, this.watchSeen);
      this.unreadBadgeIds = computeUnreadBadgeIds(this.nodes, this.expanded, this.unreadPaths);
    } else {
      this.unreadPaths = new Set();
      this.unreadBadgeIds = new Set();
    }
    const activePath = this.app.workspace.getActiveFile()?.path || "";
    this.rowByPath = new Map();
    this.activeRowEl = null;
    this.listEl.empty();
    const contentEl = this.listEl.createDiv({ cls: "fe-tree-content" });

    const renderList = (nodes, depth) => {
      for (const node of nodes) {
        const hasChildren = node.children.length > 0;
        const canExpand = hasChildren || node.kind === "folder";
        const isExpanded = this.expanded.has(node.id);
        const isActive = !!activePath && node.file?.path === activePath;
        const isPinned = this.isPinned(node);

        const row = contentEl.createDiv({
          cls: `fe-tree-row ${isActive ? "is-active" : ""} ${isPinned ? "is-pinned" : ""} is-kind-${node.kind}`,
          attr: { role: "treeitem", "aria-expanded": canExpand ? String(isExpanded) : undefined, tabindex: "0" },
        });
        row.dataset.nodeId = node.id;
        if (node.file) {
          row.dataset.filePath = node.file.path;
          this.rowByPath.set(node.file.path, row);
          if (isActive) this.activeRowEl = row;
        }
        row.style.paddingLeft = `${8 + depth * 18}px`;
        row.draggable = true;

        const toggle = row.createEl("button", {
          cls: `fe-tree-toggle clickable-icon ${canExpand ? "" : "is-empty"}`,
          attr: { type: "button", tabindex: "-1", "aria-label": isExpanded ? "收起" : "展开" },
        });
        if (canExpand) {
          setIcon(toggle, isExpanded ? "chevron-down" : "chevron-right");
          toggle.addEventListener("click", event => {
            event.stopPropagation();
            this.toggleExpand(node.id);
          });
        }

        const iconEl = row.createSpan({ cls: `fe-tree-icon is-kind-${node.kind}` });
        const docIcon = this.plugin?.data?.docIcon || "file-text";
        const iconName = node.kind === "jbase" ? "table-2" : node.kind === "folder" ? (isExpanded ? "folder-open" : "folder-closed") : node.kind === "md" ? (hasChildren && !isExpanded ? "files" : docIcon) : "file";
        setIcon(iconEl, iconName);
        if (iconName === "folder-closed" && !iconEl.firstElementChild) {
          iconEl.appendChild(createSvgElement(iconEl.ownerDocument, {
            viewBox: "0 0 24 24", width: 14, height: 14, fill: "none", stroke: "currentColor",
            "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", class: "svg-icon lucide-folder-closed",
          }, [
            ["path", { d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" }],
            ["path", { d: "M2 10h20" }],
          ]));
        }
        if (isPinned) {
          const badge = iconEl.createSpan({ cls: "fe-tree-pin-badge", attr: { "aria-hidden": "true" } });
          badge.appendChild(createSvgElement(badge.ownerDocument, { viewBox: "0 0 16 16", width: 9, height: 9 }, [
            ["path", {
              fill: "currentColor", stroke: "var(--background-secondary)", "stroke-width": 2,
              "stroke-linejoin": "round", "paint-order": "stroke",
              d: "M8 1.5l1.95 3.95 4.36.63-3.15 3.07.74 4.34L8 11.44 4.1 13.49l.74-4.34-3.15-3.07 4.36-.63z",
            }],
          ]));
        }
        if (this.unreadBadgeIds?.has(node.id)) {
          iconEl.createSpan({ cls: "fe-tree-unread-badge", attr: { "aria-hidden": "true" } });
        } else if (this.isWatchEnabled() && this.isWatched(node)) {
          iconEl.createSpan({ cls: "fe-tree-watch-badge", attr: { "aria-hidden": "true" } });
        }

        row.createSpan({ cls: "fe-tree-label", text: node.name, attr: { title: node.name } });
        if (node.kind === "jbase") row.createSpan({ cls: "fe-tree-badge", text: "BASE" });

        if (this.mode === "wiki" || node.folder) {
          const quickAdd = row.createEl("button", {
            cls: "fe-tree-quick-add clickable-icon",
            attr: { type: "button", "aria-label": this.mode === "wiki" ? "添加子文档" : "新建文档", title: this.mode === "wiki" ? "添加子文档" : "新建文档" },
          });
          setIcon(quickAdd, "plus");
          quickAdd.addEventListener("click", event => {
            event.stopPropagation();
            void this.handleCreateChild(node, "md");
          });
        }

        row.addEventListener("click", event => {
          if (node.file) {
            const mode = event.metaKey || event.ctrlKey ? "pin" : "preview";
            void this.openFileFromTree(node.file, mode);
          } else if (canExpand) {
            this.toggleExpand(node.id);
          }
        });
        row.addEventListener("dblclick", event => {
          if (node.file) {
            event.preventDefault();
            void this.openFileFromTree(node.file, "pin");
          }
        });
        row.addEventListener("contextmenu", event => this.openNodeMenu(node, row, event));

        row.addEventListener("dragstart", event => {
          this.dragSourceId = node.id;
          event.dataTransfer.setData(DRAG_MIME, node.id);
          event.dataTransfer.effectAllowed = "move";
          row.classList.add("is-dragging");
        });
        row.addEventListener("dragend", () => {
          row.classList.remove("is-dragging");
          this.dragSourceId = null;
          this.clearDropIndicators();
        });
        row.addEventListener("dragover", event => {
          if (!this.dragSourceId && !event.dataTransfer.types.includes(DRAG_MIME)) return;
          if (this.dragSourceId === node.id) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          const rect = row.getBoundingClientRect();
          const ratio = (event.clientY - rect.top) / Math.max(1, rect.height);
          const allowInside = this.mode === "wiki" || !!node.folder;
          const pos = allowInside
            ? (ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside")
            : (ratio < 0.5 ? "before" : "after");
          if (this.dropState?.targetId !== node.id || this.dropState?.pos !== pos) {
            this.clearDropIndicators();
            row.classList.add(`is-drop-${pos}`);
            this.dropState = { targetId: node.id, pos };
          }
        });
        row.addEventListener("dragleave", event => {
          if (!row.contains(event.relatedTarget)) {
            row.classList.remove("is-drop-before", "is-drop-after", "is-drop-inside");
          }
        });
        row.addEventListener("drop", async event => {
          event.preventDefault();
          const sourceId = this.dragSourceId || event.dataTransfer.getData(DRAG_MIME);
          const allowInside = this.mode === "wiki" || !!node.folder;
          const pos = this.dropState?.targetId === node.id ? this.dropState.pos : (allowInside ? "inside" : "after");
          this.clearDropIndicators();
          if (!sourceId || sourceId === node.id) return;
          const sourceNode = findNodeById(this.nodes, sourceId);
          if (!sourceNode) return;
          try {
            const result = await moveNode(this.app, this.plugin, sourceNode, node, pos, this.mode);
            if (result?.expandedId) {
              this.expanded.add(result.expandedId);
              this.persistExpanded();
            }
            this.render();
          } catch (error) {
            console.error("JDoc Tree move:", error);
            new Notice("移动失败：" + error.message);
          }
        });

        if (isExpanded && hasChildren) renderList(node.children, depth + 1);
      }
    };

    renderList(this.nodes, 0);
    this.listEl.scrollTop = scrollTop;
    this.listEl.scrollLeft = scrollLeft;
  }
}

function isTreeLeaf(leaf) {
  if (!leaf) return false;
  if (leaf.view?.getViewType?.() === TREE_VIEW_TYPE) return true;
  if (leaf.getViewState?.()?.type === TREE_VIEW_TYPE) return true;
  if (leaf.view?.emptyState?.type === TREE_VIEW_TYPE) return true;
  return false;
}

function findTreeLeaves(workspace) {
  const found = [];
  const seen = new Set();
  const push = leaf => {
    if (!leaf || seen.has(leaf)) return;
    seen.add(leaf);
    found.push(leaf);
  };
  for (const leaf of workspace.getLeavesOfType?.(TREE_VIEW_TYPE) || []) push(leaf);
  workspace.iterateAllLeaves?.(leaf => {
    if (isTreeLeaf(leaf)) push(leaf);
  });
  return found;
}

function registerJDocTree(plugin) {
  plugin.registerView(TREE_VIEW_TYPE, leaf => new JDocTreeView(leaf, plugin));
  let pendingActivate = null;
  const activate = () => {
    if (pendingActivate) return pendingActivate;
    pendingActivate = (async () => {
      const existing = findTreeLeaves(plugin.app.workspace);
      if (existing.length) {
        const target = existing[0];
        if (target.view?.getViewType?.() !== TREE_VIEW_TYPE && !target.isDeferred && typeof target.setViewState === "function") {
          await target.setViewState({ type: TREE_VIEW_TYPE, active: true });
        }
        plugin.app.workspace.revealLeaf(target);
        return target;
      }
      const leaf = plugin.app.workspace.getLeftLeaf(false) || plugin.app.workspace.getLeftLeaf(true);
      if (!leaf) return null;
      await leaf.setViewState({ type: TREE_VIEW_TYPE, active: true });
      plugin.app.workspace.revealLeaf(leaf);
      return leaf;
    })().finally(() => {
      pendingActivate = null;
    });
    return pendingActivate;
  };
  plugin.activateTreeView = activate;
  plugin.addCommand({ id: "open-tree", name: t("打开目录树", "Open wiki tree"), callback: () => void activate() });
  plugin.app.workspace.onLayoutReady(() => {
    const timer = window.setTimeout(() => {
      if (plugin.unloading || plugin.data?.autoOpenTree === false) return;
      if (!findTreeLeaves(plugin.app.workspace).length) {
        void activate();
      }
    }, 0);
    plugin.register?.(() => window.clearTimeout(timer));
  });
}

module.exports = { TREE_VIEW_TYPE, JDocTreeView, isTreeLeaf, findTreeLeaves, registerJDocTree };
