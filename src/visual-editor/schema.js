const { Extension, Mark, Node, mergeAttributes } = require('@tiptap/core');
const { Plugin, PluginKey } = require('@tiptap/pm/state');
const { Decoration, DecorationSet } = require('@tiptap/pm/view');
const { StarterKit } = require('@tiptap/starter-kit');
const { TableKit } = require('@tiptap/extension-table');
const { TextStyle, Color, BackgroundColor } = require('@tiptap/extension-text-style');
const { Highlight } = require('@tiptap/extension-highlight');
const { TaskList } = require('@tiptap/extension-task-list');
const { TaskItem } = require('@tiptap/extension-task-item');
const { BulletList, OrderedList } = require('@tiptap/extension-list');
const { Code } = require('@tiptap/extension-code');
const { TextAlign } = require('@tiptap/extension-text-align');
const { Callout } = require('./callouts');
const { Columns, Column } = require('./columns');
const { FeCodeBlock } = require('./code-block');
const { HeadingFold } = require('./heading-fold');
const { MathInline, MathBlock } = require('./math');
const { SearchHighlight } = require('./search');
const { imageExtension, inlineImageExtension, PreservedBlock } = require('./media');
const { sourceMedia, colorPattern } = require('./source-media');
const { boardExtension } = require('../board/extension');

function dataAttribute(name, parse = value => value) {
  return {
    default: null,
    parseHTML: el => parse(el.getAttribute(name)),
    renderHTML: (attrs) => {
      const key = { 'data-fe-code-wrap': 'sourceWrap', 'data-fe-code-caption': 'sourceCaption', 'data-fe-heading-number': 'sourceNumber',
        'data-fe-indent': 'sourceIndent', 'data-fe-page-list': 'sourcePageList', 'data-fe-list-marker': 'sourceListMarker' }[name];
      return attrs[key] === null || attrs[key] === undefined ? {} : { [name]: attrs[key] };
    },
  };
}

