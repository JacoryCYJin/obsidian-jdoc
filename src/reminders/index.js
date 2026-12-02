const { ItemView } = require("obsidian");
const { t } = require("../i18n");
const VIEW = "jdoc-reminders";

function localDay(date = new Date()) {
  const pad = part => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function remindersFrom(source) {
  const reminders = [];
  let fence = "";
  for (const [line, text] of source.split(/\r?\n/).entries()) {
    const boundary = text.match(/^\s*(`{3,}|~{3,})/);
    if (boundary) {
      if (!fence) fence = boundary[1];
      else if (fence[0] === boundary[1][0] && boundary[1].length >= fence.length) fence = "";
      continue;
    }
    if (fence) continue;
    const task = text.match(/^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+(.*?)\s+@(\d{4}-\d{2}-\d{2})(?:\s|$)/);
    if (!task) continue;
    const [year, month, day] = task[2].split("-").map(Number);
    const date = new Date(year, month - 1, day);
    if (localDay(date) === task[2]) reminders.push({ line, title: task[1], date: task[2] });
  }
  return reminders;
}

class RemindersView extends ItemView {
  constructor(leaf, index) {
    super(leaf);
    this.index = index;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return "日期提醒"; }
  getIcon() { return "calendar-clock"; }
  async onOpen() { this.render(); }

  render() {
    this.contentEl.empty();
    this.contentEl.addClass("fe-reminders");
    const today = localDay();
    for (const [title, matches] of [
      ["今天", date => date === today],
      ["逾期", date => date < today],
    ]) {
      const entries = [...this.index.files.values()].flat().filter(entry => matches(entry.date))
        .sort((a, b) => a.date.localeCompare(b.date));
      this.contentEl.createEl("h3", { text: `${title}（${entries.length}）` });
      if (!entries.length) this.contentEl.createEl("p", { text: "暂无提醒" });
      for (const entry of entries) {
        const item = this.contentEl.createEl("button", { text: `${entry.date}  ${entry.title}` });
        item.addEventListener("click", async () => {
          const file = this.app.vault.getAbstractFileByPath(entry.path);
          if (!file) return;
          const leaf = this.app.workspace.getLeaf(false);
          await leaf.openFile(file, { active: true, eState: { line: entry.line } });
          leaf.view.editor?.setCursor({ line: entry.line, ch: 0 });
          leaf.view.editor?.scrollIntoView({ from: { line: entry.line, ch: 0 }, to: { line: entry.line, ch: 0 } }, true);
        });
      }
    }
  }
}

function registerReminders(plugin) {
  const files = new Map();
  const pending = new Map();
  const { app } = plugin;
  const index = { files };
  const redraw = () => {
    for (const leaf of app.workspace.getLeavesOfType(VIEW)) leaf.view.render?.();
  };
  const remove = path => {
    pending.delete(path);
    files.delete(path);
    redraw();
  };
  const update = async file => {
    if (file.extension !== "md" || /^\.trash\//.test(file.path)) return;
    const path = file.path;
    const token = Symbol();
    pending.set(path, token);
    try {
      const source = await app.vault.cachedRead(file);
      if (pending.get(path) !== token) return;
      const entries = remindersFrom(source).map(entry => ({ path, ...entry }));
      if (entries.length) files.set(path, entries);
      else files.delete(path);
    } catch (error) {
      if (pending.get(path) === token) files.delete(path);
      console.warn("JDoc Editor: reminders", error);
    } finally {
      if (pending.get(path) === token) {
        pending.delete(path);
        redraw();
      }
    }
  };
  plugin.registerView(VIEW, leaf => new RemindersView(leaf, index));
  plugin.addCommand({
    id: "reminders", name: t("打开日期提醒", "Open date reminders"),
    callback: async () => {
      const existing = app.workspace.getLeavesOfType(VIEW)[0];
      const leaf = existing || app.workspace.getRightLeaf(false);
      if (!leaf) return;
      if (!existing) await leaf.setViewState({ type: VIEW, active: true });
      await app.workspace.revealLeaf(leaf);
    },
  });
  for (const event of ["modify", "create"]) plugin.registerEvent(app.vault.on(event, update));
  plugin.registerEvent(app.vault.on("delete", file => remove(file.path)));
  plugin.registerEvent(app.vault.on("rename", (file, oldPath) => { remove(oldPath); void update(file); }));
  app.workspace.onLayoutReady(async () => {
    for (const file of app.vault.getMarkdownFiles()) {
      if (plugin.unloading) break;
      await update(file);
    }
  });
  let day = localDay();
  plugin.registerInterval(window.setInterval(() => {
    const now = localDay();
    if (now === day) return;
    day = now;
    redraw();
  }, 15_000));
}

module.exports = { localDay, remindersFrom, registerReminders };
