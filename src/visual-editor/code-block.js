const { CodeBlock } = require('@tiptap/extension-code-block');
const { Plugin, PluginKey } = require('@tiptap/pm/state');
const { Decoration, DecorationSet } = require('@tiptap/pm/view');
const { loadPrism, setIcon, Notice } = require('obsidian');
const { createSvgElement } = require('./svg');

const CODE_LANGUAGES = [
  { id: '', label: 'Plain Text', aliases: ['text', 'plaintext', 'plain', 'txt'] },
  { id: 'javascript', label: 'JavaScript', aliases: ['js', 'mjs', 'cjs'] },
  { id: 'typescript', label: 'TypeScript', aliases: ['ts', 'mts', 'cts'] },
  { id: 'python', label: 'Python', aliases: ['py'] },
  { id: 'bash', label: 'Bash / Shell', aliases: ['sh', 'shell', 'zsh'] },
  { id: 'json', label: 'JSON', aliases: ['jsonc', 'json5'] },
  { id: 'html', label: 'HTML', aliases: ['htm', 'markup'] },
  { id: 'css', label: 'CSS', aliases: [] },
  { id: 'scss', label: 'SCSS', aliases: [] },
  { id: 'markdown', label: 'Markdown', aliases: ['md'] },
  { id: 'sql', label: 'SQL', aliases: [] },
  { id: 'yaml', label: 'YAML', aliases: ['yml'] },
  { id: 'xml', label: 'XML', aliases: ['svg'] },
  { id: 'go', label: 'Go', aliases: ['golang'] },
  { id: 'rust', label: 'Rust', aliases: ['rs'] },
  { id: 'java', label: 'Java', aliases: [] },
  { id: 'c', label: 'C', aliases: [] },
  { id: 'cpp', label: 'C++', aliases: ['c++', 'cc', 'cxx', 'hpp'] },
  { id: 'csharp', label: 'C#', aliases: ['cs', 'c#'] },
  { id: 'swift', label: 'Swift', aliases: [] },
  { id: 'kotlin', label: 'Kotlin', aliases: ['kt'] },
  { id: 'php', label: 'PHP', aliases: [] },
  { id: 'ruby', label: 'Ruby', aliases: ['rb'] },
  { id: 'jsx', label: 'JSX', aliases: [] },
  { id: 'tsx', label: 'TSX', aliases: [] },
  { id: 'graphql', label: 'GraphQL', aliases: ['gql'] },
  { id: 'diff', label: 'Diff', aliases: ['patch'] },
  { id: 'dockerfile', label: 'Dockerfile', aliases: ['docker'] },
  { id: 'nginx', label: 'Nginx', aliases: [] },
  { id: 'ini', label: 'INI', aliases: [] },
  { id: 'toml', label: 'TOML', aliases: [] },
  { id: 'powershell', label: 'PowerShell', aliases: ['ps1', 'ps'] },
  { id: 'latex', label: 'LaTeX', aliases: ['tex'] },
  { id: 'lua', label: 'Lua', aliases: [] },
  { id: 'r', label: 'R', aliases: [] },
];

const ALIAS_MAP = new Map();
for (const entry of CODE_LANGUAGES) {
  if (entry.id) ALIAS_MAP.set(entry.id, entry.id);
  for (const alias of entry.aliases) ALIAS_MAP.set(alias, entry.id);
}

function normalizeLanguageId(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  return ALIAS_MAP.has(clean) ? ALIAS_MAP.get(clean) : clean;
}

function languageLabel(raw) {
  const normalized = normalizeLanguageId(raw);
  const found = CODE_LANGUAGES.find(entry => entry.id === normalized);
  return found ? found.label : String(raw || '').trim() || 'Plain Text';
}

function resolvePrismGrammar(Prism, raw) {
  if (!Prism?.languages) return null;
  const id = normalizeLanguageId(raw);
  if (!id) return null;
  const candidates = [id];
  if (id === 'html' || id === 'xml') candidates.push('markup');
  const rawLower = String(raw || '').trim().toLowerCase();
  if (rawLower && !candidates.includes(rawLower)) candidates.push(rawLower);
  for (const key of candidates) {
    const grammar = Prism.languages[key];
    if (grammar && typeof grammar === 'object') return grammar;
  }
  return null;
}

