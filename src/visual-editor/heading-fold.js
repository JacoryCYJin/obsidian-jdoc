const { Extension } = require('@tiptap/core');
const { Plugin, PluginKey, TextSelection } = require('@tiptap/pm/state');
const { Decoration, DecorationSet } = require('@tiptap/pm/view');
const { createSvgElement } = require('./svg');

const FOLD_KEY = new PluginKey('feHeadingFold');

function storageKey(sourcePath) {
  return sourcePath ? `jdoc:heading-fold:${sourcePath}` : '';
}

function loadFolded(app, sourcePath) {
  const key = storageKey(sourcePath);
  if (!key || typeof app?.loadLocalStorage !== 'function') return new Set();
  try {
    const raw = app.loadLocalStorage(key);
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return new Set(Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveFolded(app, sourcePath, set) {
  const key = storageKey(sourcePath);
  if (!key || typeof app?.saveLocalStorage !== 'function') return;
  try {
    app.saveLocalStorage(key, set.size ? [...set] : null);
  } catch { /* Ignore storage quota errors while preserving in-memory folding. */ }
}

function findFoldScopeEnd(doc, headingPos) {
  const $pos = doc.resolve(headingPos);
  const parent = $pos.parent;
  const startIndex = $pos.index();
  const headingNode = parent.child(startIndex);
  const targetLevel = headingNode.attrs.level || 1;
  let end = headingPos + headingNode.nodeSize;
  for (let i = startIndex + 1; i < parent.childCount; i++) {
    const child = parent.child(i);
    if (child.type.name === 'heading' && (child.attrs.level || 1) <= targetLevel) break;
    end += child.nodeSize;
  }
  return { headingNode, end };
}

function createFoldButton(key, isFolded, headingPos, editorView) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `fe-rich-heading-fold clickable-icon${isFolded ? ' is-folded' : ''}`;
  btn.contentEditable = 'false';
  btn.tabIndex = -1;
  btn.setAttribute('aria-label', isFolded ? '展开标题' : '收起标题');
  btn.setAttribute('aria-expanded', String(!isFolded));
  btn.title = isFolded ? '展开' : '收起';
  btn.appendChild(createSvgElement(btn.ownerDocument, { viewBox: '0 0 12 12', width: 12, height: 12, 'aria-hidden': 'true' }, [
    ['path', { d: 'M2.5 4.25L6 8l3.5-3.75z', fill: 'currentColor' }],
  ]));
  btn.addEventListener('mousedown', event => {
    event.preventDefault();
    event.stopPropagation();
  });
  btn.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    const { state } = editorView;
    const tr = state.tr.setMeta(FOLD_KEY, { toggleKey: key, headingPos });
    if (!isFolded && headingPos >= 0 && headingPos < state.doc.content.size) {
      const node = state.doc.nodeAt(headingPos);
      if (node?.type.name === 'heading') {
        const { headingNode, end } = findFoldScopeEnd(state.doc, headingPos);
        const headingEnd = headingPos + headingNode.nodeSize;
        if (state.selection.from >= headingEnd && state.selection.from < end) {
          tr.setSelection(TextSelection.create(tr.doc, Math.max(headingPos + 1, headingEnd - 1)));
        }
      }
    }
    editorView.dispatch(tr);
  });
  return btn;
}

function buildState(doc, foldedSet) {
  const decorations = [];
  const hiddenRanges = [];

  const walkContainer = (container, containerStart, scopeId) => {
    const counts = new Map();
    const foldedStack = [];

    container.forEach((child, offset) => {
      const pos = containerStart + offset;
      if (child.type.name === 'heading') {
        const level = child.attrs.level || 1;
        while (foldedStack.length && foldedStack[foldedStack.length - 1] >= level) foldedStack.pop();
        const hiddenByOuter = foldedStack.length > 0;
        const sig = `${scopeId}:${level}:${child.textContent.trim()}`;
        const index = (counts.get(sig) || 0) + 1;
        counts.set(sig, index);
        const key = `${sig}#${index}`;
        const isFolded = foldedSet.has(key);

        if (hiddenByOuter) {
          decorations.push(Decoration.node(pos, pos + child.nodeSize, { class: 'fe-rich-heading-folded-item' }));
          hiddenRanges.push([pos, pos + child.nodeSize]);
        } else {
          if (isFolded) decorations.push(Decoration.node(pos, pos + child.nodeSize, { class: 'is-heading-folded' }));
          decorations.push(Decoration.widget(
            pos + 1,
            editorView => createFoldButton(key, isFolded, pos, editorView),
            { side: -1, ignoreSelection: true, key: `fold:${key}:${isFolded}` }
          ));
        }
        if (isFolded) foldedStack.push(level);
        return;
      }

      if (foldedStack.length > 0) {
        decorations.push(Decoration.node(pos, pos + child.nodeSize, { class: 'fe-rich-heading-folded-item' }));
        hiddenRanges.push([pos, pos + child.nodeSize]);
        return;
      }

      if (child.type.name === 'columns') {
        child.forEach((col, colOffset, colIdx) => {
          walkContainer(col, pos + 1 + colOffset + 1, `${scopeId}/c${colIdx}`);
        });
      }
    });
  };

  walkContainer(doc, 0, 'root');
  return { foldedSet, decorations: DecorationSet.create(doc, decorations), hiddenRanges };
}

