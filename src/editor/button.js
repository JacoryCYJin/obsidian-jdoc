const { setIcon } = require("obsidian");

function button(parent, name, icon, run, retainSelection = false) {
  const element = parent.createEl("button", { attr: { type: "button", "aria-label": name, title: name } });
  if (icon) setIcon(element, icon);
  else element.setText(name);
  if (retainSelection) element.addEventListener("mousedown", event => event.preventDefault());
  element.addEventListener("click", run);
  return element;
}

module.exports = { button };
