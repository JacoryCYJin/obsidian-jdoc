const { Marked } = require('marked');

const escapeHTML = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escapeHTMLText = text => String(text ?? '').replace(/&(?!#(?:x[\da-f]+|\d+);|[a-z][\da-z]+;)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escapeText = text => String(text ?? '').replace(/&(?=#(?:x[\da-f]+|\d+);|[a-z][\da-z]+;)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/([\\`*_[\]~|])/g, '\\$1');
const INLINE_HTML_TAG = /^<(\/?)(span|b|strong|em|i|u|del|s|code|mark|sup|sub|a|br|p)(?=[\s/>])([^>]*)>$/i;
const fingerprint = value => JSON.stringify(value, (key, item) => ['sourceId', 'sourceInlineId'].includes(key) ? undefined : item);
const referenceSource = raw => {
  const full = raw.match(/^\[([^\]]*)\]\[([^\]]*)\]$/);
  if (full) return { id: full[2] || full[1], style: full[2] ? 'full' : 'collapsed' };
  const shortcut = raw.match(/^\[([^\]^][^\]]*)\]$/);
  return shortcut ? { id: shortcut[1], style: 'shortcut' } : null;
};
const markdownDestination = value => {
  const source = String(value || '');
  if (/[\s()<>]/.test(source)) return `<${source.replace(/[<>\n]/g, char => encodeURIComponent(char))}>`;
  return source.replace(/\\/g, '\\\\');
};
const markdownTitle = value => value ? ` "${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"` : '';
const markdownAlt = value => String(value || '').replace(/\\/g, '\\\\').replace(/[\[\]]/g, '\\$&').replace(/\n/g, ' ');
const markdownImage = attrs => `![${markdownAlt(attrs.alt)}](${markdownDestination(attrs.source || attrs.src || '')}${markdownTitle(attrs.title)})`;
const markdownCode = value => {
  const text = String(value || '');
  const length = Math.max(0, ...(text.match(/`+/g) || []).map(run => run.length)) + 1;
  const fence = '`'.repeat(length);
  const padding = /^`|`$/.test(text) || /^ .* $/.test(text) ? ' ' : '';
  return fence + padding + text + padding + fence;
};
const colorValue = value => /^(?:#[\da-f]{3,8}|rgba?\([\d.,% ]+\))$/i.test(value || '') ? value : null;
const joinBlocks = blocks => blocks.filter(value => value !== null && value !== undefined).reduce((result, part) => {
  if (!part) return result;
  return result ? result.replace(/\n*$/, '') + '\n\n' + part.replace(/^\n*/, '') : part;
}, '');

function columnToken(source) {
  if (!/^%%\s*col-start\b[^\n]*%%\s*(?:\n|$)/.test(source)) return;
  const lines = source.split('\n');
  const columns = [];
  let depth = 0, end = -1;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^\s*%%\s*col-start\b.*%%\s*$/.test(line)) depth++;
    if (/^\s*%%\s*col-end\s*%%\s*$/.test(line)) {
      depth--;
      if (!depth) { end = index; break; }
    }
    const divider = depth === 1 && line.match(/^\s*%%\s*col-break(?:\s*:\s*([\d.]+)%?)?\s*%%\s*$/);
    if (divider) columns.push({ width: Number(divider[1]) || 1, lines: [] });
    else if (index > 0 && columns.length) columns.at(-1).lines.push(line);
  }
  if (end < 0 || columns.length < 2) return;
  const raw = lines.slice(0, end + 1).join('\n') + (end < lines.length - 1 ? '\n' : '');
  return { type: 'feColumns', raw, columns };
}

function calloutToken(source) {
  const header = source.match(/^>\s*\[!([^\]\n]+)\][+-]?([^\n]*)(?:\n|$)/);
  if (!header) return;
  const lines = source.slice(header[0].length).split('\n');
  let length = 0;
  const body = [];
  for (const line of lines) {
    if (!/^\s*>/.test(line)) break;
    body.push(line.replace(/^\s*> ?/, ''));
    length += line.length + 1;
  }
  return { type: 'feCallout', raw: source.slice(0, Math.min(source.length, header[0].length + length)),
    kind: header[1].split('|')[0], metadata: header[1].split('|').slice(1).join('|'), title: header[2].trim(), body: body.join('\n') };
}

function footnoteDefinitionToken(source) {
  const first = source.match(/^\[\^([^\]\n]+)\]:[ \t]*(.*)(?:\n|$)/);
  if (!first) return;
  let raw = first[0], body = first[2];
  const rest = source.slice(raw.length).split('\n');
  while (rest.length && /^(?: {2,}|\t)/.test(rest[0])) {
    const line = rest.shift();
    raw += line + '\n'; body += '\n' + line.replace(/^(?: {2,4}|\t)/, '');
  }
  return { type: 'feFootnoteDefinition', raw, id: first[1], body };
}

function skipCodeSpan(source, start) {
  let ticks = 1;
  while (source[start + ticks] === '`') ticks++;
  const delim = '`'.repeat(ticks);
  let j = start + ticks;
  while (j < source.length) {
    const next = source.indexOf(delim, j);
    if (next < 0) break;
    if ((next === 0 || source[next - 1] !== '`') && source[next + ticks] !== '`') return next + ticks;
    j = next + 1;
  }
  return start + ticks;
}

function findStrongClose(source) {
  let i = 2;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '\n' && source[i + 1] === '\n') return -1;
    if (ch === '\r' && source[i + 1] === '\n' && source[i + 2] === '\r' && source[i + 3] === '\n') return -1;
    if (ch === '`') { i = skipCodeSpan(source, i); continue; }
    if (ch === '*' && source[i + 1] === '*') {
      let run = 2;
      while (source[i + run] === '*') run++;
      const closePos = i + run - 2;
      if (closePos > 2 && !/\s/.test(source[closePos - 1])) return closePos;
      i += run;
      continue;
    }
    i++;
  }
  return -1;
}

