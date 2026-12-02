const { Modal, Notice, normalizePath } = require("obsidian");
const { button } = require("../editor/button");

function safeLink(raw) {
  const value = (raw || "").trim().replace(/[\u0000-\u001f]/g, "");
  if (!value || /^(?:javascript|data|file|vbscript):/i.test(value)) return "";
  if (/^[\w+.-]+:/.test(value) && !/^(?:https?|mailto|obsidian):/i.test(value)) return "";
  return value.replace(/[<>\s]/g, c => encodeURIComponent(c));
}

function htmlToMarkdown(source, localImages = new Map()) {
  const document = new DOMParser().parseFromString(source, "text/html");
  const missing = [];
  const join = list => Array.from(list).map(render).join("");
  const renderTable = node => {
    const rows = [];
    const allRows = node.querySelectorAll(node.localName === "table" ? "tr" : "lark-tr,lark-row,tr");
    for (const [y, row] of Array.from(allRows).entries()) {
      rows[y] ||= [];
      let x = 0;
      for (const cell of row.children) {
        if (!/^(?:td|th|lark-td|lark-th|lark-cell)$/i.test(cell.localName)) continue;
        while (rows[y][x] !== undefined) x++;
        const cols = Math.min(40, Math.max(1, Number(cell.getAttribute("colspan")) || 1));
        const length = Math.min(allRows.length - y, Math.max(1, Number(cell.getAttribute("rowspan")) || 1));
        rows[y][x] = join(cell.childNodes).trim().replace(/\n+/g, "<br>").replace(/(?<!\\)\|/g, "\\|");
        if (y === 0 && length > 1) {
          // Keep data visible when a source table spans the header/body boundary.
          for (let r = 1; r < length; r++) {
            rows[r] ||= [];
            for (let c = 0; c < cols; c++) rows[r][x + c] = "";
          }
        }
        for (let r = 0; r < length; r++) {
          rows[y + r] ||= [];
          for (let c = 0; c < cols; c++) {
            if (r || c) rows[y + r][x + c] ??= r ? MERGE_UP : MERGE_LEFT;
          }
        }
        x += cols;
      }
    }
    const count = Math.max(0, ...rows.map(row => row.length));
    if (!count) return join(node.childNodes);
    const normalized = rows.map(row => Array.from({ length: count }, (_, x) => row[x] || ""));
    return `\n\n${writeTable({ rows: normalized, separator: Array(count).fill("---") })}\n\n`;
  };
  function render(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return "";
    const tag = node.localName;
    if (/^(script|style|meta|link|head|svg|iframe)$/.test(tag)) {
      const link = tag === "iframe" && safeLink(node.getAttribute("src"));
      return link ? `[嵌入内容](${link})` : "";
    }
    if (tag === "table" || tag === "lark-table") return renderTable(node);
    if (tag === "img" || tag === "image" || tag === "file") {
      const src = node.getAttribute("src") || node.getAttribute("href") || node.getAttribute("url");
      const local = localImages.get(src);
      const label = (node.getAttribute("alt") || node.getAttribute("name") || (tag === "file" ? "附件" : "图片")).replace(/[\[\]]/g, "");
      if (local) return `![[${local}]]`;
      const url = safeLink(src);
      if (url) return `${tag === "file" ? "" : "!"}[${label}](${url})`;
      missing.push(label);
      const token = node.getAttribute("token");
      return `[${label}待导入${token && /^[\w-]+$/.test(token) ? ` · ${token}` : ""}]`;
    }
    if (tag === "grid" || node.hasAttribute("data-jdoc-grid")) {
      const parts = Array.from(node.children).map(child => {
        const width = Number.parseFloat(child.getAttribute("width") || child.getAttribute("width-ratio"));
        return { width: Number.isFinite(width) && width > 0 ? width : 1, content: join(child.childNodes).trim() };
      });
      if (parts.length > 1) return `\n\n${columnMarkdown(parts)}\n\n`;
    }
    const text = join(node.childNodes);
    if (/^h[1-6]$/.test(tag)) return `\n\n${"#".repeat(Number(tag[1]))} ${text.trim()}\n\n`;
    if (tag === "p" || tag === "div" || tag === "text") return `\n\n${text.trim()}\n\n`;
    if (tag === "pre") return `\n\n\`\`\`\n${node.textContent.trimEnd()}\n\`\`\`\n\n`;
    if (tag === "code") return `\`${node.textContent}\``;
    if (tag === "b" || tag === "strong") return `**${text}**`;
    if (tag === "i" || tag === "em") return `*${text}*`;
    if (tag === "s" || tag === "del") return `~~${text}~~`;
    if (tag === "u") return `<u>${text}</u>`;
    if (tag === "mark") return `==${text}==`;
    if (tag === "br") return "\n";
    if (tag === "hr") return "\n\n---\n\n";
    if (tag === "input" && node.getAttribute("type") === "checkbox") return node.checked ? "[x] " : "[ ] ";
    if (tag === "ul" || tag === "ol") {
      const lines = Array.from(node.children).filter(child => child.localName === "li");
      return `\n${lines.map((li, i) => {
        const content = join(li.childNodes).trim().replace(/\n+/g, "\n  ");
        return `${tag === "ol" ? `${i + 1}.` : "-"} ${content}`;
      }).join("\n")}\n`;
    }
    if (tag === "blockquote" || tag === "callout") {
      const color = (node.getAttribute("background-color") || "light-gray").replace(/^jdoc-/, "");
      const type = color in COLORS ? color : "light-gray";
      const header = tag === "callout" ? `> [!jdoc-${type}]\n>\n` : "";
      return `\n\n${header}${text.trim().split("\n").map(line => line ? `> ${line}` : ">").join("\n")}\n\n`;
    }
    if (tag === "a" || tag === "mention-doc") {
      const url = safeLink(node.getAttribute("href") || node.getAttribute("url"));
      return url ? `[${text.trim() || url}](${url})` : text;
    }
    if (tag === "span") {
      const colors = ["color", "background-color"].flatMap(property => {
        const value = node.style.getPropertyValue(property).trim();
        return /^(#[\da-f]{3,8}|rgba?\([\d.,% ]+\))$/i.test(value) ? [`${property}:${value}`] : [];
      });
      return colors.length ? `<span style="${colors.join(";")}">${text}</span>` : text;
    }
    return text;
  }
  return { markdown: join(document.body.childNodes).replace(/\n{3,}/g, "\n\n").trim(), missing };
}

function convertExport(source) {
  const tag = /<(lark-table|callout|grid|text|image|mention-doc|file|iframe|view|sub-page-list)\b[^>]*>/gi;
  const protectedMarkdown = /^(\s*)(`{3,}|~{3,}).*$/gm;
  const fences = [];
  let open;
  for (const match of source.matchAll(protectedMarkdown)) {
    const fence = match[2];
    if (!open) open = { offset: match.index, fence };
    else if (open.fence[0] === fence[0] && fence.length >= open.fence.length) {
      fences.push([open.offset, match.index + match[0].length]);
      open = null;
    }
  }
  if (open) fences.push([open.offset, source.length]);
  let end = 0;
  let markdown = "";
  const missing = [];
  for (const match of source.matchAll(tag)) {
    if (match.index < end || fences.some(([from, to]) => match.index >= from && match.index < to)) continue;
    const kind = match[1].toLowerCase();
    const single = /\/\s*>$/.test(match[0]) || kind === "image" || kind === "file";
    const close = single ? null : new RegExp(`</${kind}\\s*>`, "gi");
    if (close) close.lastIndex = match.index + match[0].length;
    const closing = close?.exec(source);
    if (!single && !closing) continue;
    const stop = closing ? closing.index + closing[0].length : match.index + match[0].length;
    const before = source.slice(end, match.index);
    const converted = htmlToMarkdown(source.slice(match.index, stop));
    markdown += before + (converted.markdown || source.slice(match.index, stop));
    end = stop;
    missing.push(...converted.missing);
  }
  return { markdown: markdown + source.slice(end), missing };
}
class FileImport extends Modal {
  constructor(app, run) {
    super(app);
    this.run = run;
  }

  onOpen() {
    this.setTitle("导入飞书 Markdown");
    this.contentEl.createEl("p", { text: "选择飞书下载的 .md 文件，将内容插入当前笔记。也可一并选择导出文件引用的本地附件。" });
    const input = this.contentEl.createEl("input", { attr: { type: "file", accept: ".md,text/markdown", "aria-label": "Markdown 文件" } });
    const assets = this.contentEl.createEl("input", { attr: { type: "file", multiple: "", "aria-label": "导出的附件" } });
    const footer = this.contentEl.createDiv({ cls: "fe-grid-footer" });
    button(footer, "导入", null, async () => {
      if (!input.files[0]) return new Notice("请选择一个 Markdown 文件。");
      const target = input.files[0];
      const attachments = Array.from(assets.files);
      this.close();
      await this.run(target, attachments);
    }).addClass("mod-cta");
  }
}

const content = {
  captureTarget(editor, file) {
    return file && {
      editor, file, original: editor.getValue(), from: editor.getCursor("from"), to: editor.getCursor("to"),
    };
  },

  insertImported(target, markdown) {
    if (!target || !markdown.trim()) return;
    const { editor, file, original, from, to } = target;
    if (this.activeViewFor(editor)?.file !== file || editor.getValue() !== original) {
      throw new Error("笔记内容已变化，请回到目标笔记重试。");
    }
    editor.replaceRange(markdown, from, to);
  },

  async archiveFile(file, attachment) {
    const folders = ["assets", ...(file.parent?.path && file.parent.path !== "/" ? file.parent.path.split("/") : []), file.basename];
    let folder = "";
    for (const part of folders) {
      folder = normalizePath(folder ? `${folder}/${part}` : part);
      if (this.app.vault.getAbstractFileByPath(folder)) continue;
      try {
        await this.app.vault.createFolder(folder);
      } catch (error) {
        if (!this.app.vault.getAbstractFileByPath(folder)) throw error;
      }
    }
    const mime = attachment.type.split("/")[1]?.replace("jpeg", "jpg");
    const extension = attachment.name.match(/\.([a-z0-9]{1,10})$/i)?.[1] || (/^[a-z0-9]+$/i.test(mime) ? mime : "bin");
    const prefix = attachment.type.startsWith("image/")
      ? `IMG-${new Date().toISOString().replace(/\D/g, "")}`
      : attachment.name.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|\[\]#^]/g, "-").slice(0, 100) || "附件";
    const bytes = await attachment.arrayBuffer();
    for (let index = 0; ; index++) {
      const path = normalizePath(`${folder}/${prefix}${index ? `-${index}` : ""}.${extension}`);
      if (await this.app.vault.adapter.exists(path)) continue;
      try {
        return (await this.app.vault.createBinary(path, bytes)).path;
      } catch (error) {
        if (!await this.app.vault.adapter.exists(path)) throw error;
      }
    }
  },

  async insertClipboard(target, { html, text, files }) {
    try {
      const names = new Map();
      const archived = [];
      for (const file of files) {
        const path = await this.archiveFile(target.file, file);
        names.set(file.name, path);
        archived.push({ file, path });
      }
      const preferTextMarkdown = text && /(?:^|\n)\s*(?:%%\s*col-start|>\s*\[!jdoc-|\|[ :|\-]+\|\s*$)/m.test(text);
      if (html && !preferTextMarkdown) {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const embedded = Array.from(doc.querySelectorAll("img"));
        const imageFiles = archived.filter(item => item.file.type.startsWith("image/"));
        if (embedded.length === imageFiles.length) embedded.forEach((image, index) => {
          const src = image.getAttribute("src");
          if (src) names.set(src, imageFiles[index].path);
        });
        const result = htmlToMarkdown(html, names);
        const remainder = archived.filter(({ path }) => !result.markdown.includes(`![[${path}]]`));
        const markdown = [result.markdown || text, ...remainder.map(({ path }) => `![[${path}]]`)].filter(Boolean).join("\n\n");
        this.insertImported(target, markdown);
        if (result.missing.length) new Notice(`${result.missing.length} 个媒体缺少可用的本地附件。`);
      } else {
        const converted = convertExport(text || "");
        const links = archived.map(({ path }) => `![[${path}]]`);
        this.insertImported(target, [converted.markdown, ...links].filter(Boolean).join("\n\n"));
      }
    } catch (error) {
      console.error("JDoc Editor: import", error);
      new Notice(error.message || "导入失败，请检查源内容。");
    }
  },

  onPaste(event, editor, view) {
    if (event.defaultPrevented || !event.clipboardData) return;
    const data = event.clipboardData;
    const files = Array.from(data.files);
    const html = data.getData("text/html");
    const text = data.getData("text/plain");
    const rich = /<(?:table|callout|grid|img)\b|(?:jdoc|lark)[.-]/i.test(html);
    if (!files.length && !rich) return;
    const target = this.captureTarget(editor, view.file);
    if (!target) return;
    event.preventDefault();
    void this.insertClipboard(target, { html, text, files });
  },

  onDrop(event, editor, view) {
    if (event.defaultPrevented || !event.dataTransfer) return;
    const files = Array.from(event.dataTransfer.files);
    const html = event.dataTransfer.getData("text/html");
    const text = event.dataTransfer.getData("text/plain");
    const rich = /<(?:table|callout|grid|img)\b|(?:jdoc|lark)[.-]/i.test(html);
    if (!files.length && !rich) return;
    const target = this.captureTarget(editor, view.file);
    if (!target) return;
    if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      const offset = editor.cm?.posAtCoords({ x: event.clientX, y: event.clientY });
      if (offset != null) target.from = target.to = editor.offsetToPos(offset);
    }
    event.preventDefault();
    const markdown = files.find(file => /\.md$/i.test(file.name));
    if (markdown) void this.importMarkdown(target, markdown, files.filter(file => file !== markdown));
    else void this.insertClipboard(target, { html, text, files });
  },

  openImport(editor, file) {
    const target = this.captureTarget(editor, file);
    if (!target) return new Notice("请先打开要插入内容的笔记。");
    new FileImport(this.app, (markdown, attachments) => this.importMarkdown(target, markdown, attachments)).open();
  },

  async importMarkdown(target, file, attachments) {
    try {
      const converted = convertExport(await file.text());
      let markdown = converted.markdown;
      for (const attachment of attachments) {
        const path = await this.archiveFile(target.file, attachment);
        const name = attachment.name;
        let matched = false;
        markdown = markdown.replace(/!?\[([^\]]*)\]\(<?([^)>]+)>?\)/g, (link, label, address) => {
          let previous;
          try { previous = decodeURIComponent(address); } catch { previous = address; }
          if (previous.split(/[/?#]/).filter(Boolean).at(-1) !== name) return link;
          matched = true;
          return link.startsWith("!") || attachment.type.startsWith("image/") ? `![[${path}]]` : `[[${path}|${label || name}]]`;
        });
        if (!matched) markdown += `\n\n![[${path}]]`;
      }
      this.insertImported(target, markdown);
      if (converted.missing.length) new Notice(`${converted.missing.length} 个飞书媒体标记需要核对原始附件。`);
    } catch (error) {
      console.error("JDoc Editor: Markdown import", error);
      new Notice(error.message || "Markdown 导入失败。");
    }
  },
};

module.exports = { content };