const SourceAttributes = Extension.create({
  name: 'feSourceAttributes',
  addGlobalAttributes() { return [
    { types: ['paragraph', 'heading', 'blockquote', 'callout', 'columns', 'column', 'bulletList', 'orderedList', 'taskList', 'taskItem', 'listItem', 'horizontalRule', 'codeBlock', 'image', 'board', 'mathBlock', 'table', 'tableRow', 'tableCell', 'tableHeader', 'preservedBlock', 'footnoteDefinition'], attributes: {
      sourceId: { default: null, parseHTML: el => el.getAttribute('data-fe-source-id'), renderHTML: () => ({}) },
    } },
    { types: ['textStyle', 'bold', 'italic', 'strike', 'code', 'link', 'highlight', 'underline', 'hardBreak', 'image', 'mathInline'], attributes: {
      sourceInlineId: dataAttribute('data-fe-inline-id'),
    } },
    { types: ['hardBreak'], attributes: {
      soft: { default: false, parseHTML: el => el.getAttribute('data-fe-soft') === 'true', renderHTML: () => ({}) },
    } },
    { types: ['heading'], attributes: { sourceNumber: dataAttribute('data-fe-heading-number') } },
    { types: ['paragraph'], attributes: { sourceIndent: dataAttribute('data-fe-indent') } },
    { types: ['listItem'], attributes: { sourceListMarker: dataAttribute('data-fe-list-marker') } },
    { types: ['bulletList'], attributes: { sourcePageList: dataAttribute('data-fe-page-list') } },
    { types: ['codeBlock'], attributes: {
      sourceWrap: dataAttribute('data-fe-code-wrap'), sourceCaption: dataAttribute('data-fe-code-caption'), sourceInfo: dataAttribute('data-fe-code-info'),
    } },
    { types: ['table'], attributes: {
      sourceCaption: {
        default: null,
        parseHTML: el => el.getAttribute('data-fe-table-caption') || null,
        renderHTML: attrs => attrs.sourceCaption ? { 'data-fe-table-caption': attrs.sourceCaption } : {},
      },
    } },
    { types: ['tableCell', 'tableHeader'], attributes: {
      sourceFill: {
        default: null,
        parseHTML: el => colorPattern.test(el.style.backgroundColor) ? el.style.backgroundColor : null,
        renderHTML: attrs => attrs.sourceFill ? { style: 'background-color:' + attrs.sourceFill } : {},
      },
      sourceVerticalAlign: {
        default: null,
        parseHTML: el => { const v = el.getAttribute('data-fe-valign') || el.style.verticalAlign; return ['top', 'middle', 'bottom'].includes(v) ? v : null; },
        renderHTML: attrs => attrs.sourceVerticalAlign ? { 'data-fe-valign': attrs.sourceVerticalAlign, style: 'vertical-align:' + attrs.sourceVerticalAlign } : {},
      },
      sourceTextAlign: {
        default: null,
        parseHTML: el => { const a = el.getAttribute('data-fe-align') || el.style.textAlign; return ['left','center','right','justify'].includes(a) ? a : null; },
        renderHTML: attrs => attrs.sourceTextAlign ? { 'data-fe-align': attrs.sourceTextAlign, style: 'text-align:' + attrs.sourceTextAlign } : {},
      },
    } },
    { types: ['link'], attributes: {
      wikiTarget: { default: null, parseHTML: el => el.getAttribute('data-fe-wiki'), renderHTML: attrs => attrs.wikiTarget ? { 'data-fe-wiki': attrs.wikiTarget } : {} },
      referenceId: dataAttribute('data-fe-reference-id'), referenceStyle: dataAttribute('data-fe-reference-style'),
    } },
  ]; },
});
const FootnoteRef = Node.create({
  name: 'footnoteRef', inline: true, group: 'inline', atom: true,
  addAttributes() { return {
    noteId: { default: '', parseHTML: el => el.getAttribute('data-fe-footnote-ref') || '' },
    sourceInlineId: { default: null, parseHTML: el => el.getAttribute('data-fe-inline-id'), renderHTML: () => ({}) },
  }; },
  parseHTML() { return [{ tag: 'sup[data-fe-footnote-ref]' }]; },
  renderHTML({ node }) { return ['sup', { 'data-fe-footnote-ref': node.attrs.noteId }, `[^${node.attrs.noteId}]`]; },
});
const FootnoteDefinition = Node.create({
  name: 'footnoteDefinition', group: 'block', content: 'block+', defining: true,
  addAttributes() { return { noteId: { default: '', parseHTML: el => el.getAttribute('data-fe-footnote-definition') || '' } }; },
  parseHTML() { return [{ tag: 'section[data-fe-footnote-definition]' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['section', { ...HTMLAttributes, 'data-fe-footnote-definition': node.attrs.noteId }, 0]; },
});
const SourceInline = Mark.create({
  name: 'sourceInline', excludes: '',
  addAttributes() { return { sourceInlineId: { default: null, parseHTML: el => el.getAttribute('data-fe-inline-id'), renderHTML: () => ({}) } }; },
  parseHTML() { return [{ tag: 'span[data-fe-inline-id]:not([data-fe-math-inline])' }]; },
  renderHTML() { return ['span', {}, 0]; },
});
const MixedBulletList = BulletList.extend({ content: '(listItem|taskItem)+' });
const MixedOrderedList = OrderedList.extend({ content: '(listItem|taskItem)+' });
const StyledCode = Code.extend({ excludes: '', priority: 1000 });
const BLOCK_HOVER_KEY = new PluginKey('feBlockHoverHighlight');
const BlockHoverHighlight = Extension.create({
  name: 'feBlockHoverHighlight',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: BLOCK_HOVER_KEY,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          const meta = tr.getMeta(BLOCK_HOVER_KEY);
          if (meta === null) return DecorationSet.empty;
          if (meta && Number.isInteger(meta.from) && Number.isInteger(meta.to) && meta.to > meta.from && meta.to <= tr.doc.content.size) {
            return DecorationSet.create(tr.doc, [Decoration.node(meta.from, meta.to, { class: 'fe-rich-block-hover-highlight' })]);
          }
          return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
        },
      },
      props: {
        decorations(state) { return BLOCK_HOVER_KEY.getState(state); },
      },
    })];
  },
});
const TASK_VISUALLY_HIDDEN = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;';
const normalizeTaskState = value => value === 'question' ? 'question' : value === true || value === '' || value === 'true';
const nextTaskState = value => value === true ? 'question' : value === 'question' ? false : true;
const taskStateLabel = state => state === 'question' ? '待确认任务项' : state === true ? '已完成任务项' : '未完成任务项';
const TriStateTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      checked: {
        default: false,
        keepOnSplit: false,
        parseHTML: element => {
          const dataChecked = element.getAttribute('data-checked');
          if (dataChecked === 'question') return 'question';
          return dataChecked === '' || dataChecked === 'true';
        },
        renderHTML: attributes => ({
          'data-checked': attributes.checked === 'question' ? 'question' : String(Boolean(attributes.checked)),
        }),
      },
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const state = normalizeTaskState(node.attrs.checked);
    return [
      'li',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        'data-type': this.name,
        'data-checked': state === 'question' ? 'question' : String(state),
      }),
      [
        'label',
        ['input', {
          type: 'checkbox',
          checked: state === true ? 'checked' : null,
          'aria-checked': state === 'question' ? 'mixed' : String(state === true),
        }],
        ['span'],
      ],
      ['div', 0],
    ];
  },
  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }) => {
      const listItem = document.createElement('li');
      const checkboxWrapper = document.createElement('label');
      const checkboxStyler = document.createElement('span');
      const checkbox = document.createElement('input');
      const content = document.createElement('div');
      checkboxStyler.style.cssText = TASK_VISUALLY_HIDDEN;
      checkboxWrapper.contentEditable = 'false';
      checkbox.type = 'checkbox';
      const syncState = currentNode => {
        const state = normalizeTaskState(currentNode.attrs.checked);
        listItem.dataset.checked = state === 'question' ? 'question' : String(state);
        checkbox.checked = state === true;
        checkbox.indeterminate = false;
        checkbox.setAttribute('aria-checked', state === 'question' ? 'mixed' : String(state === true));
        const label = taskStateLabel(state);
        checkbox.setAttribute('aria-label', label);
        checkboxStyler.textContent = label;
      };
      checkbox.addEventListener('mousedown', event => event.preventDefault());
      checkbox.addEventListener('click', event => {
        if (!editor.isEditable && !this.options.onReadOnlyChecked) {
          event.preventDefault();
          return;
        }
        if (editor.isEditable && typeof getPos === 'function') {
          let handled = false;
          editor.chain().focus(undefined, { scrollIntoView: false }).command(({ tr }) => {
            const position = getPos();
            if (typeof position !== 'number') return false;
            const currentNode = tr.doc.nodeAt(position);
            if (!currentNode) return false;
            const next = nextTaskState(normalizeTaskState(currentNode.attrs.checked));
            tr.setNodeMarkup(position, undefined, { ...currentNode.attrs, checked: next });
            handled = true;
            return true;
          }).run();
          if (!handled) event.preventDefault();
        } else if (!editor.isEditable && this.options.onReadOnlyChecked) {
          event.preventDefault();
          this.options.onReadOnlyChecked(node, nextTaskState(normalizeTaskState(node.attrs.checked)));
        }
      });
      Object.entries(this.options.HTMLAttributes).forEach(([key, value]) => {
        if (value !== null && value !== undefined) listItem.setAttribute(key, value);
      });
      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        if (value !== null && value !== undefined) listItem.setAttribute(key, value);
      });
      listItem.setAttribute('data-type', this.name);
      syncState(node);
      checkboxWrapper.append(checkbox, checkboxStyler);
      listItem.append(checkboxWrapper, content);
      return {
        dom: listItem,
        contentDOM: content,
        update: updatedNode => {
          if (updatedNode.type !== this.type) return false;
          syncState(updatedNode);
          return true;
        },
      };
    };
  },
});
function editorExtensions(app, sourcePath) {
  return [
    StarterKit.configure({ bulletList: false, orderedList: false, code: false, codeBlock: false, heading: { levels: [1, 2, 3, 4, 5, 6] }, link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['obsidian'] } }),
    MixedBulletList, MixedOrderedList, StyledCode, FeCodeBlock,
    TextStyle, Color, BackgroundColor, Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TableKit.configure({ table: { resizable: true, lastColumnResizable: true, cellMinWidth: 48 } }),
    TaskList, TriStateTaskItem.configure({ nested: true }),
    Callout, Columns, Column, HeadingFold.configure({ app, sourcePath }), MathInline, MathBlock, SearchHighlight, BlockHoverHighlight, imageExtension(app, sourcePath), inlineImageExtension(app, sourcePath), sourceMedia(app, sourcePath), PreservedBlock,
    boardExtension(app, sourcePath), FootnoteRef, FootnoteDefinition, SourceAttributes, SourceInline,
  ];
}
module.exports = { editorExtensions, SourceAttributes, BLOCK_HOVER_KEY, BlockHoverHighlight };
