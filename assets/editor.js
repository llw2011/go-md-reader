let scrollSyncEnabled = true;
let scrollSyncRaf = 0;
let scrollSyncSource = "editor";
let lastScrollSyncDriver = "editor";
const programmaticScrollTargets = { editor: null, preview: null };
let editorVisualRowsCache = { text: null, width: 0, height: 0, styleKey: "", rows: [] };
let editorAnchors = [];
let editorAnchorsSource = null;
let editorLineHeightCache = 0;

let editorMode = "split"; // "split" | "only"
let isEditorComposing = false;

let previewDirty = false;
let previewRaf = 0;
let previewInFlight = false;

let draftTimer = null;
const draftPrompted = new Set();
const dismissedDrafts = new Set();

let searchMode = "preview"; // "preview" | "editor"
let editorSearchMatches = [];
let editorSearchIndex = -1;
let closeRequestPending = false;
let searchOptionCase = false;
let searchOptionRegex = false;
let searchOptionWord = false;
let searchScope = "current"; // "current" | "folder"
let folderSearchSeq = 0;

// --- Layout & three-state editor (reading / split / editor-only) ---

function applyEditorSplitWidth() {
  const pane = document.getElementById("editor-pane");
  if (!pane) return;
  if (!isEditorOpen || editorMode !== "split") {
    pane.style.flexBasis = "";
    return;
  }
  const pct = Math.max(30, Math.min(70, Number(uiPrefsCache.editorSplit) || 50));
  pane.style.flexBasis = pct + "%";
}

function applyEditorLayout() {
  const pane = document.getElementById("editor-pane");
  const btn = document.getElementById("edit-btn");
  if (!pane) return;
  pane.classList.toggle("active", isEditorOpen);
  if (btn) {
    btn.classList.toggle("active", isEditorOpen);
    btn.setAttribute("aria-pressed", String(isEditorOpen));
  }
  document.body.classList.toggle("editor-split", isEditorOpen && editorMode === "split");
  document.body.classList.toggle("editor-only", isEditorOpen && editorMode === "only");
  document.body.classList.toggle("editor-vertical", uiPrefsCache.editorSplitDir === "vertical");
  if (btn) {
    const lbl = btn.querySelector(".btn-label");
    if (lbl) lbl.textContent = !isEditorOpen ? " 编辑" : (editorMode === "split" ? " 分屏" : " 纯编辑");
    btn.setAttribute("data-tooltip", !isEditorOpen ? "进入分屏编辑 (Ctrl+E)" : (editorMode === "split" ? "当前：分屏模式，点击进入纯编辑 (Ctrl+E)" : "当前：纯编辑模式，点击回到阅读 (Ctrl+E)"));
  }
  applyEditorSplitWidth();
}

function initEditorSplitter() {
  const splitter = document.getElementById("editor-splitter");
  const pane = document.getElementById("editor-pane");
  if (!splitter || !pane) return;
  if (splitter.dataset.bound) return;
  splitter.dataset.bound = "1";

  let dragging = false;
  let pendingX = 0;
  let pendingY = 0;
  let splitRaf = 0;

  const applyMove = () => {
    splitRaf = 0;
    if (!dragging) return;
    const wrapEl = pane.parentElement;
    if (!wrapEl) return;
    const isVertical = uiPrefsCache.editorSplitDir === "vertical";
    const rect = wrapEl.getBoundingClientRect();
    const total = isVertical ? rect.height : rect.width;
    if (total <= 0) return;
    const rawSize = isVertical ? (pendingY - rect.top) : (pendingX - rect.left);
    const minPx = isVertical ? 140 : 240;
    const size = Math.max(minPx, Math.min(rawSize, total - minPx - 60));
    const pct = Math.round(Math.max(30, Math.min(70, (size / total) * 100)));
    uiPrefsCache.editorSplit = pct;
    pane.style.flexBasis = pct + "%";
  };

  const onMove = (e) => {
    if (!dragging) return;
    pendingX = e.clientX;
    pendingY = e.clientY;
    if (!splitRaf) splitRaf = requestAnimationFrame(applyMove);
  };

  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    if (splitRaf) { cancelAnimationFrame(splitRaf); splitRaf = 0; }
    splitter.classList.remove("dragging");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    persistUIPrefs({ editorSplit: Math.max(30, Math.min(70, Number(uiPrefsCache.editorSplit) || 50)) });
  };

  splitter.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    pendingX = e.clientX;
    pendingY = e.clientY;
    splitter.classList.add("dragging");
    document.body.style.cursor = uiPrefsCache.editorSplitDir === "vertical" ? "row-resize" : "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });

  splitter.addEventListener("dblclick", () => {
    uiPrefsCache.editorSplit = 50;
    pane.style.flexBasis = "50%";
    persistUIPrefs({ editorSplit: 50 });
  });
}

// --- Scroll sync (anchor-based with ratio fallback, no timers) ---

function editorLineHeightPx(editorEl) {
  if (editorLineHeightCache > 0) return editorLineHeightCache;
  const lh = parseFloat(getComputedStyle(editorEl).lineHeight);
  editorLineHeightCache = Number.isFinite(lh) && lh > 0 ? lh : 23;
  return editorLineHeightCache;
}

function refreshEditorAnchors(source) {
  const src = source != null ? source : ((document.getElementById("editor-textarea") || {}).value || "");
  if (src === editorAnchorsSource) return editorAnchors;
  editorAnchorsSource = src;
  const heads = extractSourceHeadings(src);
  editorAnchors = pairHeadingsWithTOC(heads, currentTOC || []);
  return editorAnchors;
}

function offsetTopWithin(el, container) {
  return el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
}

function previewSyncInset(previewEl) {
  const header = document.getElementById("preview-header");
  if (header && header.getClientRects().length > 0 && getComputedStyle(header).display !== "none") {
    return header.offsetHeight + 12;
  }
  return 16;
}

function setProgrammaticScroll(el, id, top) {
  const clamped = Math.round(Math.max(0, Math.min(top, Math.max(0, el.scrollHeight - el.clientHeight))));
  if (Math.abs(el.scrollTop - clamped) < 1) {
    if (programmaticScrollTargets[id] != null && Math.abs(programmaticScrollTargets[id] - el.scrollTop) <= 2) {
      programmaticScrollTargets[id] = null;
    }
    return;
  }
  programmaticScrollTargets[id] = clamped;
  el.scrollTop = clamped;
}

function isProgrammaticScroll(id, el) {
  const target = programmaticScrollTargets[id];
  programmaticScrollTargets[id] = null;
  return target != null && Math.abs(el.scrollTop - target) <= 2;
}

// Measure logical source line -> visual pixel offset in the textarea via an offscreen mirror
// that shares width, font, padding and wrapping rules. Only refreshed when text or metrics change.
function getEditorVisualRows(editorEl, totalLines) {
  const cs = getComputedStyle(editorEl);
  const styleKey = [
    cs.fontFamily, cs.fontSize, cs.fontWeight, cs.letterSpacing, cs.lineHeight,
    cs.tabSize, cs.whiteSpace, cs.wordBreak, cs.overflowWrap,
    cs.paddingLeft, cs.paddingRight, cs.paddingTop, cs.paddingBottom
  ].join("|");
  const width = editorEl.clientWidth;
  const height = editorEl.clientHeight;
  const cache = editorVisualRowsCache;
  if (cache.text === editorEl.value && cache.width === width && cache.height === height && cache.styleKey === styleKey && cache.rows.length) {
    return cache.rows;
  }

  let mirror = document.getElementById("editor-sync-mirror");
  if (!mirror) {
    mirror = document.createElement("div");
    mirror.id = "editor-sync-mirror";
    mirror.setAttribute("aria-hidden", "true");
    document.body.appendChild(mirror);
  }
  mirror.style.cssText = "position:fixed;left:-100000px;top:0;height:auto;margin:0;border:0;visibility:hidden;pointer-events:none;z-index:-1;overflow:visible;";
  mirror.style.boxSizing = "border-box";
  mirror.style.width = width + "px";
  mirror.style.fontFamily = cs.fontFamily;
  mirror.style.fontSize = cs.fontSize;
  mirror.style.fontWeight = cs.fontWeight;
  mirror.style.fontStyle = cs.fontStyle;
  mirror.style.letterSpacing = cs.letterSpacing;
  mirror.style.lineHeight = cs.lineHeight;
  mirror.style.tabSize = cs.tabSize;
  mirror.style.whiteSpace = cs.whiteSpace || "pre-wrap";
  mirror.style.wordBreak = cs.wordBreak || "normal";
  mirror.style.overflowWrap = cs.overflowWrap || "normal";
  mirror.style.padding = cs.paddingTop + " " + cs.paddingRight + " " + cs.paddingBottom + " " + cs.paddingLeft;
  mirror.style.textAlign = cs.textAlign || "left";

  const lines = (editorEl.value || "").replace(/\r\n?/g, "\n").split("\n");
  const total = Math.max(totalLines, lines.length);
  const sampleSet = new Set([0, total - 1]);
  const step = Math.max(1, Math.ceil(total / 600));
  for (let i = 0; i < total; i += step) sampleSet.add(i);
  for (const h of extractSourceHeadings(editorEl.value || "")) sampleSet.add(h.line);

  const parts = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].replace(/\r$/, "");
    const text = escapeHtml(ln);
    if (sampleSet.has(i) && ln.length > 0) {
      parts.push('<span data-sl="', String(i), '">', text, "</span>");
    } else {
      parts.push(text);
    }
    if (i < lines.length - 1) parts.push("\n");
  }
  mirror.innerHTML = parts.join("");

  const padTop = parseFloat(cs.paddingTop) || 0;
  const raw = [];
  mirror.querySelectorAll("span[data-sl]").forEach((span) => {
    raw.push({ line: Number(span.getAttribute("data-sl")), pos: Math.max(0, span.offsetTop - padTop) });
  });
  const rows = buildMonotonicSyncPairs(raw, total, 0);
  editorVisualRowsCache = { text: editorEl.value, width, height, styleKey, rows };
  return rows;
}

