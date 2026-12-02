const { Node } = require('@tiptap/core');
const { resolveResource } = require('./media');

function safeVideo(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://player.bilibili.com' && url.pathname === '/player.html' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
const colorPattern = /^(?:#[\da-f]{3,8}|rgba?\([\d.,% ]+\)|transparent)$/i;

function sourceMedia(app, sourcePath) {
  return Node.create({
    name: 'sourceMedia',
    group: 'block', atom: true, selectable: true,
    addAttributes() {
      return Object.fromEntries(Object.entries({
        path: 'data-fe-asset', label: 'data-fe-asset-name', mode: 'data-fe-asset-mode',
        mime: 'data-fe-mime', video: 'data-fe-video',
      }).map(([key, attr]) => [key, {
        default: null,
        parseHTML: el => el.getAttribute(attr),
        renderHTML: values => values[key] ? { [attr]: values[key] } : {},
      }]));
    },
    parseHTML() { return [{ tag: 'section[data-fe-asset]' }, { tag: 'section[data-fe-video]' }]; },
    renderHTML({ HTMLAttributes }) { return ['section', HTMLAttributes]; },
    addNodeView() { return ({ node }) => {
      const dom = document.createElement('figure');
      dom.className = 'fe-rich-source-media';
      dom.contentEditable = 'false';
      const { path, label, mode, mime, video } = node.attrs;
      if (video) {
        const src = safeVideo(video);
        if (src) {
          const frame = dom.appendChild(document.createElement('iframe'));
          frame.src = src; frame.title = '哔哩哔哩'; frame.loading = 'lazy';
          frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
          frame.referrerPolicy = 'no-referrer';
        }
      } else {
        const resource = resolveResource(app, path, sourcePath);
        if (mode === 'Preview' && resource && (mime === 'application/pdf' || mime?.startsWith('audio/'))) {
          const preview = dom.appendChild(document.createElement(mime === 'application/pdf' ? 'iframe' : 'audio'));
          preview.src = resource;
          if (mime === 'application/pdf') { preview.title = label; preview.loading = 'lazy'; }
          else { preview.controls = true; preview.preload = 'none'; }
        }
        const link = dom.appendChild(document.createElement('a'));
        link.href = resource || '#';
        link.textContent = label || path;
        link.addEventListener('click', event => {
          event.preventDefault();
          if (path) void app.workspace.openLinkText(path, sourcePath, event.metaKey || event.ctrlKey);
        });
      }
      return { dom, stopEvent: () => true, ignoreMutation: () => true };
    }; },
  });
}
module.exports = { sourceMedia, safeVideo, colorPattern };
