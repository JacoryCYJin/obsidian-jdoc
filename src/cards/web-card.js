const { Modal, Notice, Setting } = require("obsidian");

function escapeText(value) {
  return value.replace(/[\\[\]]/g, "\\$&").replace(/[\r\n]+/g, " ").trim();
}

function cardMarkdown(address, title = "") {
  const url = new URL(address.trim());
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("请输入普通的 HTTP 或 HTTPS 网页链接。");
  }
  const target = url.href.replace(/[<>()]/g, char => "%" + char.charCodeAt(0).toString(16));
  return `\n> [!jdoc-web-card]\n> [${escapeText(title) || url.hostname}](<${target}>)\n>\n> ${url.hostname}\n`;
}

class WebCardModal extends Modal {
  constructor(app, editor) {
    super(app);
    this.editor = editor;
  }

  onOpen() {
    this.setTitle("插入网页卡片");
    const address = this.contentEl.createEl("input", {
      attr: { type: "url", placeholder: "https://…", "aria-label": "网页链接" },
    });
    const title = this.contentEl.createEl("input", {
      attr: { type: "text", placeholder: "标题（可选）", "aria-label": "卡片标题" },
    });
    const insert = () => {
      try {
        this.editor.replaceSelection(cardMarkdown(address.value, title.value));
        this.close();
        this.editor.focus();
      } catch {
        new Notice("请输入普通的 HTTP 或 HTTPS 网页链接。");
      }
    };
    new Setting(this.contentEl).addButton(control => control.setButtonText("插入").setCta().onClick(insert));
    address.focus();
  }
}

module.exports = { WebCardModal, cardMarkdown };