let previewSyncAnchorCache = { root: null, html: null, items: [] };

function collectPreviewSyncRows(previewEl, totalLines, inset) {
  const root = document.getElementById("content");
  const htmlSig = typeof lastRenderedHTML !== "undefined" ? lastRenderedHTML : null;
  let cache = previewSyncAnchorCache;
  if (cache.root !== root || (htmlSig != null && cache.html !== htmlSig)) {
    const items = [];
    previewEl.querySelectorAll("#content [data-sl]").forEach((el) => {
      if (el.parentElement && el.parentElement.closest("#content [data-sl]")) return;
      const ln = Number(el.getAttribute("data-sl"));
      if (Number.isFinite(ln)) items.push({ el, line: ln });
    });
    cache = { root, html: htmlSig, items };
    previewSyncAnchorCache = cache;
  }
  const pvTop = previewEl.getBoundingClientRect().top;
  const pvScroll = previewEl.scrollTop;
  const raw = [];
  let stale = false;
  for (const item of cache.items) {
    if (!item.el.isConnected) { stale = true; break; }
    raw.push({ line: item.line, pos: item.el.getBoundingClientRect().top - pvTop + pvScroll - inset });
  }
  if (stale) {
    previewSyncAnchorCache = { root: null, html: null, items: [] };
    return collectPreviewSyncRows(previewEl, totalLines, inset);
  }
  return buildMonotonicSyncPairs(raw, totalLines, 0);
}

function syncScrollRatio(sourceId, force = false) {
  if (!isEditorOpen || !scrollSyncEnabled) return;
  if (editorMode === "only") return;
  if (sourceId === "editor" || sourceId === "preview") {
    scrollSyncSource = sourceId;
    if (!force) lastScrollSyncDriver = sourceId;
  }
  if (scrollSyncRaf) cancelAnimationFrame(scrollSyncRaf);
  scrollSyncRaf = requestAnimationFrame(runSyncScrollFrame);
}

function runSyncScrollFrame() {
  scrollSyncRaf = 0;
  if (!isEditorOpen || !scrollSyncEnabled || editorMode === "only") return;
  const sourceId = scrollSyncSource;
  const editorEl = document.getElementById("editor-textarea");
  const previewEl = document.getElementById("content-area");
  if (!editorEl || !previewEl) return;

  const text = editorEl.value || "";
  let totalLines = 1;
  for (let idx = text.indexOf("\n"); idx !== -1; idx = text.indexOf("\n", idx + 1)) totalLines++;
  const inset = previewSyncInset(previewEl);
  const previewRows = collectPreviewSyncRows(previewEl, totalLines, inset);

  if (sourceId === "preview") {
    if (previewRows.length >= 2) {
      const line = interpolateSyncValue(previewRows, "pos", "line", previewEl.scrollTop);
      const editorRows = getEditorVisualRows(editorEl, totalLines);
      setProgrammaticScroll(editorEl, "editor", interpolateSyncValue(editorRows, "line", "pos", line));
    } else {
      setProgrammaticScroll(editorEl, "editor", calcSyncedScrollTop(
        previewEl.scrollTop, previewEl.scrollHeight, previewEl.clientHeight,
        editorEl.scrollHeight, editorEl.clientHeight
      ));
    }
    return;
  }

  if (previewRows.length >= 2) {
    const editorRows = getEditorVisualRows(editorEl, totalLines);
    const line = interpolateSyncValue(editorRows, "pos", "line", editorEl.scrollTop);
    setProgrammaticScroll(previewEl, "preview", interpolateSyncValue(previewRows, "line", "pos", line));
  } else {
    setProgrammaticScroll(previewEl, "preview", calcSyncedScrollTop(
      editorEl.scrollTop, editorEl.scrollHeight, editorEl.clientHeight,
      previewEl.scrollHeight, previewEl.clientHeight
    ));
  }
}

function toggleScrollSync() {
  scrollSyncEnabled = !scrollSyncEnabled;
  const btn = document.getElementById("sync-scroll-btn");
  if (btn) {
    btn.classList.toggle("active", scrollSyncEnabled);
    btn.setAttribute("aria-pressed", String(scrollSyncEnabled));
  }
  if (scrollSyncEnabled) {
    syncScrollRatio("editor", true);
  }
}

function initEditorScrollSync() {
  const editorEl = document.getElementById("editor-textarea");
  const previewEl = document.getElementById("content-area");
  if (editorEl && !editorEl.dataset.syncBound) {
    editorEl.dataset.syncBound = "1";
    editorEl.addEventListener("scroll", () => {
      if (isProgrammaticScroll("editor", editorEl)) return;
      syncScrollRatio("editor");
    }, { passive: true });
  }
  if (previewEl && !previewEl.dataset.syncBound) {
    previewEl.dataset.syncBound = "1";
    previewEl.addEventListener("scroll", () => {
      if (isProgrammaticScroll("preview", previewEl)) return;
      syncScrollRatio("preview");
    }, { passive: true });
  }
}

// --- Editor open/close (reading -> split -> editor-only -> reading) ---

function toggleEditor() {
  const textarea = document.getElementById("editor-textarea");
  if (!isEditorOpen) {
    isEditorOpen = true;
    editorMode = "split";
  } else if (editorMode === "split") {
    editorMode = "only";
  } else {
    isEditorOpen = false;
    editorMode = "split";
  }
  applyEditorLayout();
  if (typeof scheduleSessionSave === "function") scheduleSessionSave();

  if (isEditorOpen) {
    if (currentDocData && currentDocData.rawContent && !textarea.value) {
      textarea.value = currentDocData.rawContent;
    }
    textarea.focus();
    updateEditorStatus();
    if (editorMode === "split") {
      syncScrollRatio("editor", true);
    }
  }
}

function closeEditor() {
  if (!isEditorOpen) return;
  isEditorOpen = false;
  editorMode = "split";
  applyEditorLayout();
  if (typeof scheduleSessionSave === "function") scheduleSessionSave();
}

function markActiveTabDirty(dirty, content) {
  if (typeof openTabs === "undefined" || !activeTabId) return;
  const tab = openTabs.find(t => t.id === activeTabId);
  if (!tab) return;
  const changed = tab.dirty !== !!dirty;
  tab.dirty = !!dirty;
  if (typeof content === "string") {
    tab.draftContent = dirty ? content : "";
    if (!dirty) tab.rawContent = content;
  }
  if (changed && typeof renderTabBar === "function") {
    renderTabBar();
  }
}

// --- Status bar ---

function updateEditorStatus() {
  const textarea = document.getElementById("editor-textarea");
  const posEl = document.getElementById("es-pos");
  if (!textarea || !posEl) return;
  const value = textarea.value;
  const { line, col } = computeLineCol(value, textarea.selectionStart);
  posEl.textContent = `行 ${line}, 列 ${col}`;

  const selEl = document.getElementById("es-sel");
  const selLen = Math.max(0, textarea.selectionEnd - textarea.selectionStart);
  if (selEl) selEl.textContent = selLen > 0 ? `已选 ${selLen.toLocaleString()} 字` : "";

  const countEl = document.getElementById("es-count");
  // value.length is O(1); spreading a large string into an array on every keystroke is not.
  if (countEl) {
    const stats = countWritingStats(value);
    countEl.textContent = `共 ${stats.words.toLocaleString()} 字`;
    countEl.title = `总字符 ${stats.chars.toLocaleString()}（非空白 ${stats.nonSpace.toLocaleString()}）`;
  }
  const readTimeEl = document.getElementById("es-readtime");
  if (readTimeEl) {
    const stats = countWritingStats(value);
    readTimeEl.textContent = stats.readMinutes > 0 ? `约 ${stats.readMinutes} 分钟` : "";
    readTimeEl.title = "按每分钟约 400 字估算的写作阅读量";
  }

  const eolEl = document.getElementById("es-eol");
  if (eolEl) {
    const eol = (currentDocData && currentDocData.eol) || (value.includes("\r\n") ? "CRLF" : "LF");
    eolEl.textContent = eol;
  }

  const encEl = document.getElementById("es-encoding");
  if (encEl) {
    const label = typeof encodingLabel === "function" ? encodingLabel(currentDocData && currentDocData.encoding) : "";
    encEl.textContent = label;
    encEl.style.display = label ? "" : "none";
  }

  const hintEl = document.getElementById("es-hint");
  if (hintEl) {
    let hint = "";
    if (currentDocData && currentDocData.isImage) {
      hint = "图片文件 · 仅查看";
    } else if (currentDocData && currentDocData.isConverted) {
      hint = "转换视图 · 保存将另存为 .md";
    }
    hintEl.textContent = hint;
    hintEl.style.display = hint ? "" : "none";
  }

  const saveEl = document.getElementById("es-save");
  if (saveEl) {
    saveEl.textContent = isEditorDirty ? "● 未保存" : "✓ 已保存";
    saveEl.classList.toggle("dirty", isEditorDirty);
  }
}

