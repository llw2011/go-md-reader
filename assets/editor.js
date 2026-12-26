let scrollSyncEnabled = true;
let scrollSyncRaf = 0;
let programmaticScroll = null; // { source: "editor"|"preview", top: number }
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
  let splitRaf = 0;

  const applyMove = () => {
    splitRaf = 0;
    if (!dragging) return;
    const container = pane.closest(".app-container");
    if (!container) return;
    const paneRect = pane.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const left = paneRect.left;
    const total = containerRect.right - left;
    if (total <= 0) return;
    const width = Math.max(240, Math.min(pendingX - left, total - 260));
    const pct = Math.round(Math.max(30, Math.min(70, (width / total) * 100)));
    uiPrefsCache.editorSplit = pct;
    pane.style.flexBasis = pct + "%";
  };

  const onMove = (e) => {
    if (!dragging) return;
    pendingX = e.clientX;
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
    splitter.classList.add("dragging");
    document.body.style.cursor = "col-resize";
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

function setProgrammaticScroll(el, id, top) {
  const clamped = Math.max(0, Math.min(top, Math.max(0, el.scrollHeight - el.clientHeight)));
  if (Math.abs(el.scrollTop - clamped) < 1) return;
  programmaticScroll = { source: id, top: clamped };
  el.scrollTop = clamped;
}

function isProgrammaticScroll(id, el) {
  if (!programmaticScroll || programmaticScroll.source !== id) return false;
  const matched = Math.abs(el.scrollTop - programmaticScroll.top) <= 2;
  programmaticScroll = null;
  return matched;
}

function syncScrollRatio(sourceId, force = false) {
  if (!isEditorOpen || !scrollSyncEnabled) return;
  if (editorMode === "only") return;
  if (scrollSyncRaf) {
    cancelAnimationFrame(scrollSyncRaf);
  }
  scrollSyncRaf = requestAnimationFrame(() => {
    scrollSyncRaf = 0;
    const editorEl = document.getElementById("editor-textarea");
    const previewEl = document.getElementById("content-area");
    if (!editorEl || !previewEl) return;

    const anchors = refreshEditorAnchors(editorEl.value);
    const lh = editorLineHeightPx(editorEl);

    if (anchors.length > 0) {
      if (sourceId === "editor") {
        const topLine = editorEl.scrollTop / lh;
        const anchor = findEditorAnchor(anchors, topLine);
        const curEl = anchor && document.getElementById(anchor.current.id);
        if (curEl) {
          let target = offsetTopWithin(curEl, previewEl);
          if (anchor.next) {
            const nextEl = document.getElementById(anchor.next.id);
            const span = Math.max(1, anchor.next.line - anchor.current.line);
            const ratio = Math.max(0, Math.min(1, (topLine - anchor.current.line) / span));
            const nextTop = nextEl ? offsetTopWithin(nextEl, previewEl) : target + lh;
            target += ratio * (nextTop - target);
          }
          setProgrammaticScroll(previewEl, "preview", Math.max(0, target - 16));
          return;
        }
      } else {
        const probe = previewEl.scrollTop + 48;
        let active = anchors[0];
        for (const a of anchors) {
          const el = document.getElementById(a.id);
          if (el && offsetTopWithin(el, previewEl) <= probe) active = a;
          else if (el) break;
        }
        setProgrammaticScroll(editorEl, "editor", Math.max(0, active.line * lh - lh * 2));
        return;
      }
    }

    if (sourceId === "editor") {
      const nextTop = calcSyncedScrollTop(
        editorEl.scrollTop, editorEl.scrollHeight, editorEl.clientHeight,
        previewEl.scrollHeight, previewEl.clientHeight
      );
      setProgrammaticScroll(previewEl, "preview", nextTop);
    } else {
      const nextTop = calcSyncedScrollTop(
        previewEl.scrollTop, previewEl.scrollHeight, previewEl.clientHeight,
        editorEl.scrollHeight, editorEl.clientHeight
      );
      setProgrammaticScroll(editorEl, "editor", nextTop);
    }
  });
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
  if (countEl) countEl.textContent = `共 ${[...value].length.toLocaleString()} 字`;

  const eolEl = document.getElementById("es-eol");
  if (eolEl) eolEl.textContent = value.includes("\r\n") ? "CRLF" : "LF";

  const hintEl = document.getElementById("es-hint");
  if (hintEl) {
    const isConv = !!(currentDocData && currentDocData.isConverted);
    hintEl.textContent = isConv ? "转换视图 · 保存将另存为 .md" : "";
    hintEl.style.display = isConv ? "" : "none";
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
    syncScrollRatio("editor", true);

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
  isEditorDirty = true;
  const editorEl = document.getElementById("editor-textarea");
  markActiveTabDirty(true, editorEl ? editorEl.value : undefined);
  updateEditorStatus();
  scheduleDraftSave();
  schedulePreviewRender();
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

function insertSnippet(prefix, suffix, placeholder = "文本") {
  const textarea = document.getElementById("editor-textarea");
  if (!textarea) return;
  const edit = applyInlineWrap(
    textarea.value,
    textarea.selectionStart,
    textarea.selectionEnd,
    prefix,
    suffix,
    placeholder
  );
  applyTextareaEdit(textarea, edit);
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
}

async function autoFormatDocument() {
  const textarea = document.getElementById("editor-textarea");
  const rawSource = (isEditorOpen && textarea)
    ? textarea.value
    : ((currentDocData && currentDocData.rawContent) || (textarea && textarea.value) || "");

  if (!rawSource.trim()) {
    showToast("⚠️ 没有可排版的内容");
    return;
  }

  const fmtBtn = document.getElementById("format-btn");
  if (fmtBtn) fmtBtn.disabled = true;

  try {
    const data = await rpcCall("doc.format", { content: rawSource });
    if (!data.changed) {
      showToast("✓ 排版已很整齐");
      return;
    }

    if (!isEditorOpen) {
      isEditorOpen = true;
      editorMode = "split";
      applyEditorLayout();
    }

    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(0, textarea.value.length);
      let appliedViaExec = false;
      try {
        appliedViaExec = document.execCommand("insertText", false, data.content);
      } catch (e) {}
      if (!appliedViaExec || textarea.value !== data.content) {
        textarea.value = data.content;
      }
      textarea.setSelectionRange(0, 0);
      textarea.scrollTop = 0;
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
    scheduleDraftSave();
    updateEditorStatus();

    const words = data.wordCount || 0;
    const estMinutes = Math.max(1, Math.round(words / 350));
    const metaEl = document.getElementById("doc-meta");
    if (metaEl) {
      metaEl.textContent = `✨ 已自动排版 · ${words.toLocaleString()} 字 · 约 ${estMinutes} 分钟`;
    }

    showToast("✓ 排版完成（Ctrl+Z 撤销，Ctrl+S 保存）");
  } catch (err) {
    showToast("❌ 排版失败: " + err.message);
  } finally {
    if (fmtBtn) fmtBtn.disabled = false;
  }
}

async function saveCurrentContent() {
  const textarea = document.getElementById("editor-textarea");
  const content = (isEditorOpen && textarea) ? textarea.value : (currentDocData ? currentDocData.rawContent : "");
  if (!content) {
    showToast("⚠️ 当前没有可保存的内容");
    return false;
  }

  try {
    const data = await rpcCall("doc.save", { mode: "save", content });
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
  closeAllDropdowns();
  const textarea = document.getElementById("editor-textarea");
  const content = (isEditorOpen && textarea && textarea.value) ? textarea.value : (currentDocData ? currentDocData.rawContent : "");
  if (!content) {
    showToast("⚠️ 没有可导出的内容");
    return;
  }

  const fname = currentDocData && currentDocData.filename ? currentDocData.filename : "document.md";
  try {
    const data = await rpcCall("doc.save", { mode: "saveAs", content, filename: fname });
    if (data.saved) {
      showToast(`✓ 已另存为: ${data.path}`);
    } else if (data.error) {
      showToast("❌ 另存为失败: " + data.error);
    }
  } catch (err) {
    showToast("❌ 另存为失败: " + err.message);
  }
}

// --- In-Page Search & Replace (preview DOM or editor source) ---

function setSearchUIForMode() {
  const input = document.getElementById("search-input");
  const replaceRow = document.getElementById("search-replace-row");
  if (input) {
    input.placeholder = searchMode === "editor" ? "在源码中查找..." : "在文档中查找...";
  }
  if (replaceRow) {
    replaceRow.style.display = searchMode === "editor" ? "flex" : "none";
  }
}

function openEditorReplace() {
  if (!isEditorOpen) return;
  const container = document.getElementById("search-container");
  const input = document.getElementById("search-input");
  if (!container || !input) return;
  searchMode = "editor";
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

function closeSearch() {
  const container = document.getElementById("search-container");
  if (container) container.classList.remove("active");
  const replaceRow = document.getElementById("search-replace-row");
  if (replaceRow) replaceRow.style.display = "none";
  clearSearchHighlights();
  editorSearchMatches = [];
  editorSearchIndex = -1;
}

function handleSearch(query) {
  if (searchMode === "editor") {
    handleEditorSearch(query);
    return;
  }
  clearSearchHighlights();
  query = query.trim();
  const countEl = document.getElementById("search-count");

  if (!query) {
    countEl.textContent = "0 / 0";
    return;
  }

  const content = document.getElementById("content");
  searchMatches = [];
  currentSearchIndex = -1;

  highlightTextNodes(content, query);

  searchMatches = Array.from(content.querySelectorAll(".search-match"));
  if (searchMatches.length > 0) {
    currentSearchIndex = 0;
    updateSearchMatchDisplay();
  } else {
    countEl.textContent = "0 / 0";
  }
}

function highlightTextNodes(element, query) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.parentElement && (node.parentElement.tagName === "SCRIPT" || node.parentElement.classList.contains("search-match"))) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  const nodesToReplace = [];
  while (walker.nextNode()) {
    const textNode = walker.currentNode;
    if (textNode.nodeValue.toLowerCase().includes(query.toLowerCase())) {
      nodesToReplace.push(textNode);
    }
  }

  const regex = new RegExp(`(${escapeRegex(query)})`, "gi");
  nodesToReplace.forEach(textNode => {
    const parent = textNode.parentNode;
    if (!parent) return;

    const frag = document.createDocumentFragment();
    const parts = textNode.nodeValue.split(regex);
    parts.forEach(part => {
      if (part.toLowerCase() === query.toLowerCase()) {
        const mark = document.createElement("mark");
        mark.className = "search-match";
        mark.textContent = part;
        frag.appendChild(mark);
      } else if (part) {
        frag.appendChild(document.createTextNode(part));
      }
    });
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
  const haystack = textarea.value.toLowerCase();
  const needle = q.toLowerCase();
  let idx = 0;
  const limit = 5000;
  while (editorSearchMatches.length < limit) {
    const found = haystack.indexOf(needle, idx);
    if (found === -1) break;
    editorSearchMatches.push({ start: found, end: found + q.length });
    idx = found + Math.max(1, needle.length);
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
  if (searchMode !== "editor") return;
  const textarea = document.getElementById("editor-textarea");
  const searchInput = document.getElementById("search-input");
  const replaceInput = document.getElementById("replace-input");
  if (!textarea || !searchInput) return;
  const q = searchInput.value.trim();
  if (!q || editorSearchMatches.length === 0) return;
  if (editorSearchIndex < 0) editorSearchIndex = 0;
  const m = editorSearchMatches[editorSearchIndex];
  const replacement = replaceInput ? replaceInput.value : "";
  const caret = m.start + replacement.length;
  applyTextareaEdit(textarea, makeEditResult(textarea.value, m.start, m.end, replacement, caret, caret));
  handleEditorSearch(q);
  if (editorSearchMatches.length > 0) {
    const nextIdx = editorSearchMatches.findIndex(x => x.start >= caret);
    editorSearchIndex = nextIdx === -1 ? 0 : nextIdx;
    const countEl = document.getElementById("search-count");
    if (countEl) countEl.textContent = `${editorSearchIndex + 1} / ${editorSearchMatches.length}`;
  }
}

function replaceAllMatches() {
  if (searchMode !== "editor") return;
  const textarea = document.getElementById("editor-textarea");
  const searchInput = document.getElementById("search-input");
  const replaceInput = document.getElementById("replace-input");
  if (!textarea || !searchInput) return;
  const q = searchInput.value.trim();
  if (!q) return;
  const replacement = replaceInput ? replaceInput.value : "";
  const text = textarea.value;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  let out = "";
  let last = 0;
  let idx = 0;
  let count = 0;
  while (true) {
    const found = lower.indexOf(needle, idx);
    if (found === -1) break;
    out += text.slice(last, found) + replacement;
    last = found + q.length;
    idx = found + Math.max(1, needle.length);
    count++;
  }
  if (count === 0) {
    showToast("没有可替换的匹配");
    return;
  }
  out += text.slice(last);
  applyTextareaEdit(textarea, makeEditResult(text, 0, text.length, out, out.length, out.length));
  handleEditorSearch(q);
  showToast(`✓ 已替换 ${count} 处`);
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
  document.querySelectorAll(".dropdown-menu").forEach(m => m.classList.remove("show"));
  document.querySelectorAll('[aria-haspopup]').forEach(b => b.setAttribute("aria-expanded", "false"));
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

async function confirmDiscardEditorChanges() {
  if (!isEditorDirty) return true;
  const choice = await showConfirmDialog({
    title: "有未保存的修改",
    message: "切换文档前要保存当前修改吗？",
    buttons: [
      { id: "save", label: "💾 保存并切换", variant: "primary" },
      { id: "discard", label: "不保存" },
      { id: "cancel", label: "取消" }
    ]
  });
  if (choice === "save") {
    return await saveCurrentContent();
  }
  if (choice === "discard") {
    isEditorDirty = false;
    return true;
  }
  return false;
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
