// Go Markdown Reader - All-Round Enhanced Client Engine
let currentDocData = null;
let currentTOC = [];
let lastScrollPos = 0;
let searchMatches = [];
let currentSearchIndex = -1;
let isEditorOpen = false;
let isEditorDirty = false;
let lightboxZoom = 1;
let loadGeneration = 0;
let previewGeneration = 0;
let autoWideModeApplied = false;

let rpcSeq = 0;
const rpcPending = new Map();

window.__rpcResolve = function (id, payload) {
  const pending = rpcPending.get(id);
  if (!pending) return;
  rpcPending.delete(id);
  pending.resolve(payload);
};

window.__rpcReject = function (id, message) {
  const pending = rpcPending.get(id);
  if (!pending) return;
  rpcPending.delete(id);
  pending.reject(new Error(message || "操作失败"));
};

function rpcCall(method, params = {}) {
  if (typeof window.__appCall !== "function") {
    return Promise.reject(new Error("WebView2 IPC 桥尚未就绪"));
  }
  return new Promise((resolve, reject) => {
    const id = ++rpcSeq;
    rpcPending.set(id, { resolve, reject });
    try {
      window.__appCall(id, method, JSON.stringify(params));
    } catch (err) {
      rpcPending.delete(id);
      reject(err);
    }
  });
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  const chunks = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""));
}

const THEMES = [
  { id: "light", label: "☀️ 浅色" },
  { id: "sepia", label: "📜 羊皮纸" },
  { id: "forest", label: "🌲 护眼绿" },
  { id: "dark", label: "🌙 深色" },
  { id: "nord", label: "🌌 暗夜蓝灰" },
  { id: "system", label: "🖥️ 跟随系统" }
];

// Toast Notification Helper
function showToast(message) {
  if (typeof window !== "undefined" && window.__gmrMotion && typeof window.__gmrMotion.notify === "function") {
    window.__gmrMotion.notify(message);
    return;
  }
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast-msg";
  el.textContent = message;
  container.appendChild(el);
  const statusEl = document.getElementById("a11y-status");
  if (statusEl) statusEl.textContent = message;
  setTimeout(() => {
    if (el.parentNode) el.parentNode.removeChild(el);
  }, 2600);
}

// Sidebar, Wide Mode, Theme & Font Size Controls (persisted via RPC)
let uiPrefsCache = {
  theme: "light",
  fontSize: 16,
  fontFamily: "sans",
  contentWidth: "standard",
  tabTitleMode: "filename",
  sidebarHidden: false,
  sidebarWidth: 292,
  editorSplit: 50,
  editorSplitDir: "horizontal",
  editorWrap: true,
  editorTabSize: 4,
  codeLineNumbers: false,
  typewriterMode: false,
  workspaceDir: "",
  lastRunVersion: "",
  recentFiles: [],
  scrollPositions: {}
};