// --- Live preview (rAF-coalesced, back-pressured, IME-aware) ---

function schedulePreviewRender() {
  if (isEditorComposing) return;
  previewDirty = true;
  if (previewInFlight || previewRaf) return;
  previewRaf = requestAnimationFrame(runPreviewRender);
}

async function runPreviewRender() {
  previewRaf = 0;
  if (!previewDirty || previewInFlight) return;
  previewDirty = false;
  const editorEl = document.getElementById("editor-textarea");
  if (!editorEl) return;

  const content = editorEl.value;
  const expectedDocSeq = currentDocData ? currentDocData.docSeq : undefined;
  const expectedPath = currentDocData ? currentDocData.filepath : "";
  const myGen = ++previewGeneration;
  previewInFlight = true;
  try {
    const data = await rpcCall("doc.preview", { content });
    if (myGen !== previewGeneration) return;
    if (currentDocData && (currentDocData.docSeq !== expectedDocSeq || currentDocData.filepath !== expectedPath)) {
      return;
    }
    if (!currentDocData) {
      currentDocData = { hasFile: true, filename: "未命名草稿.md", filepath: "(本地草稿)" };
    }
    currentDocData.rawContent = content;
    currentDocData.html = data.html;
    currentDocData.wordCount = data.wordCount;
    renderDocumentHTML(data.html, data.toc);
    refreshEditorAnchors(content);
    syncScrollRatio(lastScrollSyncDriver || "editor", true);

    const words = data.wordCount || 0;
    const estMinutes = Math.max(1, Math.round(words / 350));
    const metaEl = document.getElementById("doc-meta");
    if (metaEl) metaEl.textContent = `✏️ 编辑中 · ${words.toLocaleString()} 字 · 约 ${estMinutes} 分钟`;
    updateEditorStatus();
  } catch (e) {
  } finally {
    previewInFlight = false;
    if (previewDirty) schedulePreviewRender();
  }
}

function handleEditorInput() {
  formatUndoSnapshot = null;
  isEditorDirty = true;
  const editorEl = document.getElementById("editor-textarea");
  markActiveTabDirty(true, editorEl ? editorEl.value : undefined);
  updateEditorStatus();
  if (typeof maybeApplyTypewriter === "function") maybeApplyTypewriter();
  if (typeof scheduleWritingFocus === "function") scheduleWritingFocus();
  scheduleDraftSave();
  schedulePreviewRender();
}

let editorSelectionBound = false;
function initEditorSelectionTracking() {
  if (editorSelectionBound) return;
  editorSelectionBound = true;
  document.addEventListener("selectionchange", () => {
    const ta = document.getElementById("editor-textarea");
    if (ta && document.activeElement === ta) {
      updateEditorStatus();
      scheduleWritingFocus();
    }
  });
}

// --- Draft auto-save / restore ---

function draftKeyForCurrent() {
  if (!currentDocData) return "";
  if (!currentDocData.isMemory && currentDocData.filepath) return currentDocData.filepath;
  if (typeof activeTabId !== "undefined" && activeTabId) return "mem:" + activeTabId;
  return "";
}

function draftKeyForTab(tab) {
  if (!tab) return "";
  if (!tab.isMemory && tab.path) return tab.path;
  return tab.id ? "mem:" + tab.id : "";
}

function scheduleDraftSave() {
  const key = draftKeyForCurrent();
  if (!key) return;
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraftSave, 700);
}

async function flushDraftSave() {
  draftTimer = null;
  const key = draftKeyForCurrent();
  const textarea = document.getElementById("editor-textarea");
  if (!key || !isEditorDirty || !textarea) return;
  try {
    await rpcCall("draft.save", {
      key,
      name: (currentDocData && currentDocData.filename) || "",
      content: textarea.value
    });
  } catch (e) {}
}

function clearDraftForTab(tab) {
  const key = draftKeyForTab(tab);
  if (!key) return;
  dismissedDrafts.add(key);
  draftPrompted.delete(key);
  rpcCall("draft.clear", { key }).catch(() => {});
}

async function maybeRestoreDraft(data) {
  if (!data || data.isMemory || !data.filepath) return;
  const key = data.filepath;
  if (draftPrompted.has(key)) return;
  try {
    const res = await rpcCall("draft.load", { key });
    if (!res || !res.exists || !res.content) return;
    if (res.content === (data.rawContent || "")) {
      rpcCall("draft.clear", { key }).catch(() => {});
      return;
    }
    if (draftPrompted.has(key)) return;
    draftPrompted.add(key);

    const choice = await showConfirmDialog({
      title: "发现未保存的草稿",
      message: `「${data.filename || key}」有一份未保存的修改（${res.updatedAt || "上次编辑"}），要恢复吗？`,
      buttons: [
        { id: "restore", label: "↩️ 恢复草稿", variant: "primary" },
        { id: "discard", label: "丢弃草稿" },
        { id: "cancel", label: "暂不处理" }
      ]
    });

    if (choice === "restore") {
      const textarea = document.getElementById("editor-textarea");
      if (textarea) textarea.value = res.content;
      if (!isEditorOpen) {
        isEditorOpen = true;
        editorMode = "split";
        applyEditorLayout();
      }
      isEditorDirty = true;
      markActiveTabDirty(true, res.content);
      if (textarea) textarea.focus();
      schedulePreviewRender();
      updateEditorStatus();
      showToast("✓ 已恢复未保存的草稿");
    } else if (choice === "discard") {
      await rpcCall("draft.clear", { key }).catch(() => {});
      draftPrompted.delete(key);
    }
  } catch (e) {}
}

// --- Window close confirmation ---

async function handleAppCloseRequest() {
  if (closeRequestPending) return;
  closeRequestPending = true;
  try {
    const dirtyTabs = (typeof openTabs !== "undefined" ? openTabs : []).filter(t => t.dirty);
    const hasDirty = isEditorDirty || dirtyTabs.length > 0;
    if (!hasDirty) {
      quitApplicationNow();
      return;
    }
    const choice = await showConfirmDialog({
      title: "有未保存的修改",
      message: "退出前要保存当前文档吗？未保存的修改也会保留在草稿中，下次打开可恢复。",
      buttons: [
        { id: "save", label: "💾 保存并退出", variant: "primary" },
        { id: "discard", label: "直接退出" },
        { id: "cancel", label: "取消" }
      ]
    });
    if (choice === "save") {
      const ok = await saveCurrentContent();
      if (!ok) return;
      quitApplicationNow();
    } else if (choice === "discard") {
      if (draftTimer) { clearTimeout(draftTimer); draftTimer = null; }
      await flushDraftSave();
      quitApplicationNow();
    }
  } finally {
    closeRequestPending = false;
  }
}

function quitApplicationNow() {
  if (typeof window.__winQuitNow === "function") {
    window.__winQuitNow();
  } else {
    window.close();
  }
}

// --- Text editing actions ---

function applyTextareaEdit(textarea, edit) {
  if (!textarea || !edit) return;
  textarea.focus();
  textarea.setSelectionRange(edit.replaceStart, edit.replaceEnd);
  let applied = false;
  try {
    applied = document.execCommand("insertText", false, edit.replacement);
  } catch (err) {}
  if (!applied || textarea.value !== edit.value) {
    textarea.setRangeText(edit.replacement, edit.replaceStart, edit.replaceEnd);
  }
  textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
  handleEditorInput();
}

