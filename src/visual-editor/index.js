const { Notice, MarkdownView } = require('obsidian');
const { VisualEditorView, VIEW_TYPE } = require('./view');
const { t } = require('../i18n');

function registerVisualEditor(plugin) {
  const app = plugin.app;
  plugin.registerView(VIEW_TYPE, leaf => new VisualEditorView(leaf, plugin));
  const navigationVersions = new WeakMap();
  const open = async (leaf, file) => {
    if (!leaf || !file || file.extension !== 'md' || plugin.unloading) return;
    const version = (navigationVersions.get(leaf) || 0) + 1;
    navigationVersions.set(leaf, version);
    const navigationState = leaf.getEphemeralState() || {};
    const expectedView = leaf.view;
    const current = () => navigationVersions.get(leaf) === version && leaf.view?.file?.path === file.path;
    if (expectedView.getViewType() === VIEW_TYPE && expectedView.file?.path === file.path) {
      expectedView.setEphemeralState?.(navigationState);
      return;
    }
    try {
      if (expectedView.file?.path === file.path && typeof expectedView.save === 'function') await expectedView.save();
      if (!current() || leaf.view !== expectedView) return;
      const latestState = { ...navigationState, ...leaf.getEphemeralState() };
      await leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path } }, latestState);
    } catch (error) {
      if (navigationVersions.get(leaf) !== version) return;
      console.error('JDoc visual editor open:', error);
      new Notice('打开可视化编辑失败，原笔记未改动：' + error.message);
    }
  };
  plugin.openVisualEditor = (file, leaf = app.workspace.getMostRecentLeaf()) => open(leaf, file);
  plugin.addCommand({ id: 'visual-editor', name: t('可视化编辑当前笔记', 'Edit current note visually'), callback: () => plugin.openVisualEditor(app.workspace.getActiveFile()) });
  plugin.addCommand({
    id: 'find-in-document',
    name: t('查找文档内容', 'Find in document'),
    checkCallback: checking => {
      const view = app.workspace.getActiveViewOfType(VisualEditorView);
      if (!view?.surface?.search) return false;
      if (!checking) view.surface.search.open();
      return true;
    },
  });
  plugin.registerEvent(app.workspace.on('file-menu', (menu, file, source, leaf) => {
    if (file?.extension !== 'md') return;
    const view = leaf?.view || app.workspace.getMostRecentLeaf()?.view;
    if (view?.getViewType?.() === VIEW_TYPE) menu.addItem(item => {
      item.setTitle(t('页宽设置', 'Page width')).setIcon('panel-top');
      const widthMenu = item.setSubmenu();
      for (const [value, label] of [['default', t('标准', 'Standard')], ['wide', t('较宽', 'Wide')], ['full', t('全宽', 'Full')]]) {
        widthMenu.addItem(option => {
          const active = view.contentEl.dataset.pageWidth === value;
          option.setTitle(label).setIcon(active ? 'check' : 'circle').onClick(() => { view.setPageWidth(value); menu.hide(); });
          option.setChecked?.(active);
          option.dom?.setAttribute('aria-checked', String(active));
        });
      }
    });
    menu.addItem(item => item.setTitle(t('可视化编辑', 'Visual editor')).setIcon('file-pen-line').onClick(() => plugin.openVisualEditor(file, leaf || app.workspace.getMostRecentLeaf())));
  }));
  const enhance = () => {
    if (plugin.unloading) return;
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
      if (leaf.view.file?.extension === 'md') void open(leaf, leaf.view.file);
    }
  };
  plugin.registerEvent(app.workspace.on('file-open', file => {
    if (file?.extension !== 'md') return;
    for (const leaf of app.workspace.getLeavesOfType('markdown')) {
      if (leaf.view.file?.path === file.path) void open(leaf, file);
    }
  }));
  plugin.registerEvent(app.workspace.on('layout-change', enhance));
  app.workspace.onLayoutReady(enhance);
}
module.exports = { registerVisualEditor };
