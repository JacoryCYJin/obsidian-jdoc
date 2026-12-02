const { findColumns } = require("./render");

function resizedWidths(widths, index, delta, available) {
  const total = widths.reduce((sum, value) => sum + value, 0);
  const next = widths.map(value => value / total * 100);
  const pair = next[index] + next[index + 1];
  const minimum = Math.min(80 / available * 100, pair * 0.35);
  next[index] = Math.max(minimum, Math.min(pair - minimum, next[index] + delta / available * 100));
  next[index + 1] = pair - next[index];
  return next;
}

function replaceWidths(source, block, widths) {
  const current = findColumns(source).find(item => item.start === block.start);
  if (!current || JSON.stringify(current.columns) !== JSON.stringify(block.columns)) return null;
  const lines = source.split("\n");
  let index = 0;
  for (let line = current.start + 1; line < current.end; line++) {
    if (/^\s*%%\s*col-break(?:\s*:.*?)?\s*%%\s*$/.test(lines[line])) {
      lines[line] = lines[line].replace(/col-break(?:\s*:\s*[\d.]+%?)?/, `col-break:${Number(widths[index++].toFixed(4))}`);
    }
  }
  return index === widths.length ? lines.join("\n") : null;
}

function installColumnResizers(plugin, layout, block, path, component) {
  const original = block.columns.map(column => column.width);
  const columns = [...layout.children];
  const handles = [];
  let drag = null;
  const place = () => {
    const bounds = layout.getBoundingClientRect();
    handles.forEach((handle, index) => {
      const left = columns[index].getBoundingClientRect();
      const right = columns[index + 1].getBoundingClientRect();
      handle.style.left = `${(left.right + right.left) / 2 - bounds.left}px`;
    });
  };
  const show = widths => {
    layout.style.gridTemplateColumns = widths.map(width => `minmax(0, ${width}fr)`).join(" ");
    place();
  };
  const save = async widths => {
    try {
      const view = plugin.app.workspace.getLeavesOfType("markdown")
        .map(leaf => leaf.view).find(view => view.file?.path === path && view.getMode() === "source");
      if (view?.editor) {
        const editor = view.editor;
        const source = editor.getValue();
        const updated = replaceWidths(source, block, widths);
        if (updated === null) throw new Error("分栏内容已变化，请重新拖动。");
        const before = source.split("\n");
        const after = updated.split("\n");
        editor.replaceRange(after.slice(block.start, block.end + 1).join("\n"),
          { line: block.start, ch: 0 }, { line: block.end, ch: before[block.end].length });
      } else {
        const file = plugin.app.vault.getAbstractFileByPath(path);
        if (!file) throw new Error("找不到当前笔记。");
        await plugin.app.vault.process(file, source => {
          const updated = replaceWidths(source, block, widths);
          if (updated === null) throw new Error("分栏内容已变化，请重新拖动。");
          return updated;
        });
      }
    } catch (error) {
      show(original);
      const { Notice } = require("obsidian");
      new Notice(error.message);
    }
  };
  for (let index = 0; index < columns.length - 1; index++) {
    const handle = layout.createDiv({ cls: "fe-column-resizer", attr: {
      role: "separator", tabindex: "0", "aria-orientation": "vertical",
      "aria-label": `调整第 ${index + 1} 和第 ${index + 2} 栏宽度`,
    } });
    handles.push(handle);
    component.registerDomEvent(handle, "pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const gap = parseFloat(getComputedStyle(layout).columnGap) || 0;
      drag = { pointer: event.pointerId, start: event.clientX, available: Math.max(1,
        layout.getBoundingClientRect().width - gap * (columns.length - 1)), widths: original };
      handle.setPointerCapture(event.pointerId);
      layout.classList.add("fe-columns-resizing");
    });
    component.registerDomEvent(handle, "pointermove", event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      event.preventDefault();
      drag.widths = resizedWidths(original, index, event.clientX - drag.start, drag.available);
      show(drag.widths);
    });
    const finish = event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      const value = drag;
      drag = null;
      layout.classList.remove("fe-columns-resizing");
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      if (event.type === "pointercancel") show(original);
      else if (Math.abs(event.clientX - value.start) > 1) void save(value.widths);
    };
    component.registerDomEvent(handle, "pointerup", finish);
    component.registerDomEvent(handle, "pointercancel", finish);
    component.registerDomEvent(handle, "keydown", event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const width = Math.max(1, layout.getBoundingClientRect().width);
      const next = resizedWidths(original, index, (event.key === "ArrowLeft" ? -1 : 1) * width * 0.02, width);
      show(next);
      void save(next);
    });
  }
  const observer = new ResizeObserver(place);
  observer.observe(layout);
  columns.forEach(column => observer.observe(column));
  component.register(() => observer.disconnect());
  place();
}

module.exports = { resizedWidths, replaceWidths, installColumnResizers };
