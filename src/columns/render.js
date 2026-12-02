const { Component } = require("obsidian");
const { WidgetType } = require("@codemirror/view");
const { button } = require("../editor/button");

function findColumns(source) {
  const result = [];
  let current;
  let fence;
  let offset = 0;
  for (const [index, line] of source.split("\n").entries()) {
    const tick = line.match(/^\s*(`{3,}|~{3,})/);
    if (tick) {
      if (!fence) fence = tick[1];
      else if (tick[1][0] === fence[0] && tick[1].length >= fence.length) fence = null;
    } else if (!fence) {
      const start = line.match(/^\s*%%\s*col-start(?:\s*:.*?)?\s*%%\s*$/);
      const divider = line.match(/^\s*%%\s*col-break(?:\s*:\s*([\d.]+)%?)?\s*%%\s*$/);
      const end = /^\s*%%\s*col-end\s*%%\s*$/.test(line);
      if (start) current = { start: index, from: offset, columns: [] };
      else if (current && divider) current.columns.push({ width: Number(divider[1]) || 1, lineStart: index + 1, lines: [] });
      else if (current && end) {
        if (current.columns.length > 1) result.push({ ...current, end: index, to: offset + line.length });
        current = null;
      } else if (current) current.columns.at(-1)?.lines.push(line);
    }
    offset += line.length + 1;
  }
  return result;
}

function columnMarkdown(columns) {
  return [
    "%% col-start %%", "",
    ...columns.flatMap(({ width, content }) => [`%% col-break:${width} %%`, "", content, ""]),
    "%% col-end %%",
  ].join("\n");
}
class ColumnBlock extends WidgetType {
  constructor(plugin, block, path) {
    super();
    this.plugin = plugin;
    this.block = block;
    this.path = path;
  }

  eq(other) {
    return this.path === other.path && this.block.from === other.block.from && JSON.stringify(this.block.columns) === JSON.stringify(other.block.columns);
  }

  toDOM(view) {
    const host = view.dom.ownerDocument.createElement("div");
    const component = new Component();
    component.load();
    host.feComponent = component;
    this.plugin.renderColumns(host, this.block, this.path, component);
    const actions = host.createDiv({ cls: "fe-column-actions" });
    button(actions, "编辑分栏", "pencil", () => {
      view.dispatch({ selection: { anchor: Math.min(this.block.from + 1, view.state.doc.length) } });
      view.focus();
    });
    return host;
  }

  destroy(host) {
    host.feComponent?.unload();
  }

  ignoreEvent() {
    return true;
  }
}

module.exports = { findColumns, columnMarkdown, ColumnBlock };
