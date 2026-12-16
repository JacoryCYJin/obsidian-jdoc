const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");

const dev = process.argv.includes("--dev");
const boardDir = path.join("dist", "board");
const sdkDir = path.join("node_modules", "@excalidraw", "excalidraw", "dist", "prod");

(async () => {
  const cssResult = esbuild.buildSync({
    entryPoints: [path.join(sdkDir, "index.css")],
    bundle: true,
    minify: !dev,
    loader: { ".woff2": "dataurl", ".woff": "dataurl", ".ttf": "dataurl" },
    write: false,
  });
  const excalidrawCss = cssResult.outputFiles[0].text;

  const runtimeResult = await esbuild.build({
    entryPoints: ["src/board/editor.jsx"],
    bundle: true,
    platform: "browser",
    format: "cjs",
    target: "es2021",
    conditions: ["production"],
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.MODE": '"production"',
      "import.meta.url": '""',
      "__JDOC_EXCALIDRAW_CSS__": JSON.stringify(excalidrawCss),
    },
    plugins: [{
      name: "trim-excalidraw",
      setup(build) {
        build.onResolve({ filter: /^@excalidraw\/mermaid-to-excalidraw$/ }, () => ({
          path: "stub-mermaid",
          namespace: "stub",
        }));
        build.onLoad({ filter: /^stub-mermaid$/, namespace: "stub" }, () => ({
          contents: 'export const parseMermaidToExcalidraw = async () => { throw new Error("Mermaid import is disabled"); };',
          loader: "js",
        }));
        build.onLoad({ filter: /@excalidraw\/excalidraw\/dist\/prod\/locales\/.*\.js$/ }, args => {
          const base = path.basename(args.path);
          if (/^(zh-CN|en)-/i.test(base)) return null;
          return { contents: "export default {};", loader: "js" };
        });
      },
    }],
    minify: !dev,
    legalComments: "none",
    write: false,
  });
  const boardRuntimeCode = runtimeResult.outputFiles[0].text;

  fs.rmSync(boardDir, { recursive: true, force: true });
  fs.mkdirSync(boardDir, { recursive: true });
  fs.cpSync(path.join(sdkDir, "fonts"), path.join(boardDir, "fonts"), { recursive: true });

  await esbuild.build({
    entryPoints: ["src/main.js"],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "es2021",
    external: ["obsidian", "@codemirror/*"],
    plugins: [{
      name: "jdoc-board-runtime",
      setup(build) {
        build.onResolve({ filter: /^jdoc-board-runtime$/ }, () => ({
          path: "jdoc-board-runtime",
          namespace: "jdoc-board-runtime",
        }));
        build.onLoad({ filter: /.*/, namespace: "jdoc-board-runtime" }, () => ({
          contents: boardRuntimeCode,
          loader: "js",
          resolveDir: process.cwd(),
        }));
      },
    }],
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
})().catch(error => {
  console.error(error);
  process.exit(1);
});
