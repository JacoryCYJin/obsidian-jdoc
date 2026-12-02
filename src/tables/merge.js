const { MERGE_UP, MERGE_LEFT, isLeftMarker, tableAt, writeTable } = require("./model");

function ownerAt(rows, row, col) {
  while (row >= 0 && col >= 0) {
    const value = rows[row]?.[col];
    if (value === undefined) return null;
    if (value === MERGE_UP) row--;
    else if (isLeftMarker(value)) col--;
    else return [row, col];
  }
  return null;
}

function mergedAt(rows, row, col) {
  const origin = ownerAt(rows, row, col);
  if (!origin) return null;
  const [top, left] = origin;
  let right = left;
  let bottom = top;
  while (isLeftMarker(rows[top]?.[right + 1])) right++;
  while (rows[bottom + 1]?.[left] === MERGE_UP) bottom++;
  if (right === left && bottom === top) return null;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const owner = ownerAt(rows, y, x);
      if (!owner || owner[0] !== top || owner[1] !== left) return null;
    }
  }
  return [top, left, bottom, right];
}

function mergeCells(rows, [top, left, bottom, right]) {
  if (top === bottom && left === right || top === 0 && bottom > 0) return false;
  const values = [];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (rows[y]?.[x] === undefined || mergedAt(rows, y, x) ||
          rows[y][x] === MERGE_UP || isLeftMarker(rows[y][x])) return false;
      if (rows[y][x]) values.push(rows[y][x]);
    }
  }
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      rows[y][x] = y > top ? MERGE_UP : x > left ? MERGE_LEFT : values.join("<br>");
    }
  }
  return true;
}

function splitCell(rows, row, col) {
  const region = mergedAt(rows, row, col);
  if (!region) return false;
  const [top, left, bottom, right] = region;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (y !== top || x !== left) rows[y][x] = "";
    }
  }
  return true;
}

function moveCell(rows, row, col, direction) {
  const other = row + direction;
  if (row < 1 || other < 1 || rows[row]?.[col] === undefined || rows[other]?.[col] === undefined) return false;
  if (mergedAt(rows, row, col) || mergedAt(rows, other, col) ||
      [rows[row][col], rows[other][col]].some(value => value === MERGE_UP || isLeftMarker(value))) return false;
  [rows[row][col], rows[other][col]] = [rows[other][col], rows[row][col]];
  return true;
}

function updateTable(editor, table, edit) {
  const current = tableAt(editor, table.from.line);
  if (!current || current.from.line !== table.from.line ||
      JSON.stringify(current.model) !== JSON.stringify(table.model) || !edit(current.model.rows)) return false;
  editor.replaceRange(writeTable(current.model), current.from, current.to);
  return true;
}

module.exports = { mergeCells, splitCell, mergedAt, moveCell, updateTable };