function applyEditorAction(action, savedSelection = null) {
  const textarea = document.getElementById("editor-textarea");
  if (!textarea) return;
  if (!isEditorOpen) {
    toggleEditor();
  }
  if (savedSelection && typeof savedSelection.start === "number" && typeof savedSelection.end === "number") {
    textarea.focus();
    textarea.setSelectionRange(savedSelection.start, savedSelection.end);
  }

  const text = textarea.value;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  let edit = null;

  switch (action) {
    case "bold":
      edit = applyInlineWrap(text, start, end, "**", "**", "粗体文本");
      break;
    case "italic":
      edit = applyInlineWrap(text, start, end, "*", "*", "斜体文本");
      break;
    case "strike":
      edit = applyInlineWrap(text, start, end, "~~", "~~", "删除线文本");
      break;
    case "inlineCode":
      edit = applyInlineWrap(text, start, end, "`", "`", "代码");
      break;
    case "codeBlock":
      edit = applyInlineWrap(text, start, end, "```\n", "\n```", "代码");
      break;
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      edit = applyLineHeading(text, start, end, Number(action.slice(1)));
      break;
    case "paragraph":
      edit = applyLineHeading(text, start, end, 0);
      break;
    case "ul":
    case "ol":
    case "task":
    case "quote":
      edit = applyLinePrefix(text, start, end, action);
      break;
    case "link":
      edit = applyMarkdownLinkOrImage(text, start, end, false);
      break;
    case "image":
      edit = applyMarkdownLinkOrImage(text, start, end, true);
      break;
    case "hr": {
      const needNl = start > 0 && text[start - 1] !== "\n" ? "\n\n" : (start > 1 && text[start - 2] !== "\n" ? "\n" : "");
      const rep = needNl + "---\n\n";
      edit = makeEditResult(text, start, end, rep, start + rep.length, start + rep.length);
      break;
    }
    case "callout": {
      const prefix = (start > 0 && text[start - 1] !== "\n") ? "\n> [!NOTE]\n> " : "> [!NOTE]\n> ";
      edit = applyInlineWrap(text, start, end, prefix, "", "提示内容");
      break;
    }
    case "table": {
      const lead = (start > 0 && text[start - 1] !== "\n") ? "\n\n" : "";
      const tbl = lead + "| 列1 | 列2 |\n| --- | --- |\n| 内容 | 内容 |\n";
      const headerStart = start + lead.length + 2;
      edit = makeEditResult(text, start, end, tbl, headerStart, headerStart + 2);
      break;
    }
    default:
      return;
  }

  if (edit) {
    applyTextareaEdit(textarea, edit);
  }
}

function initEditorEnhancements() {
  const textarea = document.getElementById("editor-textarea");
  if (!textarea || textarea.dataset.enhBound) return;
  textarea.dataset.enhBound = "1";

  textarea.addEventListener("compositionstart", () => {
    isEditorComposing = true;
  });
  textarea.addEventListener("compositionend", () => {
    isEditorComposing = false;
    handleEditorInput();
  });

  ["keyup", "click", "select", "focus"].forEach(evt => {
    textarea.addEventListener(evt, updateEditorStatus);
  });

  textarea.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;

    // While the source search bar is open, Enter/Shift+Enter step through matches.
    if (e.key === "Enter" && searchMode === "editor" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const sc = document.getElementById("search-container");
      if (sc && sc.classList.contains("active")) {
        e.preventDefault();
        navigateSearch(e.shiftKey ? -1 : 1);
        return;
      }
    }

    if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      applyTextareaEdit(textarea, applyIndent(textarea.value, textarea.selectionStart, textarea.selectionEnd, e.shiftKey, 2));
      return;
    }

    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const enterEdit = applySmartEnter(textarea.value, textarea.selectionStart, textarea.selectionEnd);
      if (enterEdit) {
        e.preventDefault();
        applyTextareaEdit(textarea, enterEdit);
      }
      return;
    }

    if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z") {
      if (tryUndoLastFormat(textarea)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    let action = "";

    if (!e.shiftKey) {
      if (k === "b") action = "bold";
      else if (k === "i") action = "italic";
      else if (k === "`" || e.code === "Backquote") action = "inlineCode";
      else if (/^[1-6]$/.test(e.key)) action = "h" + e.key;
    } else {
      if (k === "x") action = "strike";
      else if (k === "c") action = "codeBlock";
      else if (k === "u") action = "ul";
      else if (k === "o") action = "ol";
      else if (k === "t") action = "task";
      else if (k === "q") action = "quote";
      else if (k === "k") action = "link";
      else if (e.key === "-" || e.key === "_" || e.code === "Minus") action = "hr";
    }

    if (action) {
      e.preventDefault();
      e.stopPropagation();
      applyEditorAction(action);
    }
  });

  textarea.addEventListener("paste", (e) => {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const cd = e.clipboardData;
    if (!cd) return;

    // Screenshot / image clipboard: save under <docDir>/assets and insert a Markdown image.
    const clipFiles = Array.from(cd.files || []);
    const clipImage = clipFiles.find(f => (f.type || "").startsWith("image/"));
    if (clipImage) {
      e.preventDefault();
      insertImageFile(clipImage);
      return;
    }

    const plain = cd.getData("text/plain") || "";

    if (end > start && /^https?:\/\/\S+$/i.test(plain.trim())) {
      e.preventDefault();
      applyTextareaEdit(textarea, applyMarkdownLinkOrImage(textarea.value, start, end, false, plain.trim()));
      showToast("✓ 已自动转换为 Markdown 超链接");
      return;
    }

    // Rich paste (web page / Word): convert HTML to Markdown on the backend.
    const richHtml = cd.getData("text/html") || "";
    if (!richHtml || richHtml.length > 2 * 1024 * 1024 || richHtml.length < plain.length) return;

    e.preventDefault();
    const originalLen = textarea.value.length;
    const originalSelected = textarea.value.slice(start, end);
    rpcCall("doc.htmlToMarkdown", { html: richHtml }).then(res => {
      const md = (res && res.markdown) || "";
      if (!md.trim()) {
        const fallback = makeEditResult(textarea.value, start, end, plain, start + plain.length, start + plain.length);
        applyTextareaEdit(textarea, fallback);
        return;
      }
      let edit;
      if (textarea.value.length === originalLen && textarea.value.slice(start, end) === originalSelected) {
        edit = makeEditResult(textarea.value, start, end, md, start + md.length, start + md.length);
      } else {
        const curStart = textarea.selectionStart;
        const curEnd = textarea.selectionEnd;
        edit = makeEditResult(textarea.value, curStart, curEnd, md, curStart + md.length, curStart + md.length);
      }
      applyTextareaEdit(textarea, edit);
      showToast("✓ 已粘贴并转换为 Markdown");
    }).catch(() => {
      const fallback = makeEditResult(textarea.value, start, end, plain, start + plain.length, start + plain.length);
      applyTextareaEdit(textarea, fallback);
    });
  });

  // Dropping image files onto the editor imports them instead of opening a document.
  textarea.addEventListener("dragover", (e) => {
    const dt = e.dataTransfer;
    if (dt && Array.from(dt.types || []).includes("Files")) {
      e.preventDefault();
      dt.dropEffect = "copy";
    }
  });
  textarea.addEventListener("drop", (e) => {
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || files.length === 0) return;
    const img = Array.from(files).find(f =>
      (f.type || "").startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(f.name || "")
    );
    if (!img) return;
    e.preventDefault();
    e.stopPropagation();
    insertImageFile(img);
  });
}

// insertImageFile uploads an image to the backend (stored under assets/) and inserts Markdown.
async function insertImageFile(file) {
  const textarea = document.getElementById("editor-textarea");
  if (!textarea || !file) return;
  if (currentDocData && currentDocData.isMemory) {
    showToast("⚠️ 请先保存文档到磁盘，再插入图片");
    return;
  }
  try {
    const buf = await file.arrayBuffer();
    const res = await rpcCall("doc.importImage", {
      name: file.name || "image.png",
      dataBase64: arrayBufferToBase64(buf)
    });
    const md = (res && res.markdown) || "";
    if (!md) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    applyTextareaEdit(textarea, makeEditResult(textarea.value, start, end, md, start + md.length, start + md.length));
    showToast("✓ 图片已插入: " + ((res && res.path) || ""));
  } catch (err) {
    showToast("❌ 插入图片失败: " + (err && err.message ? err.message : err));
  }
}

// --- Format & cleaning options (per file-type toggles + shared custom rules) ---

const FORMAT_OPTS_STORAGE_KEY = "gmr-format-options-v1";
const FORMAT_OPTION_KEYS = ["prose", "stripHtml", "stripLinks", "cleanNoise", "stripIndent"];
const DEFAULT_FORMAT_TOGGLES = {
  txt: { prose: true, stripHtml: true, stripLinks: true, cleanNoise: true, stripIndent: true },
  md: { prose: false, stripHtml: false, stripLinks: false, cleanNoise: false, stripIndent: false }
};
const MAX_FORMAT_RULES = 100;
let formatUndoSnapshot = null;
let formatInFlight = false;
let formatOptionsState = loadFormatOptionsState();

function sanitizeFormatRuleList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const s = item.trim().slice(0, 200);
    if (s && !out.includes(s) && out.length < MAX_FORMAT_RULES) out.push(s);
  }
  return out;
}

function loadFormatOptionsState() {
  const state = {
    txt: Object.assign({}, DEFAULT_FORMAT_TOGGLES.txt),
    md: Object.assign({}, DEFAULT_FORMAT_TOGGLES.md),
    customInline: [],
    customLines: []
  };
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(FORMAT_OPTS_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        for (const kind of ["txt", "md"]) {
          if (saved && saved[kind] && typeof saved[kind] === "object") {
            for (const key of FORMAT_OPTION_KEYS) {
              if (typeof saved[kind][key] === "boolean") state[kind][key] = saved[kind][key];
            }
          }
        }
        if (saved) {
          state.customInline = sanitizeFormatRuleList(saved.customInline);
          state.customLines = sanitizeFormatRuleList(saved.customLines);
        }
      }
    }
  } catch (e) {}
  return state;
}

