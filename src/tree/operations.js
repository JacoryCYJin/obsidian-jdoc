const { Notice, TFolder, normalizePath } = require("obsidian");
const { buildTreeNodes, parentKeyFor } = require("./model");

const INVALID_FILENAME_RE = /[\\/:*?"<>|]/;

function safeParentKey(folder) {
  if (!folder || folder.path === "/" || folder.path === "" || folder.isRoot?.()) return "";
  return folder.path || "";
}

function migratePageWidths(plugin, oldPath, newPath, isFolderPrefix = false) {
  const pageWidths = plugin?.data?.pageWidths;
  if (!pageWidths || !oldPath || !newPath || oldPath === newPath) return false;
  let changed = false;
  if (Object.prototype.hasOwnProperty.call(pageWidths, oldPath)) {
    pageWidths[newPath] = pageWidths[oldPath];
    delete pageWidths[oldPath];
    changed = true;
  }
  if (isFolderPrefix) {
    const prefix = `${oldPath}/`;
    for (const key of Object.keys(pageWidths)) {
      if (key.startsWith(prefix)) {
        pageWidths[`${newPath}/${key.slice(prefix.length)}`] = pageWidths[key];
        delete pageWidths[key];
        changed = true;
      }
    }
  }
  return changed;
}

function readSiblingKeys(app, plugin, parentKey, mode = "wiki") {
  const treeOrder = ensureTreeOrder(plugin);
  const parentFolder = parentKey ? app.vault.getAbstractFileByPath?.(parentKey) : app.vault.getRoot?.();
  if (parentFolder instanceof TFolder) {
    return currentSiblingOrder(app, plugin, parentKey, mode);
  }
  return Array.isArray(treeOrder[parentKey]) ? [...treeOrder[parentKey]] : null;
}

function updateTreeOrderAfterRename(plugin, parentKey, siblingsBefore, oldSortKey, newSortKey, oldFolderPath, newFolderPath) {
  if (!plugin?.data) return false;
  const treeOrder = ensureTreeOrder(plugin);
  let changed = false;
  if (oldFolderPath && newFolderPath && oldFolderPath !== newFolderPath
    && Object.prototype.hasOwnProperty.call(treeOrder, oldFolderPath)) {
    treeOrder[newFolderPath] = treeOrder[oldFolderPath];
    delete treeOrder[oldFolderPath];
    changed = true;
  }
  if (Array.isArray(siblingsBefore) && oldSortKey && newSortKey) {
    const nextSiblings = siblingsBefore.map(k => (k === oldSortKey ? newSortKey : k));
    treeOrder[parentKey] = [...new Set(nextSiblings)];
    changed = true;
  }
  return changed;
}

function resolveFolderNoteForFile(app, file) {
  const parentKey = safeParentKey(file.parent);
  if (file.extension === "md" || file.extension === "j-base") {
    const siblingFolder = app.vault.getAbstractFileByPath?.(joinPath(parentKey, file.basename));
    if (siblingFolder instanceof TFolder) {
      return {
        isFolderNote: true,
        folderNoteStyle: "sibling",
        folder: siblingFolder,
        parentKey,
        sortKey: siblingFolder.name,
      };
    }
    if (file.parent instanceof TFolder && !file.parent.isRoot?.() && file.parent.name === file.basename) {
      const outerParentKey = safeParentKey(file.parent.parent);
      const outerMd = app.vault.getAbstractFileByPath?.(joinPath(outerParentKey, `${file.parent.name}.md`));
      const outerBase = app.vault.getAbstractFileByPath?.(joinPath(outerParentKey, `${file.parent.name}.j-base`));
      if (!outerMd && !outerBase) {
        return {
          isFolderNote: true,
          folderNoteStyle: "inside",
          folder: file.parent,
          parentKey: outerParentKey,
          sortKey: file.parent.name,
        };
      }
    }
  }
  return {
    isFolderNote: false,
    folderNoteStyle: null,
    folder: null,
    parentKey,
    sortKey: file.name,
  };
}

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

async function performRename(app, plugin, target, clean, mode = "wiki") {
  const { isFolderNote, folderNoteStyle, folder, file, parentKey, sortKey, kind } = target;
  const siblingsBefore = readSiblingKeys(app, plugin, parentKey, mode);

  if (isFolderNote && folder && file) {
    const oldFolderPath = folder.path;
    const oldFilePath = file.path;
    const newFolderPath = joinPath(parentKey, clean);
    const ext = file.extension ? `.${file.extension}` : "";
    const newFilePath = folderNoteStyle === "sibling"
      ? joinPath(parentKey, `${clean}${ext}`)
      : joinPath(oldFolderPath, `${clean}${ext}`);
    const finalFilePath = folderNoteStyle === "sibling"
      ? newFilePath
      : joinPath(newFolderPath, `${clean}${ext}`);
    const existingFolder = app.vault.getAbstractFileByPath?.(newFolderPath);
    const existingFile = app.vault.getAbstractFileByPath?.(finalFilePath);
    if ((existingFolder && existingFolder !== folder) || (existingFile && existingFile !== file)) {
      new Notice(`已存在同名项目「${clean}」。`);
      return { ok: false, renamed: false, reason: "duplicate" };
    }
    try {
      if (folderNoteStyle === "sibling") {
        await app.fileManager.renameFile(folder, newFolderPath);
        await app.fileManager.renameFile(file, newFilePath);
      } else {
        await app.fileManager.renameFile(file, newFilePath);
        await app.fileManager.renameFile(folder, newFolderPath);
      }
    } catch (error) {
      new Notice("重命名失败：" + error.message);
      return { ok: false, renamed: false, reason: "error", error };
    }
    const orderChanged = updateTreeOrderAfterRename(plugin, parentKey, siblingsBefore, sortKey, clean, oldFolderPath, newFolderPath);
    const widthFolderChanged = migratePageWidths(plugin, oldFolderPath, newFolderPath, true);
    const widthFileChanged = migratePageWidths(plugin, oldFilePath, finalFilePath, false);
    if ((orderChanged || widthFolderChanged || widthFileChanged) && typeof plugin?.saveData === "function") {
      await plugin.saveData(plugin.data);
    }
    return { ok: true, renamed: true, reason: "renamed", oldPath: oldFilePath, newPath: finalFilePath };
  }

  if (folder) {
    const oldFolderPath = folder.path;
    const newFolderPath = joinPath(parentKey, clean);
    const existing = app.vault.getAbstractFileByPath?.(newFolderPath);
    if (existing && existing !== folder) {
      new Notice(`已存在同名文件夹「${clean}」。`);
      return { ok: false, renamed: false, reason: "duplicate" };
    }
    try {
      await app.fileManager.renameFile(folder, newFolderPath);
    } catch (error) {
      new Notice("重命名失败：" + error.message);
      return { ok: false, renamed: false, reason: "error", error };
    }
    const orderChanged = updateTreeOrderAfterRename(plugin, parentKey, siblingsBefore, sortKey, clean, oldFolderPath, newFolderPath);
    const widthChanged = migratePageWidths(plugin, oldFolderPath, newFolderPath, true);
    if ((orderChanged || widthChanged) && typeof plugin?.saveData === "function") {
      await plugin.saveData(plugin.data);
    }
    return { ok: true, renamed: true, reason: "renamed", oldPath: oldFolderPath, newPath: newFolderPath };
  }

  if (file) {
    const oldFilePath = file.path;
    const ext = file.extension ? `.${file.extension}` : "";
    const newFileName = kind === "md" || kind === "jbase" ? `${clean}${ext}` : clean;
    const newFilePath = joinPath(parentKey, newFileName);
    const existing = app.vault.getAbstractFileByPath?.(newFilePath);
    if (existing && existing !== file) {
      new Notice(`已存在同名文件「${newFileName}」。`);
      return { ok: false, renamed: false, reason: "duplicate" };
    }
    try {
      await app.fileManager.renameFile(file, newFilePath);
    } catch (error) {
      new Notice("重命名失败：" + error.message);
      return { ok: false, renamed: false, reason: "error", error };
    }
    const orderChanged = updateTreeOrderAfterRename(plugin, parentKey, siblingsBefore, sortKey, newFileName, null, null);
    const widthChanged = migratePageWidths(plugin, oldFilePath, newFilePath, false);
    if ((orderChanged || widthChanged) && typeof plugin?.saveData === "function") {
      await plugin.saveData(plugin.data);
    }
    return { ok: true, renamed: true, reason: "renamed", oldPath: oldFilePath, newPath: newFilePath };
  }

  return { ok: false, renamed: false, reason: "invalid" };
}

async function renameFileFromTitle(app, plugin, file, nextBaseName) {
  if (!file) return { ok: false, renamed: false, reason: "invalid" };
  const trimmed = String(nextBaseName ?? "").trim();
  if (!trimmed) return { ok: true, renamed: false, reason: "empty" };
  if (INVALID_FILENAME_RE.test(trimmed) || trimmed === "." || trimmed === "..") {
    new Notice('文件名不能包含 \\ / : * ? " < > | 等字符。');
    return { ok: false, renamed: false, reason: "invalid" };
  }
  if (trimmed === file.basename) return { ok: true, renamed: false, reason: "unchanged" };
  const info = resolveFolderNoteForFile(app, file);
  const kind = file.extension === "j-base" ? "jbase" : file.extension === "md" ? "md" : "file";
  return performRename(app, plugin, { ...info, file, kind }, trimmed, "wiki");
}

async function renameTreeNode(app, plugin, node, nextBaseName, mode = "wiki") {
  const clean = String(nextBaseName ?? "").trim().replace(INVALID_FILENAME_RE, "");
  if (!clean || clean === node.name) return false;
  const result = await performRename(app, plugin, {
    isFolderNote: node.isFolderNote,
    folderNoteStyle: node.folderNoteStyle,
    folder: node.folder,
    file: node.file,
    parentKey: node.parentKey,
    sortKey: node.sortKey,
    kind: node.kind,
  }, clean, mode);
  return result.renamed;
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
  renameFileFromTitle,
  deleteTreeNode,
  convertFolderToWikiDoc,
  upgradeLeafToFolderNote,
};