function unfoldContainingPos(doc, foldedSet, targetPos) {
  if (!foldedSet?.size || !Number.isFinite(targetPos)) return foldedSet;
  const toRemove = [];
  const walk = (container, containerStart, scopeId) => {
    const counts = new Map();
    const foldedStack = [];
    container.forEach((child, offset) => {
      const pos = containerStart + offset;
      const end = pos + child.nodeSize;
      if (child.type.name === 'heading') {
        const level = child.attrs.level || 1;
        while (foldedStack.length && foldedStack[foldedStack.length - 1].level >= level) foldedStack.pop();
        if (foldedStack.length > 0 && targetPos >= pos && targetPos < end) {
          for (const item of foldedStack) toRemove.push(item.key);
        }
        const sig = `${scopeId}:${level}:${child.textContent.trim()}`;
        const index = (counts.get(sig) || 0) + 1;
        counts.set(sig, index);
        const key = `${sig}#${index}`;
        if (foldedSet.has(key)) foldedStack.push({ key, level });
        return;
      }
      if (foldedStack.length > 0) {
        if (targetPos >= pos && targetPos < end) {
          for (const item of foldedStack) toRemove.push(item.key);
        }
        return;
      }
      if (child.type.name === 'columns') {
        child.forEach((col, colOffset, colIdx) => {
          walk(col, pos + 1 + colOffset + 1, `${scopeId}/c${colIdx}`);
        });
      }
    });
  };
  walk(doc, 0, 'root');
  if (!toRemove.length) return foldedSet;
  const nextSet = new Set(foldedSet);
  for (const key of toRemove) nextSet.delete(key);
  return nextSet;
}

const HeadingFold = Extension.create({
  name: 'feHeadingFold',
  addOptions() {
    return { app: null, sourcePath: '' };
  },
  addProseMirrorPlugins() {
    const app = this.options.app;
    const sourcePath = this.options.sourcePath;
    return [
      new Plugin({
        key: FOLD_KEY,
        state: {
          init: (_, { doc }) => buildState(doc, loadFolded(app, sourcePath)),
          apply: (tr, prev) => {
            const meta = tr.getMeta(FOLD_KEY);
            if (meta?.toggleKey) {
              const nextSet = new Set(prev.foldedSet);
              if (nextSet.has(meta.toggleKey)) nextSet.delete(meta.toggleKey);
              else nextSet.add(meta.toggleKey);
              saveFolded(app, sourcePath, nextSet);
              return buildState(tr.doc, nextSet);
            }
            if (Number.isFinite(meta?.unfoldPos)) {
              const nextSet = unfoldContainingPos(tr.doc, prev.foldedSet, meta.unfoldPos);
              if (nextSet !== prev.foldedSet) {
                saveFolded(app, sourcePath, nextSet);
                return buildState(tr.doc, nextSet);
              }
              return prev;
            }
            if (tr.docChanged) return buildState(tr.doc, prev.foldedSet);
            return {
              foldedSet: prev.foldedSet,
              decorations: prev.decorations.map(tr.mapping, tr.doc),
              hiddenRanges: prev.hiddenRanges,
            };
          },
        },
        props: {
          decorations(state) {
            return FOLD_KEY.getState(state)?.decorations || DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

module.exports = { HeadingFold, FOLD_KEY };