function saveFormatOptionsState() {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(FORMAT_OPTS_STORAGE_KEY, JSON.stringify(formatOptionsState));
    }
  } catch (e) {}
}

function formatKindForCurrentDoc() {
  const name = String((currentDocData && (currentDocData.filename || currentDocData.filepath)) || "").toLowerCase();
  return /\.(txt|text)(?:$|[?#])/.test(name) ? "txt" : "md";
}

function getCurrentFormatOptions() {
  const toggles = formatOptionsState[formatKindForCurrentDoc()] || DEFAULT_FORMAT_TOGGLES.md;
  const opts = {
    customInline: formatOptionsState.customInline.slice(),
    customLines: formatOptionsState.customLines.slice()
  };
  for (const key of FORMAT_OPTION_KEYS) opts[key] = !!toggles[key];
  return opts;
}

function renderFormatChipList(listId, kind, rules) {
  const listEl = document.getElementById(listId);
  if (!listEl) return;
  const nodes = [];
  rules.forEach((rule, idx) => {
    const chip = document.createElement("span");
    chip.className = "fmt-chip";
    const text = document.createElement("span");
    text.className = "fmt-chip-text";
    text.textContent = rule;
    text.title = rule;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "fmt-chip-del";
    del.setAttribute("aria-label", "移除规则 " + rule);
    del.setAttribute("data-onclick", JSON.stringify([["removeFormatCustomRule", [kind, idx]]]));
    del.textContent = "×";
    chip.appendChild(text);
    chip.appendChild(del);
    nodes.push(chip);
  });
  listEl.replaceChildren(...nodes);
}

function renderFormatMenuState() {
  const kind = formatKindForCurrentDoc();
  const toggles = formatOptionsState[kind] || DEFAULT_FORMAT_TOGGLES.md;
  for (const key of FORMAT_OPTION_KEYS) {
    const row = document.getElementById("fmt-opt-" + key);
    if (!row) continue;
    const on = !!toggles[key];
    row.classList.toggle("checked", on);
    row.setAttribute("aria-pressed", on ? "true" : "false");
    const stateEl = row.querySelector(".pref-state");
    if (stateEl) stateEl.textContent = on ? "✓" : "";
  }
  const badge = document.getElementById("format-mode-hint");
  if (badge) {
    badge.textContent = kind === "txt" ? "TXT 预设" : "MD 预设";
    badge.title = ".txt 与 .md 分别记忆排版开关";
  }
  renderFormatChipList("fmt-inline-list", "inline", formatOptionsState.customInline);
  renderFormatChipList("fmt-line-list", "line", formatOptionsState.customLines);
}

function toggleFormatOption(key) {
  if (!FORMAT_OPTION_KEYS.includes(key)) return;
  const kind = formatKindForCurrentDoc();
  if (!formatOptionsState[kind]) formatOptionsState[kind] = Object.assign({}, DEFAULT_FORMAT_TOGGLES[kind]);
  formatOptionsState[kind][key] = !formatOptionsState[kind][key];
  saveFormatOptionsState();
  renderFormatMenuState();
}

function resetFormatOptions() {
  const kind = formatKindForCurrentDoc();
  formatOptionsState[kind] = Object.assign({}, DEFAULT_FORMAT_TOGGLES[kind]);
  saveFormatOptionsState();
  renderFormatMenuState();
  showToast("✓ 已恢复默认排版开关（自定义剔除词保留）");
}

function addFormatCustomRule(kind) {
  const isLine = kind === "line";
  const input = document.getElementById(isLine ? "fmt-line-input" : "fmt-inline-input");
  if (!input) return;
  const value = String(input.value || "").trim().slice(0, 200);
  if (!value) return;
  const field = isLine ? "customLines" : "customInline";
  const list = formatOptionsState[field];
  if (list.length >= MAX_FORMAT_RULES) {
    showToast("⚠️ 自定义规则最多保留 " + MAX_FORMAT_RULES + " 条");
    return;
  }
  if (list.includes(value)) {
    showToast("⚠️ 该剔除规则已存在");
    input.select();
    return;
  }
  list.push(value);
  input.value = "";
  saveFormatOptionsState();
  renderFormatMenuState();
  input.focus();
}

function removeFormatCustomRule(kind, index) {
  const field = kind === "line" ? "customLines" : "customInline";
  const list = formatOptionsState[field];
  const idx = Number(index);
  if (!Array.isArray(list) || idx < 0 || idx >= list.length) return;
  list.splice(idx, 1);
  saveFormatOptionsState();
  // Defer chip DOM rebuild past the click bubble phase so window outside-click handlers
  // still see a connected e.target inside .dropdown (avoids closing the menu on chip remove).
  queueMicrotask(() => renderFormatMenuState());
}

function initFormatMenuBindings() {
  [["fmt-inline-input", "inline"], ["fmt-line-input", "line"]].forEach(([id, kind]) => {
    const input = document.getElementById(id);
    if (!input || input.dataset.fmtBound) return;
    input.dataset.fmtBound = "1";
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        addFormatCustomRule(kind);
      }
    });
  });
}

function tryUndoLastFormat(textarea) {
  const snap = formatUndoSnapshot;
  if (!snap || !textarea) return false;
  if (textarea.value !== snap.after) {
    formatUndoSnapshot = null;
    return false;
  }
  const curPath = (currentDocData && currentDocData.filepath) || "";
  if (curPath && snap.filepath && curPath !== snap.filepath) {
    formatUndoSnapshot = null;
    return false;
  }
  formatUndoSnapshot = null;
  textarea.value = snap.before;
  const pos = Math.max(0, Math.min(snap.selStart || 0, snap.before.length));
  try { textarea.setSelectionRange(pos, pos); } catch (e) {}
  handleEditorInput();
  showToast("↩ 已撤销上次排版");
  return true;
}

async function autoFormatDocument() {
  if (formatInFlight) return;
  const textarea = document.getElementById("editor-textarea");
  const rawSource = (isEditorOpen && textarea)
    ? textarea.value
    : ((currentDocData && currentDocData.rawContent) || (textarea && textarea.value) || "");

  if (!rawSource.trim()) {
    showToast("⚠️ 没有可排版的内容");
    return;
  }

  const fmtBtn = document.getElementById("format-btn");
  const caretBtn = document.getElementById("format-menu-btn");
  formatInFlight = true;
  if (fmtBtn) fmtBtn.disabled = true;
  if (caretBtn) caretBtn.disabled = true;

  try {
    const data = await rpcCall("doc.format", {
      content: rawSource,
      filename: (currentDocData && currentDocData.filename) || "",
      options: getCurrentFormatOptions()
    });
    if (!data.changed) {
      formatUndoSnapshot = null;
      showToast("✓ 排版已很整齐");
      return;
    }

    if (!isEditorOpen) {
      isEditorOpen = true;
      editorMode = "split";
      applyEditorLayout();
    }

    if (textarea) {
      const prevValue = textarea.value;
      // Direct value assignment avoids Chromium execCommand full-select undo/layout cost
      // (which blocked 130k+ char TXT files for tens of seconds). Undo is handled via snapshot.
      if (prevValue.length + data.content.length <= 8000000) {
        formatUndoSnapshot = {
          before: prevValue,
          after: data.content,
          filepath: (currentDocData && currentDocData.filepath) || "",
          selStart: textarea.selectionStart || 0
        };
      } else {
        formatUndoSnapshot = null;
      }
      textarea.focus();
      textarea.value = data.content;
      textarea.setSelectionRange(0, 0);
      textarea.scrollTop = 0;
    } else {
      formatUndoSnapshot = null;
    }

    previewGeneration++;
    isEditorDirty = true;
    if (!currentDocData) {
      currentDocData = { hasFile: true, filename: "未命名草稿.md", filepath: "(本地草稿)" };
    }
    currentDocData.rawContent = data.content;
    currentDocData.html = data.html;
    currentDocData.wordCount = data.wordCount;
    markActiveTabDirty(true, data.content);
    renderDocumentHTML(data.html, data.toc);
    refreshEditorAnchors(data.content);
    syncScrollRatio("editor", true);
    scheduleDraftSave();
    updateEditorStatus();

    const words = data.wordCount || 0;
    const estMinutes = Math.max(1, Math.round(words / 350));
    const metaEl = document.getElementById("doc-meta");
    if (metaEl) {
      metaEl.textContent = `✨ 已自动排版 · ${words.toLocaleString()} 字 · 约 ${estMinutes} 分钟`;
    }

    showToast("✓ 排版完成 · Ctrl+Z 可撤销");
  } catch (err) {
    showToast("❌ 排版失败: " + (err && err.message ? err.message : err));
  } finally {
    formatInFlight = false;
    if (fmtBtn) fmtBtn.disabled = false;
    if (caretBtn) caretBtn.disabled = false;
  }
}

