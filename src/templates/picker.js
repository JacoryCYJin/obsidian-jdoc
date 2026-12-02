const { FuzzySuggestModal, Modal, Notice, Setting } = require("obsidian");

const placeholder = /\{\{\s*([^{}\n]+?)\s*\}\}/g;

class TemplateFields extends Modal {
  constructor(app, keys, apply) {
    super(app);
    this.keys = keys;
    this.apply = apply;
  }

  onOpen() {
    this.setTitle("填写模板");
    const fields = new Map();
    for (const key of this.keys) {
      new Setting(this.contentEl).setName(key).addText(control => fields.set(key, control));
    }
    new Setting(this.contentEl).addButton(control => control.setButtonText("插入").setCta().onClick(() => {
      this.apply(new Map([...fields].map(([key, field]) => [key, field.getValue()])));
      this.close();
    }));
  }
}

class Templates extends FuzzySuggestModal {
  constructor(plugin, editor, files) {
    super(plugin.app);
    this.editor = editor;
    this.files = files;
    this.setPlaceholder("选择 Markdown 模板");
  }
  getItems() { return this.files; }
  getItemText(file) { return file.basename; }

  async onChooseItem(file) {
    try {
      const template = await this.app.vault.cachedRead(file);
      const keys = [...new Set([...template.matchAll(placeholder)].map(match => match[1].trim()))];
      const apply = values => {
        this.editor.replaceSelection(template.replace(placeholder, (_, key) => values.get(key.trim()) ?? ""));
        this.editor.focus();
      };
      if (keys.length) new TemplateFields(this.app, keys, apply).open();
      else apply(new Map());
    } catch {
      new Notice("无法读取模板。");
    }
  }
}

function chooseTemplate(plugin, editor) {
  const folder = (plugin.data.templatesFolder || "").trim().replace(/^\/+|\/+$/g, "");
  if (!folder) return new Notice("请先在插件设置中指定模板文件夹。");
  const files = plugin.app.vault.getMarkdownFiles().filter(file => file.path.startsWith(folder + "/"));
  if (!files.length) return new Notice("模板文件夹里没有 Markdown 文档。");
  new Templates(plugin, editor, files).open();
}

module.exports = { chooseTemplate };
