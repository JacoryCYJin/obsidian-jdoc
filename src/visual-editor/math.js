const { Node } = require('@tiptap/core');
const obsidian = require('obsidian');

let mathJaxReadyPromise = null;

function ensureMathJax() {
  if (typeof obsidian.loadMathJax !== 'function') return Promise.resolve(false);
  if (!mathJaxReadyPromise) {
    mathJaxReadyPromise = Promise.resolve(obsidian.loadMathJax())
      .then(() => true)
      .catch(() => {
        mathJaxReadyPromise = null;
        return false;
      });
  }
  return mathJaxReadyPromise;
}

async function renderFormulaInto(container, latex, isBlock, getCancelled) {
  if (!container) return;
  const source = String(latex || '');
  const fallbackText = isBlock ? `$$\n${source}\n$$` : `$${source}$`;
  container.classList.remove('is-error');

  if (!source.trim()) {
    container.textContent = fallbackText;
    return;
  }

  if (typeof obsidian.renderMath !== 'function') {
    container.textContent = fallbackText;
    return;
  }

  try {
    const ready = await ensureMathJax();
    if (getCancelled?.()) return;
    if (!ready && typeof window !== 'undefined' && !window.MathJax) {
      container.textContent = fallbackText;
      return;
    }
    const rendered = obsidian.renderMath(source, Boolean(isBlock));
    if (getCancelled?.()) return;
    if (rendered) {
      container.replaceChildren(rendered);
      if (typeof obsidian.finishRenderMath === 'function') {
        await obsidian.finishRenderMath();
      }
      return;
    }
    container.textContent = fallbackText;
  } catch {
    if (getCancelled?.()) return;
    container.classList.add('is-error');
    container.textContent = fallbackText;
  }
}

function buildMathNodeView({ isBlock, node, view, getPos }) {
  let currentNode = node;
  let editing = false;
  let destroyed = false;
  let renderSeq = 0;

  const doc = view.dom.ownerDocument;
  const dom = doc.createElement(isBlock ? 'div' : 'span');
  dom.className = isBlock ? 'fe-rich-math-block' : 'fe-rich-math-inline';
  dom.contentEditable = 'false';

  const renderEl = doc.createElement(isBlock ? 'div' : 'span');
  renderEl.className = 'fe-rich-math-render';
  dom.appendChild(renderEl);

  const editorEl = doc.createElement(isBlock ? 'textarea' : 'input');
  editorEl.className = isBlock ? 'fe-rich-math-editor is-block' : 'fe-rich-math-editor is-inline';
  editorEl.setAttribute('spellcheck', 'false');
  editorEl.setAttribute('aria-label', isBlock ? '编辑块级公式' : '编辑行内公式');
  if (!isBlock) editorEl.type = 'text';
  editorEl.hidden = true;
  dom.appendChild(editorEl);

  const refresh = () => {
    const seq = ++renderSeq;
    void renderFormulaInto(renderEl, currentNode.attrs.latex, isBlock, () => destroyed || seq !== renderSeq);
  };

  const exitEdit = (commit) => {
    if (!editing) return;
    editing = false;
    const nextLatex = editorEl.value;
    editorEl.hidden = true;
    renderEl.hidden = false;
    dom.classList.remove('is-editing');

    if (!commit) {
      view.focus();
      return;
    }

    const pos = typeof getPos === 'function' ? getPos() : null;
    if (typeof pos !== 'number' || pos < 0) return;

    const trimmed = isBlock ? nextLatex.trim() : nextLatex;
    if (!trimmed.trim()) {
      view.dispatch(view.state.tr.delete(pos, pos + currentNode.nodeSize));
      view.focus();
      return;
    }
    if (trimmed !== currentNode.attrs.latex) {
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, latex: trimmed }));
    }
    view.focus();
  };

  const enterEdit = () => {
    if (editing || !view.editable) return;
    editing = true;
    dom.classList.add('is-editing');
    renderEl.hidden = true;
    editorEl.hidden = false;
    editorEl.value = currentNode.attrs.latex || '';
    if (isBlock) {
      editorEl.rows = Math.max(2, Math.min(8, editorEl.value.split('\n').length));
    } else {
      editorEl.style.width = `${Math.max(8, Math.min(48, editorEl.value.length + 2))}ch`;
    }
    editorEl.focus();
    editorEl.select?.();
  };

  renderEl.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    enterEdit();
  });

  editorEl.addEventListener('input', () => {
    if (isBlock) {
      editorEl.rows = Math.max(2, Math.min(8, editorEl.value.split('\n').length));
    } else {
      editorEl.style.width = `${Math.max(8, Math.min(48, editorEl.value.length + 2))}ch`;
    }
  });

  editorEl.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      exitEdit(false);
    } else if (event.key === 'Enter' && (!isBlock || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      exitEdit(true);
    }
  });

  editorEl.addEventListener('blur', () => {
    if (editing) exitEdit(true);
  });

  refresh();

  return {
    dom,
    update(updatedNode) {
      if (updatedNode.type.name !== currentNode.type.name) return false;
      const changed = updatedNode.attrs.latex !== currentNode.attrs.latex;
      currentNode = updatedNode;
      if (changed && !editing) refresh();
      return true;
    },
    stopEvent(event) {
      return editing && (event.target === editorEl || editorEl.contains?.(event.target));
    },
    ignoreMutation() {
      return true;
    },
    destroy() {
      destroyed = true;
    },
  };
}

const MathInline = Node.create({
  name: 'mathInline',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  priority: 1000,
  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: el => el.getAttribute('data-latex') || '',
        renderHTML: attrs => ({ 'data-fe-math-inline': 'true', 'data-latex': attrs.latex || '' }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-fe-math-inline]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes];
  },
  addNodeView() {
    return ({ node, view, getPos }) => buildMathNodeView({ isBlock: false, node, view, getPos });
  },
});

const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: el => el.getAttribute('data-latex') || '',
        renderHTML: attrs => ({ 'data-fe-math-block': 'true', 'data-latex': attrs.latex || '' }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-fe-math-block]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', HTMLAttributes];
  },
  addNodeView() {
    return ({ node, view, getPos }) => buildMathNodeView({ isBlock: true, node, view, getPos });
  },
});

module.exports = { MathInline, MathBlock, renderFormulaInto };
