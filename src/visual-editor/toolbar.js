const { Menu, Modal, Setting, setIcon } = require('obsidian');
const { t, formatShortcut } = require('../i18n');

const TEXT_COLORS = [
  ['黑色', null],
  ['石墨灰', '#4B5563'],
  ['朱砂红', '#C83E37'],
  ['落日橙', '#D96B27'],
  ['赭石黄', '#C89214'],
  ['松石绿', '#146C5E'],
  ['克莱因蓝', '#002FA7'],
  ['鸢尾紫', '#5B3CC4'],
];

const CODE_DEFAULT_RED = '#c83e37';
const CODE_EXPLICIT_BLACK = '#1f2329';

const BG_COLORS = [
  ['无底色', null],
  ['浅石墨灰', '#e2e4e6'],
  ['浅朱砂红', '#f6e0df'],
  ['浅落日橙', '#f9e7dc'],
  ['浅赭石黄', '#f6edd9'],
  ['浅松石绿', '#d9e7e5'],
  ['浅克莱因蓝', '#d6def1'],
  ['浅鸢尾紫', '#e5e0f6'],
  ['石墨灰', '#c5c9cd'],
  ['深石墨灰', '#aeb3b9'],
  ['朱砂红', '#edc1bf'],
  ['落日橙', '#f3d0ba'],
  ['赭石黄', '#eddcb4'],
  ['松石绿', '#b4d0cb'],
  ['克莱因蓝', '#adbce3'],
  ['鸢尾紫', '#cabfef'],
];

class TextPrompt extends Modal {
  constructor(app, title, label, run, initial = '') { super(app); this.promptTitle = title; this.label = label; this.run = run; this.initial = initial; }
  onOpen() {
    this.setTitle(this.promptTitle); let value = this.initial, field;
    new Setting(this.contentEl).setName(this.label).addText(input => { field = input; input.setValue(value).onChange(next => { value = next; }); input.inputEl.addEventListener('keydown', event => { if (event.key === 'Enter') submit(); }); });
    const submit = () => { this.close(); this.run(value); };
    new Setting(this.contentEl).addButton(button => button.setButtonText('确定').setCta().onClick(submit));
    requestAnimationFrame(() => field?.inputEl.focus());
  }
  onClose() { this.contentEl.empty(); }
}

function control(parent, label, icon, run, text = '') {
  const button = parent.createEl('button', { cls: 'fe-rich-tool clickable-icon', attr: { type: 'button', 'aria-label': label, title: label } });
  if (icon) setIcon(button, icon);
  if (text) button.appendText(text);
  button.addEventListener('mousedown', event => event.preventDefault());
  button.addEventListener('click', event => { event.preventDefault(); run(event); });
  return button;
}

function showFormatMenu(editor, event) {
  const menu = new Menu();
  menu.addItem(item => item.setTitle('正文').setIcon('type').onClick(() => editor.chain().focus().setParagraph().run()));
  for (let level = 1; level <= 4; level++) menu.addItem(item => item.setTitle(level + ' 级标题').setIcon('heading-' + level).onClick(() => editor.chain().focus().toggleHeading({ level }).run()));
  menu.addSeparator();
  for (const [name, icon, command] of [['无序列表', 'list', 'toggleBulletList'], ['有序列表', 'list-ordered', 'toggleOrderedList'], ['任务', 'list-checks', 'toggleTaskList'], ['引用', 'quote', 'toggleBlockquote']]) menu.addItem(item => item.setTitle(name).setIcon(icon).onClick(() => editor.chain().focus()[command]().run()));
  menu.showAtMouseEvent(event);
}

function closeTextColorPopovers() {
  for (const existing of document.querySelectorAll('.fe-rich-color-popover')) {
    if (existing.feRichClose) existing.feRichClose();
    else existing.remove();
  }
}

