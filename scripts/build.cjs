const esbuild = require("esbuild");
const fs = require("node:fs");

esbuild.buildSync({
  entryPoints: ["src/main.js"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "es2021",
  external: ["obsidian", "@codemirror/*"],
  outfile: "dist/main.js",
});
fs.copyFileSync("manifest.json", "dist/manifest.json");
fs.writeFileSync("dist/styles.css", [
  fs.readFileSync("styles.css", "utf8"),
  fs.readFileSync("src/visual-editor/styles.css", "utf8"),
  fs.readFileSync("src/tree/styles.css", "utf8"),
].join("\n"));