// countWritingStats counts Chinese/Japanese/Korean characters plus Latin words for writing stats.
function countWritingStats(text) {
  const s = String(text == null ? "" : text);
  const cjkPattern = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
  const cjk = (s.match(cjkPattern) || []).length;
  const latin = (s.replace(cjkPattern, " ").match(/[A-Za-z0-9]+(?:['-][A-Za-z0-9]+)*/g) || []).length;
  const words = cjk + latin;
  return {
    chars: s.length,
    nonSpace: s.replace(/\s/g, "").length,
    words,
    readMinutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 400))
  };
}

// computeTypewriterScroll returns the scrollTop that keeps a 0-based line vertically centered.
function computeTypewriterScroll(line, lineHeight, clientHeight) {
  const lh = Number(lineHeight) > 0 ? Number(lineHeight) : 23;
  const ch = Number(clientHeight) > 0 ? Number(clientHeight) : 400;
  const ln = Math.max(0, Number(line) || 0);
  return Math.max(0, ln * lh - ch / 2 + lh / 2);
}

// countCodeLines counts rendered code lines without counting a trailing newline as an extra line.
function countCodeLines(text) {
  const s = String(text == null ? "" : text);
  if (!s) return 1;
  const body = s.endsWith("\n") ? s.slice(0, -1) : s;
  return body.split("\n").length;
}

// computeTabReorder returns new ordered tab IDs moving dragId before/after targetId.
function computeTabReorder(ids, dragId, targetId, insertAfter) {
  const list = (Array.isArray(ids) ? ids : []).slice();
  const from = list.indexOf(dragId);
  if (from === -1 || dragId === targetId) return list;
  list.splice(from, 1);
  let to = targetId ? list.indexOf(targetId) : list.length;
  if (to === -1) to = list.length;
  if (insertAfter) to += 1;
  list.splice(Math.max(0, Math.min(to, list.length)), 0, dragId);
  return list;
}

// sortTabsPinnedFirst returns a stably reordered copy with pinned tabs first.
function sortTabsPinnedFirst(tabs) {
  return (Array.isArray(tabs) ? tabs : [])
    .map((t, idx) => ({ t, idx }))
    .sort((a, b) => ((b.t.pinned ? 1 : 0) - (a.t.pinned ? 1 : 0)) || (a.idx - b.idx))
    .map(item => item.t);
}

async function persistUIPrefs(patch) {
  try {
    await rpcCall("prefs.update", patch);
  } catch (e) {}
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function describeLoadError(kind) {
  switch (kind) {
    case "notfound":
      return {
        icon: "🔍",
        title: "找不到这个文件",
        desc: "它可能已被移动、改名或删除。"
      };
    case "denied":
      return {
        icon: "🔒",
        title: "没有权限打开这个文件",
        desc: "文件可能正被其他程序占用，或当前账户没有读取权限。"
      };
    case "parse":
      return {
        icon: "⚠️",
        title: "文件内容无法显示",
        desc: "文件可能已损坏，或格式暂不支持。"
      };
    case "toolarge":
      return {
        icon: "📦",
        title: "文件太大",
        desc: "超过 64 MB 的文档暂不支持直接打开。"
      };
    default:
      return {
        icon: "⚠️",
        title: "无法打开这个文件",
        desc: "请稍后重试，或换一个文件。"
      };
  }
}

function calcSyncedScrollTop(srcTop, srcScrollHeight, srcClientHeight, dstScrollHeight, dstClientHeight) {
  const srcMax = srcScrollHeight - srcClientHeight;
  const dstMax = dstScrollHeight - dstClientHeight;
  if (srcMax <= 0 || dstMax <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, srcTop / srcMax));
  return Math.round(ratio * dstMax);
}

function computeTOCParents(items) {
  const list = Array.isArray(items) ? items : [];
  const out = list.map((it, idx) => ({
    level: it.level,
    id: it.id,
    title: it.title,
    index: idx,
    parentIndex: -1,
    hasChildren: false
  }));
  for (let i = 0; i < out.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (out[j].level < out[i].level) {
        out[i].parentIndex = j;
        out[j].hasChildren = true;
        break;
      }
    }
  }
  return out;
}

function filterCommandItems(items, query) {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || "").trim().toLowerCase();
  if (!q) return list;
  return list.filter(it => {
    const hay = `${it.title || ""} ${it.keywords || ""} ${it.hint || ""}`.toLowerCase();
    return hay.includes(q);
  });
}

function classifyDocumentLink(href) {
  const raw = String(href || "").trim();
  if (!raw) return { kind: "noop" };
  if (raw.startsWith("#")) {
    return { kind: "anchor", target: raw.slice(1) };
  }
  if (raw.startsWith("//")) {
    return { kind: "external", url: "https:" + raw };
  }
  if (/^(https?:|mailto:)/i.test(raw)) {
    return { kind: "external", url: raw };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    return { kind: "blocked", url: raw };
  }
  const hashIdx = raw.indexOf("#");
  if (hashIdx >= 0) {
    return { kind: "relative", path: raw.slice(0, hashIdx), hash: raw.slice(hashIdx + 1) };
  }
  return { kind: "relative", path: raw, hash: "" };
}

function makeEditResult(text, replaceStart, replaceEnd, replacement, selectionStart, selectionEnd) {
  const value = text.slice(0, replaceStart) + replacement + text.slice(replaceEnd);
  return {
    replaceStart,
    replaceEnd,
    replacement,
    selectionStart,
    selectionEnd,
    value
  };
}

function getLineSpan(text, start, end) {
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  const lineStart = s === 0 ? 0 : text.lastIndexOf("\n", s - 1) + 1;
  const effectiveEnd = (e > s && text[e - 1] === "\n") ? e - 1 : e;
  const rawEnd = text.indexOf("\n", effectiveEnd);
  const lineEnd = rawEnd === -1 ? text.length : rawEnd;
  return { lineStart, lineEnd, s, e };
}