function openTextColorPopover(editor, anchorOrEvent) {
  const anchorEl = anchorOrEvent instanceof HTMLElement
    ? anchorOrEvent
    : anchorOrEvent?.currentTarget instanceof HTMLElement
      ? anchorOrEvent.currentTarget
      : anchorOrEvent?.target instanceof HTMLElement
        ? anchorOrEvent.target
        : null;
  const existing = document.querySelector('.fe-rich-color-popover');
  const toggleOff = existing && anchorEl && existing.feRichAnchor === anchorEl;
  closeTextColorPopovers();
  if (toggleOff) return null;

  const popover = document.body.createDiv({ cls: 'fe-rich-color-popover', attr: { role: 'dialog', 'aria-label': '字体与背景颜色' } });
  popover.addEventListener('mousedown', event => event.preventDefault());

  const attrs = editor.getAttributes('textStyle') || {};
  let activeColor = (attrs.color || '').toLowerCase();
  let activeBg = (attrs.backgroundColor || '').toLowerCase();
  const inCode = () => Boolean(editor?.isActive?.('code'));

  const textButtons = [];
  const bgButtons = [];

  const syncSelected = () => {
    const codeActive = inCode();
    const effectiveColor = activeColor || (codeActive ? CODE_DEFAULT_RED : '');
    for (const { btn, color } of textButtons) {
      const selected = !color
        ? (!codeActive && !effectiveColor) || (codeActive && effectiveColor === CODE_EXPLICIT_BLACK)
        : effectiveColor === color.toLowerCase();
      btn.classList.toggle('is-selected', Boolean(selected));
      btn.setAttribute('aria-pressed', String(Boolean(selected)));
    }
    for (const { btn, color } of bgButtons) {
      const selected = (!color && !activeBg) || (color && activeBg === color.toLowerCase());
      btn.classList.toggle('is-selected', Boolean(selected));
      btn.setAttribute('aria-pressed', String(Boolean(selected)));
    }
  };

  popover.createDiv({ cls: 'fe-rich-color-label', text: '字体颜色' });
  const textGrid = popover.createDiv({ cls: 'fe-rich-color-grid' });
  for (const [name, color] of TEXT_COLORS) {
    const btn = textGrid.createEl('button', {
      cls: 'fe-rich-color-text-btn clickable-icon',
      text: 'A',
      attr: { type: 'button', title: name, 'aria-label': `字体颜色：${name}` },
    });
    btn.style.color = color || 'var(--text-normal)';
    btn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const chain = editor.chain().focus();
      const codeActive = inCode();
      if (!color) {
        if (codeActive) {
          chain.setColor(CODE_EXPLICIT_BLACK).run();
          activeColor = CODE_EXPLICIT_BLACK;
        } else {
          chain.unsetColor().run();
          activeColor = '';
        }
      } else if (codeActive && color.toLowerCase() === CODE_DEFAULT_RED) {
        chain.unsetColor().run();
        activeColor = '';
      } else {
        chain.setColor(color).run();
        activeColor = color.toLowerCase();
      }
      syncSelected();
    });
    textButtons.push({ btn, color });
  }

  popover.createDiv({ cls: 'fe-rich-color-label is-second', text: '背景颜色' });
  const bgGrid = popover.createDiv({ cls: 'fe-rich-color-grid' });
  for (const [name, color] of BG_COLORS) {
    const btn = bgGrid.createEl('button', {
      cls: `fe-rich-color-bg-btn clickable-icon${color ? '' : ' is-transparent'}`,
      attr: { type: 'button', title: name, 'aria-label': `背景颜色：${name}` },
    });
    if (color) {
      btn.style.setProperty('--fe-swatch', color);
      btn.style.backgroundColor = color;
    }
    btn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const chain = editor.chain().focus();
      if (color) chain.setBackgroundColor(color).run();
      else chain.unsetBackgroundColor().run();
      activeBg = (color || '').toLowerCase();
      syncSelected();
    });
    bgButtons.push({ btn, color });
  }

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    popover.remove();
    anchorEl?.classList.remove('is-active');
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', close);
  };
  const onPointerDown = event => {
    if (!popover.contains(event.target) && (!anchorEl || !anchorEl.contains(event.target))) close();
  };
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
  };
  const onScroll = event => {
    if (!popover.contains(event.target)) close();
  };

  const reset = popover.createEl('button', { cls: 'fe-rich-color-reset clickable-icon', text: '恢复默认', attr: { type: 'button' } });
  reset.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    editor.chain().focus().unsetColor().unsetBackgroundColor().run();
    activeColor = '';
    activeBg = '';
    syncSelected();
    close();
  });

  syncSelected();

  const box = popover.getBoundingClientRect();
  let left = 8;
  let top = 8;
  if (anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    left = rect.left;
    top = rect.bottom + 6 + box.height <= window.innerHeight - 8 ? rect.bottom + 6 : Math.max(8, rect.top - box.height - 6);
  } else if (typeof anchorOrEvent?.clientX === 'number') {
    left = anchorOrEvent.clientX;
    top = anchorOrEvent.clientY + 6 + box.height <= window.innerHeight - 8 ? anchorOrEvent.clientY + 6 : Math.max(8, anchorOrEvent.clientY - box.height - 6);
  }
  popover.style.left = `${Math.max(8, Math.min(left, window.innerWidth - box.width - 8))}px`;
  popover.style.top = `${Math.max(8, Math.min(top, window.innerHeight - box.height - 8))}px`;

  popover.feRichClose = close;
  popover.feRichAnchor = anchorEl;
  anchorEl?.classList.add('is-active');
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', close);
  return { popover, close };
}