async function saveCurrentContent() {
  const textarea = document.getElementById("editor-textarea");
  if (currentDocData && currentDocData.isImage) {
    showToast("⚠️ 图片文件不支持文本保存");
    return false;
  }
  const content = (isEditorOpen && textarea) ? textarea.value : (currentDocData ? currentDocData.rawContent : "");
  // Blank tabs are valid documents: allow saving empty content once a document is open.
  if (!content && !(currentDocData && currentDocData.hasFile)) {
    showToast("⚠️ 当前没有可保存的内容");
    return false;
  }
  const encoding = (currentDocData && currentDocData.encoding) || "utf-8";
  const eol = (currentDocData && currentDocData.eol) || "LF";

  try {
    const data = await rpcCall("doc.save", { mode: "save", content, encoding, eol });
    if (data.saved) {
      const savedKey = draftKeyForCurrent();
      isEditorDirty = false;
      if (typeof openTabs !== "undefined" && activeTabId) {
        const tab = openTabs.find(t => t.id === activeTabId);
        if (tab) {
          tab.dirty = false;
          tab.draftContent = "";
          tab.rawContent = content;
          if (data.path) {
            tab.isMemory = false;
            tab.path = data.path;
            tab.id = "path:" + data.path;
            activeTabId = tab.id;
          }
          if (typeof renderTabBar === "function") renderTabBar();
        }
      }
      if (draftTimer) {
        clearTimeout(draftTimer);
        draftTimer = null;
      }
      if (savedKey) {
        dismissedDrafts.add(savedKey);
        draftPrompted.delete(savedKey);
        rpcCall("draft.clear", { key: savedKey }).catch(() => {});
      }
      updateEditorStatus();
      showToast(`✓ 已保存: ${data.path}`);
      if (typeof window !== "undefined" && window.__gmrMotion) {
        const saveBtn = document.querySelector("#preview-header .btn-primary");
        window.__gmrMotion.sparkleAtElement(saveBtn || document.getElementById("es-save"));
      }
      loadFile(true);
      return true;
    } else if (data.error) {
      showToast("❌ 保存失败: " + data.error);
    }
  } catch (err) {
    showToast("❌ 保存失败: " + err.message);
  }
  return false;
}

async function saveAsMarkdown() {
  await saveAsMarkdownWithEncoding("");
}

// saveAsMarkdownWithEncoding saves a copy as .md; empty encoding keeps the source encoding.
async function saveAsMarkdownWithEncoding(encoding) {
  closeAllDropdowns();
  if (currentDocData && currentDocData.isImage) {
    showToast("⚠️ 图片文件不支持另存为 Markdown");
    return;
  }
  const textarea = document.getElementById("editor-textarea");
  const content = (isEditorOpen && textarea && textarea.value) ? textarea.value : (currentDocData ? currentDocData.rawContent : "");
  if (!content) {
    showToast("⚠️ 没有可导出的内容");
    return;
  }

  const fname = currentDocData && currentDocData.filename ? currentDocData.filename : "document.md";
  const targetEncoding = encoding || (currentDocData && currentDocData.encoding) || "utf-8";
  const eol = (currentDocData && currentDocData.eol) || "LF";
  try {
    const data = await rpcCall("doc.save", {
      mode: "saveAs",
      content,
      filename: fname,
      encoding: targetEncoding,
      eol
    });
    if (data.saved) {
      const label = encoding && typeof encodingLabel === "function" ? `（${encodingLabel(encoding)}）` : "";
      showToast(`✓ 已另存为${label}: ${data.path}`);
    } else if (data.error) {
      showToast("❌ 另存为失败: " + data.error);
    }
  } catch (err) {
    showToast("❌ 另存为失败: " + err.message);
  }
}

// --- In-Page Search & Replace (preview DOM or editor source) ---

function currentSearchOpts() {
  return { regex: searchOptionRegex, caseSensitive: searchOptionCase, wholeWord: searchOptionWord };
}

function refreshSearchOptionUI() {
  const states = {
    "search-opt-case": searchOptionCase,
    "search-opt-regex": searchOptionRegex,
    "search-opt-word": searchOptionWord,
    "search-opt-scope": searchScope === "folder"
  };
  Object.keys(states).forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("active", !!states[id]);
    el.setAttribute("aria-pressed", String(!!states[id]));
  });
  const scopeBtn = document.getElementById("search-opt-scope");
  if (scopeBtn) {
    scopeBtn.textContent = searchScope === "folder" ? "📁" : "📄";
    scopeBtn.title = searchScope === "folder" ? "文件夹搜索（点击切回当前文档）" : "当前文档（点击切换到文件夹搜索）";
  }
}

function toggleSearchOption(kind) {
  if (kind === "case") searchOptionCase = !searchOptionCase;
  else if (kind === "regex") searchOptionRegex = !searchOptionRegex;
  else if (kind === "word") searchOptionWord = !searchOptionWord;
  else if (kind === "scope") searchScope = searchScope === "folder" ? "current" : "folder";
  setSearchUIForMode();
  const input = document.getElementById("search-input");
  if (input && input.value.trim()) handleSearch(input.value);
}

function setSearchUIForMode() {
  const input = document.getElementById("search-input");
  const replaceRow = document.getElementById("search-replace-row");
  if (input) {
    input.placeholder = searchScope === "folder"
      ? "在文件夹中查找..."
      : (searchMode === "editor" ? "在源码中查找..." : "在文档中查找...");
  }
  if (replaceRow) {
    replaceRow.style.display = (searchMode === "editor" && searchScope !== "folder") ? "flex" : "none";
  }
  refreshSearchOptionUI();
}

function openEditorReplace() {
  if (!isEditorOpen) return;
  const container = document.getElementById("search-container");
  const input = document.getElementById("search-input");
  if (!container || !input) return;
  searchMode = "editor";
  if (searchScope === "folder") searchScope = "current";
  setSearchUIForMode();
  container.classList.add("active");
  input.focus();
  input.select();
}

function toggleSearch() {
  const container = document.getElementById("search-container");
  const input = document.getElementById("search-input");
  const activeId = document.activeElement ? document.activeElement.id : "";
  searchMode = (activeId === "editor-textarea" || (isEditorOpen && editorMode === "only")) ? "editor" : "preview";
  setSearchUIForMode();
  container.classList.toggle("active");
  if (container.classList.contains("active")) {
    input.focus();
    input.select();
  } else {
    closeSearch();
  }
}

function hideSearchResults() {
  const panel = document.getElementById("search-results-panel");
  if (panel) {
    panel.style.display = "none";
    panel.innerHTML = "";
  }
}

function closeSearch() {
  const container = document.getElementById("search-container");
  if (container) container.classList.remove("active");
  const replaceRow = document.getElementById("search-replace-row");
  if (replaceRow) replaceRow.style.display = "none";
  hideSearchResults();
  clearSearchHighlights();
  editorSearchMatches = [];
  editorSearchIndex = -1;
}

function handleSearch(query) {
  const q = String(query || "");
  if (searchScope === "folder") {
    runFolderSearch(q);
    return;
  }
  hideSearchResults();
  if (searchMode === "editor") {
    handleEditorSearch(q);
    return;
  }
  clearSearchHighlights();
  const trimmed = q.trim();
  const countEl = document.getElementById("search-count");
  if (!trimmed) {
    countEl.textContent = "0 / 0";
    return;
  }
  const re = buildSearchRegex(trimmed, currentSearchOpts());
  if (!re) {
    countEl.textContent = "0 / 0";
    return;
  }

  const content = document.getElementById("content");
  searchMatches = [];
  currentSearchIndex = -1;
  highlightTextNodes(content, re);

  searchMatches = Array.from(content.querySelectorAll(".search-match"));
  if (searchMatches.length > 0) {
    currentSearchIndex = 0;
    updateSearchMatchDisplay();
  } else {
    countEl.textContent = "0 / 0";
  }
}

function highlightTextNodes(element, regex) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.parentElement && (node.parentElement.tagName === "SCRIPT" || node.parentElement.classList.contains("search-match"))) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  const nodes = [];
  while (walker.nextNode()) {
    const textNode = walker.currentNode;
    regex.lastIndex = 0;
    if (regex.test(textNode.nodeValue)) {
      nodes.push(textNode);
    }
  }

  nodes.forEach(textNode => {
    const parent = textNode.parentNode;
    if (!parent) return;
    const text = textNode.nodeValue;
    const frag = document.createDocumentFragment();
    const re = new RegExp(regex.source, regex.flags);
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const mark = document.createElement("mark");
      mark.className = "search-match";
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    parent.replaceChild(frag, textNode);
  });
}

function clearSearchHighlights() {
  document.querySelectorAll(".search-match").forEach(mark => {
    const parent = mark.parentNode;
    if (parent) {
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    }
  });
  searchMatches = [];
  currentSearchIndex = -1;
}

