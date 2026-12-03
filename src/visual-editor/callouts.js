const { Node, mergeAttributes } = require('@tiptap/core');
const { TextSelection } = require('@tiptap/pm/state');
const { setIcon } = require('obsidian');

const PALETTE = [
  ['灰色', 'light-gray', '#f1f1f3', '#aeb3b9'],
  ['蓝色', 'light-blue', '#ebeef8', '#8ca1d7'],
  ['绿色', 'light-green', '#ecf3f2', '#95bdb7'],
  ['橙色', 'light-orange', '#fcf3ee', '#eebc9e'],
  ['黄色', 'light-yellow', '#fbf6ec', '#e6ce95'],
  ['紫色', 'light-purple', '#f2effa', '#b5a7e4'],
  ['红色', 'light-red', '#fbf0ef', '#e6a8a5'],
];
const ICONS = [ ['info', '信息'], ['lightbulb', '想法'], ['bookmark', '收藏'], ['headphones', '听力'], ['pin', '重点'], ['circle-check', '完成'], ['triangle-alert', '注意'], ['square-pen', '笔记'] ];
const EMOJIS = [
  ['💡', '想法'], ['ℹ️', '信息'], ['📌', '重点'], ['🎧', '听力'], ['✅', '完成'], ['⚠️', '注意'], ['📝', '笔记'], ['🔖', '收藏'],
  ['⭐', '星标'], ['❗', '重要'], ['❓', '问题'], ['💬', '讨论'], ['📚', '阅读'], ['🎯', '目标'], ['🧠', '思考'], ['🍞', '面包'],
  ['😀', '微笑'], ['😄', '开心'], ['😂', '笑哭'], ['😍', '喜欢'], ['😎', '酷'], ['🤔', '考虑'], ['😴', '困倦'], ['😭', '哭泣'],
  ['😡', '生气'], ['👍', '赞'], ['👎', '踩'], ['👏', '鼓掌'], ['🙏', '拜托'], ['💪', '加油'], ['🤝', '合作'], ['👀', '观察'],
  ['🔥', '热门'], ['✨', '灵感'], ['🎉', '庆祝'], ['🚀', '启动'], ['☀️', '晴天'], ['🌙', '夜晚'], ['🌈', '彩虹'], ['☕', '咖啡'],
  ['🍵', '茶'], ['🍎', '苹果'], ['🍊', '橙子'], ['🍋', '柠檬'], ['🌱', '成长'], ['🌲', '树木'], ['❤️', '红心'], ['💙', '蓝心'],
  ['💚', '绿心'], ['💛', '黄心'], ['💜', '紫心'],
];
const FONT_COLORS = [ ['默认', null], ['克莱因蓝', '#002FA7'], ['朱砂红', '#C83E37'], ['落日橙', '#D96B27'], ['赭石黄', '#C89214'], ['松石绿', '#146C5E'], ['鸢尾紫', '#5B3CC4'], ['石墨灰', '#4B5563'] ];
const BORDER_COLORS = [ ['无边框', 'transparent'], ['石墨灰', '#aeb3b9'], ['朱砂红', '#e6a8a5'], ['落日橙', '#eebc9e'], ['赭石黄', '#e6ce95'], ['松石绿', '#95bdb7'], ['克莱因蓝', '#8ca1d7'], ['鸢尾紫', '#b5a7e4'] ];
const FILL_COLORS = [ ['无填充', 'transparent'], ['白色', '#ffffff'], ['淡朱砂红', '#fbf0ef'], ['淡落日橙', '#fcf3ee'], ['淡赭石黄', '#fbf6ec'], ['淡松石绿', '#ecf3f2'], ['淡克莱因蓝', '#ebeef8'], ['淡鸢尾紫', '#f2effa'], ['淡石墨灰', '#f1f1f3'], ['石墨灰', '#dfe0e3'], ['朱砂红', '#f5dcd9'], ['落日橙', '#f8e4d8'], ['赭石黄', '#f5ebd5'], ['松石绿', '#d5e5e2'], ['克莱因蓝', '#d1daf0'], ['鸢尾紫', '#e1dcf4'] ];
const isEmoji = value => /\p{Extended_Pictographic}/u.test(value || '');
function parseHex(value) {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) return null;
  return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
}
function matchSwatch(color, list) {
  const normalized = typeof color === 'string' ? color.toLowerCase() : '';
  const exact = list.find(([, value]) => value.toLowerCase() === normalized);
  if (exact) return exact[1];
  const target = parseHex(normalized);
  if (!target) return null;
  let best = null, bestDist = Infinity;
  for (const [, value] of list) {
    const rgb = parseHex(value);
    if (!rgb) continue;
    const dist = (rgb[0] - target[0]) ** 2 + (rgb[1] - target[1]) ** 2 + (rgb[2] - target[2]) ** 2;
    if (dist < bestDist) { bestDist = dist; best = value; }
  }
  return best;
}
function defaultBorder(color) {
  if (color === 'transparent') return 'transparent';
  const rgb = value => [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
  const background = rgb(color), foreground = rgb('#1f2329');
  return '#' + background.map((value, index) => Math.round(value * .86 + foreground[index] * .14).toString(16).padStart(2, '0')).join('');
}
function calloutColors(kind) {
  const imported = kind?.match(/^[\w-]+-import-([\da-f]{6}|transparent)-([\da-f]{6}|transparent)$/);
  if (imported) return [imported[1] === 'transparent' ? 'transparent' : '#' + imported[1], imported[2] === 'transparent' ? 'transparent' : '#' + imported[2]];
  const preset = PALETTE.find(([, key]) => kind === 'jdoc-' + key);
  return preset ? [preset[2], preset[3]] : ['#f1f1f3', '#aeb3b9'];
}
function containerColors(kind) {
  const [fill, border] = calloutColors(kind);
  return [fill, border || defaultBorder(fill)];
}
function containerKind(fill, border) {
  return `jdoc-import-${fill.replace('#', '')}-${border.replace('#', '')}`;
}

const Callout = Node.create({
  name: 'callout', group: 'block', content: 'block+', defining: true, isolating: true,
  addAttributes() { return {
    kind: { default: 'jdoc-light-gray', parseHTML: el => el.getAttribute('data-fe-callout') || 'jdoc-light-gray' },
    icon: { default: 'info', parseHTML: el => el.getAttribute('data-icon') || 'info' },
    iconOrigin: { default: 'default', parseHTML: el => el.getAttribute('data-icon-origin') || 'default' },
    textColor: { default: null, parseHTML: el => el.getAttribute('data-text-color') || null },
    title: { default: '', parseHTML: el => el.getAttribute('data-title') || '' },
  }; },
  parseHTML() { return [{ tag: 'aside[data-fe-callout]' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['aside', mergeAttributes(HTMLAttributes, { 'data-fe-callout': node.attrs.kind, 'data-icon': node.attrs.icon, 'data-text-color': node.attrs.textColor, 'data-title': node.attrs.title }), 0]; },
  addCommands() { return { setCallout: attrs => ({ commands }) => commands.wrapIn(this.name, attrs) }; },
  addNodeView() { return ({ node, editor, getPos }) => {
    const dom = document.createElement('aside'); dom.className = 'fe-rich-callout';
    const controls = dom.appendChild(document.createElement('div')); controls.className = 'fe-rich-callout-controls'; controls.contentEditable = 'false';
    const control = (label, iconName) => {
      const element = controls.appendChild(document.createElement('button')); element.type = 'button'; element.className = 'fe-rich-callout-control clickable-icon'; element.setAttribute('aria-label', label); element.title = label; setIcon(element, iconName);
      element.addEventListener('mousedown', event => event.preventDefault()); return element;
    };
    const color = control('设置高亮块颜色', 'paint-bucket');
    const icon = dom.appendChild(document.createElement('button')); icon.className = 'fe-rich-callout-icon clickable-icon'; icon.type = 'button'; icon.contentEditable = 'false'; icon.setAttribute('aria-label', '更换高亮块表情'); icon.title = '点击更换表情';
    const title = dom.appendChild(document.createElement('input')); title.className = 'fe-rich-callout-title'; title.contentEditable = 'false'; title.setAttribute('aria-label', '高亮块标题');
    const body = dom.appendChild(document.createElement('div')); body.className = 'fe-rich-callout-body';
    let current = node, panel = null;
    const closePanel = () => {
      if (!panel) return;
      panel.removeListeners?.(); panel.remove(); panel = null;
    };
    const openPanel = (anchor, className) => {
      closePanel();
      const element = document.createElement('div'); element.className = `fe-rich-callout-popover ${className}`; element.role = 'dialog';
      document.body.appendChild(element); panel = element;
      const pointerdown = event => { if (!element.contains(event.target) && !anchor.contains(event.target)) closePanel(); };
      const keydown = event => { if (event.key === 'Escape') { closePanel(); anchor.focus(); } };
      const resize = () => closePanel();
      const scroll = event => { if (!element.contains(event.target)) closePanel(); };
      document.addEventListener('pointerdown', pointerdown, true); document.addEventListener('keydown', keydown, true); window.addEventListener('resize', resize); document.addEventListener('scroll', scroll, true);
      element.removeListeners = () => { document.removeEventListener('pointerdown', pointerdown, true); document.removeEventListener('keydown', keydown, true); window.removeEventListener('resize', resize); document.removeEventListener('scroll', scroll, true); };
      return element;
    };
    const placePanel = anchor => {
      const rect = anchor.getBoundingClientRect(), box = panel.getBoundingClientRect();
      const centeredLeft = rect.left + (rect.width - box.width) / 2;
      panel.style.left = `${Math.max(8, Math.min(centeredLeft, window.innerWidth - box.width - 8))}px`;
      panel.style.top = `${Math.max(8, rect.bottom + 8 + box.height <= window.innerHeight ? rect.bottom + 8 : rect.top - box.height - 8)}px`;
    };
    const optionButton = (parent, className, text, label) => {
      const element = document.createElement('button'); element.type = 'button'; element.className = `${className} clickable-icon`; element.textContent = text; element.setAttribute('aria-label', label); element.title = label;
      element.addEventListener('mousedown', event => event.preventDefault()); parent.appendChild(element); return element;
    };
    const focus = () => { const pos = getPos(); if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos + 1)))); };
    const update = attrs => { const pos = getPos(); if (typeof pos === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs })); };
    const choose = attrs => { update(attrs); closePanel(); };
    const showEmoji = () => {
      const element = openPanel(icon, 'fe-rich-emoji-picker'); element.setAttribute('aria-label', '选择表情');
      const search = document.createElement('input'); search.type = 'text'; search.placeholder = '搜索或粘贴 emoji'; search.setAttribute('aria-label', '搜索或粘贴 emoji'); element.appendChild(search);
      const grid = document.createElement('div'); grid.className = 'fe-rich-callout-emojis'; element.appendChild(grid);
      const render = () => {
        const query = search.value.trim().toLowerCase();
        const values = EMOJIS.filter(([emoji, name]) => !query || emoji === query || name.toLowerCase().includes(query));
        const graphemes = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(query));
        if (graphemes.length === 1 && isEmoji(query) && !values.some(([emoji]) => emoji === query)) values.unshift([query, '使用自定义表情']);
        grid.replaceChildren();
        for (const [emoji, name] of values) {
          const option = optionButton(grid, 'fe-rich-callout-emoji', emoji, name);
          const selected = current.attrs.icon === emoji; option.classList.toggle('is-selected', selected); option.setAttribute('aria-pressed', String(selected));
          option.addEventListener('click', () => choose({ icon: emoji, iconOrigin: 'emoji' }));
        }
        if (!values.length) { const empty = document.createElement('div'); empty.className = 'fe-rich-callout-emoji-empty'; empty.textContent = '没有匹配的表情'; grid.appendChild(empty); }
      };
      search.addEventListener('input', render); render(); placePanel(icon); requestAnimationFrame(() => search.focus());
    };
    const showColors = () => {
      const element = openPanel(color, 'fe-rich-callout-color-panel'); element.setAttribute('aria-label', '高亮块颜色');
      const section = text => { const label = document.createElement('div'); label.className = 'fe-rich-callout-menu-label'; label.textContent = text; element.appendChild(label); };
      const options = className => { const row = document.createElement('div'); row.className = className; element.appendChild(row); return row; };
      const [fill, border] = containerColors(current.attrs.kind);
      const activeBorder = matchSwatch(border, BORDER_COLORS);
      const activeFill = matchSwatch(fill, FILL_COLORS);
      section('边框颜色');
      const borders = options('fe-rich-callout-swatches');
      for (const [name, value] of BORDER_COLORS) {
        const option = optionButton(borders, 'fe-rich-callout-swatch', '', name + '边框'); option.style.setProperty('--fe-callout-swatch', value); option.classList.toggle('is-transparent', value === 'transparent');
        const selected = activeBorder === value; option.classList.toggle('is-selected', selected); option.setAttribute('aria-pressed', String(selected));
        option.addEventListener('click', () => choose({ kind: containerKind(fill, value) }));
      }
      section('填充颜色');
      const fills = options('fe-rich-callout-swatches fe-rich-callout-fill-colors');
      for (const [name, value] of FILL_COLORS) {
        const option = optionButton(fills, 'fe-rich-callout-swatch', '', name + '填充'); option.style.setProperty('--fe-callout-swatch', value); option.classList.toggle('is-transparent', value === 'transparent');
        const selected = activeFill === value; option.classList.toggle('is-selected', selected); option.setAttribute('aria-pressed', String(selected));
        option.addEventListener('click', () => choose({ kind: containerKind(value, border) }));
      }
      const reset = optionButton(element, 'fe-rich-callout-reset', '恢复默认'); reset.addEventListener('click', () => choose({ kind: 'jdoc-light-gray', textColor: null }));
      placePanel(color);
    };
    const paint = () => {
      const [bg, border] = calloutColors(current.attrs.kind);
      dom.style.setProperty('--fe-rich-callout-color', bg); dom.style.borderColor = border || 'color-mix(in srgb, ' + bg + ', #1f2329 14%)';
      dom.style.color = current.attrs.textColor || '';
      dom.classList.toggle('has-title', !!current.attrs.title);
      if (title.value !== current.attrs.title) title.value = current.attrs.title;
      if (isEmoji(current.attrs.icon)) icon.textContent = current.attrs.icon;
      else setIcon(icon, ICONS.some(([key]) => key === current.attrs.icon) ? current.attrs.icon : 'info');
    };
    icon.addEventListener('mousedown', event => event.preventDefault());
    icon.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); focus(); showEmoji(); });
    color.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); focus(); showColors(); });
    title.addEventListener('input', () => update({ title: title.value }));
    title.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); focus(); editor.commands.focus(); } });
    paint();
    return { dom, contentDOM: body, update(next) { if (next.type !== current.type) return false; current = next; paint(); return true; },
      destroy() { closePanel(); },
      stopEvent: event => icon.contains(event.target) || controls.contains(event.target) || event.target === title,
      ignoreMutation: mutation => mutation.target === dom || icon.contains(mutation.target) || controls.contains(mutation.target) || mutation.target === title };
  }; },
});
module.exports = { Callout, PALETTE, ICONS, EMOJIS, FONT_COLORS, BORDER_COLORS, FILL_COLORS, calloutColors, containerColors, containerKind };
