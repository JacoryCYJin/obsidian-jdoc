const { Node } = require('@tiptap/core');
const { setIcon } = require('obsidian');
const { boardDocument, parseScene } = require('./document');

function boardExtension(app, sourcePath) {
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
      const frame = body.appendChild(owner.createElement('iframe')); frame.title = 'Excalidraw 画板';
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads');
      frame.setAttribute('allow', 'clipboard-read; clipboard-write');
      const channel = win.crypto.randomUUID();
      const snapshots = new Map();
      let alive = true, ready = false, session = null, unsubscribe = null, editing = false, lastSent = null;
      const theme = () => owner.body.classList.contains('theme-dark') ? 'dark' : 'light';
      const send = (type, data = {}) => { if (ready) frame.contentWindow?.postMessage({ channel, type, ...data }, '*'); };
      const updateStatus = state => {
        status.textContent = state.error ? '保存失败，点击重试' : state.saving ? '保存中…' : '已保存';
        status.title = state.error?.message || '';
        status.classList.toggle('is-error', !!state.error); status.disabled = !state.error;
      };
      const setEditing = value => {
        editing = value; dom.classList.toggle('is-editing', value);
        edit.textContent = value ? '完成编辑' : '编辑画板'; edit.setAttribute('aria-pressed', String(value));
        send('configure', { editing, theme: theme() });
        if (!value && session) void session.flush().catch(() => {});
      };
      edit.addEventListener('click', () => setEditing(!editing));
      status.addEventListener('click', () => { if (session) void session.flush().catch(() => {}); });
      const outside = event => { if (editing && !dom.contains(event.target)) setEditing(false); };
      owner.addEventListener('pointerdown', outside, true);
      const observer = new win.MutationObserver(() => send('configure', { editing, theme: theme() }));
      observer.observe(owner.body, { attributes: true, attributeFilter: ['class'] });
      const init = () => {
        if (!ready || !session || session.latest === null) return;
        send('init', { scene: parseScene(session.latest), editing, theme: theme() });
        lastSent = session.latest; edit.disabled = false; updateStatus(session);
      };
      const receive = event => {
        if (!alive || event.source !== frame.contentWindow || event.data?.channel !== channel) return;
        const message = event.data;
        if (message.type === 'ready') { ready = true; init(); }
        else if (message.type === 'activate') setEditing(true);
        else if (message.type === 'error') { status.textContent = '画板加载失败'; status.title = String(message.message); status.classList.add('is-error'); }
        else if (message.type === 'change' && session && typeof message.source === 'string') {
          try { session.stage(message.source, channel); } catch (error) { status.textContent = '画板数据无效'; status.title = error.message; }
        }
        else if (message.type === 'snapshot' && session && snapshots.has(message.id)) {
          const pending = snapshots.get(message.id); snapshots.delete(message.id); win.clearTimeout(pending.timer);
          try { session.stage(message.source, channel); pending.resolve(); }
          catch (error) { pending.reject(error); }
        }
      };
      win.addEventListener('message', receive);
      const src = node.attrs.src;
      const controller = { flush: async () => {
        if (!session) return;
        if (ready && alive) {
          const id = win.crypto.randomUUID();
          await new Promise((resolve, reject) => {
            const timer = win.setTimeout(() => { snapshots.delete(id); reject(new Error('画板未能响应保存请求，请等待加载完成。')); }, 3000);
            snapshots.set(id, { resolve, reject, timer }); send('snapshot', { id });
          });
        }
        await session.flush();
      } };
      editor.storage.board.controllers.add(controller);
      void (async () => {
        const file = app.vault.getFileByPath(src) || app.metadataCache.getFirstLinkpathDest(src, sourcePath);
        if (!file || file.extension !== 'excalidraw') throw new Error('找不到画板文件，请检查正文中的画板引用。');
        session = boardDocument(app, file);
        await session.ready;
        if (!alive) return;
        unsubscribe = session.subscribe(state => {
          if (!alive) return;
          updateStatus(state);
          if (state.origin === channel) lastSent = state.source;
          else if (state.source !== lastSent) {
            lastSent = state.source; send('scene', { scene: parseScene(state.source) });
          }
        });
        init();
      })().catch(error => { if (alive) { status.textContent = '画板无法加载'; status.title = error.message; status.classList.add('is-error'); } });
      const resource = app.vault.adapter.getResourcePath(`${app.vault.configDir}/plugins/jdoc/board/index.html`);
      frame.src = resource.split('#')[0] + '#' + channel;
      return {
        dom, stopEvent: () => true, ignoreMutation: () => true,
        update(next) { return next.type.name === 'board' && next.attrs.src === src; },
        destroy() {
          alive = false; unsubscribe?.(); observer.disconnect();
          for (const pending of snapshots.values()) { win.clearTimeout(pending.timer); pending.resolve(); } snapshots.clear();
          owner.removeEventListener('pointerdown', outside, true); win.removeEventListener('message', receive);
          editor.storage.board.controllers.delete(controller);
          if (session) void session.flush().catch(() => {});
          frame.src = 'about:blank';
        },
      };
    }; },
  });
}
module.exports = { boardExtension };
