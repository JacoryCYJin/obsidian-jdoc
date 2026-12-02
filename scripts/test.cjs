const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const Module = require("node:module");
const { JSDOM } = require("jsdom");

const rootDir = path.resolve(__dirname, "..");

function walkJs(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkJs(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) results.push(full);
  }
  return results;
}

// 1. Manifest & versions.json checks
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(rootDir, "versions.json"), "utf8"));
assert.strictEqual(manifest.id, "jdoc");
assert.strictEqual(manifest.author, "JacoryCYJin");
assert.strictEqual(versions[manifest.version], manifest.minAppVersion);

// 2. Static compliance checks
const forbidden = [/innerHTML|outerHTML/, /localStorage\.(getItem|setItem|removeItem)/, /\belectron\b/];
for (const file of walkJs(path.join(rootDir, "src"))) {
  const content = fs.readFileSync(file, "utf8");
  for (const pattern of forbidden) {
    assert.ok(!pattern.test(content), `Forbidden pattern ${pattern} in ${file}`);
  }
}

// 3. Mock Obsidian & DOM for functional checks
let mockLang = "zh-CN";
let mockIsMac = true;
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === "obsidian") {
    return {
      getLanguage: () => mockLang,
      Platform: { get isMac() { return mockIsMac; } },
      Notice: class {},
      Modal: class {},
      Setting: class {},
      Menu: class {},
      setIcon() {},
      TFolder: class {},
      TFile: class {},
    };
  }
  return origLoad.apply(this, arguments);
};

const { t, formatShortcut, isZh } = require(path.join(rootDir, "src/i18n.js"));
assert.strictEqual(isZh(), true);
assert.strictEqual(t("加粗", "Bold"), "加粗");
assert.strictEqual(formatShortcut("⌘B", "Ctrl+B"), "⌘B");
mockLang = "en";
mockIsMac = false;
assert.strictEqual(isZh(), false);
assert.strictEqual(t("加粗", "Bold"), "Bold");
assert.strictEqual(formatShortcut("⌘B", "Ctrl+B"), "Ctrl+B");

const { extractVisibleHeadings } = require(path.join(rootDir, "src/visual-editor/outline.js"));
const mockNodes = [
  { pos: 0, node: { type: { name: "heading" }, attrs: { level: 1 }, textContent: "Intro" } },
  { pos: 10, node: { type: { name: "heading" }, attrs: { level: 1 }, textContent: "Section" } },
  { pos: 20, node: { type: { name: "heading" }, attrs: { level: 4 }, textContent: "ChildH4" } },
  { pos: 35, node: { type: { name: "heading" }, attrs: { level: 5 }, textContent: "IgnoredH5" } },
  { pos: 50, node: { type: { name: "heading" }, attrs: { level: 2 }, textContent: "NextSection" } },
];
const visible = extractVisibleHeadings({ descendants: cb => mockNodes.forEach(item => cb(item.node, item.pos)) }, [[20, 50]]);
assert.deepStrictEqual(visible.map(h => h.text), ["Intro", "Section", "NextSection"]);

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const { DocumentCodec } = require(path.join(rootDir, "src/visual-editor/codec.js"));
const codec = new DocumentCodec(dom.window.document, { sourcePath: "test.md" });
const parsedEmpty = codec.parse("<p></p>\n");
assert.ok(parsedEmpty.includes('data-fe-empty="true"') && !parsedEmpty.includes("xmlns="));
const parsedImg = codec.parse('<img src="a.png" alt="x">\n');
assert.ok(parsedImg.includes("<img") && parsedImg.includes("data-fe-source-id="));

// 4. Visual markdown & media test suites
execFileSync(process.execPath, [path.join(__dirname, "verify-visual-markdown.cjs")], { stdio: "inherit" });
execFileSync(process.execPath, [path.join(__dirname, "verify-visual-media.cjs")], { stdio: "inherit" });

console.log("JDOC_ALL_TESTS_OK");
