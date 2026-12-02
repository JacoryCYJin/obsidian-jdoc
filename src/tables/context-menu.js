const { Notice } = require("obsidian");
const { tableAt } = require("./model");
const { mergeCells, splitCell, mergedAt, moveCell, updateTable } = require("./merge");

function cellUnder(target) {
  return target?.closest?.("td, th");
}

function point(cell) {
  return [cell.parentElement.rowIndex, cell.cellIndex];
}

function sameTable(cell, table) {
  return cell?.closest("table") === table;
}

function rectangle([ay, ax], [by, bx]) {
  return [Math.min(ay, by), Math.min(ax, bx), Math.max(ay, by), Math.max(ax, bx)];
}

function resolveTable(editor, table) {
  const widget = table.closest(".cm-table-widget");
  if (!widget || !editor.cm?.contentDOM.contains(widget)) return null;
  try {
    const offset = editor.cm.posAtDOM(widget);
    const line = editor.offsetToPos(offset).line;
    const model = tableAt(editor, line);
    if (!model || model.model.rows.length !== table.rows.length ||
        model.model.separator.length !== table.rows[0]?.cells.length) return null;
    return model;
  } catch {
    return null;
  }
}

function registerTableMenu(plugin) {
  let selection = null;
  let pending = null;
  plugin.registerDomEvent(document, "pointerdown", event => {
    if (event.button !== 0) return;
    const cell = cellUnder(event.target);
    const table = cell?.closest(".cm-table-widget table");
    if (!table) {
      selection = null;
      return;
    }
    const previous = selection;
    const anchor = event.shiftKey && previous?.table === table ? previous.anchor : point(cell);
    selection = { table, anchor, end: point(cell), pointer: event.pointerId };
  }, true);
  plugin.registerDomEvent(document, "pointerup", event => {
    if (event.button !== 0 || selection?.pointer !== event.pointerId) return;
    const cell = cellUnder(document.elementFromPoint(event.clientX, event.clientY));
    if (sameTable(cell, selection.table)) selection.end = point(cell);
    selection.pointer = null;
  }, true);
  plugin.registerDomEvent(document, "contextmenu", event => {
    const cell = cellUnder(event.target);
    pending = cell?.closest(".cm-table-widget table") ? cell : null;
    const captured = pending;
    queueMicrotask(() => { if (pending === captured) pending = null; });
  }, true);

  plugin.registerEvent(plugin.app.workspace.on("editor-menu", (menu, editor) => {
    const cell = pending;
    const table = cell?.closest("table");
    if (!table) return;
    const current = resolveTable(editor, table);
    if (!current) return;
    const [row, col] = point(cell);
    const rows = current.model.rows;
    const add = (title, icon, action) => menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(() => {
      if (!updateTable(editor, current, action)) new Notice("表格已变化或选区无效，请重新选择。");
    }));
    if (selection?.table === table) {
      const bounds = rectangle(selection.anchor, selection.end);
      const [top, left, bottom, right] = bounds;
      if (row >= top && row <= bottom && col >= left && col <= right &&
          mergeCells(rows.map(line => [...line]), bounds)) {
        add("合并单元格", "combine", model => mergeCells(model, bounds));
      }
    }
    if (mergedAt(rows, row, col)) {
      add("拆分单元格", "split", model => splitCell(model, row, col));
    } else {
      for (const [direction, title, icon] of [[-1, "单元格上移", "arrow-up"], [1, "单元格下移", "arrow-down"]]) {
        if (moveCell(rows.map(line => [...line]), row, col, direction)) {
          add(title, icon, model => moveCell(model, row, col, direction));
        }
      }
    }
  }));
}

module.exports = { registerTableMenu };
