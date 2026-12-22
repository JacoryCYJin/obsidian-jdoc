const { Extension } = require('@tiptap/core');
const { Plugin, PluginKey, TextSelection } = require('@tiptap/pm/state');
const { Decoration, DecorationSet } = require('@tiptap/pm/view');
const { setIcon } = require('obsidian');
const { FOLD_KEY } = require('./heading-fold');
const { t, formatShortcut } = require('../i18n');

const SEARCH_KEY = new PluginKey('feDocumentSearch');

function isWindowsOrLinux(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return false;
  const platform = String(nav.userAgentData?.platform || nav.platform || nav.userAgent || '');
  return /win|linux/i.test(platform);
}

function isFindShortcut(event, nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!event || event.isComposing || event.keyCode === 229) return false;
  if (event.altKey || event.shiftKey) return false;
  const isF = event.code === 'KeyF' || String(event.key || '').toLowerCase() === 'f';
  if (!isF) return false;
  return isWindowsOrLinux(nav)
    ? Boolean(event.ctrlKey && !event.metaKey)
    : Boolean(event.metaKey && !event.ctrlKey);
}

function isFindNextShortcut(event) {
  if (!event || event.isComposing || event.keyCode === 229) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key !== 'F3' && event.code !== 'F3') return null;
  return { direction: event.shiftKey ? -1 : 1 };
}

function mapTextOffsetToDocPos(spans, offset, isEnd = false) {
  for (const span of spans) {
    if (isEnd ? (offset > span.textStart && offset <= span.textEnd) : (offset >= span.textStart && offset < span.textEnd)) {
      return span.docStart + (offset - span.textStart);
    }
  }
  return null;
}

function findDocumentMatches(doc, query, { caseSensitive = false } = {}) {
  const q = String(query || '');
  if (!doc || !q) return [];
  const needle = caseSensitive ? q : q.toLowerCase();
  const matches = [];
  doc.descendants((node, pos) => {
    if (node.type?.name === 'mathBlock') {
      const latex = String(node.attrs?.latex || '');
      const hay = caseSensitive ? latex : latex.toLowerCase();
      if (hay && hay.includes(needle)) {
        matches.push({ from: pos, to: pos + node.nodeSize, isNode: true });
      }
      return false;
    }
    if (!node.isTextblock) return true;
    let blockText = '';
    const spans = [];
    const inlineMathMatches = [];
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        const textStart = blockText.length;
        const docStart = pos + 1 + offset;
        blockText += child.text;
        spans.push({ textStart, textEnd: blockText.length, docStart });
      } else {
        if (child.type?.name === 'mathInline') {
          const latex = String(child.attrs?.latex || '');
          const hay = caseSensitive ? latex : latex.toLowerCase();
          if (hay && hay.includes(needle)) {
            inlineMathMatches.push({ from: pos + 1 + offset, to: pos + 1 + offset + child.nodeSize, isNode: true });
          }
        }
        blockText += '\uFFFC';
      }
    });
    const textMatches = [];
    if (blockText && blockText.length >= needle.length) {
      const haystack = caseSensitive ? blockText : blockText.toLowerCase();
      let searchFrom = 0;
      while (searchFrom <= haystack.length - needle.length) {
        const hit = haystack.indexOf(needle, searchFrom);
        if (hit === -1) break;
        const hitEnd = hit + needle.length;
        const from = mapTextOffsetToDocPos(spans, hit, false);
        const to = mapTextOffsetToDocPos(spans, hitEnd, true);
        if (from !== null && to !== null && to > from) {
          textMatches.push({ from, to });
        }
        searchFrom = hit + Math.max(1, needle.length);
      }
    }
    if (inlineMathMatches.length) {
      const combined = [...textMatches, ...inlineMathMatches].sort((a, b) => a.from - b.from);
      matches.push(...combined);
    } else if (textMatches.length) {
      matches.push(...textMatches);
    }
    return false;
  });
  return matches;
}