function navigateSearch(direction) {
  if (searchScope === "folder") return;
  if (searchMode === "editor") {
    if (editorSearchMatches.length === 0) return;
    editorSearchIndex += direction;
    if (editorSearchIndex >= editorSearchMatches.length) editorSearchIndex = 0;
    if (editorSearchIndex < 0) editorSearchIndex = editorSearchMatches.length - 1;
    focusEditorMatch();
    return;
  }
  if (searchMatches.length === 0) return;
  currentSearchIndex += direction;
  if (currentSearchIndex >= searchMatches.length) currentSearchIndex = 0;
  if (currentSearchIndex < 0) currentSearchIndex = searchMatches.length - 1;
  updateSearchMatchDisplay();
}

function updateSearchMatchDisplay() {
  const countEl = document.getElementById("search-count");
  searchMatches.forEach((m, idx) => {
    if (idx === currentSearchIndex) {
      m.classList.add("current");
      m.scrollIntoView({ behavior: "auto", block: "center" });
    } else {
      m.classList.remove("current");
    }
  });
  countEl.textContent = `${currentSearchIndex + 1} / ${searchMatches.length}`;
}

function handleEditorSearch(query) {
  const textarea = document.getElementById("editor-textarea");
  const countEl = document.getElementById("search-count");
  editorSearchMatches = [];
  editorSearchIndex = -1;
  if (!textarea || !countEl) return;
  const q = String(query || "").trim();
  if (!q) {
    countEl.textContent = "0 / 0";
    return;
  }
  const re = buildSearchRegex(q, currentSearchOpts());
  if (!re) {
    countEl.textContent = "0 / 0";
    return;
  }
  const text = textarea.value;
  const limit = 5000;
  let m;
  while ((m = re.exec(text)) !== null && editorSearchMatches.length < limit) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    editorSearchMatches.push({ start: m.index, end: m.index + m[0].length });
  }
  if (editorSearchMatches.length > 0) {
    editorSearchIndex = 0;
    countEl.textContent = `1 / ${editorSearchMatches.length}`;
  } else {
    countEl.textContent = "0 / 0";
  }
}

function focusEditorMatch() {
  const textarea = document.getElementById("editor-textarea");
  const countEl = document.getElementById("search-count");
  if (!textarea || editorSearchMatches.length === 0) return;
  const m = editorSearchMatches[editorSearchIndex];
  textarea.focus();
  textarea.setSelectionRange(m.start, m.end);
  if (countEl) countEl.textContent = `${editorSearchIndex + 1} / ${editorSearchMatches.length}`;
  updateEditorStatus();
}

function replaceCurrentMatch() {
  if (searchScope === "folder") return;
  if (searchMode !== "editor") return;
  const textarea = document.getElementById("editor-textarea");
  const searchInput = document.getElementById("search-input");
  const replaceInput = document.getElementById("replace-input");
  if (!textarea || !searchInput) return;
  const q = searchInput.value.trim();
  if (!q || editorSearchMatches.length === 0) return;
  if (editorSearchIndex < 0) editorSearchIndex = 0;
  const opts = currentSearchOpts();
  const re = buildSearchRegex(q, opts);
  if (!re) return;
  const m = editorSearchMatches[editorSearchIndex];
  const matched = textarea.value.slice(m.start, m.end);
  const replacement = replaceInput ? replaceInput.value : "";
  let rep = replacement;
  if (opts.regex) {
    try {
      const single = new RegExp(re.source, re.flags.replace("g", ""));
      rep = matched.replace(single, replacement);
    } catch (e) {
      rep = replacement;
    }
  }
  const caret = m.start + rep.length;
  applyTextareaEdit(textarea, makeEditResult(textarea.value, m.start, m.end, rep, caret, caret));
  handleEditorSearch(q);
  if (editorSearchMatches.length > 0) {
    const nextIdx = editorSearchMatches.findIndex(x => x.start >= caret);
    editorSearchIndex = nextIdx === -1 ? 0 : nextIdx;
    const countEl = document.getElementById("search-count");
    if (countEl) countEl.textContent = `${editorSearchIndex + 1} / ${editorSearchMatches.length}`;
  }
}

function replaceAllMatches() {
  if (searchScope === "folder") return;
  if (searchMode !== "editor") return;
  const textarea = document.getElementById("editor-textarea");
  const searchInput = document.getElementById("search-input");
  const replaceInput = document.getElementById("replace-input");
  if (!textarea || !searchInput) return;
  const q = searchInput.value.trim();
  if (!q) return;
  const opts = currentSearchOpts();
  const re = buildSearchRegex(q, opts);
  if (!re) {
    showToast("⚠️ 正则表达式无效");
    return;
  }
  const replacement = replaceInput ? replaceInput.value : "";
  const text = textarea.value;
  let out;
  let count = 0;
  if (opts.regex) {
    const found = text.match(re);
    count = found ? found.length : 0;
    out = text.replace(re, replacement);
  } else {
    out = text.replace(re, () => {
      count++;
      return replacement;
    });
  }
  if (count === 0) {
    showToast("没有可替换的匹配");
    return;
  }
  applyTextareaEdit(textarea, makeEditResult(text, 0, text.length, out, out.length, out.length));
  handleEditorSearch(q);
  showToast(`✓ 已替换 ${count} 处`);
}

// --- Cross-file (folder) search ---

async function runFolderSearch(query) {
  const q = String(query || "").trim();
  const countEl = document.getElementById("search-count");
  const panel = document.getElementById("search-results-panel");
  const mySeq = ++folderSearchSeq;
  clearSearchHighlights();
  editorSearchMatches = [];
  editorSearchIndex = -1;
  if (!panel) return;
  if (!q || (currentDocData && currentDocData.isMemory)) {
    hideSearchResults();
    if (countEl) countEl.textContent = "0 / 0";
    return;
  }
  const opts = currentSearchOpts();
  if (opts.regex && !buildSearchRegex(q, opts)) {
    hideSearchResults();
    if (countEl) countEl.textContent = "0 / 0";
    return;
  }
  panel.style.display = "flex";
  panel.innerHTML = `<div class="search-result-empty">正在搜索文件夹…</div>`;
  try {
    const res = await rpcCall("search.files", {
      query: q,
      regex: opts.regex,
      caseSensitive: opts.caseSensitive,
      wholeWord: opts.wholeWord
    });
    if (mySeq !== folderSearchSeq) return;
    const results = (res && res.results) || [];
    if (countEl) countEl.textContent = `${results.length}${res && res.truncated ? "+" : ""} 条`;
    if (results.length === 0) {
      panel.innerHTML = `<div class="search-result-empty">未找到匹配内容</div>`;
      return;
    }
    panel.innerHTML = results.map((r, idx) => `
      <button type="button" class="search-result-item" data-result-idx="${idx}" title="${escapeHtml(r.path)}">
        <span class="search-result-file">${escapeHtml(r.file)}:${r.line}</span>
        <span class="search-result-text">${escapeHtml(r.text || "")}</span>
      </button>
    `).join("") + (res && res.truncated ? `<div class="search-result-empty">结果过多，仅显示前 ${results.length} 条</div>` : "");
    panel.dataset.results = JSON.stringify(results);
    if (!panel.dataset.bound) {
      panel.dataset.bound = "1";
      panel.addEventListener("click", (e) => {
        const btn = e.target.closest(".search-result-item[data-result-idx]");
        if (!btn) return;
        let list = [];
        try { list = JSON.parse(panel.dataset.results || "[]"); } catch (err) {}
        const hit = list[Number(btn.getAttribute("data-result-idx"))];
        if (hit) openSearchResult(hit);
      });
    }
  } catch (err) {
    if (mySeq !== folderSearchSeq) return;
    panel.innerHTML = `<div class="search-result-empty">${escapeHtml((err && err.message) || "搜索失败")}</div>`;
  }
}

async function openSearchResult(hit) {
  if (!hit || !hit.path) return;
  closeSearch();
  if (typeof stashActiveTabState === "function") stashActiveTabState();
  try {
    await rpcCall("doc.open", { mode: "path", path: hit.path });
    await loadFile(false);
    if (!isEditorOpen) {
      isEditorOpen = true;
      editorMode = "split";
      applyEditorLayout();
    }
    gotoEditorLine(hit.line || 1, hit.col || 1);
  } catch (err) {
    showToast("❌ 打开搜索结果失败: " + (err && err.message ? err.message : err));
  }
}

function gotoEditorLine(line, col) {
  const textarea = document.getElementById("editor-textarea");
  if (!textarea) return;
  const lines = textarea.value.split("\n");
  const lineIdx = Math.max(0, Math.min((Number(line) || 1) - 1, lines.length - 1));
  let pos = 0;
  for (let i = 0; i < lineIdx; i++) pos += lines[i].length + 1;
  pos += Math.max(0, Math.min((Number(col) || 1) - 1, (lines[lineIdx] || "").length));
  textarea.focus();
  textarea.setSelectionRange(pos, pos);
  const lh = typeof editorLineHeightPx === "function" ? editorLineHeightPx(textarea) : 23;
  textarea.scrollTop = Math.max(0, (lineIdx - 3) * lh);
  if (typeof updateEditorStatus === "function") updateEditorStatus();
}