function hasExactSurrounding(text, start, end, prefix, suffix) {
  if (start < prefix.length || end + suffix.length > text.length) return false;
  if (text.slice(start - prefix.length, start) !== prefix || text.slice(end, end + suffix.length) !== suffix) {
    return false;
  }
  if (prefix === "*" && suffix === "*") {
    const prevTwo = start >= 2 ? text.slice(start - 2, start) : "";
    const nextTwo = end + 2 <= text.length ? text.slice(end, end + 2) : "";
    const prevThree = start >= 3 ? text.slice(start - 3, start) : "";
    const nextThree = end + 3 <= text.length ? text.slice(end, end + 3) : "";
    if (prevTwo === "**" && nextTwo === "**" && !(prevThree === "***" && nextThree === "***")) {
      return false;
    }
  }
  return true;
}

function applyInlineWrap(text, start, end, prefix, suffix, placeholder = "文本") {
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  const selected = text.slice(s, e);

  if (hasExactSurrounding(text, s, e, prefix, suffix)) {
    const rStart = s - prefix.length;
    const rEnd = e + suffix.length;
    return makeEditResult(text, rStart, rEnd, selected, rStart, rStart + selected.length);
  }

  const isDoubleStarWhenSingle = prefix === "*" && suffix === "*" &&
    selected.startsWith("**") && selected.endsWith("**") &&
    !(selected.startsWith("***") && selected.endsWith("***"));
  if (!isDoubleStarWhenSingle && selected.length >= prefix.length + suffix.length &&
      selected.startsWith(prefix) && selected.endsWith(suffix)) {
    const inner = selected.slice(prefix.length, selected.length - suffix.length);
    return makeEditResult(text, s, e, inner, s, s + inner.length);
  }

  const inner = selected || placeholder;
  const replacement = prefix + inner + suffix;
  const selStart = s + prefix.length;
  return makeEditResult(text, s, e, replacement, selStart, selStart + inner.length);
}

function applyLineHeading(text, start, end, level) {
  const { lineStart, lineEnd, s, e } = getLineSpan(text, start, end);
  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const lvl = Math.max(0, Math.min(6, Number(level) || 0));
  const targetPrefix = lvl > 0 ? "#".repeat(lvl) + " " : "";

  let newLines;
  if (lines.length === 1 && lvl > 0 && lines[0].startsWith(targetPrefix)) {
    newLines = [lines[0].slice(targetPrefix.length)];
  } else {
    newLines = lines.map(line => targetPrefix + line.replace(/^#{1,6}\s+/, ""));
  }

  const replacement = newLines.join("\n");
  if (lines.length === 1) {
    const delta = replacement.length - block.length;
    const minPos = lineStart;
    const maxPos = lineStart + replacement.length;
    const nextStart = Math.max(minPos, Math.min(maxPos, s + delta));
    const nextEnd = Math.max(nextStart, Math.min(maxPos, e + delta));
    return makeEditResult(text, lineStart, lineEnd, replacement, nextStart, nextEnd);
  }
  return makeEditResult(text, lineStart, lineEnd, replacement, lineStart, lineStart + replacement.length);
}

function applyLinePrefix(text, start, end, mode) {
  const { lineStart, lineEnd, s, e } = getLineSpan(text, start, end);
  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const nonEmpty = lines.filter(l => l.trim().length > 0);
  const targetLines = nonEmpty.length > 0 ? nonEmpty : lines;

  let newLines;
  if (mode === "quote") {
    const allQuoted = targetLines.every(l => /^\s*>\s?/.test(l));
    newLines = lines.map(line => {
      if (nonEmpty.length > 0 && line.trim().length === 0) return line;
      return allQuoted ? line.replace(/^(\s*)>\s?/, "$1") : line.replace(/^(\s*)/, "$1> ");
    });
  } else if (mode === "ul") {
    const allUL = targetLines.every(l => /^\s*-\s+(?!\[[ xX]\])/.test(l));
    newLines = lines.map(line => {
      if (nonEmpty.length > 0 && line.trim().length === 0) return line;
      if (allUL) return line.replace(/^(\s*)-\s+/, "$1");
      return line.replace(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)?/, "$1- ");
    });
  } else if (mode === "task") {
    const allTask = targetLines.every(l => /^\s*[-*+]\s+\[[ xX]\]\s+/.test(l));
    newLines = lines.map(line => {
      if (nonEmpty.length > 0 && line.trim().length === 0) return line;
      if (allTask) return line.replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/, "$1");
      return line.replace(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)?/, "$1- [ ] ");
    });
  } else if (mode === "ol") {
    const allOL = targetLines.every(l => /^\s*\d+\.\s+/.test(l));
    let idx = 1;
    newLines = lines.map(line => {
      if (nonEmpty.length > 0 && line.trim().length === 0) return line;
      if (allOL) return line.replace(/^(\s*)\d+\.\s+/, "$1");
      return line.replace(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)?/, `$1${idx++}. `);
    });
  } else {
    newLines = lines;
  }

  const replacement = newLines.join("\n");
  if (lines.length === 1) {
    const delta = replacement.length - block.length;
    const maxPos = lineStart + replacement.length;
    const nextStart = Math.max(lineStart, Math.min(maxPos, s + delta));
    const nextEnd = Math.max(nextStart, Math.min(maxPos, e + delta));
    return makeEditResult(text, lineStart, lineEnd, replacement, nextStart, nextEnd);
  }
  return makeEditResult(text, lineStart, lineEnd, replacement, lineStart, lineStart + replacement.length);
}

