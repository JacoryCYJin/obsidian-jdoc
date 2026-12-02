# JDoc

Feishu/Lark-style visual Markdown editor, floating outline, and wiki tree for Obsidian.

> Desktop only (`isDesktopOnly: true`). Automatically adapts to Obsidian's UI language (English and Simplified Chinese).

![JDoc Editor Preview](assets/jdoc-demo.png)

## Features

- **Visual Rich-Text Markdown Editor**: Edit `.md` notes in a clean WYSIWYG surface powered by TipTap/ProseMirror while preserving original Markdown structure, callouts, multi-column blocks, tables, footnotes, and wiki links.
- **Floating Formatting Toolbar & Color Popover**:
  - Text formatting, headings, alignment, links, inline code, and Feishu-style text + highlight background color swatches.
  - Cross-platform keyboard shortcut hints (`⌘` on macOS, `Ctrl` on Windows/Linux).
- **Heading Folding**: Collapse and expand heading sections inline with per-vault persistence (`app.loadLocalStorage` / `app.saveLocalStorage`).
- **Floating & Pinned Document Outline**:
  - Displays `H1–H4` headings and automatically hides child headings folded under a collapsed parent heading.
  - Toggle between pinned sidebar mode and collapsed hover-card mode; automatically switches to hover mode on narrow panes and restores pinned mode when widened.
- **Wiki Tree Sidebar**:
  - Organize notes with folder notes, drag-and-drop ordering, pinned badges, collapsed folder/stacked-doc icons, and inline rename.
  - Reveal items in system file explorer via `app.showInFolder`.
- **Table & Callout Tools + Date Reminders**: Table grid editing, Feishu-style callouts, code blocks with language picker, and date reminders view.

## Keyboard Shortcuts (Visual Editor)

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Bold | `⌘B` | `Ctrl+B` |
| Strikethrough | `⌘⇧X` | `Ctrl+Shift+X` |
| Italic | `⌘I` | `Ctrl+I` |
| Underline | `⌘U` | `Ctrl+U` |
| Insert / Edit Link | `⌘K` | `Ctrl+K` |
| Inline Code | `⌘E` | `Ctrl+E` |
| Text & Highlight Color | `⌘⇧H` | `Ctrl+Shift+H` |
| Paragraph / Heading 1–4 | `⌘⌥0` / `⌘⌥1–4` | `Ctrl+Alt+0` / `Ctrl+Alt+1–4` |
| Ordered / Bullet / Task List | `⌘⇧7` / `⌘⇧8` / `⌘⇧9` | `Ctrl+Shift+7` / `Ctrl+Shift+8` / `Ctrl+Shift+9` |
| Align Left / Center / Right | `⌘⇧L` / `⌘⇧E` / `⌘⇧R` | `Ctrl+Shift+L` / `Ctrl+Shift+E` / `Ctrl+Shift+R` |

## Plugin Settings

- **Auto-open wiki tree on startup**: Toggle whether the wiki tree opens automatically in the left sidebar on startup.
- **Hidden folders in tree**: Comma-separated root folder names to hide in the wiki tree (default: `assets`).
- **Pin document outline by default**: Choose whether the document outline starts pinned on wide panes.
- **Template folder**, **Default inline code color**, and **Images and attachments** path info.

## Installation

### From Obsidian Community Plugins (once listed)

1. Open **Settings → Community plugins → Browse**.
2. Search for **JDoc**, click **Install**, and enable it.

### Via BRAT

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. Add beta plugin `https://github.com/JacoryCYJin/obsidian-jdoc`.

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/JacoryCYJin/obsidian-jdoc/releases).
2. Place them in `<vault>/.obsidian/plugins/jdoc/` and reload Obsidian.

## Development

```bash
npm install
npm run build   # Production minified build to dist/
npm test        # Compliance checks and unit tests
```

## License

[MIT](LICENSE)
