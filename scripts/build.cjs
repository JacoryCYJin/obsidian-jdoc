const esbuild = require("esbuild");
const fs = require("node:fs");

const dev = process.argv.includes("--dev");
const path = require('node:path');
const boardDir = path.join('dist', 'board');

fs.mkdirSync(boardDir, { recursive: true });
esbuild.buildSync({
  entryPoints: ['src/board/editor.jsx'], bundle: true, platform: 'browser', format: 'esm',
  target: 'es2021', conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' },
  minify: !dev, legalComments: 'external', outfile: path.join(boardDir, 'editor.js'),
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' }, assetNames: 'font-assets/[name]-[hash]',
});
const sdkDir = path.join('node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod');
fs.cpSync(path.join(sdkDir, 'fonts'), path.join(boardDir, 'fonts'), { recursive: true });
// Excalidraw creates its optional font-subsetting worker relative to import.meta.url.
for (const name of fs.readdirSync(sdkDir)) {
  if (name.endsWith('.js') && name !== 'index.js') fs.copyFileSync(path.join(sdkDir, name), path.join(boardDir, name));
}
fs.writeFileSync(path.join(boardDir, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="./editor.css"></head><body><div id="board"></div><script type="module" src="./editor.js"></script></body></html>');

esbuild.buildSync({
  entryPoints: ["src/main.js"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "es2021",
  external: ["obsidian", "@codemirror/*"],
  minify: !dev,
  treeShaking: true,
  legalComments: "none",
  outfile: "dist/main.js",
});
fs.copyFileSync("manifest.json", "dist/manifest.json");
fs.writeFileSync("dist/styles.css", [
  fs.readFileSync("styles.css", "utf8"),
  fs.readFileSync("src/visual-editor/styles.css", "utf8"),
  fs.readFileSync("src/tree/styles.css", "utf8"),
  fs.readFileSync("src/board/styles.css", "utf8"),
].join("\n"));
