function plainLine(source, document) {
  // Remove Markdown structure only for matching; the original source is never rewritten here.
  const stripped = source.replace(/^\s*(?:>\s*)+/, "")
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+)/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?<!\\)[*_`~]/g, "").replace(/\\(.)/g, "$1");
  const Parser = document?.defaultView?.DOMParser || globalThis.DOMParser;
  if (typeof Parser === "function") {
    const parsed = new Parser().parseFromString(stripped, "text/html");
    return (parsed.body?.textContent || "").replace(/\s+/g, "").trim();
  }
  return stripped.replace(/<[^>]*>/g, "").replace(/\s+/g, "").trim();
}

function editingLine(column, text, document) {
  const wanted = text.replace(/\s+/g, "").trim();
  const index = wanted ? column.lines.findIndex(line => plainLine(line, document) === wanted) : -1;
  const fallback = column.lines.findIndex(line => line.trim() && !/^\s*>?\s*\[!/.test(line));
  return column.lineStart + (index >= 0 ? index : Math.max(0, fallback));
}

function installColumnEditing(plugin, target, column, path, component) {
  component.registerDomEvent(target, "click", event => {
    if (event.button !== 0 || event.defaultPrevented || event.target.closest("a,button,input,textarea,.callout-icon,table")) return;
    if (target.ownerDocument.getSelection()?.toString()) return;
    const view = plugin.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view)
      .find(view => view.file?.path === path && view.getMode() === "source" && view.containerEl.contains(target));
    if (!view?.editor) return;
    const paragraph = event.target.closest("p,li,h1,h2,h3,h4,h5,h6");
    if (!paragraph || !target.contains(paragraph)) return;
    const editor = view.editor;
    const line = editingLine(column, paragraph.textContent || "", target.ownerDocument);
    const current = editor.getLine(line);
    if (current === undefined || !column.lines.includes(current)) return;
    const prefix = current.match(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+|\d+\.\s+)?(?:<[^>]+>)*/)?.[0].length || 0;
    event.preventDefault();
    event.stopPropagation();
    editor.setCursor({ line, ch: prefix });
    editor.focus();
  });
}

module.exports = { plainLine, editingLine, installColumnEditing };