function buildDecorations(doc, matches, activeIndex) {
  if (!matches.length) return DecorationSet.empty;
  const decorations = matches.map((match, idx) => {
    const attrs = { class: idx === activeIndex ? 'fe-rich-search-match is-active' : 'fe-rich-search-match' };
    return match.isNode
      ? Decoration.node(match.from, match.to, attrs)
      : Decoration.inline(match.from, match.to, attrs);
  });
  return DecorationSet.create(doc, decorations);
}

function highlightMathTokensInElement(el, query, { caseSensitive = false, isActive = false } = {}) {
  const q = String(query || '');
  if (!el || !q || typeof el.querySelectorAll !== 'function') return false;
  const leaves = Array.from(el.querySelectorAll('mjx-mn, mjx-mi, mjx-mo, mjx-mtext'));
  if (!leaves.length) return false;
  const items = [];
  let joined = '';
  for (const leaf of leaves) {
    const raw = leaf.getAttribute('data-latex') || leaf.textContent || '';
    const start = joined.length;
    joined += raw;
    items.push({ leaf, start, end: joined.length });
  }
  const hay = caseSensitive ? joined : joined.toLowerCase();
  const needle = caseSensitive ? q : q.toLowerCase();
  const hitGroups = [];
  let from = 0;
  while (from <= hay.length - needle.length) {
    const hit = hay.indexOf(needle, from);
    if (hit === -1) break;
    const hitEnd = hit + needle.length;
    const group = [];
    for (const item of items) {
      if (item.start < hitEnd && item.end > hit) group.push(item.leaf);
    }
    if (group.length) hitGroups.push(group);
    from = hit + Math.max(1, needle.length);
  }
  if (!hitGroups.length) return false;

  const host = el.querySelector('.fe-rich-math-render') || el;
  const doc = el.ownerDocument;
  const hostRect = typeof host.getBoundingClientRect === 'function' ? host.getBoundingClientRect() : null;
  let placedBox = false;
  if (hostRect && doc) {
    for (const group of hitGroups) {
      let minLeft = Infinity;
      let minTop = Infinity;
      let maxRight = -Infinity;
      let maxBottom = -Infinity;
      for (const leaf of group) {
        if (typeof leaf.getBoundingClientRect !== 'function') continue;
        const r = leaf.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          if (r.left < minLeft) minLeft = r.left;
          if (r.top < minTop) minTop = r.top;
          if (r.right > maxRight) maxRight = r.right;
          if (r.bottom > maxBottom) maxBottom = r.bottom;
        }
      }
      if (minLeft < maxRight && minTop < maxBottom) {
        const box = doc.createElement('span');
        box.className = isActive ? 'fe-rich-search-math-box is-active' : 'fe-rich-search-math-box';
        box.setAttribute('aria-hidden', 'true');
        box.style.left = `${minLeft - hostRect.left - 1.5}px`;
        box.style.top = `${minTop - hostRect.top - 2}px`;
        box.style.width = `${maxRight - minLeft + 3}px`;
        box.style.height = `${maxBottom - minTop + 4}px`;
        host.appendChild(box);
        placedBox = true;
      }
    }
  }

  if (!placedBox) {
    for (const group of hitGroups) {
      for (const leaf of group) {
        leaf.classList.add('fe-rich-search-math-token');
        if (isActive) leaf.classList.add('is-active');
      }
    }
  }
  el.classList.add('fe-rich-search-math-scoped');
  return true;
}

function createEmptySearchState() {
  return { query: '', caseSensitive: false, matches: [], activeIndex: -1, decorations: DecorationSet.empty };
}