function createColorButton(parent, editor) {
  const colorTitle = `${t('字体与背景颜色', 'Text & highlight color')} (${formatShortcut('⌘⇧H', 'Ctrl+Shift+H')})`;
  const button = parent.createEl('button', {
    cls: 'fe-rich-tool fe-rich-color-trigger clickable-icon',
    attr: { type: 'button', 'aria-label': colorTitle, title: colorTitle },
  });
  const letter = button.createSpan({ cls: 'fe-rich-color-trigger-letter', text: 'A' });
  const arrow = button.createSpan({ cls: 'fe-rich-color-trigger-arrow' });
  setIcon(arrow, 'chevron-down');
  button.addEventListener('mousedown', event => event.preventDefault());
  button.addEventListener('click', event => {
    event.preventDefault();
    openTextColorPopover(editor, button);
  });
  const update = () => {
    const attrs = editor.getAttributes('textStyle') || {};
    letter.style.color = attrs.color || '';
    letter.style.backgroundColor = attrs.backgroundColor || '';
  };
  return { button, update };
}

function colorMenu(editor, _background, event) {
  return openTextColorPopover(editor, event);
}

function alignmentMenu(editor, event) {
  const menu = new Menu();
  for (const [title, key, icon] of [['左对齐', 'left', 'align-left'], ['居中', 'center', 'align-center'], ['右对齐', 'right', 'align-right']]) menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(() => editor.chain().focus().setTextAlign(key).run()));
  menu.showAtMouseEvent(event);
}

function buildToolbar(surface, parent, floating = false) {
  const editor = surface.editor, active = [];
  if (!floating) return () => {};
  control(parent, t('正文与标题', 'Text & headings'), 'type', event => showFormatMenu(editor, event));
  control(parent, t('缩进与对齐', 'Indent & alignment'), 'align-left', event => alignmentMenu(editor, event));
  for (const [label, icon, command, type] of [
    [`${t('加粗', 'Bold')} (${formatShortcut('⌘B', 'Ctrl+B')})`, 'bold', 'toggleBold', 'bold'],
    [`${t('删除线', 'Strikethrough')} (${formatShortcut('⌘⇧X', 'Ctrl+Shift+X')})`, 'strikethrough', 'toggleStrike', 'strike'],
    [`${t('斜体', 'Italic')} (${formatShortcut('⌘I', 'Ctrl+I')})`, 'italic', 'toggleItalic', 'italic'],
    [`${t('下划线', 'Underline')} (${formatShortcut('⌘U', 'Ctrl+U')})`, 'underline', 'toggleUnderline', 'underline'],
  ]) {
    const button = control(parent, label, icon, () => editor.chain().focus()[command]().run());
    active.push({ button, type });
  }
  control(parent, `${t('插入或编辑链接', 'Insert or edit link')} (${formatShortcut('⌘K', 'Ctrl+K')})`, 'link', () => surface.editLink());
  const codeButton = control(parent, `${t('行内代码', 'Inline code')} (${formatShortcut('⌘E', 'Ctrl+E')})`, 'code', () => editor.chain().focus().toggleCode().run());
  active.push({ button: codeButton, type: 'code' });
  const colorControl = createColorButton(parent, editor);
  return () => {
    active.forEach(({ button, type }) => {
      button.classList.toggle('is-active', editor.isActive(type));
      button.setAttribute('aria-pressed', String(editor.isActive(type)));
    });
    colorControl.update();
  };
}

module.exports = {
  TEXT_COLORS,
  BG_COLORS,
  buildToolbar,
  control,
  TextPrompt,
  showFormatMenu,
  colorMenu,
  openTextColorPopover,
  closeTextColorPopovers,
  createColorButton,
  alignmentMenu,
};
