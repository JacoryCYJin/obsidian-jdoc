import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, MainMenu, CaptureUpdateAction } from '@excalidraw/excalidraw';

function sceneData(elements, state, files) {
  return {
    type: 'excalidraw', version: 2, source: 'JDoc', elements,
    appState: { viewBackgroundColor: state?.viewBackgroundColor || '#ffffff', gridSize: state?.gridSize ?? null }, files: files || {},
  };
}

class BoardBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { this.props.onError?.(error); }
  render() { return this.state.error ? <p role="alert">画板加载失败，请重新打开笔记。</p> : this.props.children; }
}

function ensureBoardStyle(ownerDoc) {
  if (!ownerDoc?.head || ownerDoc.head.querySelector('style[data-jdoc-board-style]')) return;
  const css = typeof __JDOC_EXCALIDRAW_CSS__ === 'string' ? __JDOC_EXCALIDRAW_CSS__ : '';
  if (!css) return;
  const style = ownerDoc.createElement('style');
  style.setAttribute('data-jdoc-board-style', '1');
  style.textContent = css;
  ownerDoc.head.appendChild(style);
}

export function mountBoard(container, options = {}) {
  const ownerDoc = container.ownerDocument;
  const win = ownerDoc.defaultView || globalThis;
  ensureBoardStyle(ownerDoc);
  const {
    scene,
    editing = false,
    theme = 'light',
    assetPath = '',
    onChange,
    onActivate,
    onError,
  } = options;
  if (assetPath) {
    win.EXCALIDRAW_ASSET_PATH = assetPath.endsWith('/') ? assetPath : assetPath + '/';
  }

  const root = createRoot(container);
  let api = null;
  let alive = true;
  let applying = false;
  let fitted = false;
  let interacted = false;
  let rafId = 0;
  let currentEditing = Boolean(editing);
  let currentTheme = theme === 'dark' ? 'dark' : 'light';
  let last = JSON.stringify(sceneData(scene?.elements || [], scene?.appState || {}, scene?.files || {}), null, 2) + '\n';

  const scheduleFit = () => {
    if (fitted || !alive || !scene?.elements?.some(el => el && !el.isDeleted)) return;
    fitted = true;
    const raf = typeof win.requestAnimationFrame === 'function'
      ? win.requestAnimationFrame.bind(win)
      : fn => win.setTimeout(fn, 0);
    rafId = raf(() => {
      rafId = 0;
      if (!alive || interacted || !api) return;
      const elements = api.getSceneElements?.() || [];
      if (!elements.length) return;
      applying = true;
      try {
        api.scrollToContent?.(elements, { fitToContent: true, animate: false });
      } finally {
        applying = false;
      }
    });
  };

  const handleApi = value => {
    api = value;
    if (api) scheduleFit();
  };

  const changed = (elements, state, files) => {
    if (!alive || applying || !currentEditing) return;
    const source = JSON.stringify(sceneData(elements, state, files), null, 2) + '\n';
    if (source === last) return;
    last = source;
    onChange?.(source);
  };

  const render = () => {
    if (!alive) return;
    root.render(
      <BoardBoundary onError={onError}>
        <Excalidraw
          initialData={scene}
          excalidrawAPI={handleApi}
          langCode="zh-CN"
          theme={currentTheme}
          viewModeEnabled={!currentEditing}
          handleKeyboardGlobally={false}
          onChange={changed}
          autoFocus={false}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false } }}
        >
          <MainMenu>
            <MainMenu.DefaultItems.Export />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
        </Excalidraw>
      </BoardBoundary>,
    );
  };

  const onPointerDown = () => {
    interacted = true;
    if (alive && !currentEditing) onActivate?.();
  };
  container.addEventListener('pointerdown', onPointerDown, true);
  render();

  return {
    update(next = {}) {
      if (!alive) return;
      if (next.editing !== undefined) currentEditing = Boolean(next.editing);
      if (next.theme !== undefined) currentTheme = next.theme === 'dark' ? 'dark' : 'light';
      render();
    },
    updateScene(nextScene) {
      if (!alive || !api || !nextScene) return;
      applying = true;
      try {
        api.addFiles(Object.values(nextScene.files || {}));
        api.updateScene({
          elements: nextScene.elements,
          appState: nextScene.appState,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        last = JSON.stringify(sceneData(nextScene.elements || [], nextScene.appState || {}, nextScene.files || {}), null, 2) + '\n';
      } finally {
        applying = false;
      }
    },
    getSnapshot() {
      if (!api) return null;
      const source = JSON.stringify(sceneData(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles()), null, 2) + '\n';
      last = source;
      return source;
    },
    destroy() {
      if (!alive) return;
      alive = false;
      if (rafId && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      container.removeEventListener('pointerdown', onPointerDown, true);
      api = null;
      queueMicrotask(() => root.unmount());
    },
  };
}