const blockStart = pattern => source => {
  const index = source.search(pattern);
  return index < 0 ? -1 : index + 1;
};

const markdown = new Marked({ gfm: true, breaks: false, extensions: [
  { name: 'feBoard', level: 'block', start: blockStart(/\n!\[\[[^\]\n]+\.excalidraw(?:\|[^\]\n]*)?\]\]/), tokenizer(source) {
    const match = source.match(/^!\[\[([^\]\n|]+\.excalidraw)(?:\|[^\]\n]*)?\]\][ \t]*(?:\n|$)/);
    if (match) return { type: 'feBoard', raw: match[0], path: match[1] };
  } },
  { name: 'feMathBlock', level: 'block', start: blockStart(/\n[ \t]*\$\$/), tokenizer(source) {
    const multi = source.match(/^[ \t]*\$\$[ \t]*\r?\n([\s\S]+?)\r?\n[ \t]*\$\$[ \t]*(?:\r?\n|$)/);
    if (multi && multi[1].trim()) return { type: 'feMathBlock', raw: multi[0], latex: multi[1].trim() };
    const single = source.match(/^[ \t]*\$\$([^\n]+?)\$\$[ \t]*(?:\r?\n|$)/);
    if (single && single[1].trim() && !single[1].includes('$$')) return { type: 'feMathBlock', raw: single[0], latex: single[1].trim() };
  } },
  { name: 'feFootnoteDefinition', level: 'block', start: blockStart(/\n\[\^/), tokenizer: footnoteDefinitionToken },
  { name: 'feColumns', level: 'block', start: blockStart(/\n%%\s*col-start\b/), tokenizer: columnToken },
  { name: 'feCallout', level: 'block', start: blockStart(/\n>\s*\[!/), tokenizer: calloutToken },
  { name: 'feFootnoteRef', level: 'inline', start: source => source.indexOf('[^'), tokenizer(source) {
    const match = source.match(/^\[\^([^\]\n]+)\](?!:)/);
    if (match) return { type: 'feFootnoteRef', raw: match[0], id: match[1] };
  } },
  { name: 'feHighlight', level: 'inline', start: source => source.indexOf('=='), tokenizer(source) {
    const match = source.match(/^==(?!\s)([^\n]+?)(?<!\s)==/);
    if (match) return { type: 'feHighlight', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
  } },
  { name: 'feStrong', level: 'inline', start: source => source.indexOf('**'), tokenizer(source) {
    if (!source.startsWith('**') || source.startsWith('***')) return;
    if (source.length < 5 || /\s/.test(source[2])) return;
    const close = findStrongClose(source);
    if (close < 0) return;
    const inner = source.slice(2, close);
    if (!inner || !inner.trim()) return;
    return { type: 'strong', raw: source.slice(0, close + 2), text: inner, tokens: this.lexer.inlineTokens(inner) };
  } },
  { name: 'feMathInline', level: 'inline', start: source => source.indexOf('$'), tokenizer(source) {
    if (!source.startsWith('$') || source.startsWith('$$')) return;
    if (source.length < 3 || /^[\s$]/.test(source[1])) return;
    for (let i = 1; i < source.length; i++) {
      const ch = source[i];
      if (ch === '\\') { i++; continue; }
      if (ch === '\n' || ch === '\r') return;
      if (ch === '$') {
        if (i === 1 || /\s/.test(source[i - 1])) return;
        if (source[i + 1] === '$' || /^\d/.test(source[i + 1] || '')) return;
        return { type: 'feMathInline', raw: source.slice(0, i + 1), latex: source.slice(1, i) };
      }
    }
  } },
  { name: 'feWiki', level: 'inline', start: source => source.indexOf('[['), tokenizer(source) {
    const match = source.match(/^(!?)\[\[([^\]\n]+)\]\]/);
    if (match) return { type: 'feWiki', raw: match[0], image: !!match[1], target: match[2] };
  }, renderer(token) {
    const [target, label] = token.target.replace(/\\\|/g, '|').split('|');
    if (token.image) return `<img data-fe-src="${escapeHTML(target)}" src="${escapeHTML(target)}" alt="${escapeHTML(label && !/^\d/.test(label) ? label : '')}"${/^\d+$/.test(label || '') ? ` width="${label}"` : ''}>`;
    return `<a href="obsidian://open?file=${encodeURIComponent(target)}" data-fe-wiki="${escapeHTML(target)}">${escapeHTML(label || target)}</a>`;
  } },
] });

function splitTableCellBreaks(text) {
  const source = String(text ?? '');
  let output = '';
  let i = 0;
  while (i < source.length) {
    if (source[i] === '`') {
      const end = skipCodeSpan(source, i);
      output += source.slice(i, end);
      i = end;
      continue;
    }
    if (source[i] === '<') {
      const br = source.slice(i).match(/^<br\s*\/?\s*>/i);
      if (br) { output += '\n\n'; i += br[0].length; continue; }
    }
    output += source[i++];
  }
  return output;
}

