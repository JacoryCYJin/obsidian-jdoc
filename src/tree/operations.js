const { Notice, TFolder, normalizePath } = require("obsidian");
const { buildTreeNodes, parentKeyFor } = require("./model");

function joinPath(dir, name) {
  return dir ? normalizePath(`${dir}/${name}`) : normalizePath(name);
}

function isDescendantPath(parentPath, candidatePath) {
  if (!parentPath) return false;
  return candidatePath === parentPath || candidatePath.startsWith(`${parentPath}/`);
}

function createEmptyJBaseContent(name) {
  const now = Date.now().toString(36);
  return JSON.stringify({
    version: 2,
    id: `base_${now}_1`,
    name,
    activeTableId: `tbl_${now}_1`,
    tables: [{
      version: 1,
      id: `tbl_${now}_1`,
      name: "数据表",
      primaryFieldId: "title",
      fields: [
        { id: "title", name: "标题", type: "text", width: 240, options: [] },
        {
          id: "status",
          name: "状态",
          type: "singleSelect",
          width: 140,
          options: [
            { id: "todo", name: "未开始", color: "gray" },
            { id: "doing", name: "进行中", color: "blue" },
            { id: "done", name: "已完成", color: "green" },
          ],
        },
      ],
      rows: [],
      views: [{ id: "grid", name: "表格视图", type: "grid", groupBy: "", filter: null, sort: null, search: "", rowHeight: "low" }],
      activeViewId: "grid",
    }],
  }, null, 2) + "\n";
}

function ensureTreeOrder(plugin) {
  plugin.data.treeOrder ||= {};
  return plugin.data.treeOrder;
}

function currentSiblingOrder(app, plugin, parentPath, mode = "wiki") {
  const folder = parentPath ? app.vault.getAbstractFileByPath(parentPath) : app.vault.getRoot();
  if (!(folder instanceof TFolder)) return [];
  const treeOrder = ensureTreeOrder(plugin);
  return buildTreeNodes(folder, treeOrder, mode).map(node => node.sortKey);
}

async function saveOrderForParent(plugin, parentPath, keys) {
  const treeOrder = ensureTreeOrder(plugin);
  treeOrder[parentPath] = [...new Set(keys)];
  await plugin.saveData(plugin.data);
}

// Sibling Folder Note upgrade: keep A.md / A.j-base in place, create sibling folder A/
async function upgradeLeafToFolderNote(app, plugin, targetNode) {
  if (targetNode.folder) return targetNode.folder;
  const file = targetNode.file;
  if (!file) throw new Error("目标节点无效。");
  const parentPath = parentKeyFor(file.parent);
  const folderName = file.basename;
  const folderPath = joinPath(parentPath, folderName);
  const existing = app.vault.getAbstractFileByPath(folderPath);
  if (existing && !(existing instanceof TFolder)) {
    throw new Error(`已存在同名文件「${folderPath}」，无法创建文件夹。`);
  }
  const siblings = currentSiblingOrder(app, plugin, parentPath, "wiki");
  if (!existing) await app.vault.createFolder(folderPath);
  const nextSiblings = siblings.map(key => (key === targetNode.sortKey ? folderName : key));
  await saveOrderForParent(plugin, parentPath, nextSiblings);
  return app.vault.getAbstractFileByPath(folderPath);
}

async function convertFolderToWikiDoc(app, plugin, folderNode) {
  if (!folderNode.folder) return null;
  if (folderNode.file) return folderNode.file;
  const parentPath = folderNode.parentKey;
  const filePath = joinPath(parentPath, `${folderNode.folder.name}.md`);
  const existing = app.vault.getAbstractFileByPath(filePath);
  if (existing) return existing;
  return app.vault.create(filePath, "");
}

async function moveAbstractItems(app, sourceNode, destParentKey) {
  if (sourceNode.folderNoteStyle === "sibling" && sourceNode.folder && sourceNode.file) {
    const destFolderPath = joinPath(destParentKey, sourceNode.folder.name);
    const destFilePath = joinPath(destParentKey, sourceNode.file.name);
    if (app.vault.getAbstractFileByPath(destFolderPath) || app.vault.getAbstractFileByPath(destFilePath)) {
      new Notice(`目标位置已存在同名项目「${sourceNode.name}」。`);
      return false;
    }
    await app.fileManager.renameFile(sourceNode.folder, destFolderPath);
    await app.fileManager.renameFile(sourceNode.file, destFilePath);
    return true;
  }
  const sourceItem = sourceNode.folder || sourceNode.file;
  if (!sourceItem) return false;
  const destPath = joinPath(destParentKey, sourceItem.name);
  if (app.vault.getAbstractFileByPath(destPath)) {
    new Notice(`目标位置已存在「${sourceItem.name}」。`);
    return false;
  }
  await app.fileManager.renameFile(sourceItem, destPath);
  return true;
}

