# Go Markdown Reader

**English** | [简体中文](README.zh-CN.md)

A fast, offline-first Markdown reader for Windows that also works as a capable second editor.

Double-click a `.md` file to read it, or drop in Word, Excel, PowerPoint, EPUB, HTML, or CSV files. Everything stays local — no cloud uploads, no background disk scanning, and no internet connection required. The entire app is a single ~14 MB `.exe` (Go + native WebView2).

![Go Markdown Reader](docs/screenshot.png)

## Why Try It

### 1. Practical, Not Just "It Opens"
- **Open almost anything**: `.md`, `.docx`, `.xlsx`, `.pptx`, `.epub`, `.html`, `.csv`, `.tsv`, `.json`, and common source files all render into a clean reading view. Tables can be sorted by column and copied straight back into Excel.
- **No mojibake with legacy encodings**: GB2312 / GBK / GB18030, UTF-16 LE/BE, and UTF-8 (with or without BOM) are detected automatically. Saving preserves the original encoding and line endings (or you can Save As a different encoding); the status bar shows encoding, line endings, word count, and estimated reading time.
- **A comfortable editor too**: Live split preview (side-by-side or stacked), word wrap, configurable Tab width, and line numbers. `Ctrl+Shift+F` tidies mixed CJK/English typography in one click. Paste screenshots directly with `Ctrl+V` — images are saved into a sibling `assets/` folder, deduplicated by content, and linked automatically.
- **Undo by snapshots**: Every save keeps a local history snapshot (up to 30, skipping no-op saves). Click **🕘 History** in the preview header to restore any previous version back into the editor.
- **Focus writing**: Typewriter mode keeps the caret centered, focus-paragraph mode dims other sections, and built-in text-to-speech can read the document aloud.
- **Open a folder as a workspace**: Switch the sidebar to the file tree to browse directories on demand (skipping `.git`, `node_modules`, and hidden folders).
- **Flexible tabs**: Right-click to pin tabs (protected from cleanup), drag to reorder, middle-click to close. Reopening the app restores your tabs, drafts, and split layout.
- **Clean, fast cold start**: The main window reuses a persistent WebView2 profile so shader and V8 code caches survive restarts. The native window background, WebView2 default background, and splash screen all start in your current theme color — zero white flash. Preferences, session, and document loads run concurrently, and restoring a session reuses the preloaded document instead of parsing it twice.
- **Can even replace Notepad**: Built-in file associations, context menu integration, and optional one-click Windows Notepad takeover (reversible). For USB drives, drop an empty `portable.flag` next to the `.exe` and all data stays beside the binary — nothing written to the system drive.

### 2. Thoughtful Motion & Polish
The interface is designed to be **quiet at rest, and come alive when you touch it**.

#### Liquid Tabs + Dynamic Island
Switching tabs isn't just a background-color swap. A liquid droplet glides from the active tab to the new one, bridging across before merging into a capsule. Notifications live in a frosted-glass island at the top: a green check on save, a blue spinner while busy, and a red cross on errors, retracting after a couple of seconds.

![Liquid tabs and Dynamic Island](docs/screenshots/ui-liquid-island.png)

#### Particle Dissolve + Save Sparkles
Closing a tab dissolves it into pixel dust. Saving pops a small burst of sparkles from the save button — a tiny confirmation that the file is safely on disk. Canvas particles only animate while in flight and stop immediately when done or backgrounded.

![Tab particle dissolve and save sparkles](docs/screenshots/ui-particle-sparkle.png)

#### Mirror Ripple Theme Switching
Changing themes ripples outward from the exact point you clicked, edged with an aurora ring while the old palette blurs softly away outside the circle.

![Mirror theme transition](docs/screenshots/ui-mirror-theme.png)

#### Staggered Menus, Split Glow Track & Jelly Feedback
Dropdown items deal out like a deck of cards, and theme swatches tilt subtly under the pointer. In split view, the flowing light lives in a continuous center divider track that lights up on hover or drag, while focusing the editor draws a clean closed inner border. Toolbar buttons sit in tidy 28×28 squares with a soft jelly-bounce press.

![Layered cards and theme menu](docs/screenshots/ui-layered-theme-cards.png)

> **Prefer things calm?** When Windows or the browser enables **Reduce Motion** (`prefers-reduced-motion`), all translations, particles, and rotations switch off or fall back to quiet fades. There are no background polling timers either.