function applyIndent(text, start, end, outdent = false, spaces = 2) {
  const pad = " ".repeat(Math.max(1, spaces));
  if (start === end && !outdent) {
    return makeEditResult(text, start, end, pad, start + pad.length, start + pad.length);
  }
  const { lineStart, lineEnd, s, e } = getLineSpan(text, start, end);
  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const outdentRegex = new RegExp(`^(?:\\t| {1,${Math.max(1, spaces)}})`);

  let firstDelta = 0;
  let totalDelta = 0;
  const newLines = lines.map((line, i) => {
    let nextLine;
    if (outdent) {
      nextLine = line.replace(outdentRegex, "");
    } else {
      nextLine = pad + line;
    }
    const d = nextLine.length - line.length;
    if (i === 0) firstDelta = d;
    totalDelta += d;
    return nextLine;
  });

  const replacement = newLines.join("\n");
  if (lines.length === 1) {
    const maxPos = lineStart + replacement.length;
    const nextStart = Math.max(lineStart, Math.min(maxPos, s + firstDelta));
    const nextEnd = Math.max(nextStart, Math.min(maxPos, e + firstDelta));
    return makeEditResult(text, lineStart, lineEnd, replacement, nextStart, nextEnd);
  }
  const nextStart = Math.max(lineStart, s + firstDelta);
  const nextEnd = Math.max(nextStart, e + totalDelta);
  return makeEditResult(text, lineStart, lineEnd, replacement, nextStart, nextEnd);
}

function applySmartEnter(text, start, end) {
  if (start !== end) return null;
  if (isInsideFencedCode(text, start)) return null;
  const lineStart = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  const before = text.slice(lineStart, start);
  const nextNl = text.indexOf("\n", start);
  const lineEnd = nextNl === -1 ? text.length : nextNl;
  const after = text.slice(start, lineEnd);

  let nextPrefix = "";
  let bodyBefore = "";
  let matched = false;

  let m = before.match(/^(\s*)([-*+])\s+\[[ xX]\]\s(.*)$/);
  if (m) {
    matched = true;
    nextPrefix = `${m[1]}${m[2]} [ ] `;
    bodyBefore = m[3];
  } else if ((m = before.match(/^(\s*)([-*+])\s(.*)$/))) {
    matched = true;
    nextPrefix = `${m[1]}${m[2]} `;
    bodyBefore = m[3];
  } else if ((m = before.match(/^(\s*)(\d+)\.\s(.*)$/))) {
    matched = true;
    nextPrefix = `${m[1]}${Number(m[2]) + 1}. `;
    bodyBefore = m[3];
  } else if ((m = before.match(/^(\s*>\s?)(.*)$/))) {
    matched = true;
    nextPrefix = m[1];
    bodyBefore = m[2];
  }

  if (!matched) return null;
  if (bodyBefore.trim().length === 0 && after.trim().length === 0) {
    return makeEditResult(text, lineStart, start, "", lineStart, lineStart);
  }
  const insertion = "\n" + nextPrefix;
  const caret = start + insertion.length;
  return makeEditResult(text, start, start, insertion, caret, caret);
}