async function moveNode(app, plugin, sourceNode, targetNode, position, mode = "wiki") {
  if (!sourceNode || !targetNode || sourceNode.id === targetNode.id) return null;
  if (mode === "folder" && position === "inside" && !targetNode.folder) return null;

  if (sourceNode.folder) {
    const targetPath = position === "inside" && targetNode.folder ? targetNode.folder.path : targetNode.parentKey;
    if (isDescendantPath(sourceNode.folder.path, targetPath)) {
      new Notice("不能将节点移动到自身或其子节点下。");
      return null;
    }
  }

  const treeOrder = ensureTreeOrder(plugin);

  if (position === "inside") {
    const destFolder = targetNode.folder || await upgradeLeafToFolderNote(app, plugin, targetNode);
    const destParentKey = parentKeyFor(destFolder);
    const sourceParentKey = sourceNode.parentKey;

    if (sourceParentKey !== destParentKey) {
      const oldSiblings = currentSiblingOrder(app, plugin, sourceParentKey, mode).filter(k => k !== sourceNode.sortKey);
      const destSiblings = currentSiblingOrder(app, plugin, destParentKey, mode).filter(k => k !== sourceNode.sortKey);
      const moved = await moveAbstractItems(app, sourceNode, destParentKey);
      if (!moved) return null;
      treeOrder[sourceParentKey] = oldSiblings;
      treeOrder[destParentKey] = [...destSiblings, sourceNode.sortKey];
      await plugin.saveData(plugin.data);
    }
    return { expandedId: destFolder.path };
  }

  // position === "before" | "after"
  const destParentKey = targetNode.parentKey;
  const sourceParentKey = sourceNode.parentKey;

  if (sourceParentKey === destParentKey) {
    const siblings = currentSiblingOrder(app, plugin, destParentKey, mode).filter(k => k !== sourceNode.sortKey);
    const targetIdx = siblings.indexOf(targetNode.sortKey);
    const insertIdx = targetIdx < 0 ? siblings.length : position === "before" ? targetIdx : targetIdx + 1;
    siblings.splice(insertIdx, 0, sourceNode.sortKey);
    await saveOrderForParent(plugin, destParentKey, siblings);
    return { expandedId: null };
  }

  const oldSiblings = currentSiblingOrder(app, plugin, sourceParentKey, mode).filter(k => k !== sourceNode.sortKey);
  const destSiblings = currentSiblingOrder(app, plugin, destParentKey, mode).filter(k => k !== sourceNode.sortKey);
  const targetIdx = destSiblings.indexOf(targetNode.sortKey);
  const insertIdx = targetIdx < 0 ? destSiblings.length : position === "before" ? targetIdx : targetIdx + 1;
  const moved = await moveAbstractItems(app, sourceNode, destParentKey);
  if (!moved) return null;
  destSiblings.splice(insertIdx, 0, sourceNode.sortKey);
  treeOrder[sourceParentKey] = oldSiblings;
  treeOrder[destParentKey] = destSiblings;
  await plugin.saveData(plugin.data);
  return { expandedId: null };
}

