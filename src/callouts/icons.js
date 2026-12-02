const { Menu, Notice, setIcon } = require("obsidian");
const icons = [
  ["info", "信息"], ["lightbulb", "想法"], ["bookmark", "收藏"],
  ["triangle-alert", "注意"], ["circle-check", "完成"], ["headphones", "听力"],
  ["pin", "重点"], ["square-pen", "笔记"],
];
const knownIcons = new Set(icons.map(([id]) => id));
const header = /^(\s*>\s*\[![\w-]+)(?:\|([^\]]+))?(\][+-]?)(.*)$/;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function legacyIcon(value) {
  const first = graphemes.segment(value.trim())[Symbol.iterator]().next().value?.segment;
  return first && /\p{Extended_Pictographic}/u.test(first) ? first : "";
}

function defaultTitle(type) {
  return type.replaceAll("-", " ");
}

function matchingLine(editor, callout) {
  const target = callout.closest(".cm-callout") || callout;
  const offset = editor.cm.posAtDOM(target);
  const current = editor.offsetToPos(offset).line;
  for (let line = current; line >= 0; line--) {
    const text = editor.getLine(line);
    if (header.test(text)) return line;
    if (!/^\s*>/.test(text)) break;
  }
  return null;
}

function chooseIcon(editor, callout, event) {
  let line;
  try { line = matchingLine(editor, callout); } catch { line = null; }
  const original = line == null ? "" : editor.getLine(line);
  const match = original.match(header);
  const type = callout.dataset.callout;
  if (!match || !match[1].endsWith("[!" + type)) return new Notice("找不到这条高亮块，无法更换图标。");
  const menu = new Menu();
  for (const [id, label] of icons) {
    menu.addItem(item => item.setTitle(label).setIcon(id).onClick(() => {
      if (editor.getLine(line) !== original) return new Notice("高亮块已变化，请重试。");
      const [, prefix, , closing, title] = match;
      const legacy = !(match[2] || "").split("|").some(part => !part.startsWith("text:")) && legacyIcon(title);
      const text = legacy ? title.trimStart().slice(legacy.length).trimStart() : title.trimStart();
      const colors = (match[2] || "").split("|").filter(part => part.startsWith("text:"));
      editor.replaceRange(prefix + "|" + [id, ...colors].join("|") + closing + (text ? " " + text : ""), { line, ch: 0 }, { line, ch: original.length });
    }));
  }
  menu.showAtMouseEvent(event);
}

function decorateCallouts(root, editor) {
  const selector = '.callout[data-callout^="jdoc-"],.callout[data-callout*="-import-"]';
  const nodes = [...root.querySelectorAll(selector)];
  if (root.matches(selector)) nodes.unshift(root);
  for (const callout of nodes) {
    const icon = callout.querySelector(":scope > .callout-title > .callout-icon");
    if (!icon) continue;
    const title = callout.querySelector(":scope > .callout-title > .callout-title-inner");
    const value = callout.dataset.calloutMetadata?.trim();
    const metadata = value ? value.split("|") : [];
    const textColor = metadata.find(part => /^text:#[\da-f]{6}$/i.test(part))?.slice(5) || "";
    const iconMetadata = metadata.filter(part => !part.startsWith("text:")).join("|");
    callout.style.color = textColor;
    const imported = callout.dataset.callout.match(/^[\w-]+-import-([\da-f]{6}|transparent)-([\da-f]{6}|transparent)$/);
    if (imported) {
      callout.style.setProperty("--fe-callout", imported[1] === "transparent" ? "transparent" : "#" + imported[1]);
      callout.style.borderColor = imported[2] === "transparent" ? "transparent" : "#" + imported[2];
    }
    const firstTextNode = title?.firstChild?.nodeType === 3 ? title.firstChild : null;
    const legacy = !iconMetadata && (legacyIcon(firstTextNode?.nodeValue || "") || title?.dataset.feLegacyIcon || callout.dataset.feLegacyIcon);
    if (legacy && firstTextNode) {
      const text = firstTextNode.nodeValue.trimStart();
      if (text.startsWith(legacy)) {
        title.dataset.feLegacyIcon = legacy;
        callout.dataset.feLegacyIcon = legacy;
        firstTextNode.nodeValue = text.slice(legacy.length).trimStart();
      }
    }
    const label = title?.textContent.trim();
    const hasTitle = Boolean(label && label.toLowerCase() !== defaultTitle(callout.dataset.callout));
    callout.classList.add("fe-callout-layout");
    callout.classList.toggle("fe-callout-titled", hasTitle);
    const iconKey = legacy || iconMetadata || "info";
    if (icon.dataset.feIcon !== iconKey || (legacy ? icon.textContent !== legacy : !icon.querySelector("svg"))) {
      if (legacy) icon.setText(legacy);
      else setIcon(icon, knownIcons.has(iconMetadata) ? iconMetadata : "info");
      icon.dataset.feIcon = iconKey;
    }
    if (!editor || icon.dataset.fePicker) continue;
    icon.dataset.fePicker = "1";
    icon.setAttribute("role", "button");
    icon.setAttribute("tabindex", "0");
    icon.setAttribute("aria-label", "更换高亮块图标");
    icon.addEventListener("mousedown", event => event.preventDefault());
    icon.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      chooseIcon(editor, callout, event);
    }, true);
    icon.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      const rect = icon.getBoundingClientRect();
      chooseIcon(editor, callout, new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom }));
    });
  }
}

module.exports = { decorateCallouts };