function applyMarkdownLinkOrImage(text, start, end, isImage = false, pastedUrl = "") {
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  const selected = text.slice(s, e);
  const bang = isImage ? "!" : "";
  const defaultLabel = isImage ? "图片描述" : "链接文本";
  const defaultUrl = isImage ? "path/to/image.png" : "https://";
  const isHttpUrl = (str) => /^https?:\/\/\S+$/i.test(String(str || "").trim());

  if (pastedUrl && isHttpUrl(pastedUrl) && e > s) {
    const cleanUrl = pastedUrl.trim();
    const rep = `${bang}[${selected}](${cleanUrl})`;
    const caret = s + rep.length;
    return makeEditResult(text, s, e, rep, caret, caret);
  }

  if (isHttpUrl(selected)) {
    const cleanUrl = selected.trim();
    const rep = `${bang}[${defaultLabel}](${cleanUrl})`;
    const labelStart = s + bang.length + 1;
    return makeEditResult(text, s, e, rep, labelStart, labelStart + defaultLabel.length);
  }

  const label = selected || defaultLabel;
  const rep = `${bang}[${label}](${defaultUrl})`;
  const urlStart = s + bang.length + 1 + label.length + 2;
  return makeEditResult(text, s, e, rep, urlStart, urlStart + defaultUrl.length);
}

function clampMenuPosition(x, y, menuW, menuH, vw, vh, margin = 8) {
  let left = x;
  if (left + menuW + margin > vw) {
    left = (x - menuW >= margin) ? (x - menuW) : Math.max(margin, vw - menuW - margin);
  } else {
    left = Math.max(margin, left);
  }

  let top = y;
  if (top + menuH + margin > vh) {
    top = (y - menuH >= margin) ? (y - menuH) : Math.max(margin, vh - menuH - margin);
  } else {
    top = Math.max(margin, top);
  }

  return { left: Math.round(left), top: Math.round(top) };
}

function calcTooltipPosition(triggerRect, tipW, tipH, vw, vh, gap = 8) {
  const cx = triggerRect.left + triggerRect.width / 2;
  const maxLeft = Math.max(8, vw - tipW - 8);
  const left = Math.max(8, Math.min(maxLeft, cx - tipW / 2));
  const arrowX = Math.max(12, Math.min(tipW - 12, cx - left));

  let placement = "bottom";
  let top = triggerRect.bottom + gap;
  if (top + tipH + 8 > vh && triggerRect.top - gap - tipH >= 8) {
    placement = "top";
    top = triggerRect.top - tipH - gap;
  } else {
    top = Math.max(8, Math.min(Math.max(8, vh - tipH - 8), top));
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    placement,
    arrowX: Math.round(arrowX)
  };
}

// Data-attribute event delegation (replaces inline on* handlers so the page runs under a
// strict CSP without 'unsafe-inline' scripts). Markup carries data-onclick/data-oninput/
// data-onchange attributes holding JSON call lists: [[fnName, [args...]], ...].
const DATA_EVENT_TYPES = ["click", "input", "change"];

function onclickAttr(name, args = []) {
  return escapeHtml(JSON.stringify([[name, Array.isArray(args) ? args : []]]));
}

function decodeDataCalls(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function runDataEventCalls(event, type) {
  const target = event.target;
  if (!target || typeof target.closest !== "function") return;
  const attr = "data-on" + type;
  const el = target.closest("[" + attr + "]");
  if (!el) return;

  const calls = decodeDataCalls(el.getAttribute(attr));
  for (const entry of calls) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
    const name = entry[0];
    if (name === "@stopPropagation") {
      event.stopPropagation();
      continue;
    }
    if (!/^[A-Za-z][\w$]*$/.test(name)) continue;
    const fn = window[name];
    if (typeof fn !== "function") continue;
    const args = Array.isArray(entry[1])
      ? entry[1].map(a => (a === "@event" ? event : a === "@value" ? el.value : a))
      : [];
    fn.apply(el, args);
  }
}

function initDataEventDelegation() {
  DATA_EVENT_TYPES.forEach(type => {
    document.addEventListener(type, event => runDataEventCalls(event, type));
  });
}

// --- Editor helper pure functions (unit-tested in frontend_test) ---

// isInsideFencedCode reports whether pos falls inside a ``` or ~~~ fenced code block.
function isInsideFencedCode(text, pos) {
  const before = String(text || "").slice(0, Math.max(0, pos));
  const lines = before.split("\n");
  let fence = null;
  for (const line of lines) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (!m) continue;
    const ch = m[1][0];
    const len = m[1].length;
    if (!fence) {
      fence = { ch, len };
    } else if (ch === fence.ch && len >= fence.len) {
      fence = null;
    }
  }
  return fence !== null;
}