const SearchHighlight = Extension.create({
  name: 'feDocumentSearch',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: SEARCH_KEY,
        state: {
          init: () => createEmptySearchState(),
          apply(tr, prev) {
            const meta = tr.getMeta(SEARCH_KEY);
            if (meta?.action === 'clear') return createEmptySearchState();
            if (meta?.action === 'set') {
              const query = String(meta.query || '');
              const caseSensitive = Boolean(meta.caseSensitive);
              if (!query) return { ...createEmptySearchState(), caseSensitive };
              const matches = findDocumentMatches(tr.doc, query, { caseSensitive });
              const activeIndex = matches.length
                ? (Number.isInteger(meta.activeIndex) && meta.activeIndex >= 0 && meta.activeIndex < matches.length ? meta.activeIndex : 0)
                : -1;
              return { query, caseSensitive, matches, activeIndex, decorations: buildDecorations(tr.doc, matches, activeIndex) };
            }
            if (meta?.action === 'step') {
              if (!prev.matches.length) return prev;
              const len = prev.matches.length;
              const activeIndex = (((prev.activeIndex < 0 ? 0 : prev.activeIndex) + meta.delta) % len + len) % len;
              return { ...prev, activeIndex, decorations: buildDecorations(tr.doc, prev.matches, activeIndex) };
            }
            if (tr.docChanged && prev.query) {
              const matches = findDocumentMatches(tr.doc, prev.query, { caseSensitive: prev.caseSensitive });
              const activeIndex = matches.length
                ? Math.min(Math.max(0, prev.activeIndex), matches.length - 1)
                : -1;
              return { ...prev, matches, activeIndex, decorations: buildDecorations(tr.doc, matches, activeIndex) };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return SEARCH_KEY.getState(state)?.decorations || DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

function createDomEl(doc, tag, { cls, text, attr } = {}) {
  const el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  if (attr) {
    for (const [k, v] of Object.entries(attr)) {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
  }
  return el;
}

class DocumentSearch {
  constructor(surface) {
    this.surface = surface;
    this.root = surface.root;
    this.caseSensitive = false;
    this.scrollFrame = 0;
    const doc = this.root.ownerDocument;

    this.panel = createDomEl(doc, 'div', {
      cls: 'fe-rich-search-bar',
      attr: { role: 'search', 'aria-label': t('文档内查找', 'Find in document') },
    });
    this.panel.hidden = true;
    this.root.appendChild(this.panel);

    this.input = createDomEl(doc, 'input', {
      cls: 'fe-rich-search-input',
      attr: {
        type: 'text',
        placeholder: t('查找文档内容…', 'Find in document…'),
        'aria-label': t('查找关键词', 'Search text'),
        spellcheck: 'false',
      },
    });
    this.panel.appendChild(this.input);

    this.countEl = createDomEl(doc, 'span', { cls: 'fe-rich-search-count', text: '0 / 0' });
    this.panel.appendChild(this.countEl);

    this.caseBtn = createDomEl(doc, 'button', {
      cls: 'fe-rich-search-btn is-case',
      text: 'Aa',
      attr: {
        type: 'button',
        title: t('区分大小写', 'Match case'),
        'aria-label': t('区分大小写', 'Match case'),
        'aria-pressed': 'false',
      },
    });
    this.panel.appendChild(this.caseBtn);

    this.prevBtn = createDomEl(doc, 'button', {
      cls: 'fe-rich-search-btn',
      attr: {
        type: 'button',
        title: t('上一个 (Shift+Enter)', 'Previous match (Shift+Enter)'),
        'aria-label': t('上一个匹配项', 'Previous match'),
        disabled: 'true',
      },
    });
    setIcon(this.prevBtn, 'chevron-up');
    this.panel.appendChild(this.prevBtn);

    this.nextBtn = createDomEl(doc, 'button', {
      cls: 'fe-rich-search-btn',
      attr: {
        type: 'button',
        title: t(`下一个 (Enter / ${formatShortcut('⌘G', 'F3')})`, `Next match (Enter / ${formatShortcut('⌘G', 'F3')})`),
        'aria-label': t('下一个匹配项', 'Next match'),
        disabled: 'true',
      },
    });
    setIcon(this.nextBtn, 'chevron-down');
    this.panel.appendChild(this.nextBtn);

    this.closeBtn = createDomEl(doc, 'button', {
      cls: 'fe-rich-search-btn',
      attr: {
        type: 'button',
        title: t('关闭 (Esc)', 'Close (Esc)'),
        'aria-label': t('关闭查找', 'Close find'),
      },
    });
    setIcon(this.closeBtn, 'x');
    this.panel.appendChild(this.closeBtn);

    this.input.addEventListener('input', () => this.applyQuery(this.input.value, { scroll: true }));
    this.input.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        this.step(event.shiftKey ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close({ focusEditor: true });
      }
    });
    this.caseBtn.addEventListener('click', () => this.toggleCaseSensitive());
    this.prevBtn.addEventListener('click', () => this.step(-1));
    this.nextBtn.addEventListener('click', () => this.step(1));
    this.closeBtn.addEventListener('click', () => this.close({ focusEditor: true }));
  }

  isOpen() {
    return Boolean(this.panel && !this.panel.hidden);
  }

  getPluginState() {
    const editor = this.surface?.editor;
    if (!editor || editor.isDestroyed) return createEmptySearchState();
    return SEARCH_KEY.getState(editor.state) || createEmptySearchState();
  }

  updatePosition() {
    if (!this.panel || this.panel.hidden) return;
    const toolbar = this.surface?.toolbar;
    const topOffset = toolbar && !toolbar.hidden ? Math.max(12, toolbar.offsetHeight + 10) : 12;
    this.panel.style.top = `${topOffset}px`;
  }

  open() {
    const editor = this.surface?.editor;
    if (!editor || editor.isDestroyed) return;
    this.panel.hidden = false;
    this.updatePosition();

    const { selection, doc } = editor.state;
    if (selection && !selection.empty) {
      const selected = doc.textBetween(selection.from, selection.to, '\n').trim();
      if (selected && !selected.includes('\n') && selected.length <= 120) {
        this.input.value = selected;
      }
    }

    if (this.input.value) {
      this.applyQuery(this.input.value, { scroll: true });
    } else {
      this.syncUI();
      this.syncMathTokenHighlights();
    }
    this.input.focus();
    this.input.select?.();
  }

  toggleCaseSensitive() {
    this.caseSensitive = !this.caseSensitive;
    this.caseBtn.classList.toggle('is-active', this.caseSensitive);
    this.caseBtn.setAttribute('aria-pressed', String(this.caseSensitive));
    this.applyQuery(this.input.value, { scroll: true });
    this.input.focus();
  }

  applyQuery(query, { scroll = true } = {}) {
    const editor = this.surface?.editor;
    if (!editor || editor.isDestroyed) return;
    const { state, view } = editor;
    view.dispatch(state.tr.setMeta(SEARCH_KEY, {
      action: 'set',
      query: String(query || ''),
      caseSensitive: this.caseSensitive,
    }));
    const nextState = this.syncUI();
    this.syncMathTokenHighlights();
    if (scroll && nextState.activeIndex >= 0) {
      this.scrollToActive(nextState.matches[nextState.activeIndex]);
    }
  }

  step(delta) {
    const editor = this.surface?.editor;
    if (!editor || editor.isDestroyed) return;
    const current = this.getPluginState();
    if (!current.matches.length) {
      if (this.input.value) this.applyQuery(this.input.value, { scroll: true });
      return;
    }
    editor.view.dispatch(editor.state.tr.setMeta(SEARCH_KEY, { action: 'step', delta }));
    const nextState = this.syncUI();
    this.syncMathTokenHighlights();
    if (nextState.activeIndex >= 0) {
      this.scrollToActive(nextState.matches[nextState.activeIndex]);
    }
  }

  clearMathTokenHighlights() {
    if (!this.root || typeof this.root.querySelectorAll !== 'function') return;
    for (const box of this.root.querySelectorAll('.fe-rich-search-math-box')) {
      box.remove();
    }
    for (const leaf of this.root.querySelectorAll('.fe-rich-search-math-token')) {
      leaf.classList.remove('fe-rich-search-math-token', 'is-active');
    }
    for (const el of this.root.querySelectorAll('.fe-rich-search-math-scoped')) {
      el.classList.remove('fe-rich-search-math-scoped');
    }
  }

  syncMathTokenHighlights() {
    this.clearMathTokenHighlights();
    const state = this.getPluginState();
    if (!state.query || !this.root || typeof this.root.querySelectorAll !== 'function') return;
    const wrappers = this.root.querySelectorAll('.fe-rich-math-inline.fe-rich-search-match, .fe-rich-math-block.fe-rich-search-match');
    for (const el of wrappers) {
      highlightMathTokensInElement(el, state.query, {
        caseSensitive: state.caseSensitive,
        isActive: el.classList.contains('is-active'),
      });
    }
  }

  syncUI() {
    const state = this.getPluginState();
    const total = state.matches.length;
    const active = state.activeIndex >= 0 ? state.activeIndex + 1 : 0;
    this.countEl.textContent = `${active} / ${total}`;
    this.countEl.classList.toggle('is-empty', Boolean(state.query) && total === 0);
    this.prevBtn.disabled = total === 0;
    this.nextBtn.disabled = total === 0;
    return state;
  }

  scrollToActive(match) {
    const editor = this.surface?.editor;
    if (!editor || editor.isDestroyed || !match) return;
    const foldState = FOLD_KEY.getState(editor.state);
    if (foldState?.hiddenRanges?.some(([start, end]) => match.from >= start && match.from < end)) {
      editor.view.dispatch(editor.state.tr.setMeta(FOLD_KEY, { unfoldPos: match.from }));
    }

    const scroll = () => {
      if (!this.surface?.editor || this.surface.editor.isDestroyed) return false;
      const el = this.root.querySelector('.fe-rich-search-match.is-active');
      if (!el) return false;
      const scroller = this.surface?.scroller;
      if (scroller && typeof el.getBoundingClientRect === 'function' && typeof scroller.getBoundingClientRect === 'function') {
        const elRect = el.getBoundingClientRect();
        const scrollerRect = scroller.getBoundingClientRect();
        if (elRect.height > 0 && scrollerRect.height > 0) {
          const delta = (elRect.top - scrollerRect.top) - (scrollerRect.height / 2) + (elRect.height / 2);
          const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = Math.max(0, Math.min(maxTop, scroller.scrollTop + delta));
          return true;
        }
      }
      el.scrollIntoView?.({ block: 'center', inline: 'nearest' });
      return true;
    };
    if (this.scrollFrame && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(this.scrollFrame);
      this.scrollFrame = 0;
    }
    if (scroll()) return;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      this.scrollFrame = window.requestAnimationFrame(() => {
        this.scrollFrame = 0;
        scroll();
      });
    }
  }

  close({ focusEditor = true } = {}) {
    const editor = this.surface?.editor;
    const current = this.getPluginState();
    const activeMatch = current.activeIndex >= 0 ? current.matches[current.activeIndex] : null;
    this.panel.hidden = true;
    this.clearMathTokenHighlights();
    if (editor && !editor.isDestroyed) {
      let tr = editor.state.tr.setMeta(SEARCH_KEY, { action: 'clear' });
      if (focusEditor && activeMatch && activeMatch.to <= editor.state.doc.content.size) {
        const sel = activeMatch.isNode
          ? TextSelection.near(tr.doc.resolve(Math.min(activeMatch.from, tr.doc.content.size)))
          : TextSelection.create(tr.doc, activeMatch.from, activeMatch.to);
        tr = tr.setSelection(sel);
      }
      editor.view.dispatch(tr);
      if (focusEditor) editor.commands.focus();
    }
    this.countEl.textContent = '0 / 0';
    this.countEl.classList.remove('is-empty');
    this.prevBtn.disabled = true;
    this.nextBtn.disabled = true;
  }

  destroy() {
    if (this.scrollFrame && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(this.scrollFrame);
      this.scrollFrame = 0;
    }
    this.clearMathTokenHighlights();
    this.panel?.remove();
    this.panel = null;
  }
}

module.exports = {
  SEARCH_KEY,
  SearchHighlight,
  DocumentSearch,
  findDocumentMatches,
  highlightMathTokensInElement,
  isWindowsOrLinux,
  isFindShortcut,
  isFindNextShortcut,
};
