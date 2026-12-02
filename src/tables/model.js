

const MERGE_UP = "^^";
const MERGE_LEFT = "<";
const isLeftMarker = value => value === MERGE_LEFT || value === ">>";
function tableRows(source) {
  const lines = source.trim().split("\n");
  if (lines.length < 2) return null;
  const cells = line => {
    const text = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
    return text.split(/(?<!\\)\|/).map(value => value.trim());
  };
  const separator = cells(lines[1]);
  const header = cells(lines[0]);
  if (separator.length !== header.length || !separator.every(cell => /^:?-{2,}:?$/.test(cell))) return null;
  return {
    rows: [header, ...lines.slice(2).map(cells)].map(row => header.map((_, index) => row[index] ?? "")),
    separator,
  };
}

function writeTable({ rows, separator }) {
  const row = values => "| " + values.join(" | ") + " |";
  return [row(rows[0]), row(separator), ...rows.slice(1).map(row)].join("\n");
}

function tableAt(editor, line = editor.getCursor().line) {
  const isRow = line => /^\s*\|/.test(editor.getLine(line) || "");
  let start = line;
  if (!isRow(start)) return null;
  let end = start;
  while (start > 0 && isRow(start - 1)) start--;
  while (end + 1 < editor.lineCount() && isRow(end + 1)) end++;
  const from = { line: start, ch: 0 };
  const to = { line: end, ch: editor.getLine(end).length };
  const source = editor.getRange(from, to);
  const model = tableRows(source);
  return model && { from, to, model };
}
function tableKey(table, path) {
  const serialized = Array.from(table.rows).slice(0, 4)
    .map(row => Array.from(row.cells).map(marker).join("|")).join("\n");
  let hash = 2166136261;
  for (let offset = 0; offset < serialized.length; offset++) {
    hash = Math.imul(hash ^ serialized.charCodeAt(offset), 16777619);
  }
  return `${path}:${(hash >>> 0).toString(36)}`;
}

function marker(cell) {
  const rendered = cell.querySelector(":scope > .table-cell-wrapper:not([data-ignore-swipe])");
  return (rendered?.textContent ?? cell.textContent).trim();
}

function tableSpans(table) {
  const grid = [];
  const used = new Map();
  const covered = [];
  for (const row of table.rows) {
    const y = grid.length;
    grid.push([]);
    for (const cell of row.cells) {
      const x = grid[y].length;
      const text = marker(cell);
      const owner = text === MERGE_UP ? grid[y - 1]?.[x] :
        isLeftMarker(text) ? grid[y][x - 1] : undefined;
      const origin = owner || cell;
      grid[y].push(origin);
      if (!used.has(origin)) used.set(origin, { x, y, right: x, bottom: y, count: 0 });
      const span = used.get(origin);
      span.right = Math.max(span.right, x);
      span.bottom = Math.max(span.bottom, y);
      span.count++;
      if (owner) covered.push({ cell, origin });
    }
  }
  const spans = [...used.entries()].filter(([, span]) => {
    const area = (span.right - span.x + 1) * (span.bottom - span.y + 1);
    return span.count > 1 && area === span.count;
  });
  const valid = new Set(spans.map(([cell]) => cell));
  return { spans, covered: covered.filter(({ origin }) => valid.has(origin)) };
}

module.exports = { MERGE_UP, MERGE_LEFT, isLeftMarker, tableRows, writeTable, tableAt, tableKey, marker, tableSpans };
