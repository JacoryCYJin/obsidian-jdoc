/** 返回目录树节点的监听键：文件夹或文稿目录优先用文件夹路径，普通文件用文件路径。 */
function watchKeyForNode(node) {
  return node?.folder?.path || node?.file?.path || "";
}

/** 判断指定文件路径是否落入任意已开启更新提醒的文件或目录范围内。 */
function isFileWatched(filePath, watchedKeys) {
  if (!filePath || !watchedKeys?.size) return false;
  if (watchedKeys.has(filePath)) return true;
  if (filePath.endsWith(".md") && watchedKeys.has(filePath.slice(0, -3))) return true;
  if (filePath.endsWith(".j-base") && watchedKeys.has(filePath.slice(0, -7))) return true;
  for (const key of watchedKeys) {
    if (key && filePath.startsWith(`${key}/`)) return true;
  }
  return false;
}

/** 收集节点自身及其子树内的全部文件对象。 */
function collectFilesUnderNode(node, out = []) {
  if (!node) return out;
  if (node.file) out.push(node.file);
  for (const child of node.children || []) {
    collectFilesUnderNode(child, out);
  }
  return out;
}

/** 扫描当前目录树中已监听且 mtime 晚于已读水位的文件路径集合。 */
function collectUnreadFilePaths(nodes, watchedKeys, seenMap = {}) {
  const unread = new Set();
  if (!watchedKeys?.size || !Array.isArray(nodes)) return unread;
  const walk = list => {
    for (const node of list) {
      if (node.file && isFileWatched(node.file.path, watchedKeys)) {
        const mtime = node.file.stat?.mtime || 0;
        const seen = seenMap[node.file.path] || 0;
        if (mtime > seen) unread.add(node.file.path);
      }
      if (node.children?.length) walk(node.children);
    }
  };
  walk(nodes);
  return unread;
}

/**
 * 自底向上计算当前视野内应当点亮未读圆点的节点 ID：
 * 自身未读必然点亮；子孙未读时仅在当前节点处于收起态才向上汇总显示，展开后自然下传给下一层。
 */
function computeUnreadBadgeIds(nodes, expandedSet, unreadPaths) {
  const badges = new Set();
  if (!unreadPaths?.size || !Array.isArray(nodes)) return badges;
  const visit = (node, visible) => {
    const ownUnread = !!node.file && unreadPaths.has(node.file.path);
    const expanded = !!expandedSet?.has(node.id);
    let childUnread = false;
    for (const child of node.children || []) {
      if (visit(child, visible && expanded)) childUnread = true;
    }
    if (visible && (ownUnread || (childUnread && !expanded))) {
      badges.add(node.id);
    }
    return ownUnread || childUnread;
  };
  for (const node of nodes) visit(node, true);
  return badges;
}

/** 清理被删除路径对应的监听记录与已读水位。 */
function pruneDeletedPath(watchedSet, seenMap, deletedPath) {
  if (!deletedPath) return false;
  let changed = false;
  const prefix = `${deletedPath}/`;
  for (const key of [...watchedSet]) {
    if (key === deletedPath || key.startsWith(prefix)) {
      watchedSet.delete(key);
      changed = true;
    }
  }
  if (seenMap) {
    for (const key of Object.keys(seenMap)) {
      if (key === deletedPath || key.startsWith(prefix)) {
        delete seenMap[key];
        changed = true;
      }
    }
  }
  return changed;
}

/** 迁移重命名或移动后的监听路径与已读水位。 */
function migrateRenamedPath(watchedSet, seenMap, oldPath, newPath) {
  if (!oldPath || !newPath || oldPath === newPath) return false;
  let changed = false;
  const oldPrefix = `${oldPath}/`;
  for (const key of [...watchedSet]) {
    if (key === oldPath) {
      watchedSet.delete(key);
      watchedSet.add(newPath);
      changed = true;
    } else if (key.startsWith(oldPrefix)) {
      watchedSet.delete(key);
      watchedSet.add(`${newPath}${key.slice(oldPath.length)}`);
      changed = true;
    }
  }
  if (seenMap) {
    for (const key of Object.keys(seenMap)) {
      if (key === oldPath) {
        seenMap[newPath] = seenMap[key];
        delete seenMap[key];
        changed = true;
      } else if (key.startsWith(oldPrefix)) {
        seenMap[`${newPath}${key.slice(oldPath.length)}`] = seenMap[key];
        delete seenMap[key];
        changed = true;
      }
    }
  }
  return changed;
}

module.exports = {
  watchKeyForNode,
  isFileWatched,
  collectFilesUnderNode,
  collectUnreadFilePaths,
  computeUnreadBadgeIds,
  pruneDeletedPath,
  migrateRenamedPath,
};
