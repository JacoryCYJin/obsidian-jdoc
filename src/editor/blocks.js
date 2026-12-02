const { Notice } = require("obsidian");

function blockAt(lines, index) {
  if (!lines[index]?.trim()) return null;
  let start = index;
  let end = index;
  while (start > 0 && lines[start - 1].trim()) start--;
  while (end + 1 < lines.length && lines[end + 1].trim()) end++;
  return [start, end];
}

function moveBlock(editor, direction) {
  const lines = editor.getValue().split("\n");
  const anchor = editor.getCursor("anchor");
  const head = editor.getCursor("head");
  const source = blockAt(lines, head.line);
  if (!source || anchor.line < source[0] || anchor.line > source[1]) {
    new Notice("请把光标或选区放在一个段落内。");
    return;
  }

  const [start, end] = source;
  let next = direction < 0 ? start - 1 : end + 1;
  while (next >= 0 && next < lines.length && !lines[next].trim()) next += direction;
  const neighbor = blockAt(lines, next);
  if (!neighbor) return;

  const [first, second] = direction < 0 ? [neighbor, source] : [source, neighbor];
  const front = lines.slice(first[0], first[1] + 1);
  const separator = lines.slice(first[1] + 1, second[0]);
  const back = lines.slice(second[0], second[1] + 1);
  // Keep delimited blocks with internal blank lines intact.
  if ([...front, ...back].some(line => /^\s*(?:```|~~~|%%\s*col-|---\s*$)/.test(line))) {
    new Notice("请在普通段落中使用块移动。");
    return;
  }
  const offset = direction < 0 ? first[0] - start : back.length + separator.length;
  const move = pos => ({ line: pos.line + offset, ch: pos.ch });
  editor.replaceRange(
    [...back, ...separator, ...front].join("\n"),
    { line: first[0], ch: 0 },
    { line: second[1], ch: lines[second[1]].length },
  );
  editor.setSelection(move(anchor), move(head));
}

module.exports = { moveBlock };
