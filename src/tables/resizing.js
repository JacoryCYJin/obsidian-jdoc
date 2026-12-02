const { Notice } = require("obsidian");
const { decorateCallouts } = require("../callouts/icons");
const { tableKey, tableSpans } = require("./model");
const MIN_WIDTH = 56;

module.exports = {
  scanTables(state) {
    const { view, content } = state;
    const mode = view.getMode();
    const root = content.querySelector(mode === "source" ? ".markdown-source-view" : ".markdown-preview-view");
    if (mode === "preview" && root) this.scanReadingColumns(view, root);
    const tables = new Set(root?.querySelectorAll(mode === "source" ? ".cm-table-widget table,.fe-column table" : "table") || []);
    state.toolbar.hidden = mode !== "source";
    if (mode !== "source") state.selection.hidden = true;
    for (const record of state.tables) {
      if (!tables.has(record.table) || record.path !== view.file.path) this.detachTable(record);
    }
    if (root) decorateCallouts(root, mode === "source" ? state.view.editor : undefined);
    const current = document.activeElement;
    for (const table of tables) {
      if (!table.rows[0] || table.rows[0].cells.length < 1 || table.closest(".fe-grid-modal")) continue;
      let record = this.tableRecords.get(table);
      if (record && record.handles.length !== table.rows[0].cells.length) {
        this.detachTable(record);
        record = null;
      }
      if (!record) record = this.attachTable(state, table);
      this.applySpans(record, mode !== "source" || !table.contains(current));
    }
  },

  attachTable(state, table) {
    const { view } = state;
    const path = view.file.path;
    const original = {
      width: table.style.getPropertyValue("width"),
      layout: table.style.getPropertyValue("table-layout"),
      colgroup: table.querySelector(":scope > colgroup"),
    };
    const overlay = document.body.createDiv({ cls: "fe-resize-overlay" });
    const record = {
      state, table, path, key: tableKey(table, path), original, overlay,
      handles: [], spans: null, widths: null,
    };
    const count = table.rows[0].cells.length;
    for (let index = 0; index < count; index++) {
      const handle = overlay.createEl("button", {
        cls: "fe-resize-handle",
        attr: { type: "button", "aria-label": `调整第 ${index + 1} 列列宽，双击重置` },
      });
      if (index === count - 1) handle.classList.add("fe-resize-handle-end");
      handle.addEventListener("pointerdown", event => this.startDrag(event, record, index));
      handle.addEventListener("dblclick", event => {
        event.preventDefault();
        delete this.data.widths[record.key];
        this.restoreNativeWidths(record);
        this.persistWidths();
        this.queuePosition();
      });
      handle.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const widths = this.getWidths(record);
        if (!widths[index]) return;
        widths[index] = Math.max(MIN_WIDTH, widths[index] + (event.key === "ArrowLeft" ? -8 : 8));
        this.setWidths(record, widths);
        this.data.widths[record.key] = widths;
        this.persistWidths();
        this.queuePosition();
      });
      record.handles.push(handle);
    }
    this.tableRecords.set(table, record);
    state.tables.add(record);
    this.tableResizeObserver.observe(table);
    this.restoreWidths(record);
    return record;
  },

  applySpans(record, apply) {
    if (!apply) {
      if (record.spans) this.clearSpans(record);
      return;
    }
    if (record.spans) return;
    const result = tableSpans(record.table);
    if (!result.covered.length) return;
    const originals = new Map();
    for (const [cell, span] of result.spans) {
      originals.set(cell, [cell.getAttribute("colspan"), cell.getAttribute("rowspan")]);
      if (span.right > span.x) cell.colSpan = span.right - span.x + 1;
      if (span.bottom > span.y) cell.rowSpan = span.bottom - span.y + 1;
    }
    for (const { cell } of result.covered) cell.classList.add("fe-merged-covered");
    record.spans = { originals, covered: result.covered };
  },

  clearSpans(record) {
    if (!record.spans) return;
    for (const [cell, values] of record.spans.originals) {
      [ "colspan", "rowspan" ].forEach((name, index) => {
        if (values[index] === null) cell.removeAttribute(name);
        else cell.setAttribute(name, values[index]);
      });
    }
    for (const { cell } of record.spans.covered) cell.classList.remove("fe-merged-covered");
    record.spans = null;
  },

  getWidths(record) {
    if (record.widths) return [...record.widths];
    const first = record.table.rows[0];
    const widths = [];
    for (const cell of first.cells) {
      if (cell.classList.contains("fe-merged-covered")) continue;
      const width = Math.max(MIN_WIDTH, Math.round(cell.getBoundingClientRect().width / cell.colSpan));
      for (let x = 0; x < cell.colSpan; x++) widths.push(width);
    }
    return widths;
  },

  setWidths(record, widths) {
    const { table, original } = record;
    if (!record.colgroup) {
      record.colgroup = table.ownerDocument.createElement("colgroup");
      if (original.colgroup?.isConnected) original.colgroup.replaceWith(record.colgroup);
      else table.prepend(record.colgroup);
      for (const width of widths) record.colgroup.createEl("col");
    }
    Array.from(record.colgroup.children).forEach((column, index) => {
      column.style.width = `${widths[index]}px`;
    });
    table.style.setProperty("table-layout", "fixed");
    table.style.setProperty("width", `${widths.reduce((sum, width) => sum + width, 0)}px`);
    record.widths = [...widths];
  },

  restoreWidths(record) {
    const saved = this.data.widths[record.key];
    if (Array.isArray(saved) && saved.length === record.handles.length &&
        saved.every(width => Number.isFinite(width) && width > 0)) this.setWidths(record, saved);
  },

  restoreNativeWidths(record) {
    if (!record.colgroup) return;
    const { table, original } = record;
    if (original.colgroup) record.colgroup.replaceWith(original.colgroup);
    else record.colgroup.remove();
    for (const [property, value] of [["width", original.width], ["table-layout", original.layout]]) {
      if (value) table.style.setProperty(property, value);
      else table.style.removeProperty(property);
    }
    record.colgroup = null;
    record.widths = null;
  },

  detachTable(record) {
    if (this.drag?.record === record) this.finishDrag(null, true);
    this.tableResizeObserver.unobserve(record.table);
    this.clearSpans(record);
    this.restoreNativeWidths(record);
    record.overlay.remove();
    record.state.tables.delete(record);
    this.tableRecords.delete(record.table);
  },

  queuePosition() {
    if (this.unloading || this.positionFrame) return;
    this.positionFrame = requestAnimationFrame(() => {
      this.positionFrame = 0;
      for (const record of this.tableRecords.values()) this.positionTable(record);
      for (const state of this.windows.values()) this.positionSelection(state);
      this.placeMenu();
    });
  },

  positionSelection(state) {
    if (state.selection.hidden) return;
    const cm = state.view.editor?.cm;
    const range = cm?.state.selection.main;
    if (!range || range.empty || !cm.hasFocus) {
      if (!state.selection.contains(document.activeElement)) state.selection.hidden = true;
      return;
    }
    const bounds = cm.coordsAtPos(range.from);
    if (bounds) {
      const height = state.selection.getBoundingClientRect().height;
      this.placeFloating(state.selection, bounds.left, Math.max(8, bounds.top - height - 7), bounds.top);
    }
  },

  positionTable({ table, overlay, handles, state }) {
    const rect = table.getBoundingClientRect();
    overlay.hidden = !table.isConnected || !rect.width || !rect.height;
    if (overlay.hidden) return;
    const parent = state.content.getBoundingClientRect();
    let left = parent.left;
    let right = parent.right;
    let top = parent.top + (state.toolbar.hidden ? 0 : state.toolbar.offsetHeight);
    let bottom = parent.bottom;
    for (let node = table.parentElement; node && node !== state.content; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (!/(auto|scroll|hidden|clip)/.test(style.overflowX + style.overflowY)) continue;
      const bounds = node.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
    }
    const visibleTop = Math.max(top, rect.top);
    const visibleBottom = Math.min(bottom, rect.bottom);
    overlay.hidden = visibleBottom <= visibleTop || right <= left;
    if (overlay.hidden) return;
    Object.assign(overlay.style, {
      left: `${rect.left}px`, top: `${visibleTop}px`,
      width: `${rect.width}px`, height: `${visibleBottom - visibleTop}px`,
    });
    overlay.style.clipPath = `inset(0 ${Math.max(0, rect.right - right)}px 0 ${Math.max(0, left - rect.left)}px)`;
    let index = 0;
    for (const cell of table.rows[0].cells) {
      if (cell.classList.contains("fe-merged-covered")) continue;
      const cellRect = cell.getBoundingClientRect();
      for (let part = 1; part <= cell.colSpan; part++) {
        const handle = handles[index++];
        if (!handle) break;
        const edge = cellRect.left + cellRect.width * part / cell.colSpan;
        handle.style.left = `${edge - rect.left}px`;
      }
    }
  },

  startDrag(event, record, index) {
    if (event.button !== 0 || this.drag) return;
    const widths = this.getWidths(record);
    if (widths.length !== record.handles.length || index >= widths.length) return;
    event.preventDefault();
    event.stopPropagation();
    this.drag = { record, index, widths, x: event.clientX, pointer: event.pointerId, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.classList.add("is-dragging");
  },

  moveDrag(event) {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointer) return;
    const delta = event.clientX - drag.x;
    if (!drag.moved && Math.abs(delta) < 2) return;
    const widths = [...drag.widths];
    widths[drag.index] = Math.max(MIN_WIDTH, Math.round(widths[drag.index] + delta));
    drag.moved = true;
    this.setWidths(drag.record, widths);
    this.queuePosition();
  },

  finishDrag(event, cancel = false) {
    const drag = this.drag;
    if (!drag || (event && event.pointerId !== drag.pointer)) return;
    this.drag = null;
    drag.record.handles[drag.index]?.classList.remove("is-dragging");
    if (!drag.moved) return;
    if (cancel) {
      this.restoreNativeWidths(drag.record);
      this.restoreWidths(drag.record);
      return;
    }
    this.data.widths[drag.record.key] = drag.record.widths;
    this.persistWidths();
  },

  persistWidths() {
    this.saveData(this.data).catch(error => {
      console.error("JDoc Editor: save widths", error);
      new Notice("保存列宽失败。");
    });
  },
};