### 3. Themes & Rendering Underneath
- **Six reading themes**: ☀️ Light, 📜 Sepia, 🌲 Forest, 🌙 Dark, 🌌 Nord, plus automatic follow-Windows light/dark mode. Syntax highlighting, blockquotes, and scrollbars adapt to each theme.
- **Complete Markdown**: GFM tables, task lists, footnotes, YAML frontmatter, GitHub-style alerts, emoji shortcodes, and a searchable, collapsible TOC outline.
- **On-demand math & diagrams**: Keep the main binary lean. Install `KaTeX` math and `Mermaid` diagrams with one click from the Add-ons panel (SHA-256 verified); once installed, they work offline.
- **Search that finds it**: In-document search with match case, whole word, and regex, plus cross-file search in the current folder (depth-limited to 3 levels, skipping dependency directories).
- **Clean export & print**: Export standalone offline `.html`, copy plain text or source, zoom images in a lightbox, and print / save to A4 PDF without slicing tables in half.
- **Built-in updates**: GitHub Releases OTA update checks with SHA-256 verification and self-replacement restart — one click to upgrade.

## Keyboard Shortcuts

| Shortcut | Action | Shortcut | Action |
| :--- | :--- | :--- | :--- |
| `Ctrl + O` | Open local document | `Ctrl + B` | Toggle sidebar |
| `Ctrl + N` | New blank tab | `Ctrl + W` | Close current tab (particle burst) |
| `Ctrl + E` | Cycle Read / Split / Edit layout | `Ctrl + S` | Save |
| `Ctrl + Shift + F` | Auto-format document | `Ctrl + F` | In-page find (`Enter` / `Shift+Enter` to jump) |
| `Ctrl + H` | Find & replace (in editor) | `Ctrl + P` | A4 print / Save as PDF |
| `Ctrl + +` / `-` / `0` | Zoom in / out / reset font size | `F5` / `Ctrl + R` | Reload document |
| `Esc` | Close search, menus, or dialogs | `F11` | Toggle distraction-free reading mode |

## Command-Line Arguments

```powershell
go-md-reader.exe [file] [--new-window] [--edit] [--new] [--goto line[:col]] [--find keyword] [--zoom 1.2]
```

| Flag | Description |
| :--- | :--- |
| `--new-window` | Force a new window instead of activating the running instance |
| `--edit` | Open directly in edit mode |
| `--new` | Open the file in a new tab |
| `--goto 12:3` / `--line 12` | Jump to a specific line (optional column) |
| `--find keyword` | Search for a keyword right after launch |
| `--zoom 1.2` | Initial zoom factor (0.5–3.0) |
| `--notepad-proxy` | Notepad replacement entry point (invoked by registry; strips `notepad.exe` arguments) |

## Architecture

The frontend is plain HTML/CSS/JS running inside the system's built-in WebView2 (no heavy framework runtime). The Go backend handles document parsing, file change watching, and Windows integration. They communicate over WebView2 IPC and a local HTTP resource server protected by a per-session token.

```mermaid
flowchart LR
    MAIN["main.go"] --> UI["WebView2 UI"]
    MAIN --> TRAY["Win32 System Tray"]
    UI <-->|"WebView2 IPC + token-authenticated asset server"| SRV["server/ local HTTP server"]
    SRV --> WATCH["Win32 directory change watcher"]
    SRV --> PARSER["parser/ Markdown & Chroma"]
    SRV --> CONV["converter/ Office · EPUB · HTML · GB18030"]
    SRV --> ADDONS["addons/ add-on manager"]
    SRV --> UPD["updater/ GitHub OTA updates"]
    SRV --> ASSOC["assoc/ registry associations & Notepad proxy"]
    SRV --> DLG["dialog/ Win32 file dialogs"]
```

## Download & Build from Source

- **Just use it**: Download the portable single-file `go-md-reader.exe` or the graphical installer `GoMarkdownReader-Setup.exe` from [GitHub Releases](https://github.com/llw2011/go-md-reader/releases). Once installed, you can update over the air from inside the app.
- **Build yourself** (Windows, **Go 1.26+**, and Node.js for frontend unit tests):

```powershell
# On a clean checkout, run build.ps1 once to generate icon assets and installer payload;
# to only run tests, you can run `go run ./cmd/genicon` manually and drop a placeholder exe
# into cmd/installer/payload.
go vet ./...
go test -count=1 ./...

# Frontend pure-function unit tests
node --test ./frontend_test/*.test.mjs

# Build main executable and graphical installer
.\build.ps1
```

## License & Acknowledgments

- Released under the [Apache-2.0](LICENSE) license.
- MIT-licensed third-party components are listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
