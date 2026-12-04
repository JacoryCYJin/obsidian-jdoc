import React from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, MainMenu, CaptureUpdateAction } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import './frame.css';

window.EXCALIDRAW_ASSET_PATH = new URL('./', location.href).href;
const channel = location.hash.slice(1);
const send = (type, data = {}) => parent.postMessage({ channel, type, ...data }, '*');
const root = createRoot(document.getElementById('board'));
let api = null, initial = null, editing = false, theme = 'light', applying = false, last = '';

function sceneData(elements, state, files) {
  return {
    type: 'excalidraw', version: 2, source: 'JDoc', elements,
    appState: { viewBackgroundColor: state.viewBackgroundColor || '#ffffff', gridSize: state.gridSize ?? null }, files: files || {},
  };
}
function changed(elements, state, files) {
  if (applying || !editing) return;
  const source = JSON.stringify(sceneData(elements, state, files), null, 2) + '\n';
  if (source === last) return;
  last = source; send('change', { source });
}
class BoardBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { send('error', { message: error.message }); }
  render() { return this.state.error ? <p role="alert">画板加载失败，请重新打开笔记。</p> : this.props.children; }
}
function render() {
  if (!initial) return;
  document.documentElement.dataset.theme = theme;
  root.render(
    <BoardBoundary>
      <Excalidraw initialData={initial} excalidrawAPI={value => { api = value; }}
        langCode="zh-CN" theme={theme} viewModeEnabled={!editing} handleKeyboardGlobally={false}
        onChange={changed} autoFocus={false}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false } }}>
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
}
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.channel !== channel) return;
  const data = event.data;
  if (data.type === 'init' && !initial) {
    initial = data.scene; theme = data.theme; editing = data.editing;
    render();
  } else if (data.type === 'configure') {
    theme = data.theme; editing = data.editing; render();
  } else if (data.type === 'scene' && api) {
    applying = true;
    api.addFiles(Object.values(data.scene.files || {}));
    api.updateScene({ elements: data.scene.elements, appState: data.scene.appState, captureUpdate: CaptureUpdateAction.NEVER });
    applying = false;
  } else if (data.type === 'snapshot' && api) {
    const source = JSON.stringify(sceneData(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles()), null, 2) + '\n';
    last = source; send('snapshot', { id: data.id, source });
  }
});
document.addEventListener('pointerdown', () => { if (initial && !editing) send('activate'); }, true);
window.addEventListener('error', event => send('error', { message: event.message }));
send('ready');