// extractSourceHeadings scans raw Markdown for ATX headings, skipping frontmatter and fences.
function extractSourceHeadings(source) {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  if (lines.length >= 3 && (lines[0].trim() === "---" || lines[0].trim() === "+++")) {
    const delim = lines[0].trim();
    for (let j = 1; j < lines.length; j++) {
      if (lines[j].trim() === delim) {
        i = j + 1;
        break;
      }
    }
  }
  let fence = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const fm = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fm) {
      const ch = fm[1][0];
      const len = fm[1].length;
      if (!fence) fence = { ch, len };
      else if (ch === fence.ch && len >= fence.len) fence = null;
      continue;
    }
    if (fence) continue;
    const hm = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (hm) {
      const text = hm[2].trim();
      if (text) out.push({ line: i, level: hm[1].length, text });
    }
  }
  return out;
}

// stripInlineMarkdownForTitle removes common inline Markdown syntax from a heading label.
function stripInlineMarkdownForTitle(text) {
  let s = String(text || "");
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  s = s.replace(/`+([^`]+)`+/g, "$1");
  s = s.replace(/<[^>]+>/g, "");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1");
  s = s.replace(/~~([^~]+)~~/g, "$1");
  s = s.replace(/\*([^*]+)\*/g, "$1");
  s = s.replace(/(^|\s)_([^_]+)_(?=\s|$|[,.;:!?，。；：！？])/g, "$1$2");
  s = s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return s.replace(/\s+/g, " ").trim();
}

// extractFirstHeadingTitle returns the cleaned first H1 title (skipping frontmatter/fences), or "".
function extractFirstHeadingTitle(source, maxLen = 60) {
  const heads = extractSourceHeadings(source);
  const h1 = heads.find(h => h.level === 1);
  if (!h1) return "";
  const clean = stripInlineMarkdownForTitle(h1.text);
  if (!clean) return "";
  const limit = Number(maxLen) > 0 ? Number(maxLen) : 60;
  const chars = Array.from(clean);
  return chars.length > limit ? chars.slice(0, limit).join("").trimEnd() + "…" : clean;
}

// computeTabDisplayTitle resolves the label for a tab/window title according to mode.
function computeTabDisplayTitle(filename, source, mode, maxLen = 60) {
  if (mode === "heading") {
    const h1 = extractFirstHeadingTitle(source, maxLen);
    if (h1) return h1;
  }
  return String(filename || "未命名草稿.md");
}

// toggleTaskLineInText flips [ ]/[x] on a 0-based line; returns { text, changed }.
function toggleTaskLineInText(source, line, checked) {
  const lines = String(source == null ? "" : source).replace(/\r\n?/g, "\n").split("\n");
  if (!Number.isInteger(line) || line < 0 || line >= lines.length) return { text: lines.join("\n"), changed: false };
  const m = lines[line].match(/^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/);
  if (!m) return { text: lines.join("\n"), changed: false };
  const mark = checked ? "x" : " ";
  lines[line] = lines[line].replace(m[0], m[1] + "[" + mark + "]");
  return { text: lines.join("\n"), changed: true };
}

// buildInlineStyleString converts a computed-style map into a compact inline CSS string for rich copy.
function buildInlineStyleString(cs, tagName) {
  if (!cs) return "";
  const tag = String(tagName || "").toLowerCase();
  const get = (k) => String(cs[k] == null ? "" : cs[k]).trim();
  const parts = [];
  const push = (k, v) => { if (v) parts.push(`${k}: ${v}`); };
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  const ff = get("fontFamily");
  const fz = get("fontSize");
  const fw = get("fontWeight");
  const fst = get("fontStyle");
  const lh = get("lineHeight");
  const col = get("color");
  if (ff && tag !== "code" && tag !== "pre") push("font-family", ff);
  if (fz) push("font-size", fz);
  if (fw && fw !== "400" && fw !== "normal") push("font-weight", fw);
  if (fst && fst !== "normal") push("font-style", fst);
  if (lh && lh !== "normal") push("line-height", lh);
  if (col) push("color", col);

  const ta = get("textAlign");
  if (ta && ta !== "start" && ta !== "left") push("text-align", ta);
  const td = get("textDecorationLine");
  if (td && td !== "none") push("text-decoration", td);

  const bg = get("backgroundColor");
  if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") push("background-color", bg);

  const blockish = /^(p|h[1-6]|blockquote|pre|ul|ol|li|table|thead|tbody|tr|th|td|div)$/.test(tag);
  if (blockish) {
    for (const side of ["top", "right", "bottom", "left"]) {
      const mv = get("margin" + cap(side));
      const pv = get("padding" + cap(side));
      if (mv && mv !== "0px") push(`margin-${side}`, mv);
      if (pv && pv !== "0px") push(`padding-${side}`, pv);
      const bw = get("border" + cap(side) + "Width");
      const bs = get("border" + cap(side) + "Style");
      const bc = get("border" + cap(side) + "Color");
      if (bw && bw !== "0px" && bs && bs !== "none") {
        push(`border-${side}`, `${bw} ${bs} ${bc || col || "currentColor"}`);
      }
    }
  }
  const br = get("borderRadius");
  if (br && br !== "0px") push("border-radius", br);
  if (tag === "table") push("border-collapse", "collapse");
  if (tag === "ul" || tag === "ol") {
    const lst = get("listStyleType");
    if (lst && lst !== "none") push("list-style-type", lst);
  }
  if (tag === "pre") push("white-space", "pre-wrap");
  return parts.join("; ");
}

// computePageTurnDelta decides whether Space/PageUp/PageDown should page the reader view,
// returning signed pixel offset (0 = let browser/default control behavior run).
function computePageTurnDelta(opts) {
  if (!opts || opts.overlayOpen || opts.editorOnly || opts.isContentEditable) return 0;
  const tag = String(opts.activeTag || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return 0;
  let dir = 0;
  if (opts.key === "PageDown") dir = 1;
  else if (opts.key === "PageUp") dir = -1;
  else if (opts.key === " " || opts.code === "Space") dir = opts.shiftKey ? -1 : 1;
  if (dir === 0) return 0;
  const ch = Number(opts.clientHeight) > 0 ? Number(opts.clientHeight) : 600;
  return dir * Math.max(120, Math.round(ch * 0.88));
}

// pairHeadingsWithTOC maps source heading lines to rendered TOC anchor ids in document order.
function pairHeadingsWithTOC(sourceHeadings, tocItems) {
  const heads = Array.isArray(sourceHeadings) ? sourceHeadings : [];
  const toc = Array.isArray(tocItems) ? tocItems : [];
  const out = [];
  if (heads.length === toc.length && heads.length > 0) {
    for (let i = 0; i < heads.length; i++) {
      if (toc[i] && toc[i].id) {
        out.push({ line: heads[i].line, level: heads[i].level, id: toc[i].id });
      }
    }
    return out;
  }
  let ti = 0;
  for (const h of heads) {
    for (let k = ti; k < toc.length; k++) {
      if (toc[k] && toc[k].id && String(toc[k].title || "").trim() === h.text) {
        out.push({ line: h.line, level: h.level, id: toc[k].id });
        ti = k + 1;
        break;
      }
    }
  }
  return out;
}

// findEditorAnchor returns the heading anchor covering a given source line.
function findEditorAnchor(anchors, line) {
  const list = Array.isArray(anchors) ? anchors : [];
  if (list.length === 0) return null;
  let idx = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i].line <= line) idx = i;
    else break;
  }
  if (idx < 0) idx = 0;
  return { index: idx, current: list[idx], next: list[idx + 1] || null };
}

// computeLineCol converts a character offset into 1-based line and column numbers.
function computeLineCol(text, pos) {
  const s = String(text || "");
  const p = Math.max(0, Math.min(typeof pos === "number" ? pos : 0, s.length));
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < p; i++) {
    if (s.charCodeAt(i) === 10) {
      line++;
      lastNl = i;
    }
  }
  return { line, col: p - lastNl };
}

// nextDraftTabName picks a unique display name for a newly created blank tab.
function nextDraftTabName(existingNames) {
  const names = new Set(Array.isArray(existingNames) ? existingNames : []);
  const base = "未命名草稿";
  if (!names.has(base + ".md")) return base + ".md";
  for (let i = 2; i < 1000; i++) {
    const candidate = base + " " + i + ".md";
    if (!names.has(candidate)) return candidate;
  }
  return base + " " + names.size + ".md";
}

// encodingLabel maps canonical encoding ids to compact status-bar labels.
function encodingLabel(enc) {
  switch (String(enc || "").toLowerCase()) {
    case "utf-8": return "UTF-8";
    case "utf-8-bom": return "UTF-8 BOM";
    case "utf-16le": return "UTF-16 LE";
    case "utf-16be": return "UTF-16 BE";
    case "gb18030":
    case "gbk":
    case "gb2312": return "GBK";
    default: return "";
  }
}

// buildSearchRegex compiles a query into a global RegExp honoring search options.
// Returns null when the query is empty or the regular expression is invalid.
function buildSearchRegex(query, opts = {}) {
  const q = String(query == null ? "" : query);
  if (!q.trim()) return null;
  let pattern = q;
  if (!opts.regex) pattern = escapeRegex(q);
  if (opts.wholeWord) pattern = `\\b(?:${pattern})\\b`;
  const flags = "g" + (opts.caseSensitive ? "" : "i");
  try {
    return new RegExp(pattern, flags);
  } catch (e) {
    return null;
  }
}

// --- Motion math helpers (pure, deterministic, unit-tested in Node) ---

function gmrSeededRandom(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function classifyToastTone(message) {
  const m = String(message || "");
  if (/❌|失败|错误|出错/.test(m)) return "error";
  if (/⚠️|警告|注意/.test(m)) return "warn";
  if (/✓|已保存|已复制|已切换|成功|完成|✨/.test(m)) return "success";
  if (/加载|正在|渲染中|搜索中/.test(m)) return "progress";
  return "info";
}

// buildDissolveParticles spawns square dust particles inside rect that drift right and up then settle.
function buildDissolveParticles(rect, opts = {}) {
  const r = gmrSeededRandom(opts.seed || 42);
  const colors = (opts.colors && opts.colors.length ? opts.colors : ["#3b82f6", "#64748b"]);
  const gap = Math.max(4, Number(opts.gap) || 7);
  const list = [];
  const w = Math.max(1, Number(rect.width) || 1);
  const h = Math.max(1, Number(rect.height) || 1);
  for (let y = 2; y < h - 1 && list.length < 240; y += gap) {
    for (let x = 2; x < w - 1 && list.length < 240; x += gap) {
      list.push({
        x: rect.left + x + (r() - 0.5) * 2,
        y: rect.top + y + (r() - 0.5) * 2,
        vx: 30 + r() * 120,
        vy: -30 - r() * 95,
        drag: 2.4 + r(),
        gravity: 120 + r() * 90,
        size: 2.2 + r() * 3.2,
        rot: r() * Math.PI,
        spin: (r() - 0.5) * 9,
        age: 0,
        life: 0.42 + r() * 0.42,
        color: colors[Math.floor(r() * colors.length)] || colors[0]
      });
    }
  }
  return list;
}

function buildSparkleParticles(x, y, opts = {}) {
  const r = gmrSeededRandom(opts.seed || 7);
  const count = Math.max(1, Math.min(80, Number(opts.count) || 28));
  const colors = (opts.colors && opts.colors.length ? opts.colors : ["#2563eb", "#38bdf8", "#f59e0b"]);
  const list = [];
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (r() - 0.5) * 0.35;
    const speed = 90 + r() * 175;
    list.push({
      x: Number(x) || 0,
      y: Number(y) || 0,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 25,
      drag: 3.0 + r() * 1.5,
      gravity: 170,
      size: 1.8 + r() * 2.4,
      rot: r() * Math.PI,
      spin: (r() - 0.5) * 12,
      age: 0,
      life: 0.34 + r() * 0.3,
      color: colors[i % colors.length]
    });
  }
  return list;
}

// stepParticles advances particles by dt seconds and returns survivors with alpha (1 - t^2).
function stepParticles(list, dt) {
  const stepDt = Math.max(0, Math.min(0.05, Number(dt) || 0));
  const out = [];
  for (const p of list || []) {
    const dragFactor = Math.exp(-p.drag * stepDt);
    p.vx *= dragFactor;
    p.vy = p.vy * dragFactor + p.gravity * stepDt;
    p.x += p.vx * stepDt;
    p.y += p.vy * stepDt;
    p.rot += p.spin * stepDt;
    p.age += stepDt;
    if (p.age < p.life) {
      const t = p.age / p.life;
      p.alpha = Math.max(0, 1 - t * t);
      out.push(p);
    }
  }
  return out;
}

// expApproach smoothly moves current toward target with exponential damping (no overshoot).
function expApproach(current, target, stiffness, dt) {
  const stepDt = Math.max(0, Math.min(0.1, Number(dt) || 0));
  const k = 1 - Math.exp(-Math.max(0, Number(stiffness) || 0) * stepDt);
  return current + (target - current) * k;
}