function tableGrid(raw) {
  const lines = raw.trim().split('\n');
  const cells = line => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
  if (lines.length < 2 || !cells(lines[1]).every(cell => /^:?-{2,}:?$/.test(cell))) return null;
  const header = cells(lines[0]);
  const rows = [header, ...lines.slice(2).map(cells)].map(row => header.map((_, i) => row[i] || ''));
  const owners = rows.map(() => []), anchors = new Map();
  for (let y = 0; y < rows.length; y++) for (let x = 0; x < header.length; x++) {
    const text = rows[y][x];
    let owner = text === '^^' ? owners[y - 1]?.[x] : ['<', '>>'].includes(text) ? owners[y][x - 1] : null;
    if (!owner) { owner = `${y}:${x}`; anchors.set(owner, { y, x, bottom: y, right: x, text }); }
    owners[y][x] = owner;
    const cell = anchors.get(owner);
    cell.bottom = Math.max(cell.bottom, y); cell.right = Math.max(cell.right, x);
  }
  for (const [id, cell] of anchors) for (let y = cell.y; y <= cell.bottom; y++) for (let x = cell.x; x <= cell.right; x++) {
    if (owners[y][x] !== id) throw new Error('表格合并区域不是完整矩形，已保留原内容。');
  }
  return { rows, anchors, align: cells(lines[1]).map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : cell.startsWith(':') ? 'left' : null) };
}

class DocumentCodec {
  constructor(document, options = {}) {
    this.document = document;
    this.sourcePath = options.sourcePath || '';
    this.original = '';
    this.prefix = '';
    this.sources = new Map();
    this.counter = 0;
    this.trackSources = true;
    this.baseline = null;
    this.unsupported = [];
    this.rootTokens = []; this.rootBody = '';
  }

