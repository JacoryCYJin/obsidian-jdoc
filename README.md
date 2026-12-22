# JDoc

Visual Markdown editor, floating outline and wiki tree for Obsidian.

**English** · [简体中文](README.zh-CN.md)

> Desktop only (`isDesktopOnly: true`). Automatically follows Obsidian's UI language (English and Simplified Chinese).

![JDoc editor](assets/jdoc-demo.png)

## What it is

JDoc opens a plain `.md` note in an editable surface that reads like the finished page. Headings, tables, quotes, code blocks, callouts and columns keep their Markdown source structure, so what you paste in, what you see, and what is written to disk stay the same file.

The left sidebar is a wiki-style tree, the right side is the document with a floating outline. Nothing is converted to a proprietary format.

## Visual WYSIWYG editor

- **Standard HTML preserved** — the note stays valid Markdown with inline HTML where Markdown has no syntax for it.
- **Single-line comments preserved** — metadata comments written by JDoc (table widths, column widths) stay on one line and are never reformatted.
- **Smart paste** — pasting Markdown from another app is parsed into real headings, lists, tables and fences, instead of arriving as one flat paragraph.
- **Feishu-style block handle** — hover any block to get one unified handle: click to convert the block type, drag to reorder, or drag right to split into columns.

![JDoc columns](assets/jdoc-columns.png)

## Columns

Drag a paragraph to the right and it becomes a side-by-side column. Drag the divider to rebalance widths, hover a column to see a soft tint on the whole column, and delete the marker lines on disk to return to a single column. Column blocks are still plain Markdown between two comment lines.

## Inline Excalidraw board

A board can be embedded directly between paragraphs, not only at the end of a note.

- Double-click to edit in Excalidraw, then exit to save automatically back to the same `.excalidraw` file.
- The board is a normal block: it reorders with paragraphs, can sit inside a column, and renders as a diagram while reading.

![JDoc board](assets/jdoc-board.png)

## Outline

- **Floating and pinned** — toggle between a pinned sidebar and a collapsed hover rail.
- **Scroll anchoring** — the active heading follows the scroll position and stays highlighted while you type.
- **Always-on sync** — the outline and the document stay in sync across panes.
- **Narrow panes** — the outline never opens as a hover popover on a narrow pane, so it cannot cover the text; it switches to the rail instead.
- **Seven theme accents** — each accent has its own light color set for the outline, so the active item matches the editorial theme.

## Wiki tree

- **Document parent folders** — a folder and its same-named note merge into one tree node instead of showing twice.
- **Pin** — mark frequently used notes with the red pin badge.
- **Optional update reminder** — watched notes can show a theme-colored unread dot plus a gray "watching" dot, so you can see what changed since you last opened them.
- **Create in place** — right-click empty space to create a note or a `.j-base` database, then rename inline.
- **Drag to reorder** — reorder notes and folders, or move them between folders.

## Images, media and files

- **Alignment and width** — select an image for left/center/right alignment, drag the handle to resize, double-click for a lightbox preview.
- **Editable title** — the document title at the top is editable and syncs to the file name.
- **Attachments follow the note** — when a note is moved or renamed, its attachments are relocated and references updated automatically.

![JDoc media](assets/jdoc-media.png)

## Keyboard shortcuts

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Bold | `⌘B` | `Ctrl+B` |
| Strikethrough | `⌘⇧X` | `Ctrl+Shift+X` |
| Italic | `⌘I` | `Ctrl+I` |
| Underline | `⌘U` | `Ctrl+U` |
| Insert / edit link | `⌘K` | `Ctrl+K` |
| Inline code | `⌘E` | `Ctrl+E` |
| Text and highlight color | `⌘⇧H` | `Ctrl+Shift+H` |
| Paragraph / headings 1–4 | `⌘⌥0` / `⌘⌥1–4` | `Ctrl+Alt+0` / `Ctrl+Alt+1–4` |
| Ordered / bullet / task list | `⌘⇧7` / `⌘⇧8` / `⌘⇧9` | `Ctrl+Shift+7` / `Ctrl+Shift+8` / `Ctrl+Shift+9` |
| Align left / center / right | `⌘⇧L` / `⌘⇧E` / `⌘⇧R` | `Ctrl+Shift+L` / `Ctrl+Shift+E` / `Ctrl+Shift+R` |

## Settings

- **Auto-open wiki tree on startup** — whether the tree opens automatically in the left sidebar.
- **Hidden folders in tree** — comma-separated root folder names to hide (default: `assets`).
- **Pin document outline by default** — whether the outline starts pinned on wide panes.
- **Template folder** and the **images and attachments** path.

## Installation

### From Obsidian Community Plugins (once listed)

1. Open **Settings → Community plugins → Browse**.
2. Search for **JDoc**, click **Install**, and enable it.

### Via BRAT

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. Add beta plugin `https://github.com/JacoryCYJin/obsidian-jdoc`.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/JacoryCYJin/obsidian-jdoc/releases).
2. Place them in `<vault>/.obsidian/plugins/jdoc/` and reload Obsidian.

## Development

```bash
npm install
npm run build   # production build to dist/
npm test        # compliance checks and unit tests
```

## License

[MITNC-1.0](LICENSE)