const HIGHLIGHT_KEY = new PluginKey('feCodeHighlight');
let prismInstance = null;
let prismPromise = null;

function ensurePrism(onReady) {
  if (prismInstance) {
    onReady?.(prismInstance);
    return;
  }
  if (!prismPromise) {
    if (typeof loadPrism !== 'function') return;
    prismPromise = Promise.resolve(loadPrism())
      .then(prism => {
        prismInstance = prism || window.Prism || null;
        return prismInstance;
      })
      .catch(() => null);
  }
  if (onReady) prismPromise.then(prism => { if (prism) onReady(prism); });
}

function tokenLength(token) {
  if (typeof token === 'string') return token.length;
  if (Array.isArray(token)) return token.reduce((sum, item) => sum + tokenLength(item), 0);
  return tokenLength(token.content);
}

function collectTokenDecorations(tokens, offset, decorations) {
  let cursor = offset;
  for (const token of tokens) {
    if (typeof token === 'string') {
      cursor += token.length;
      continue;
    }
    const len = tokenLength(token.content);
    if (len > 0) {
      const aliases = Array.isArray(token.alias) ? token.alias.join(' ') : token.alias || '';
      const cls = ['token', token.type, aliases].filter(Boolean).join(' ');
      decorations.push(Decoration.inline(cursor, cursor + len, { class: cls }));
      if (Array.isArray(token.content)) collectTokenDecorations(token.content, cursor, decorations);
      else if (typeof token.content !== 'string' && token.content) collectTokenDecorations([token.content], cursor, decorations);
    }
    cursor += len;
  }
}

