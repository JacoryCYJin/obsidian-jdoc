const { Extension, Mark, Node } = require('@tiptap/core');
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
    { types: ['paragraph', 'heading', 'blockquote', 'callout', 'columns', 'column', 'bulletList', 'orderedList', 'taskList', 'taskItem', 'listItem', 'horizontalRule', 'codeBlock', 'image', 'board', 'table', 'tableRow', 'tableCell', 'tableHeader', 'preservedBlock', 'footnoteDefinition'], attributes: {
      sourceId: { default: null, parseHTML: el => el.getAttribute('data-fe-source-id'), renderHTML: () => ({}) },
    } },
    { types: ['textStyle', 'bold', 'italic', 'strike', 'code', 'link', 'highlight', 'underline', 'hardBreak', 'image'], attributes: {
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
  parseHTML() { return [{ tag: 'span[data-fe-inline-id]' }]; },
  renderHTML() { return ['span', {}, 0]; },
});
const MixedBulletList = BulletList.extend({ content: '(listItem|taskItem)+' });
const MixedOrderedList = OrderedList.extend({ content: '(listItem|taskItem)+' });
const StyledCode = Code.extend({ excludes: '' });
function editorExtensions(app, sourcePath) {
  return [
    StarterKit.configure({ bulletList: false, orderedList: false, code: false, codeBlock: false, heading: { levels: [1, 2, 3, 4, 5, 6] }, link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['obsidian'] } }),
    MixedBulletList, MixedOrderedList, StyledCode, FeCodeBlock,
    TextStyle, Color, BackgroundColor, Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TableKit.configure({ table: { resizable: true, lastColumnResizable: true, cellMinWidth: 48 } }),
    TaskList, TaskItem.configure({ nested: true }),
    Callout, Columns, Column, HeadingFold.configure({ app, sourcePath }), imageExtension(app, sourcePath), inlineImageExtension(app, sourcePath), sourceMedia(app, sourcePath), PreservedBlock,
    boardExtension(app, sourcePath), FootnoteRef, FootnoteDefinition, SourceAttributes, SourceInline,
  ];
}
module.exports = { editorExtensions, SourceAttributes };
