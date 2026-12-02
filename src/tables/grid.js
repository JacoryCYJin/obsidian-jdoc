const { Modal, Notice } = require("obsidian");
const { button } = require("../editor/button");
const { tableAt, writeTable } = require("./model");
const { mergeCells, splitCell, moveCell } = require("./merge");

class GridEditor extends Modal {
  constructor(app, editor, table) {
    super(app);
    this.editor = editor;
    this.table = table;
    this.selection = [];
  }

  onOpen() {
    this.setTitle("编辑表格");
    this.modalEl.addClass("fe-grid-modal");
    const bar = this.contentEl.createDiv({ cls: "fe-grid-actions" });
    const change = (name, icon, update) => button(bar, name, icon, () => {
      this.read();
      update();
      this.selection = [];
      this.draw();
    });
    change("添加行", "list-plus", () => this.rows.push(this.separator.map(() => "")));
    change("添加列", "columns-2", () => {
      this.separator.push("---");
      this.rows.forEach(row => row.push(""));
    });
    change("删除所选行", "rows-2", () => {
      const index = this.active?.[0];
      if (index > 0) this.rows.splice(index, 1);
    });
    change("删除所选列", "trash-2", () => {
      const index = this.active?.[1];
      if (index === undefined || this.separator.length === 1) return;
      this.separator.splice(index, 1);
      this.rows.forEach(row => row.splice(index, 1));
    });
    change("切换所选列对齐", "align-center", () => {
      const index = this.active?.[1];
      if (index === undefined) return;
      const alignments = ["---", ":---", ":---:", "---:"];
      this.separator[index] = alignments[(alignments.indexOf(this.separator[index]) + 1) % alignments.length];
    });
    change("单元格上移", "arrow-up", () => this.move(-1));
    change("单元格下移", "arrow-down", () => this.move(1));
    change("合并所选单元格", "combine", () => this.merge());
    change("拆分所选单元格", "split", () => this.split());
    this.contentEl.createEl("p", {
      cls: "fe-grid-info", text: "点击单元格定位。按住 Shift 再点另一个单元格选取合并范围。",
    });
    this.area = this.contentEl.createDiv({ cls: "fe-grid-scroll" });
    const footer = this.contentEl.createDiv({ cls: "fe-grid-footer" });
    button(footer, "取消", null, () => this.close());
    button(footer, "应用", null, () => this.apply()).addClass("mod-cta");
    const model = this.table?.model || { rows: [["", ""], ["", ""]], separator: ["---", "---"] };
    this.rows = model.rows.map(row => [...row]);
    this.separator = [...model.separator];
    this.draw();
  }

  draw() {
    this.area.empty();
    const alignments = this.separator.map(value => {
      if (value.startsWith(":") && value.endsWith(":")) return "居中";
      if (value.endsWith(":")) return "右对齐";
      return "左对齐";
    });
    this.inputs = this.rows.map((values, row) => {
      const strip = this.area.createDiv({ cls: "fe-grid-row" });
      return values.map((value, column) => {
        const input = strip.createEl("textarea", {
          attr: { rows: "2", "aria-label": `第 ${row + 1} 行，第 ${column + 1} 列，${alignments[column]}` },
        });
        input.value = value.replace(/<br\s*\/?\s*>/gi, "\n");
        input.addEventListener("focus", () => { this.active = [row, column]; });
        input.addEventListener("pointerdown", event => {
          if (event.shiftKey && this.selection.length) this.selection = [this.selection[0], [row, column]];
          else this.selection = [[row, column]];
          this.markSelection();
        });
        return input;
      });
    });
  }

  bounds() {
    if (!this.selection.length) return null;
    const [a, b = a] = this.selection;
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  }

  markSelection() {
    const [top, left, bottom, right] = this.bounds();
    this.inputs.forEach((row, y) => row.forEach((input, x) => {
      input.classList.toggle("is-selected", y >= top && y <= bottom && x >= left && x <= right);
    }));
  }

  read() {
    this.rows = this.inputs.map(row => row.map(input => input.value.replace(/(?<!\\)\|/g, "\\|").replace(/\r?\n/g, "<br>")));
  }

  merge() {
    const range = this.bounds();
    if (range && !mergeCells(this.rows, range)) new Notice("请选择同一区域内连续且未合并的单元格。");
  }

  split() {
    if (this.active) splitCell(this.rows, ...this.active);
  }

  move(direction) {
    if (this.active && !moveCell(this.rows, ...this.active, direction)) {
      new Notice("请选择可移动的正文单元格。");
    }
  }

  apply() {
    this.read();
    const markdown = writeTable(this);
    const { editor, table } = this;
    if (table) {
      const current = tableAt(editor, table.from.line);
      if (!current || current.from.line !== table.from.line ||
          JSON.stringify(current.model) !== JSON.stringify(table.model)) {
        new Notice("表格已变化，请关闭后重新打开编辑。");
        return;
      }
      editor.replaceRange(markdown, current.from, current.to);
    } else {
      editor.replaceSelection(`\n${markdown}\n`);
    }
    this.close();
    editor.focus();
  }
}

module.exports = { GridEditor };
