const { TFolder, TFile } = require("obsidian");

const COLLATOR = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function findInsideFolderNote(folder) {
  const mdName = `${folder.name}.md`;
  const baseName = `${folder.name}.j-base`;
  let baseMatch = null;
  let mdMatch = null;
  for (const child of folder.children || []) {
    if (!(child instanceof TFile)) continue;
    if (child.name === baseName) baseMatch = child;
    else if (child.name === mdName) mdMatch = child;
  }
  return baseMatch || mdMatch || null;
}

function parentKeyFor(folder) {
  return !folder || folder.isRoot() ? "" : folder.path;
}

function sortNodes(nodes, orderList) {
  if (!Array.isArray(orderList) || !orderList.length) {
    return nodes.sort((a, b) => {
      if ((a.kind === "folder") !== (b.kind === "folder")) return a.kind === "folder" ? -1 : 1;
      return COLLATOR.compare(a.name, b.name);
    });
  }
  const rank = new Map();
  orderList.forEach((key, index) => {
    if (!rank.has(key)) rank.set(key, index);
  });
  return nodes.sort((a, b) => {
    const ra = rank.has(a.sortKey) ? rank.get(a.sortKey) : (rank.has(a.name) ? rank.get(a.name) : Infinity);
    const rb = rank.has(b.sortKey) ? rank.get(b.sortKey) : (rank.has(b.name) ? rank.get(b.name) : Infinity);
    if (ra !== rb) return ra - rb;
    return COLLATOR.compare(a.name, b.name);
  });
}

const DEFAULT_HIDDEN = ["assets"];
const BACKUP_FILE_RE = /\.bak(?:-|$)/i;

function buildTreeNodes(folder, treeOrder = {}, mode = "wiki", hiddenNames = DEFAULT_HIDDEN) {
  const key = parentKeyFor(folder);
  const hidden = key === "" ? new Set(Array.isArray(hiddenNames) ? hiddenNames : DEFAULT_HIDDEN) : null;
  const rawChildren = (folder.children || []).filter(child => !child.name.startsWith(".") && !BACKUP_FILE_RE.test(child.name) && (!hidden || !hidden.has(child.name)));
  const nodes = [];

  if (mode === "folder") {
    for (const child of rawChildren) {
      if (child instanceof TFolder) {
        nodes.push({
          id: child.path,
          sortKey: child.name,
          parentKey: key,
          name: child.name,
          folder: child,
          file: null,
          kind: "folder",
          isFolderNote: false,
          folderNoteStyle: null,
          children: buildTreeNodes(child, treeOrder, mode),
        });
      } else if (child instanceof TFile) {
        const kind = child.extension === "j-base" ? "jbase" : child.extension === "md" ? "md" : "file";
        nodes.push({
          id: child.path,
          sortKey: child.name,
          parentKey: key,
          name: kind === "md" || kind === "jbase" ? child.basename : child.name,
          folder: null,
          file: child,
          kind,
          isFolderNote: false,
          folderNoteStyle: null,
          children: [],
        });
      }
    }
    return sortNodes(nodes, treeOrder[key]);
  }

  // Wiki mode: merge sibling (A.md / A.j-base + A/) or inside (A/A.md / A/A.j-base)
  const siblingFiles = new Map();
  for (const child of rawChildren) {
    if (!(child instanceof TFile)) continue;
    if (child.extension !== "md" && child.extension !== "j-base") continue;
    const prev = siblingFiles.get(child.basename);
    if (!prev || child.extension === "j-base") siblingFiles.set(child.basename, child);
  }
  const consumedPaths = new Set();

  for (const child of rawChildren) {
    if (!(child instanceof TFolder)) continue;
    let mainFile = siblingFiles.get(child.name) || null;
    let style = mainFile ? "sibling" : null;
    if (!mainFile) {
      mainFile = findInsideFolderNote(child);
      if (mainFile) style = "inside";
    }
    if (style === "sibling" && mainFile) consumedPaths.add(mainFile.path);
    const subNodes = buildTreeNodes(child, treeOrder, mode)
      .filter(item => !(style === "inside" && mainFile && item.file?.path === mainFile.path));
    const kind = mainFile ? (mainFile.extension === "j-base" ? "jbase" : "md") : "folder";
    nodes.push({
      id: child.path,
      sortKey: child.name,
      parentKey: key,
      name: child.name,
      folder: child,
      file: mainFile,
      kind,
      isFolderNote: !!mainFile,
      folderNoteStyle: style,
      children: subNodes,
    });
  }

  for (const child of rawChildren) {
    if (!(child instanceof TFile) || consumedPaths.has(child.path)) continue;
    const kind = child.extension === "j-base" ? "jbase" : child.extension === "md" ? "md" : "file";
    nodes.push({
      id: child.path,
      sortKey: child.name,
      parentKey: key,
      name: kind === "md" || kind === "jbase" ? child.basename : child.name,
      folder: null,
      file: child,
      kind,
      isFolderNote: false,
      folderNoteStyle: null,
      children: [],
    });
  }

  return sortNodes(nodes, treeOrder[key]);
}

function findNodeById(nodes, id) {
  for (const node of nodes) {
    if (node.id === id) return node;
    if (node.children.length) {
      const found = findNodeById(node.children, id);
      if (found) return found;
    }
  }
  return null;
}

function ancestorIdsForFile(nodes, filePath, trail = []) {
  for (const node of nodes) {
    if (node.file?.path === filePath) return trail;
    if (node.children.length) {
      const found = ancestorIdsForFile(node.children, filePath, [...trail, node.id]);
      if (found) return found;
    }
  }
  return null;
}

module.exports = {
  findInsideFolderNote,
  parentKeyFor,
  buildTreeNodes,
  findNodeById,
  ancestorIdsForFile,
};
