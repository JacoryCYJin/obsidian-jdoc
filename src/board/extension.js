const { Node } = require('@tiptap/core');
const { setIcon } = require('obsidian');
const { boardDocument, parseScene } = require('./document');

function resolveBoardFile(app, src, sourcePath) {
  const direct = app.vault.getFileByPath?.(src);
  if (direct) return direct;
  let decoded = src;
  try {
    decoded = decodeURIComponent(src);
  } catch {
    decoded = src;
  }
  if (decoded !== src) {
    const decodedDirect = app.vault.getFileByPath?.(decoded);
    if (decodedDirect) return decodedDirect;
  }
  return app.metadataCache.getFirstLinkpathDest?.(src, sourcePath)
    || (decoded !== src ? app.metadataCache.getFirstLinkpathDest?.(decoded, sourcePath) : null)
    || null;
}

function resolveBoardAssetPath(app) {
  const raw = app?.vault?.adapter?.getResourcePath?.(`${app.vault.configDir}/plugins/jdoc/board/fonts`);
  if (!raw) return '';
  const clean = String(raw).split('#')[0].split('?')[0].replace(/\/+$/, '');
  if (!/^[a-z][\w+.-]*:\/\//i.test(clean)) return '';
  const base = clean.endsWith('/fonts') ? clean.slice(0, -'/fonts'.length) : clean;
  return base.endsWith('/') ? base : base + '/';
}

function loadBoardRuntime() {
  return require('jdoc-board-runtime').mountBoard;
}

function boardExtension(app, sourcePath, options = {}) {
  return Node.create({
    name: 'board', group: 'block', atom: true, selectable: true,
    addStorage() { return { controllers: new Set() }; },
    addAttributes() { return { src: { default: '', parseHTML: el => el.getAttribute('data-fe-board') || '' } }; },
    parseHTML() { return [{ tag: 'section[data-fe-board]' }]; },
    renderHTML({ node }) { return ['section', { 'data-fe-board': node.attrs.src }]; },
    addNodeView() { return ({ node, editor, view }) => {
      const owner = view.dom.ownerDocument, win = owner.defaultView;
      const dom = owner.createElement('section'); dom.className = 'fe-rich-board'; dom.contentEditable = 'false';
      const header = dom.appendChild(owner.createElement('div')); header.className = 'fe-rich-board-header';
      const icon = header.appendChild(owner.createElement('span')); setIcon(icon, 'shapes');
      const label = header.appendChild(owner.createElement('span')); label.textContent = '画板';
      const status = header.appendChild(owner.createElement('button')); status.type = 'button'; status.className = 'fe-rich-board-status';
      status.setAttribute('aria-live', 'polite'); status.disabled = true; status.textContent = '正在加载…';
      const edit = header.appendChild(owner.createElement('button')); edit.type = 'button'; edit.className = 'fe-rich-board-edit'; edit.textContent = '编辑画板'; edit.disabled = true;
      const body = dom.appendChild(owner.createElement('div')); body.className = 'fe-rich-board-body';
      const canvas = body.appendChild(owner.createElement('div')); canvas.className = 'fe-rich-board-canvas';
      const originId = win?.crypto?.randomUUID?.() || String(Math.random());
      let alive = true, session = null, unsubscribe = null, instance = null, editing = false, lastSent = null;
      const theme = () => owner.body.classList.contains('theme-dark') ? 'dark' : 'light';
      const updateStatus = state => {
        status.textContent = state.error ? '保存失败，点击重试' : state.saving ? '保存中…' : '已保存';
        status.title = state.error?.message || '';
        status.classList.toggle('is-error', !!state.error); status.disabled = !state.error;
      };
      const stageSnapshot = () => {
        if (!session || !instance?.getSnapshot) return;
        const source = instance.getSnapshot();
        if (typeof source === 'string') {
          try { session.stage(source, originId); }
          catch (error) { status.textContent = '画板数据无效'; status.title = error.message; }
        }
      };
      const setEditing = value => {
        editing = value; dom.classList.toggle('is-editing', value);
        edit.textContent = value ? '完成编辑' : '编辑画板'; edit.setAttribute('aria-pressed', String(value));
        instance?.update({ editing, theme: theme() });
        if (!value && session) {
          stageSnapshot();
          void session.flush().catch(() => {});
        }
      };
      edit.addEventListener('click', () => setEditing(!editing));
      status.addEventListener('click', () => {
        if (session) void session.flush().catch(() => {});
      });
      const outside = event => {
        if (editing && !dom.contains(event.target) && !event.target?.closest?.('.excalidraw,.excalidraw-modal-container')) {
          setEditing(false);
        }
      };
      owner.addEventListener('pointerdown', outside, true);
      const observer = new win.MutationObserver(() => instance?.update({ editing, theme: theme() }));
      observer.observe(owner.body, { attributes: true, attributeFilter: ['class'] });
      const src = node.attrs.src;
      const controller = { flush: async () => {
        if (!session) return;
        stageSnapshot();
        await session.flush();
      } };
      editor.storage.board.controllers.add(controller);
      void (async () => {
        const file = resolveBoardFile(app, src, sourcePath);
        if (!file || file.extension !== 'excalidraw') throw new Error('找不到画板文件，请检查正文中的画板引用。');
        session = boardDocument(app, file);
        await session.ready;
        if (!alive) return;
        unsubscribe = session.subscribe(state => {
          if (!alive) return;
          updateStatus(state);
          if (state.origin === originId) lastSent = state.source;
          else if (state.source !== lastSent) {
            lastSent = state.source; instance?.updateScene(parseScene(state.source));
          }
        });
        const mount = options.mountBoard || loadBoardRuntime();
        instance = mount(canvas, {
          scene: parseScene(session.latest),
          editing,
          theme: theme(),
          assetPath: resolveBoardAssetPath(app),
          onChange: source => {
            if (!alive || !session || typeof source !== 'string') return;
            try { session.stage(source, originId); }
            catch (error) { status.textContent = '画板数据无效'; status.title = error.message; }
          },
          onActivate: () => setEditing(true),
          onError: error => {
            if (!alive) return;
            status.textContent = '画板加载失败';
            status.title = String(error?.message || error || '');
            status.classList.add('is-error');
          },
        });
        lastSent = session.latest;
        edit.disabled = false;
        updateStatus(session);
      })().catch(error => {
        if (alive) {
          status.textContent = '画板无法加载';
          status.title = error.message;
          status.classList.add('is-error');
        }
      });
      return {
        dom, stopEvent: () => true, ignoreMutation: () => true,
        update(next) { return next.type.name === 'board' && next.attrs.src === src; },
        destroy() {
          alive = false;
          unsubscribe?.(); observer.disconnect();
          owner.removeEventListener('pointerdown', outside, true);
          editor.storage.board.controllers.delete(controller);
          if (session) {
            stageSnapshot();
            void session.flush().catch(() => {});
          }
          instance?.destroy?.();
          instance = null;
        },
      };
    }; },
  });
}
module.exports = { boardExtension, resolveBoardFile, resolveBoardAssetPath };