// --- Launch parameters (forwarded from CLI via URL query) ---

async function applyLaunchParams() {
  const params = new URLSearchParams(location.search);
  const zoom = parseFloat(params.get("zoom") || "");
  if (Number.isFinite(zoom) && zoom >= 0.5 && zoom <= 3) {
    document.documentElement.style.zoom = String(zoom);
  }
  const wantNew = params.get("new") === "1";
  const wantEdit = params.get("edit") === "1";
  const goto = params.get("goto") || "";
  const find = params.get("find") || "";

  if (wantNew) {
    if (typeof newBlankTab === "function") await newBlankTab();
  } else if (wantEdit && currentDocData && currentDocData.hasFile && !currentDocData.isImage) {
    if (!isEditorOpen) {
      isEditorOpen = true;
      editorMode = "split";
      applyEditorLayout();
    }
    const ta = document.getElementById("editor-textarea");
    if (ta) ta.focus();
  }

  if (goto && currentDocData && currentDocData.hasFile && !currentDocData.isImage) {
    if (!isEditorOpen) {
      isEditorOpen = true;
      editorMode = "split";
      applyEditorLayout();
    }
    const m = String(goto).match(/^(\d+)(?::(\d+))?$/);
    if (m) gotoEditorLine(Number(m[1]), Number(m[2] || 1));
  }

  if (find) {
    const sc = document.getElementById("search-container");
    const input = document.getElementById("search-input");
    if (sc && input) {
      searchMode = (isEditorOpen && editorMode === "only") ? "editor" : "preview";
      if (searchScope === "folder") searchScope = "current";
      setSearchUIForMode();
      sc.classList.add("active");
      input.value = find;
      handleSearch(find);
    }
  }

  if (location.search) {
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
  }
}

// --- Dropdown & Recent Files Menu ---

function toggleDropdown(menuId, e) {
  if (e && e.stopPropagation) e.stopPropagation();
  const target = document.getElementById(menuId);
  if (!target) return;
  const trigger = (e && (e.currentTarget || (e.target && e.target.closest("button")))) ||
    (target.closest(".dropdown") && target.closest(".dropdown").querySelector('[aria-haspopup]'));
  const isShown = target.classList.contains("show");
  closeAllDropdowns();
  if (!isShown) {
    if (menuId === "recent-menu") {
      renderRecentMenu();
    }
    if (menuId === "format-menu") {
      renderFormatMenuState();
      initFormatMenuBindings();
    }
    target.style.left = "";
    target.style.right = "";
    target.classList.add("show");
    const rect = target.getBoundingClientRect();
    if (rect.right > window.innerWidth - 8) {
      target.style.left = "auto";
      target.style.right = "0";
    } else if (rect.left < 8) {
      target.style.left = "0";
      target.style.right = "auto";
    }
    if (trigger) trigger.setAttribute("aria-expanded", "true");
    if (e && e.type === "click" && e.detail === 0) {
      const firstItem = target.querySelector(".dropdown-item, button:not([disabled])");
      if (firstItem) firstItem.focus();
    }
  }
}

function closeAllDropdowns() {
  document.querySelectorAll(".dropdown-menu").forEach(m => {
    m.classList.remove("show", "sb-visible");
  });
  document.querySelectorAll('[aria-haspopup]').forEach(b => b.setAttribute("aria-expanded", "false"));
}

// Fade scrollbar thumb in on pointer activity / scrolling, out when idle or pointer leaves.
// Layout gutter stays fixed at 8px (transparent track/thumb when idle), so no layout shift occurs.
function initDropdownScrollbarFade() {
  const IDLE_MS = 1100;
  document.querySelectorAll(".dropdown-menu").forEach((menu) => {
    let idleTimer = null;
    const hide = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      menu.classList.remove("sb-visible");
    };
    const showTemporarily = (e) => {
      if (e && e.type === "pointermove" && e.pointerType === "touch") return;
      menu.classList.add("sb-visible");
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(hide, IDLE_MS);
    };
    menu.addEventListener("pointerenter", showTemporarily);
    menu.addEventListener("pointermove", showTemporarily);
    menu.addEventListener("pointerleave", hide);
    menu.addEventListener("scroll", showTemporarily, { passive: true });
  });
}

function addRecentFile(name, path) {
  let recent = Array.isArray(uiPrefsCache.recentFiles) ? uiPrefsCache.recentFiles.slice() : [];
  recent = recent.filter(item => item.path !== path);
  recent.unshift({ name, path });
  if (recent.length > 10) recent = recent.slice(0, 10);
  uiPrefsCache.recentFiles = recent;
  renderRecentMenu();
  persistUIPrefs({ recentFiles: recent });
}

function renderRecentMenu() {
  const menu = document.getElementById("recent-menu");
  if (!menu) return;
  const recent = Array.isArray(uiPrefsCache.recentFiles) ? uiPrefsCache.recentFiles : [];
  if (recent.length === 0) {
    menu.innerHTML = `<li style="padding:10px 14px; font-size:12px; color:var(--text-muted); text-align:center;">暂无打开历史</li>`;
    return;
  }
  menu.innerHTML = recent.map(item => `
    <li class="dropdown-item" role="menuitem" tabindex="-1" data-path="${escapeHtml(item.path)}">
      <span class="dropdown-item-name">${escapeHtml(item.name)}</span>
      <span class="dropdown-item-path" title="${escapeHtml(item.path)}">${escapeHtml(item.path)}</span>
    </li>
  `).join("");
  markMissingRecent(menu);
}

function removeRecentFile(path) {
  if (!path) return;
  const recent = Array.isArray(uiPrefsCache.recentFiles) ? uiPrefsCache.recentFiles : [];
  const next = recent.filter(item => item.path !== path);
  if (next.length === recent.length) return;
  uiPrefsCache.recentFiles = next;
  renderRecentMenu();
  persistUIPrefs({ recentFiles: next });
}

async function markMissingRecent(container) {
  if (!container) return;
  const items = Array.from(container.querySelectorAll("[data-path]"));
  if (items.length === 0) return;
  const paths = items.map(el => el.getAttribute("data-path")).filter(Boolean);
  if (paths.length === 0) return;
  try {
    const res = await rpcCall("doc.exists", { paths });
    const existsMap = (res && res.exists) || {};
    items.forEach(el => {
      const p = el.getAttribute("data-path");
      if (p && existsMap[p] === false) {
        el.classList.add("missing");
        el.title = "文件已不存在，点击从列表移除";
        const pathEl = el.querySelector(".dropdown-item-path, .welcome-recent-path");
        if (pathEl) pathEl.textContent = "文件已不存在 · 点击移除";
      }
    });
  } catch (e) {}
}

let confirmResolver = null;

function resolveConfirmDialog(value) {
  const modal = document.getElementById("confirm-modal");
  if (modal) modal.classList.remove("show");
  const r = confirmResolver;
  confirmResolver = null;
  if (r) r(value);
}

function closeConfirmDialog(e) {
  if (e && e.target !== e.currentTarget) return;
  resolveConfirmDialog(null);
}

function showConfirmDialog({ title, message, buttons }) {
  if (confirmResolver) {
    resolveConfirmDialog(null);
  }
  const modal = document.getElementById("confirm-modal");
  const titleEl = document.getElementById("confirm-title");
  const msgEl = document.getElementById("confirm-message");
  const actionsEl = document.getElementById("confirm-actions");
  if (!modal || !titleEl || !msgEl || !actionsEl) {
    return Promise.resolve(null);
  }

  titleEl.textContent = title || "";
  msgEl.textContent = message || "";
  actionsEl.innerHTML = "";

  let primaryBtn = null;
  (buttons || []).forEach(b => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = b.variant === "primary" ? "btn btn-primary" : "btn";
    btn.textContent = b.label;
    btn.addEventListener("click", () => resolveConfirmDialog(b.id));
    actionsEl.appendChild(btn);
    if (b.variant === "primary" && !primaryBtn) {
      primaryBtn = btn;
    }
  });

  if (!modal.dataset.escBound) {
    modal.dataset.escBound = "1";
    modal.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        resolveConfirmDialog(null);
      }
    });
  }

  modal.classList.add("show");
  const focusTarget = primaryBtn || actionsEl.querySelector("button");
  if (focusTarget) focusTarget.focus();

  return new Promise(resolve => {
    confirmResolver = resolve;
  });
}

async function openRecentPath(path) {
  closeAllDropdowns();
  if (typeof stashActiveTabState === "function") stashActiveTabState();
  try {
    await rpcCall("doc.open", { mode: "path", path });
    loadFile(false);
  } catch (err) {
    showToast("❌ 无法打开该文件: " + err.message);
  }
}

async function openFileDialog() {
  if (typeof stashActiveTabState === "function") stashActiveTabState();
  try {
    const data = await rpcCall("doc.open", { mode: "dialog" });
    if (data.opened) {
      loadFile(false);
    } else if (data.error) {
      showToast("❌ 打开文件失败: " + data.error);
    }
  } catch (err) {
    console.error("打开文件对话框失败:", err);
  }
}