  parse(source) {
    this.trackSources = true;
    this.original = source;
    this.sources.clear(); this.counter = 0; this.unsupported = []; this.rootTokens = []; this.rootBody = source;
    this.prefix = source.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)*/)?.[0] || '';
    return this.blocks(source.slice(this.prefix.length), true);
  }

  parseFragment(source) {
    const prevTrack = this.trackSources;
    this.trackSources = false;
    try {
      return this.blocks(String(source ?? '').replace(/\r\n?/g, '\n'), false);
    } finally {
      this.trackSources = prevTrack;
    }
  }

  remember(raw, token) {
    if (!this.trackSources) return '';
    const id = `s${++this.counter}`;
    this.sources.set(id, { raw });
    if (token) token.sourceId = id;
    return ` data-fe-source-id="${id}"`;
  }

  rememberInline(raw) {
    const id = `i${++this.counter}`;
    this.sources.set(id, { raw, inline: true });
    return id;
  }

  inline(tokens, inHtml = false) {
    const skipTrack = inHtml || !this.trackSources;
    const list = tokens || [];
    const output = [];
    for (let index = 0; index < list.length; index++) {
      const token = list[index];
      const raw = token.raw || '';
      if (token.type === 'html') {
        const tagMatch = raw.trim().match(INLINE_HTML_TAG);
        if (tagMatch) {
          const isClose = tagMatch[1] === '/', tagName = tagMatch[2].toLowerCase();
          if (tagName === 'br') {
            const attr = skipTrack ? '' : ` data-fe-inline-id="${this.rememberInline(raw)}"`;
            output.push(`<br${attr}>`);
            continue;
          }
          if (!isClose && !raw.trim().endsWith('/>')) {
            let depth = 1, end = -1;
            for (let j = index + 1; j < list.length; j++) {
              if (list[j].type !== 'html') continue;
              const innerMatch = (list[j].raw || '').trim().match(INLINE_HTML_TAG);
              if (!innerMatch || innerMatch[2].toLowerCase() !== tagName) continue;
              if (innerMatch[1] === '/') depth--;
              else if (!(list[j].raw || '').trim().endsWith('/>')) depth++;
              if (depth === 0) { end = j; break; }
            }
            if (end > index) {
              const slice = list.slice(index, end + 1);
              const fullRaw = slice.map(item => item.raw || '').join('');
              const innerHtml = this.inline(list.slice(index + 1, end), true);
              const paired = raw + innerHtml + (list[end].raw || '');
              if (tagName === 'p' || skipTrack) output.push(paired);
              else output.push(`<span data-fe-inline-id="${this.rememberInline(fullRaw)}">${paired}</span>`);
              index = end;
              continue;
            }
          }
          output.push(raw);
          continue;
        }
        const attr = skipTrack ? '' : ` data-fe-inline-id="${this.rememberInline(raw)}"`;
        output.push(skipTrack ? escapeHTMLText(raw) : `<span${attr}>${escapeHTMLText(raw)}</span>`);
        continue;
      }
      const attr = skipTrack ? '' : ` data-fe-inline-id="${this.rememberInline(raw)}"`;
      switch (token.type) {
        case 'text': {
          const content = token.tokens ? this.inline(token.tokens, inHtml) : escapeHTMLText(token.text || '').split('\n').join(`<br data-fe-soft="true"${attr}>`);
          output.push(skipTrack ? content : `<span${attr}>${content}</span>`);
          break;
        }
        case 'escape': output.push(skipTrack ? escapeHTMLText(token.text || '') : `<span${attr}>${escapeHTMLText(token.text || '')}</span>`); break;
        case 'strong': output.push(`<strong${attr}>${this.inline(token.tokens, inHtml)}</strong>`); break;
        case 'em': output.push(`<em${attr}>${this.inline(token.tokens, inHtml)}</em>`); break;
        case 'del': output.push(`<del${attr}>${this.inline(token.tokens, inHtml)}</del>`); break;
        case 'codespan': output.push(`<code${attr}>${escapeHTMLText(token.text || '')}</code>`); break;
        case 'br': output.push(`<br${attr}>`); break;
        case 'link': {
          const reference = referenceSource(raw);
          const referenceAttrs = reference ? ` data-fe-reference-id="${escapeHTML(reference.id)}" data-fe-reference-style="${reference.style}"` : '';
          output.push(`<a href="${escapeHTML(token.href || '')}"${token.title ? ` title="${escapeHTML(token.title)}"` : ''}${attr}${referenceAttrs}>${this.inline(token.tokens, inHtml)}</a>`);
          break;
        }
        case 'image': output.push(`<img src="${escapeHTML(token.href || '')}" data-fe-src="${escapeHTML(token.href || '')}" alt="${escapeHTML(token.text || '')}"${token.title ? ` title="${escapeHTML(token.title)}"` : ''}${attr}>`); break;
        case 'feFootnoteRef': output.push(`<sup data-fe-footnote-ref="${escapeHTML(token.id)}"${attr}>[^${escapeHTML(token.id)}]</sup>`); break;
        case 'feHighlight': output.push(`<mark${attr}>${this.inline(token.tokens, inHtml)}</mark>`); break;
        case 'feMathInline': output.push(`<span data-fe-math-inline="true" data-latex="${escapeHTML(token.latex || '')}"${attr}></span>`); break;
        case 'feWiki': {
          const [target, label] = token.target.replace(/\\\|/g, '|').split('|');
          if (token.image) output.push(`<img data-fe-src="${escapeHTML(target)}" src="${escapeHTML(target)}" alt="${escapeHTML(label && !/^\d/.test(label) ? label : '')}"${/^\d+$/.test(label || '') ? ` width="${label}"` : ''}${attr}>`);
          else output.push(`<a href="obsidian://open?file=${encodeURIComponent(target)}" data-fe-wiki="${escapeHTML(target)}"${attr}>${escapeHTML(label || target)}</a>`);
          break;
        }
        default: output.push(markdown.Parser.parseInline([token], markdown.defaults)); break;
      }
    }
    return output.join('');
  }

  blocks(source, root = false) {
    const tokens = markdown.lexer(source);
    if (root && tokens.map(token => token.raw || '').join('') === source) this.rootTokens = tokens;
    let widthData = null, tableMeta = null, metaTokens = [];
    const metaRaw = () => metaTokens.map(item => item.raw || '').join('');
    const flushDangling = () => {
      if (!metaTokens.length) return '';
      const dangling = metaRaw();
      widthData = null; tableMeta = null; metaTokens = [];
      return this.protectedBlock({ type: 'html', raw: dangling }, this.remember(dangling));
    };
    return tokens.map(token => {
      if (token.type === 'html') {
        const unifiedMatch = token.raw.match(/^<!--\s*jdoc:table\s+(\{.*\})\s*-->\s*$/);
        if (unifiedMatch) {
          try {
            const parsed = JSON.parse(unifiedMatch[1]);
            if (Array.isArray(parsed.w)) widthData = parsed.w;
            const rest = { ...parsed };
            delete rest.w;
            if (Object.keys(rest).length) tableMeta = rest;
            metaTokens.push(token);
            return '';
          } catch { /* Preserve malformed metadata as an ordinary protected block. */ }
        }
        const widthMatch = token.raw.match(/^<!--\s*fe-table-widths:(\[[\d., null]+\])\s*-->\s*$/);
        if (widthMatch) { try { widthData = JSON.parse(widthMatch[1]); metaTokens.push(token); return ''; } catch { /* Preserve malformed metadata as an ordinary protected block. */ } }
        const metaMatch = token.raw.match(/^<!--\s*fe-table-meta:(\{.*\})\s*-->\s*$/);
        if (metaMatch) { try { tableMeta = JSON.parse(metaMatch[1]); metaTokens.push(token); return ''; } catch { /* Preserve malformed metadata as an ordinary protected block. */ } }
      }
      if (token.type === 'space') { if (metaTokens.length) metaTokens.push(token); return ''; }
      if (metaTokens.length && token.type === 'table') {
        const prefixRaw = metaRaw();
        token.widths = widthData; token.tableMeta = tableMeta; token.tableRaw = token.raw; token.raw = prefixRaw + token.raw;
        for (const consumed of metaTokens) consumed.raw = '';
        widthData = null; tableMeta = null; metaTokens = [];
      } else if (metaTokens.length) {
        return flushDangling() + this.block(token);
      }
      return this.block(token);
    }).join('') + flushDangling();
  }

  block(token) {
    if (token.type === 'space' || token.type === 'checkbox') return '';
    const attr = this.remember(token.raw || '', token);
    const wrap = (tag, content, attributes = '') => `<${tag}${attr}${attributes}>${content}</${tag}>`;
    switch (token.type) {
      case 'feBoard': return wrap('section', '', ` data-fe-board="${escapeHTML(token.path)}"`);
      case 'feMathBlock': return wrap('div', '', ` data-fe-math-block="true" data-latex="${escapeHTML(token.latex || '')}"`);
      case 'feFootnoteDefinition': return wrap('section', this.blocks(token.body) || '<p></p>', ` data-fe-footnote-definition="${escapeHTML(token.id)}"`);
      case 'feColumns': return wrap('section', token.columns.map(column => `<section data-fe-column data-width="${column.width}">${this.blocks(column.lines.join('\n')) || '<p></p>'}</section>`).join(''), ' data-fe-columns');
      case 'feCallout': {
        const first = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(token.title))[0]?.segment || '';
        const emoji = /\p{Extended_Pictographic}/u.test(first) ? first : '';
        const metadata = token.metadata ? token.metadata.split('|') : [];
        const textColor = colorValue(metadata.find(part => part.startsWith('text:'))?.slice(5));
        const iconMetadata = metadata.filter(part => !part.startsWith('text:')).join('|');
        return wrap('aside', this.blocks(token.body) || '<p></p>', ` data-fe-callout="${escapeHTML(token.kind)}" data-icon="${escapeHTML(emoji || iconMetadata || 'info')}" data-icon-origin="${iconMetadata ? 'metadata' : emoji ? 'emoji' : 'default'}" data-text-color="${escapeHTML(textColor || '')}" data-title="${escapeHTML(emoji ? token.title.slice(emoji.length).trimStart() : token.title)}"`);
      }
      case 'heading': return wrap(`h${token.depth}`, this.inline(token.tokens));
      case 'paragraph': case 'text': {
        const html = this.inline(token.tokens || markdown.lexer(token.text || '')[0]?.tokens);
        return /^<img\b[^>]*>\s*$/.test(html) ? html.replace('<img', '<img' + attr) : wrap('p', html);
      }
      case 'blockquote': return wrap('blockquote', token.tokens.map(item => this.block(item)).join(''));
      case 'hr': return `<hr${attr}>`;
      case 'code': return wrap('pre', `<code${token.lang ? ` class="language-${escapeHTML(token.lang.split(' ')[0])}"` : ''}>${escapeHTML(token.text)}</code>`, token.lang ? ` data-fe-code-info="${escapeHTML(token.lang)}"` : '');
      case 'list': {
        const items = token.items.map(item => {
          if (item.task) {
            return { isTask: true, checkedAttr: item.checked ? 'true' : 'false', tokens: item.tokens };
          }
          const first = item.tokens[0];
          if (first && (first.type === 'text' || first.type === 'paragraph') && /^\[\?\](?:[ \t]|$)/.test(first.text || '')) {
            const strippedText = (first.text || '').replace(/^\[\?\][ \t]?/, '');
            const strippedRaw = (first.raw || '').replace(/^\[\?\][ \t]?/, '');
            return {
              isTask: true,
              checkedAttr: 'question',
              tokens: [{ ...first, text: strippedText, raw: strippedRaw, tokens: undefined }, ...item.tokens.slice(1)],
            };
          }
          return { isTask: false, checkedAttr: '', tokens: item.tokens };
        });
        const allTasks = items.every(item => item.isTask);
        const tag = token.ordered ? 'ol' : 'ul';
        return wrap(tag, items.map(item => `<li${item.isTask ? ` data-type="taskItem" data-checked="${item.checkedAttr}"` : ''}>${item.tokens.map(child => this.block(child)).join('') || '<p></p>'}</li>`).join(''), allTasks ? ' data-type="taskList"' : token.ordered ? ` start="${token.start}"` : '');
      }
      case 'table': {
        const grid = tableGrid(token.tableRaw || token.raw);
        if (!grid) return this.protectedBlock(token, attr);
        const meta = token.tableMeta || {};
        const hasHeaderRow = meta.hr !== false;
        const hasHeaderCol = meta.hc === true;
        const tableCaption = typeof meta.cap === 'string' && meta.cap.trim() ? meta.cap.trim() : '';
        return wrap('table', '<tbody>' + grid.rows.map((row, y) => '<tr>' + row.map((_, x) => {
          const cell = grid.anchors.get(`${y}:${x}`);
          if (!cell) return '';
          const tag = (hasHeaderRow && y === 0) || (hasHeaderCol && x === 0) ? 'th' : 'td';
          const widths = token.widths?.slice(x, cell.right + 1);
          const cellMeta = meta.c?.[`${y}:${x}`] || null;
          const styles = [];
          const align = ['left', 'center', 'right', 'justify'].includes(cellMeta?.a || grid.align[x]) ? (cellMeta?.a || grid.align[x]) : null;
          if (align) styles.push('text-align:' + align);
          if (['top', 'middle', 'bottom'].includes(cellMeta?.v)) styles.push('vertical-align:' + cellMeta.v);
          const bg = colorValue(cellMeta?.bg);
          if (bg) styles.push('background-color:' + bg);
          return `<${tag} rowspan="${cell.bottom - y + 1}" colspan="${cell.right - x + 1}"${widths?.length ? ` colwidth="${widths.join(',')}"` : ''}${styles.length ? ` style="${styles.join(';')}"` : ''}>${this.blocks(splitTableCellBreaks(cell.text)) || '<p></p>'}</${tag}>`;
        }).join('') + '</tr>').join('') + '</tbody>', tableCaption ? ` data-fe-table-caption="${escapeHTML(tableCaption)}"` : '');
      }
      case 'html': {
        const Parser = this.document.defaultView?.DOMParser || globalThis.DOMParser;
        const Serializer = this.document.defaultView?.XMLSerializer || globalThis.XMLSerializer;
        const parsed = typeof Parser === 'function' ? new Parser().parseFromString(token.text || token.raw, 'text/html') : null;
        const nodes = parsed ? [...parsed.body.children] : [];
        if (nodes.length === 1 && ['P', 'IMG', 'FIGURE'].includes(nodes[0].tagName) && !nodes[0].querySelector('script,iframe,style')) {
          let targetNode = null;
          let wrapAlign = '';
          let figureCaption = '';
          if (nodes[0].tagName === 'FIGURE') {
            const elChildren = [...nodes[0].children];
            const imgs = elChildren.filter(el => el.tagName === 'IMG');
            const figcaps = elChildren.filter(el => el.tagName === 'FIGCAPTION');
            const hasExtraNodes = elChildren.some(el => el.tagName !== 'IMG' && el.tagName !== 'FIGCAPTION')
              || [...nodes[0].childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
            if (imgs.length === 1 && figcaps.length <= 1 && !hasExtraNodes) {
              targetNode = imgs[0];
              wrapAlign = (nodes[0].style?.textAlign || nodes[0].getAttribute('align') || '').trim().toLowerCase();
              figureCaption = (figcaps[0]?.textContent || '').trim();
            }
          } else {
            const wrappedImg = nodes[0].tagName === 'P' && nodes[0].children.length === 1 && nodes[0].children[0].tagName === 'IMG' && !nodes[0].textContent.trim()
              ? nodes[0].children[0]
              : null;
            targetNode = wrappedImg || nodes[0];
            if (wrappedImg) wrapAlign = (nodes[0].style?.textAlign || nodes[0].getAttribute('align') || '').trim().toLowerCase();
          }
          if (targetNode) {
            const imported = this.document.importNode(targetNode, true);
            const sourceId = attr.match(/"(.*?)"/)?.[1];
            if (sourceId) imported.setAttribute('data-fe-source-id', sourceId);
            if (['left', 'center', 'right'].includes(wrapAlign) && !imported.getAttribute('data-fe-image-align')) {
              imported.setAttribute('data-fe-image-align', wrapAlign);
            }
            if (figureCaption && !imported.getAttribute('data-fe-caption')) {
              imported.setAttribute('data-fe-caption', figureCaption);
            }
            if (nodes[0].tagName !== 'FIGURE' && targetNode === nodes[0] && imported.tagName === 'P' && !imported.textContent.trim()) {
              imported.textContent = '';
              imported.setAttribute('data-fe-empty', 'true');
            }
            const serialized = typeof Serializer === 'function' ? new Serializer().serializeToString(imported) : '';
            return serialized.replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
          }
        }
        return this.protectedBlock(token, attr);
      }
      default: return this.protectedBlock(token, attr);
    }
  }

  protectedBlock(token, attr) {
    this.unsupported.push(token.type);
    return `<section${attr} data-fe-preserved="${escapeHTML(token.raw || '')}"></section>`;
  }

  bind(doc) {
    this.baseline = fingerprint(doc);
    const inlineGroups = new Map();
    const visit = node => {
      const cached = this.sources.get(node.attrs?.sourceId);
      if (cached) cached.fingerprint = fingerprint(node);
      const ids = new Set([node.attrs?.sourceInlineId, ...(node.marks || []).map(mark => mark.attrs?.sourceInlineId)].filter(Boolean));
      for (const id of ids) {
        if (!inlineGroups.has(id)) inlineGroups.set(id, []);
        inlineGroups.get(id).push(node);
      }
      (node.content || []).forEach(visit);
    };
    visit(doc);
    for (const [id, nodes] of inlineGroups) {
      const cached = this.sources.get(id);
      if (cached) cached.fingerprint = fingerprint(nodes);
    }
  }

  serialize(doc) {
    if (fingerprint(doc) === this.baseline) return this.original;
    const content = [...(doc.content || [])], last = content[content.length - 1];
    if (content.length > 1 && last?.type === 'paragraph' && !(last.content || []).length && !last.attrs?.sourceId) content.pop();
    const eol = this.original.includes('\r\n') ? '\r\n' : '\n';
    const serializeAll = (trailing = eol) => {
      let body = joinBlocks(content.map(node => this.render(node))).replace(/\n*$/, '');
      if (eol !== '\n') body = body.replace(/\n/g, eol);
      return this.prefix + (body ? body + trailing : '');
    };
    if (!this.rootTokens.length) return serializeAll('\n');
    const records = new Map(), current = new Map(content.map(node => [node.attrs?.sourceId, node])), edits = [];
    const rendered = (node, raw = '') => {
      let value = this.render(node).replace(/\n*$/, '');
      if (eol !== '\n') value = value.replace(/\n/g, eol);
      return value + (raw.match(/(?:\r?\n)+$/)?.[0] || '');
    };
    let offset = 0;
    for (const token of this.rootTokens) {
      const raw = token.raw || '', start = offset, end = start + raw.length;
      if (token.sourceId) {
        const record = { token, start, end }; records.set(token.sourceId, record);
        const node = current.get(token.sourceId);
        if (!node) edits.push({ start, end, text: '', kind: 'replace' });
        else if (this.cached(node) === null) edits.push({ start, end, text: rendered(node, raw), kind: 'replace' });
      }
      offset = end;
    }
    if (!content.some(node => records.has(node.attrs?.sourceId))) return serializeAll(/\r?\n$/.test(this.original) ? eol : '');
    for (const node of content) {
      if (records.has(node.attrs?.sourceId)) continue;
      const index = content.indexOf(node);
      const next = content.slice(index + 1).find(item => records.has(item.attrs?.sourceId));
      const previous = content.slice(0, index).reverse().find(item => records.has(item.attrs?.sourceId));
      if (next) {
        const record = records.get(next.attrs.sourceId);
        edits.push({ start: record.start, end: record.start, text: rendered(node) + eol + eol, kind: 'insert' });
      } else if (previous) {
        const record = records.get(previous.attrs.sourceId);
        edits.push({ start: record.end, end: record.end, text: eol + eol + rendered(node), kind: 'insert' });
      } else edits.push({ start: 0, end: 0, text: rendered(node), kind: 'insert' });
    }
    edits.sort((a, b) => b.start - a.start || (a.kind !== b.kind ? a.kind === 'replace' ? -1 : 1 : a.kind === 'insert' ? edits.indexOf(b) - edits.indexOf(a) : 0));
    let body = this.rootBody.slice(this.prefix.length);
    for (const edit of edits) body = body.slice(0, edit.start) + edit.text + body.slice(edit.end);
    return this.prefix + body;
  }

  cached(node) {
    const cached = this.sources.get(node.attrs?.sourceId);
    return cached && cached.fingerprint === fingerprint(node) ? cached.raw : null;
  }

  render(node, nested = false) {
    const cached = this.cached(node);
    if (cached !== null) return cached;
    const attrs = node.attrs || {};
    const children = () => joinBlocks((node.content || []).map(child => this.render(child, true)));
    switch (node.type) {
      case 'board': return `![[${attrs.src}]]`;
      case 'mathBlock': return `$$\n${attrs.latex || ''}\n$$`;
      case 'paragraph': {
        let value = this.renderInline(node.content || []);
        if (!value) return '<p><br></p>';
        return attrs.textAlign && attrs.textAlign !== 'left' ? `<p style="text-align:${attrs.textAlign}">${value}</p>` : value;
      }
      case 'heading': return '#'.repeat(attrs.level) + ' ' + this.renderInline(node.content || []);
      case 'blockquote': return children().trimEnd().split('\n').map(line => '> ' + line).join('\n');
      case 'callout': {
        const kind = attrs.kind || 'jdoc-light-gray';
        const emoji = /\p{Extended_Pictographic}/u.test(attrs.icon || '') ? attrs.icon : '';
        const metadata = [!emoji && attrs.icon && attrs.icon !== 'info' ? attrs.icon : '', colorValue(attrs.textColor) ? 'text:' + colorValue(attrs.textColor) : ''].filter(Boolean).join('|');
        return `> [!${kind}${metadata ? '|' + metadata : ''}]${emoji ? ' ' + emoji : ''}${attrs.title ? ' ' + attrs.title : ''}\n>\n` + children().trimEnd().split('\n').map(line => '> ' + line).join('\n');
      }
      case 'columns': return ['%% col-start %%', '', ...(node.content || []).flatMap(column => [`%% col-break:${Number((column.attrs?.width || 1).toFixed(4))} %%`, '', joinBlocks((column.content || []).map(child => this.render(child))).trim(), '']), '%% col-end %%'].join('\n');
      case 'column': return children();
      case 'bulletList': case 'orderedList': case 'taskList': return (node.content || []).map((item, index) => {
        const marker = node.type === 'orderedList' ? `${(attrs.start || 1) + index}. ` : '- ';
        const task = node.type === 'taskList' || item.type === 'taskItem';
        const state = item.attrs?.checked;
        const check = task ? `[${state === 'question' ? '?' : state ? 'x' : ' '}] ` : '';
        const text = joinBlocks((item.content || []).map(child => this.render(child))).trim().split('\n');
        const indent = ' '.repeat(marker.length + check.length);
        return marker + check + (text.shift() || '') + text.map(line => '\n' + (line ? indent + line : '')).join('');
      }).join('\n');
      case 'listItem': case 'taskItem': return children();
      case 'horizontalRule': return '---';
      case 'codeBlock': {
        const content = (node.content || []).map(child => child.text || '').join('');
        const length = Math.max(2, ...(content.match(/`+/g) || []).map(run => run.length)) + 1;
        const fence = '`'.repeat(length);
        return fence + (attrs.sourceInfo || attrs.language || '') + '\n' + content + '\n' + fence;
      }
      case 'image': case 'inlineImage': {
        const src = attrs.source || attrs.src || '';
        const align = node.type === 'image' && ['center', 'right'].includes(attrs.sourceAlign) ? attrs.sourceAlign : null;
        const caption = node.type === 'image' ? String(attrs.caption || '').trim() : '';
        if (caption) {
          const img = `<img src="${escapeHTML(src)}" alt="${escapeHTML(attrs.alt || '')}"${attrs.title ? ` title="${escapeHTML(attrs.title)}"` : ''}${attrs.width ? ` width="${Number(attrs.width)}"` : ''}>`;
          return `<figure${align ? ` style="text-align:${align}"` : ''}>${img}<figcaption>${escapeHTML(caption)}</figcaption></figure>`;
        }
        if (attrs.width || align) {
          const img = `<img src="${escapeHTML(src)}" alt="${escapeHTML(attrs.alt || '')}"${attrs.title ? ` title="${escapeHTML(attrs.title)}"` : ''}${attrs.width ? ` width="${Number(attrs.width)}"` : ''}>`;
          return align ? `<p style="text-align:${align}">${img}</p>` : img;
        }
        return markdownImage(attrs);
      }
      case 'table': return this.renderTable(node);
      case 'footnoteDefinition': {
        const lines = children().trim().split('\n');
        return `[^${attrs.noteId}]: ${lines.shift() || ''}` + lines.map(line => '\n' + (line ? '  ' + line : '')).join('');
      }
      case 'preservedBlock': return attrs.raw || '';
      default: throw new Error(`无法保存未支持的内容类型：${node.type}`);
    }
  }

  inlineIds(node) {
    return [...new Set([node.attrs?.sourceInlineId, ...(node.marks || []).map(mark => mark.attrs?.sourceInlineId)].filter(Boolean))];
  }

  cachedInline(nodes, start) {
    const candidates = [];
    for (const id of this.inlineIds(nodes[start])) {
      const cached = this.sources.get(id);
      if (!cached?.inline || cached.fingerprint === undefined) continue;
      let end = start + 1;
      while (end < nodes.length && this.inlineIds(nodes[end]).includes(id)) end++;
      const fragment = nodes.slice(start, end);
      if (cached.fingerprint === fingerprint(fragment)) candidates.push({ raw: cached.raw, end });
    }
    candidates.sort((a, b) => b.end - a.end || b.raw.length - a.raw.length);
    return candidates[0] || null;
  }

  renderInline(nodes) {
    const output = [];
    for (let index = 0; index < nodes.length;) {
      const cached = this.cachedInline(nodes, index);
      if (cached) { output.push(cached.raw); index = cached.end; continue; }
      const node = nodes[index++];
      if (node.type === 'hardBreak') { output.push(node.attrs?.soft ? '\n' : '  \n'); continue; }
      if (node.type === 'image' || node.type === 'inlineImage') { output.push(this.render(node)); continue; }
      if (node.type === 'mathInline') { output.push(`$${node.attrs?.latex || ''}$`); continue; }
      if (node.type === 'footnoteRef') { output.push(`[^${node.attrs?.noteId || ''}]`); continue; }
      if (node.type !== 'text') continue;
      let text = escapeText(node.text || '');
      const orderedMarks = [...(node.marks || [])].reverse().sort((a, b) => (a.type === 'code' ? -1 : b.type === 'code' ? 1 : 0));
      for (const mark of orderedMarks) {
        const attrs = mark.attrs || {};
        switch (mark.type) {
          case 'bold': text = `**${text}**`; break;
          case 'italic': text = `*${text}*`; break;
          case 'underline': text = `<u>${text}</u>`; break;
          case 'strike': text = `~~${text}~~`; break;
          case 'code': text = markdownCode(node.text || ''); break;
          case 'highlight': text = colorValue(attrs.color) ? `<span style="background-color:${escapeHTML(colorValue(attrs.color))}">${text}</span>` : `==${text}==`; break;
          case 'textStyle': {
            const styles = [['color', attrs.color], ['background-color', attrs.backgroundColor]].filter(([, value]) => colorValue(value)).map(([key, value]) => key + ':' + value);
            if (styles.length) text = `<span style="${escapeHTML(styles.join(';'))}">${text}</span>`;
            break;
          }
          case 'link':
            if (attrs.wikiTarget) text = `[[${attrs.wikiTarget}${(node.text || '') !== attrs.wikiTarget ? '|' + node.text : ''}]]`;
            else if (attrs.referenceId) {
              const shortcut = attrs.referenceStyle === 'shortcut' && node.text === attrs.referenceId;
              text = shortcut ? `[${text}]` : `[${text}][${attrs.referenceStyle === 'collapsed' ? '' : attrs.referenceId}]`;
            } else text = `[${text}](${markdownDestination(attrs.href || '')}${markdownTitle(attrs.title)})`;
            break;
        }
      }
      output.push(text);
    }
    return output.join('');
  }

  renderTable(node) {
    const rows = (node.content || []).map(() => []), alignments = [], row0Headers = [], col0Headers = [], cellOverrides = {};
    for (let y = 0; y < (node.content || []).length; y++) {
      let x = 0;
      for (const cell of node.content[y].content || []) {
        while (rows[y][x] !== undefined) x++;
        const { colspan = 1, rowspan = 1 } = cell.attrs || {};
        const content = joinBlocks((cell.content || []).map(child => child.type === 'paragraph' && !(child.content || []).length ? '' : this.render(child))).trim();
        rows[y][x] = content.replace(/(?<!\\)\|/g, '\\|').replace(/\n+/g, '<br>');
        if (y === 0) {
          alignments[x] = cell.attrs?.sourceTextAlign || cell.attrs?.align || cell.content?.[0]?.attrs?.textAlign || null;
          row0Headers.push(cell.type === 'tableHeader');
        }
        if (x === 0) col0Headers.push(cell.type === 'tableHeader');
        const colAlign = ['left', 'center', 'right'].includes(alignments[x]) ? alignments[x] : null;
        const cellMeta = {};
        if (cell.attrs?.sourceTextAlign && cell.attrs.sourceTextAlign !== colAlign) cellMeta.a = cell.attrs.sourceTextAlign;
        if (cell.attrs?.sourceVerticalAlign) cellMeta.v = cell.attrs.sourceVerticalAlign;
        if (cell.attrs?.sourceFill) cellMeta.bg = cell.attrs.sourceFill;
        if (Object.keys(cellMeta).length) cellOverrides[`${y}:${x}`] = cellMeta;
        for (let dy = 0; dy < rowspan; dy++) for (let dx = 0; dx < colspan; dx++) {
          rows[y + dy] ||= [];
          if (dy || dx) rows[y + dy][x + dx] = dy ? '^^' : '>>';
        }
        x += colspan;
      }
    }
    const width = Math.max(1, ...rows.map(row => row.length));
    const line = row => '| ' + Array.from({ length: width }, (_, index) => row[index] || '').join(' | ') + ' |';
    const separator = Array.from({ length: width }, (_, index) => alignments[index] === 'center' ? ':---:' : alignments[index] === 'right' ? '---:' : alignments[index] === 'left' ? ':---' : '---');
    const widths = [];
    for (const row of node.content || []) {
      let col = 0;
      for (const cell of row.content || []) { for (let i = 0; i < (cell.attrs?.colspan || 1); i++) { if (cell.attrs?.colwidth?.[i]) widths[col] = cell.attrs.colwidth[i]; col++; } }
    }
    const headerRow = row0Headers.length > 0 && row0Headers.every(Boolean);
    const headerColumn = col0Headers.length > 0 && col0Headers.every(Boolean);
    const tableCaption = typeof node.attrs?.sourceCaption === 'string' ? node.attrs.sourceCaption.trim() : '';
    const tableMeta = {};
    if (widths.length) tableMeta.w = widths.map(value => value || 120);
    if (!headerRow) tableMeta.hr = false;
    if (headerColumn) tableMeta.hc = true;
    if (tableCaption) tableMeta.cap = tableCaption;
    if (Object.keys(cellOverrides).length) tableMeta.c = cellOverrides;
    const metaComment = Object.keys(tableMeta).length ? `<!-- jdoc:table ${JSON.stringify(tableMeta)} -->\n` : '';
    return metaComment + [line(rows[0]), line(separator), ...rows.slice(1).map(line)].join('\n');
  }
}

module.exports = { DocumentCodec, tableGrid, fingerprint, escapeHTML, colorValue, columnToken, calloutToken };