function buildDecorations(doc, Prism) {
  if (!Prism) return DecorationSet.empty;
  const decorations = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return;
    const rawLang = node.attrs.language || (node.attrs.sourceInfo ? String(node.attrs.sourceInfo).split(/\s+/)[0] : '');
    const grammar = resolvePrismGrammar(Prism, rawLang);
    if (!grammar || !node.textContent) return false;
    try {
      const tokens = Prism.tokenize(node.textContent, grammar);
      collectTokenDecorations(tokens, pos + 1, decorations);
    } catch { /* Keep plain code rendering if Prism grammar throws on malformed input. */ }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

const FeCodeBlock = CodeBlock.extend({
  addProseMirrorPlugins() {
    const parentPlugins = this.parent?.() || [];
    const highlightPlugin = new Plugin({
      key: HIGHLIGHT_KEY,
      state: {
        init: (_, { doc }) => buildDecorations(doc, prismInstance),
        apply: (tr, old) => {
          if (tr.docChanged || tr.getMeta(HIGHLIGHT_KEY)?.refresh) return buildDecorations(tr.doc, prismInstance);
          return old.map(tr.mapping, tr.doc);
        },
      },
      props: {
        decorations(state) {
          return highlightPlugin.getState(state);
        },
      },
      view(editorView) {
        ensurePrism(() => {
          if (!editorView.isDestroyed) editorView.dispatch(editorView.state.tr.setMeta(HIGHLIGHT_KEY, { refresh: true }));
        });
        return {};
      },
    });
    return [...parentPlugins, highlightPlugin];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let currentNode = node;
      let langMenu = null;
      let collapsed = false;

      const dom = document.createElement('div');
      dom.className = 'fe-rich-code-block';

      const header = document.createElement('div');
      header.className = 'fe-rich-code-header';
      header.contentEditable = 'false';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'fe-rich-code-title-group';

      const collapseButton = document.createElement('button');
      collapseButton.type = 'button';
      collapseButton.className = 'fe-rich-code-collapse clickable-icon';
      collapseButton.setAttribute('aria-label', '收起代码块');
      collapseButton.setAttribute('aria-expanded', 'true');
      collapseButton.appendChild(createSvgElement(collapseButton.ownerDocument, { viewBox: '0 0 12 12', width: 12, height: 12, 'aria-hidden': 'true' }, [
        ['path', { d: 'M2.5 4.25L6 8l3.5-3.75z', fill: 'currentColor' }],
      ]));

      const titleEl = document.createElement('span');
      titleEl.className = 'fe-rich-code-title';
      titleGroup.append(collapseButton, titleEl);

      const actions = document.createElement('div');
      actions.className = 'fe-rich-code-actions';

      const langButton = document.createElement('button');
      langButton.type = 'button';
      langButton.className = 'fe-rich-code-lang clickable-icon';
      langButton.setAttribute('aria-label', '选择代码语言');
      const langText = document.createElement('span');
      langText.className = 'fe-rich-code-lang-label';
      const langChevron = document.createElement('span');
      langChevron.className = 'fe-rich-code-lang-chevron';
      setIcon(langChevron, 'chevron-down');
      langButton.append(langText, langChevron);

      const sep = document.createElement('div');
      sep.className = 'fe-rich-code-sep';

      const copyButton = document.createElement('button');
      copyButton.type = 'button';
      copyButton.className = 'fe-rich-code-copy clickable-icon';
      copyButton.setAttribute('aria-label', '复制代码');
      copyButton.title = '复制代码';
      setIcon(copyButton, 'copy');
      const copyLabel = document.createElement('span');
      copyLabel.textContent = '复制';
      copyButton.appendChild(copyLabel);

      actions.append(langButton, sep, copyButton);
      header.append(titleGroup, actions);

      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.appendChild(code);
      dom.append(header, pre);

      const syncAttrs = targetNode => {
        const rawLang = targetNode.attrs.language || (targetNode.attrs.sourceInfo ? String(targetNode.attrs.sourceInfo).split(/\s+/)[0] : '');
        const normalized = normalizeLanguageId(rawLang);
        langText.textContent = languageLabel(rawLang);
        titleEl.textContent = targetNode.attrs.sourceCaption || '代码块';
        code.className = normalized ? `language-${normalized}` : rawLang ? `language-${rawLang}` : '';
        if (targetNode.attrs.sourceWrap) pre.setAttribute('data-fe-code-wrap', targetNode.attrs.sourceWrap);
        else pre.removeAttribute('data-fe-code-wrap');
        if (targetNode.attrs.sourceCaption) pre.setAttribute('data-fe-code-caption', targetNode.attrs.sourceCaption);
        else pre.removeAttribute('data-fe-code-caption');
      };
      syncAttrs(currentNode);

      const toggleCollapse = () => {
        collapsed = !collapsed;
        dom.classList.toggle('is-collapsed', collapsed);
        collapseButton.setAttribute('aria-expanded', String(!collapsed));
        collapseButton.setAttribute('aria-label', collapsed ? '展开代码块' : '收起代码块');
      };
      collapseButton.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
      collapseButton.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); toggleCollapse(); });
      titleGroup.addEventListener('click', event => {
        if (!collapsed) return;
        event.preventDefault();
        event.stopPropagation();
        toggleCollapse();
      });

      const closeMenu = () => {
        if (!langMenu) return;
        langMenu.removeListeners?.();
        langMenu.remove();
        langMenu = null;
        langButton.classList.remove('is-active');
        dom.classList.remove('is-menu-open');
      };

      const applyLanguage = langId => {
        closeMenu();
        const pos = typeof getPos === 'function' ? getPos() : null;
        if (pos == null) return;
        const fresh = editor.state.doc.nodeAt(pos);
        if (!fresh || fresh.type.name !== 'codeBlock') return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, { ...fresh.attrs, language: langId || null, sourceInfo: null }));
        editor.commands.focus();
      };

      const openMenu = () => {
        if (langMenu) { closeMenu(); return; }
        langButton.classList.add('is-active');
        dom.classList.add('is-menu-open');
        const menu = document.body.createDiv({ cls: 'fe-rich-code-lang-menu', attr: { role: 'dialog', 'aria-label': '选择代码语言' } });
        langMenu = menu;

        const search = menu.createEl('input', { cls: 'fe-rich-code-lang-search', attr: { type: 'text', placeholder: '搜索语言…', 'aria-label': '搜索代码语言' } });
        const list = menu.createDiv({ cls: 'fe-rich-code-lang-list' });

        const activeId = normalizeLanguageId(currentNode.attrs.language || (currentNode.attrs.sourceInfo ? String(currentNode.attrs.sourceInfo).split(/\s+/)[0] : ''));
        let filtered = CODE_LANGUAGES;
        let highlightIndex = -1;

        const renderList = () => {
          list.replaceChildren();
          const query = search.value.trim().toLowerCase();
          filtered = query
            ? CODE_LANGUAGES.filter(item => item.label.toLowerCase().includes(query) || item.id.includes(query) || item.aliases.some(a => a.includes(query)))
            : CODE_LANGUAGES;
          if (!filtered.length) {
            list.createDiv({ cls: 'fe-rich-code-lang-empty', text: '未找到匹配语言' });
            return;
          }
          if (highlightIndex >= 0) highlightIndex = Math.min(highlightIndex, filtered.length - 1);
          filtered.forEach((item, index) => {
            const btn = list.createEl('button', {
              cls: 'fe-rich-code-lang-item clickable-icon',
              attr: { type: 'button', 'data-lang': item.id },
            });
            if (item.id === activeId) btn.classList.add('is-selected');
            if (index === highlightIndex) btn.classList.add('is-highlighted');
            btn.createSpan({ text: item.label });
            if (item.id === activeId) {
              const check = btn.createSpan({ cls: 'fe-rich-code-lang-check' });
              setIcon(check, 'check');
            }
            btn.addEventListener('mousedown', event => event.preventDefault());
            btn.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); applyLanguage(item.id); });
          });
        };
        renderList();

        search.addEventListener('input', () => { highlightIndex = search.value.trim() ? 0 : -1; renderList(); });
        search.addEventListener('keydown', event => {
          if (event.key === 'Escape') { event.preventDefault(); closeMenu(); editor.commands.focus(); }
          else if (event.key === 'ArrowDown' && filtered.length) { event.preventDefault(); highlightIndex = (highlightIndex + 1) % filtered.length; renderList(); }
          else if (event.key === 'ArrowUp' && filtered.length) { event.preventDefault(); highlightIndex = highlightIndex < 0 ? filtered.length - 1 : (highlightIndex - 1 + filtered.length) % filtered.length; renderList(); }
          else if (event.key === 'Enter' && filtered.length && highlightIndex >= 0) { event.preventDefault(); applyLanguage(filtered[highlightIndex].id); }
        });

        const anchor = langButton.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const left = Math.max(8, Math.min(anchor.left, window.innerWidth - menuRect.width - 8));
        const top = anchor.bottom + 4 + menuRect.height <= window.innerHeight ? anchor.bottom + 4 : Math.max(8, anchor.top - menuRect.height - 4);
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;

        const pointerdown = event => { if (!menu.contains(event.target) && !langButton.contains(event.target)) closeMenu(); };
        const keydown = event => { if (event.key === 'Escape') closeMenu(); };
        const resize = () => closeMenu();
        const scroll = event => { if (!menu.contains(event.target)) closeMenu(); };
        document.addEventListener('pointerdown', pointerdown, true);
        document.addEventListener('keydown', keydown, true);
        window.addEventListener('resize', resize);
        document.addEventListener('scroll', scroll, true);
        menu.removeListeners = () => {
          document.removeEventListener('pointerdown', pointerdown, true);
          document.removeEventListener('keydown', keydown, true);
          window.removeEventListener('resize', resize);
          document.removeEventListener('scroll', scroll, true);
        };
      };

      langButton.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
      langButton.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); openMenu(); });

      copyButton.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
      copyButton.addEventListener('click', async event => {
        event.preventDefault(); event.stopPropagation();
        try {
          await navigator.clipboard?.writeText(currentNode.textContent || '');
          new Notice('已复制代码', 1500);
        } catch {
          new Notice('复制失败', 1500);
        }
      });

      return {
        dom,
        contentDOM: code,
        update(updatedNode) {
          if (updatedNode.type !== currentNode.type) return false;
          currentNode = updatedNode;
          syncAttrs(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          if (header.contains(mutation.target)) return true;
          if (mutation.type === 'attributes' && (mutation.target === dom || mutation.target === pre || mutation.target === code)) return true;
          return false;
        },
        destroy() {
          closeMenu();
        },
      };
    };
  },
});

module.exports = { FeCodeBlock, CODE_LANGUAGES, normalizeLanguageId, languageLabel };