async function createChildItem(app, plugin, parentNode, kind = "md", mode = "wiki") {
  let destFolder;
  if (!parentNode) {
    destFolder = app.vault.getRoot();
  } else if (parentNode.folder) {
    destFolder = parentNode.folder;
  } else if (mode === "wiki") {
    destFolder = await upgradeLeafToFolderNote(app, plugin, parentNode);
  } else {
    destFolder = parentNode.file?.parent || app.vault.getRoot();
  }
  const destKey = parentKeyFor(destFolder);
  const isFolder = kind === "folder";
  const baseTitle = isFolder ? "未命名文件夹" : kind === "jbase" ? "未命名多维表格" : "未命名文档";
  const ext = isFolder ? "" : kind === "jbase" ? ".j-base" : ".md";
  let name = `${baseTitle}${ext}`;
  let idx = 1;
  while (app.vault.getAbstractFileByPath(joinPath(destKey, name)) ||
    (isFolder && [".md", ".j-base"].some(suffix => app.vault.getAbstractFileByPath(joinPath(destKey, name + suffix))))) {
    name = `${baseTitle} ${idx++}${ext}`;
  }
  const fullPath = joinPath(destKey, name);
  const siblings = currentSiblingOrder(app, plugin, destKey, mode);
  if (isFolder) {
    const folder = await app.vault.createFolder(fullPath);
    await saveOrderForParent(plugin, destKey, [...siblings, name]);
    return { folder, expandedId: destKey || null };
  }
  const content = kind === "jbase" ? createEmptyJBaseContent(name.slice(0, -ext.length)) : "";
  const file = await app.vault.create(fullPath, content);
  await saveOrderForParent(plugin, destKey, [...siblings, name]);
  return { file, expandedId: destKey || null };
}

async function renameTreeNode(app, plugin, node, nextBaseName, mode = "wiki") {
  const clean = nextBaseName.trim().replace(/[\\/:*?"<>|]/g, "");
  if (!clean || clean === node.name) return false;
  const parentKey = node.parentKey;
  const siblings = currentSiblingOrder(app, plugin, parentKey, mode);

  if (node.isFolderNote && node.folder && node.file) {
    const newFolderPath = joinPath(parentKey, clean);
    const ext = `.${node.file.extension}`;
    const newFilePath = node.folderNoteStyle === "sibling"
      ? joinPath(parentKey, `${clean}${ext}`)
      : joinPath(node.folder.path, `${clean}${ext}`);
    if (app.vault.getAbstractFileByPath(newFolderPath) || app.vault.getAbstractFileByPath(newFilePath)) {
      new Notice(`已存在同名项目「${clean}」。`);
      return false;
    }
    if (node.folderNoteStyle === "sibling") {
      await app.fileManager.renameFile(node.folder, newFolderPath);
      await app.fileManager.renameFile(node.file, newFilePath);
    } else {
      await app.fileManager.renameFile(node.file, newFilePath);
      await app.fileManager.renameFile(node.folder, newFolderPath);
    }
    const treeOrder = ensureTreeOrder(plugin);
    if (treeOrder[node.folder.path]) {
      treeOrder[newFolderPath] = treeOrder[node.folder.path];
      delete treeOrder[node.folder.path];
    }
    await saveOrderForParent(plugin, parentKey, siblings.map(k => (k === node.sortKey ? clean : k)));
    return true;
  }

  if (node.folder) {
    const newFolderPath = joinPath(parentKey, clean);
    if (app.vault.getAbstractFileByPath(newFolderPath)) {
      new Notice(`已存在同名文件夹「${clean}」。`);
      return false;
    }
    await app.fileManager.renameFile(node.folder, newFolderPath);
    const treeOrder = ensureTreeOrder(plugin);
    if (treeOrder[node.folder.path]) {
      treeOrder[newFolderPath] = treeOrder[node.folder.path];
      delete treeOrder[node.folder.path];
    }
    await saveOrderForParent(plugin, parentKey, siblings.map(k => (k === node.sortKey ? clean : k)));
    return true;
  }

  if (node.file) {
    const ext = node.file.extension ? `.${node.file.extension}` : "";
    const newFileName = node.kind === "md" || node.kind === "jbase" ? `${clean}${ext}` : clean;
    const newFilePath = joinPath(parentKey, newFileName);
    if (app.vault.getAbstractFileByPath(newFilePath)) {
      new Notice(`已存在同名文件「${newFileName}」。`);
      return false;
    }
    await app.fileManager.renameFile(node.file, newFilePath);
    await saveOrderForParent(plugin, parentKey, siblings.map(k => (k === node.sortKey ? newFileName : k)));
    return true;
  }
  return false;
}

async function deleteTreeNode(app, node) {
  if (node.folderNoteStyle === "sibling" && node.folder && node.file) {
    await app.vault.trash(node.file, true);
    await app.vault.trash(node.folder, true);
    return;
  }
  const target = node.folder || node.file;
  if (target) await app.vault.trash(target, true);
}

module.exports = {
  moveNode,
  createChildItem,
  renameTreeNode,
  deleteTreeNode,
  convertFolderToWikiDoc,
  upgradeLeafToFolderNote,
};
