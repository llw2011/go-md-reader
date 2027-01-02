let openTabs = [];
let activeTabId = "";
let tabSeq = 0;

function stashActiveTabState() {
  const t = openTabs.find(x => x.id === activeTabId);
  if (!t) return;
  t.dirty = !!isEditorDirty;
  const ed = document.getElementById("editor-textarea");
  if (ed && isEditorDirty) {
    t.draftContent = ed.value;
    if (typeof flushDraftSave === "function") flushDraftSave();
  }
  const sc = document.getElementById("content-area");
  if (sc) t.scrollTop = sc.scrollTop;
}

function syncTabFromLoadedDoc(data) {
  if (!data || !data.hasFile) return;
  const name = data.filename || "未命名草稿.md";
  let tab = null;
  if (!data.isMemory && data.filepath) {
    tab = openTabs.find(t => !t.isMemory && sameLaunchPath(t.path, data.filepath));
    if (!tab) {
      let id = "path:" + data.filepath;
      if (openTabs.some(x => x.id === id)) id = "path:" + data.filepath + "#" + (++tabSeq);
      tab = {
        id,
        path: data.filepath,
        name,
        isMemory: false,
        dirty: false,
        draftContent: "",
        rawContent: data.rawContent || "",
        scrollTop: 0,
        missing: false
      };
      openTabs.push(tab);
    } else {
      tab.name = name;
      tab.path = data.filepath;
      if (!tab.dirty) tab.rawContent = data.rawContent || "";
    }
    tab.missing = false;
  } else {
    tab = openTabs.find(t => t.id === activeTabId && t.isMemory && t.name === name);
    if (!tab) {
      tab = {
        id: "mem:" + (++tabSeq),
        path: "",
        name,
        isMemory: true,
        dirty: false,
        draftContent: "",
        rawContent: data.rawContent || "",
        scrollTop: 0
      };
      openTabs.push(tab);
    } else {
      tab.name = name;
      if (!tab.dirty) tab.rawContent = data.rawContent || "";
    }
  }
  activeTabId = tab.id;
  renderTabBar();
}

function markTabEntering(tabId) {
  const bar = document.getElementById("tab-bar");
  if (!bar) return;
  const el = Array.from(bar.querySelectorAll(".tab-item")).find(n => n.getAttribute("data-tab-id") === tabId);
  if (!el) return;
  el.classList.add("tab-enter");
  el.addEventListener("animationend", () => el.classList.remove("tab-enter"), { once: true });
}

function getTabTitleMode() {
  return (typeof uiPrefsCache !== "undefined" && uiPrefsCache && uiPrefsCache.tabTitleMode === "heading") ? "heading" : "filename";
}

function tabSourceForTitle(t) {
  if (!t) return "";
  return (t.dirty && typeof t.draftContent === "string") ? t.draftContent : (t.rawContent || "");
}

function tabDisplayName(t) {
  if (!t) return "";
  if (typeof computeTabDisplayTitle === "function") {
    return computeTabDisplayTitle(t.name, tabSourceForTitle(t), getTabTitleMode());
  }
  return t.name || "";
}

// refreshActiveDocTitle re-renders titlebar + window title from the active tab's current source.
function refreshActiveDocTitle() {
  if (!currentDocData || !currentDocData.hasFile) return;
  const activeTab = openTabs.find(t => t.id === activeTabId);
  const source = activeTab ? tabSourceForTitle(activeTab) : (currentDocData.rawContent || "");
  const titleBase = (typeof computeTabDisplayTitle === "function")
    ? computeTabDisplayTitle(currentDocData.filename, source, getTabTitleMode())
    : currentDocData.filename;
  let displayTitle = titleBase;
  if (currentDocData.isConverted && currentDocData.formatNote && titleBase === currentDocData.filename) {
    displayTitle = `[${currentDocData.formatNote}] ${titleBase}`;
  }
  const tbDoc = document.getElementById("titlebar-doc-name");
  if (tbDoc) {
    tbDoc.textContent = displayTitle;
    tbDoc.title = (titleBase !== currentDocData.filename ? `${currentDocData.filename}\n` : "") + (currentDocData.filepath || "");
  }
  document.title = `${titleBase} - Go Markdown Reader`;
}

function renderTabBar() {
  const bar = document.getElementById("tab-bar");
  if (!bar) return;
  if (openTabs.length === 0) {
    bar.style.display = "none";
    bar.innerHTML = "";
    return;
  }
  if (typeof sortTabsPinnedFirst === "function") openTabs = sortTabsPinnedFirst(openTabs);
  bar.style.display = "flex";
  bar.innerHTML = openTabs.map(t => {
    const extMatch = (t.name || "").match(/\.[^.]+$/);
    const ext = extMatch ? extMatch[0].toLowerCase() : "";
    const activeCls = t.id === activeTabId ? " active" : "";
    const pinnedCls = t.pinned ? " pinned" : "";
    const missingCls = t.missing ? " missing" : "";
    const dirtyHtml = t.dirty ? `<span class="tab-dirty-dot" title="有未保存修改"></span>` : "";
    const pinHtml = t.pinned ? `<span class="tab-pin-icon" title="已固定标签（右键取消固定）">📌</span>` : "";
    const missingHtml = t.missing ? `<span class="tab-missing-badge" title="文件已移动或删除，点击可重试或重新定位">!</span>` : "";
    const closeHtml = t.pinned ? "" : `<button type="button" class="tab-close-btn" data-close-tab="${escapeHtml(t.id)}" aria-label="关闭标签" title="关闭标签 (Ctrl+W)">&times;</button>`;
    const label = tabDisplayName(t);
    const hoverName = label !== t.name ? `${t.name}\n${t.path || t.name}` : (t.path || t.name);
    const tabTitle = `${hoverName}${t.missing ? "（文件已移动或删除，点击重试）" : ""}${t.pinned ? "（已固定）" : ""}`;
    return `
      <div class="tab-item${activeCls}${pinnedCls}${missingCls}" draggable="true" role="tab" aria-selected="${t.id === activeTabId}" data-tab-id="${escapeHtml(t.id)}" title="${escapeHtml(tabTitle)}">
        <span class="tab-item-icon">${getFileIcon(ext)}</span>
        <span class="tab-item-title">${escapeHtml(label)}</span>
        ${missingHtml}${pinHtml}${dirtyHtml}
        ${closeHtml}
      </div>
    `;
  }).join("") + `<button type="button" class="tab-add-btn" data-onclick="${onclickAttr('newBlankTab', [])}" aria-label="新建空白标签" title="新建空白标签 (Ctrl+N)">+</button>`;
  if (typeof window !== "undefined" && window.__gmrMotion) window.__gmrMotion.afterTabRender();
  scheduleSessionSave();
}

function toggleTabPin(tabId) {
  const tab = openTabs.find(t => t.id === tabId);
  if (!tab) return;
  tab.pinned = !tab.pinned;
  renderTabBar();
}

// reorderOpenTabs moves a tab relative to another tab and persists order via session.
function reorderOpenTabs(dragId, targetId, insertAfter) {
  if (!dragId || dragId === targetId) return;
  const nextIds = computeTabReorder(openTabs.map(t => t.id), dragId, targetId, insertAfter);
  const byId = new Map(openTabs.map(t => [t.id, t]));
  const nextTabs = nextIds.map(id => byId.get(id)).filter(Boolean);
  // Keep pinned tabs ahead of unpinned ones.
  openTabs = sortTabsPinnedFirst(nextTabs);
  renderTabBar();
}

// newBlankTab opens a fresh empty unsaved tab and focuses the editor.
async function newBlankTab() {
  if (typeof stashActiveTabState === "function") stashActiveTabState();
  const existingNames = openTabs.map(t => t.name);
  const name = nextDraftTabName(existingNames);
  const tab = {
    id: "mem:" + (++tabSeq),
    path: "",
    name,
    isMemory: true,
    dirty: false,
    draftContent: "",
    rawContent: "",
    scrollTop: 0
  };
  openTabs.push(tab);
  activeTabId = tab.id;
  renderTabBar();
  markTabEntering(tab.id);

  try {
    await rpcCall("doc.open", { mode: "content", name, content: "" });
    await loadFile(false);
    if (!isEditorOpen) {
      isEditorOpen = true;
      editorMode = "split";
      applyEditorLayout();
    }
    const textarea = document.getElementById("editor-textarea");
    if (textarea) {
      textarea.value = "";
      textarea.focus();
      textarea.setSelectionRange(0, 0);
      textarea.scrollTop = 0;
    }
    if (typeof updateEditorStatus === "function") updateEditorStatus();
  } catch (err) {
    showToast("❌ 新建标签失败: " + err.message);
  }
}

async function switchTab(tabId) {
  if (!tabId) return;
  const target = openTabs.find(t => t.id === tabId);
  if (!target) return;
  // Missing tabs stay clickable so users can retry after restoring/moving the file back.
  if (tabId === activeTabId && !target.missing) return;
  stashActiveTabState();
  activeTabId = target.id;
  isEditorDirty = !!target.dirty && !target.missing;
  renderTabBar();
  try {
    if (!target.isMemory && target.path) {
      await rpcCall("doc.open", { mode: "path", path: target.path });
    } else {
      await rpcCall("doc.open", {
        mode: "content",
        name: target.name,
        content: (target.dirty && target.draftContent) ? target.draftContent : (target.rawContent || "")
      });
    }
    target.missing = false;
    await loadFile(false);
    renderTabBar();
  } catch (err) {
    if (err && err.name === "AbortError") return;
    target.missing = true;
    renderMissingTabCard(target, err);
    renderTabBar();
    if (typeof showToast === "function") {
      showToast("⚠️ 打不开「" + target.name + "」：文件可能已移动或删除");
    }
  }
}

function renderMissingTabCard(tab, err) {
  const contentEl = document.getElementById("content");
  const tocList = document.getElementById("toc-list");
  const metaEl = document.getElementById("doc-meta");
  const tocCountEl = document.getElementById("toc-count");
  const tbDoc = document.getElementById("titlebar-doc-name");
  const editorEl = document.getElementById("editor-textarea");

  lastRenderedHTML = "";
  if (editorEl) editorEl.value = "";
  isEditorDirty = false;
  if (typeof updateEditorStatus === "function") updateEditorStatus();
  if (metaEl) metaEl.textContent = "无法打开";
  if (tbDoc) {
    tbDoc.textContent = tab.name;
    tbDoc.title = tab.path || "";
  }
  document.title = `${tab.name} - Go Markdown Reader`;
  if (tocList) tocList.innerHTML = `<li style="padding:15px; color:var(--text-muted); font-size:12px; text-align:center;">暂无目录</li>`;
  if (tocCountEl) tocCountEl.textContent = "0";
  if (!contentEl) return;

  contentEl.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">🔍</div>
      <div class="empty-title">找不到这个文件</div>
      <div class="empty-desc">它可能已被移动、改名或删除。可以重新选择新位置的文件，或关闭这个标签。</div>
      <code class="load-error-path">${escapeHtml(tab.path || "")}</code>
      <div class="empty-actions" id="missing-tab-actions"></div>
    </div>
  `;

  const actionsEl = document.getElementById("missing-tab-actions");
  if (actionsEl) {
    const locateBtn = document.createElement("button");
    locateBtn.type = "button";
    locateBtn.className = "btn btn-primary btn-lg";
    locateBtn.textContent = "📂 重新选择文件定位";
    locateBtn.addEventListener("click", () => relocateMissingTab(tab.id));
    actionsEl.appendChild(locateBtn);

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn btn-lg";
    retryBtn.textContent = "🔄 重试原路径";
    retryBtn.addEventListener("click", () => switchTab(tab.id));
    actionsEl.appendChild(retryBtn);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn btn-lg";
    closeBtn.textContent = "✕ 关闭此标签";
    closeBtn.addEventListener("click", () => closeTab(tab.id));
    actionsEl.appendChild(closeBtn);
  }
}

async function relocateMissingTab(tabId) {
  const tab = openTabs.find(t => t.id === tabId);
  if (!tab) return;
  try {
    const res = await rpcCall("doc.open", { mode: "dialog" });
    if (!res || !res.opened) {
      if (res && res.error && typeof showToast === "function") showToast("❌ 打开文件失败: " + res.error);
      return;
    }
    if (res.path) {
      tab.path = res.path;
      tab.isMemory = false;
      tab.missing = false;
      const dup = openTabs.find(t => t.id !== tab.id && !t.isMemory && sameLaunchPath(t.path, res.path));
      if (dup) {
        const di = openTabs.findIndex(t => t.id === dup.id);
        if (di >= 0) openTabs.splice(di, 1);
      }
    }
    activeTabId = tab.id;
    await loadFile(false);
    if (typeof showToast === "function") showToast("✓ 已重新定位并打开文件");
  } catch (err) {
    if (typeof showToast === "function") showToast("❌ 重新定位失败: " + ((err && err.message) || err));
  }
}

async function closeTab(tabId) {
  const idx = openTabs.findIndex(t => t.id === tabId);
  if (idx === -1) return;
  const tab = openTabs[idx];
  if (tab.id === activeTabId) {
    stashActiveTabState();
  }
  if (tab.dirty) {
    if (tab.id !== activeTabId) {
      await switchTab(tab.id);
    }
    const buttons = tab.missing
      ? [
          { id: "discard", label: "关闭（不保存）" },
          { id: "cancel", label: "取消" }
        ]
      : [
          { id: "save", label: "💾 保存并关闭", variant: "primary" },
          { id: "discard", label: "不保存" },
          { id: "cancel", label: "取消" }
        ];
    const choice = await showConfirmDialog({
      title: "有未保存的修改",
      message: "关闭「" + tab.name + "」前要保存当前修改吗？",
      buttons
    });
    if (choice === "save") {
      if (!(await saveCurrentContent())) return;
    } else if (choice === "discard") {
      if (typeof clearDraftForTab === "function") clearDraftForTab(tab);
    } else {
      return;
    }
  }
  const curIdx = openTabs.findIndex(t => t.id === tabId);
  if (curIdx === -1) return;
  if (typeof window !== "undefined" && window.__gmrMotion) {
    const bar = document.getElementById("tab-bar");
    const tabEl = bar ? Array.from(bar.querySelectorAll(".tab-item")).find(el => el.getAttribute("data-tab-id") === tabId) : null;
    window.__gmrMotion.dissolveElement(tabEl);
  }
  openTabs.splice(curIdx, 1);
  if (openTabs.length === 0) {
    activeTabId = "";
    isEditorDirty = false;
    try { await rpcCall("doc.close"); } catch (e) {}
    renderTabBar();
    await loadFile(false);
    return;
  }
  if (tab.id === activeTabId) {
    const next = openTabs[Math.min(curIdx, openTabs.length - 1)];
    activeTabId = "";
    await switchTab(next.id);
  } else {
    renderTabBar();
  }
}

function cycleTabs(step) {
  if (openTabs.length <= 1) return;
  const idx = openTabs.findIndex(t => t.id === activeTabId);
  const nextIdx = ((idx >= 0 ? idx : 0) + step + openTabs.length) % openTabs.length;
  switchTab(openTabs[nextIdx].id);
}

async function closeTabList(targetIds) {
  for (const id of targetIds) {
    const before = openTabs.length;
    await closeTab(id);
    if (openTabs.length === before) break;
  }
}

async function closeOtherTabs(keepTabId) {
  const ids = openTabs.filter(t => t.id !== keepTabId && !t.pinned).map(t => t.id);
  await closeTabList(ids);
}

async function closeTabsToRight(tabId) {
  const idx = openTabs.findIndex(t => t.id === tabId);
  if (idx === -1) return;
  const ids = openTabs.slice(idx + 1).filter(t => !t.pinned).map(t => t.id);
  await closeTabList(ids);
}

async function closeAllTabs() {
  const ids = openTabs.filter(t => !t.pinned).map(t => t.id);
  await closeTabList(ids);
}

// Load current document from backend with race-condition & scroll-position protection
async function loadFile(preserveScroll = false, preloadedData = null) {
  const contentEl = document.getElementById("content");
  const tocList = document.getElementById("toc-list");
  const metaEl = document.getElementById("doc-meta");
  const tocCountEl = document.getElementById("toc-count");
  const scrollContainer = document.getElementById("content-area");

  const prevPath = currentDocData ? (currentDocData.filepath || "") : "";
  const prevIsMemory = currentDocData ? !!currentDocData.isMemory : false;

  if (preserveScroll) {
    lastScrollPos = scrollContainer ? scrollContainer.scrollTop : 0;
  } else {
    lastScrollPos = 0;
  }

  const myGen = ++loadGeneration;

  try {
    const data = preloadedData || await rpcCall("doc.get");
    if (myGen !== loadGeneration) return;

    currentDocData = data;

    if (!data.hasFile) {
      previewGeneration++;
      isEditorDirty = false;
      isEditorOpen = false;
      lastRenderedHTML = "";
      const editorPane = document.getElementById("editor-pane");
      if (editorPane) editorPane.classList.remove("active");
      const editBtn = document.getElementById("edit-btn");
      if (editBtn) {
        editBtn.classList.remove("active");
        editBtn.setAttribute("aria-pressed", "false");
      }
      const editorEl = document.getElementById("editor-textarea");
      if (editorEl) editorEl.value = "";
      if (typeof applyEditorLayout === "function") applyEditorLayout();
      metaEl.textContent = "未打开文档";
      const tbDoc = document.getElementById("titlebar-doc-name");
      if (tbDoc) {
        tbDoc.textContent = "就绪";
        tbDoc.title = "";
      }
      const progressBar = document.getElementById("progress-bar");
      if (progressBar) progressBar.style.width = "0%";
      if (scrollContainer) scrollContainer.scrollTop = 0;
      document.title = "Go Markdown Reader";
      contentEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📖</div>
          <div class="empty-title">欢迎使用 Go Markdown Reader</div>
          <div class="empty-desc">
            打开或拖入文档即可阅读<br>
            支持 Markdown、Word、Excel、PPT、EPUB、网页与常见代码文件
          </div>
          <div class="empty-actions">
            <button type="button" class="btn btn-primary btn-lg" data-onclick="${onclickAttr('openFileDialog', [])}">
              📂 打开文档 (Ctrl+O)
            </button>
            <button type="button" class="btn btn-lg" data-onclick="${onclickAttr('toggleEditor', [])}">
              ✏️ 新建笔记 (Ctrl+E)
            </button>
          </div>
          <div class="welcome-recent" id="welcome-recent"></div>
        </div>
      `;
      renderTOC([]);
      if (tocCountEl) tocCountEl.textContent = "0";
      loadSiblingFiles();
      renderWelcomeRecent();
      return;
    }

    if (data.loadErrorKind) {
      lastRenderedHTML = "";
      renderLoadErrorCard(data);
      return;
    }

    syncTabFromLoadedDoc(data);

    const activeTabForTitle = openTabs.find(t => t.id === activeTabId);
    const sourceForTitle = activeTabForTitle ? tabSourceForTitle(activeTabForTitle) : (data.rawContent || "");
    const titleBase = (typeof computeTabDisplayTitle === "function")
      ? computeTabDisplayTitle(data.filename, sourceForTitle, getTabTitleMode())
      : data.filename;
    let displayTitle = titleBase;
    if (data.isConverted && data.formatNote && titleBase === data.filename) {
      displayTitle = `[${data.formatNote}] ${data.filename}`;
    }
    document.title = `${titleBase} - Go Markdown Reader`;
    const tbDoc = document.getElementById("titlebar-doc-name");
    if (tbDoc) {
      tbDoc.textContent = displayTitle;
      tbDoc.title = (titleBase !== data.filename ? `${data.filename}\n` : "") + (data.filepath || "");
    }

    const words = data.wordCount || 0;
    const estMinutes = Math.max(1, Math.round(words / 350));
    let metaText = `${words.toLocaleString()} 字 · 约 ${estMinutes} 分钟`;
    if (data.isConverted) {
      metaText = `✨ 已转换 · ` + metaText;
    }
    metaEl.textContent = metaText;

    if (data.isImage) {
      renderImageView(data);
      loadSiblingFiles();
      return;
    }

    const isSameDiskFile = !prevIsMemory && !data.isMemory && prevPath !== "" && prevPath === data.filepath;
    if (!isSameDiskFile) {
      previewGeneration++;
      isEditorDirty = false;
    }

    // Populate editor textarea without clobbering unsaved edits
    const editorEl = document.getElementById("editor-textarea");
    if (editorEl) {
      if (!isSameDiskFile || !isEditorDirty) {
        editorEl.value = data.rawContent || "";
      } else {
        showToast("⚠️ 磁盘文件已更新，已保留您当前未保存的编辑内容");
      }
    }

    const activeTab = openTabs.find(t => t.id === activeTabId);
    if (activeTab && activeTab.dirty) {
      isEditorDirty = true;
      if (editorEl) editorEl.value = activeTab.draftContent || "";
      renderDocumentHTML(data.html, data.toc);
      if (typeof handleEditorInput === "function") {
        handleEditorInput();
      }
    } else {
      renderDocumentHTML(data.html, data.toc);
    }

    // Add to recent files if opened from disk path
    if (data.filepath && !data.isMemory) {
      addRecentFile(data.filename, data.filepath);
    }

    // Offer to restore an auto-saved draft left from a previous unsaved edit session.
    if (typeof maybeRestoreDraft === "function") {
      maybeRestoreDraft(data);
    }

    // Load sibling files in the same directory
    loadSiblingFiles();

    // Auto-enable wide mode for Excel spreadsheets and restore when leaving them
    const isSpreadsheet = data.filename && /\.(xlsx|xls|csv|tsv)$/i.test(data.filename);
    if (isSpreadsheet) {
      if (!document.body.classList.contains("wide-mode")) {
        applyWideMode(true, true);
      }
    } else if (autoWideModeApplied) {
      applyWideMode(false, false);
    }

    if (scrollContainer) {
      const activeTab = openTabs.find(t => t.id === activeTabId);
      if (preserveScroll) {
        scrollContainer.scrollTop = lastScrollPos;
      } else if (activeTab && typeof activeTab.scrollTop === "number" && activeTab.scrollTop > 0) {
        scrollContainer.scrollTop = activeTab.scrollTop;
      } else if (data.filepath && !data.isMemory) {
        const savedScroll = (uiPrefsCache.scrollPositions && uiPrefsCache.scrollPositions[data.filepath]) || 0;
        scrollContainer.scrollTop = savedScroll;
      } else {
        scrollContainer.scrollTop = 0;
      }
    }

  } catch (err) {
    if (err && err.name === "AbortError") return;
    console.error("加载文件失败:", err);
  }
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}

// renderImageView shows image files in a read-only viewer; clicking opens the lightbox.
function renderImageView(data) {
  const contentEl = document.getElementById("content");
  const tocCountEl = document.getElementById("toc-count");
  const metaEl = document.getElementById("doc-meta");
  lastRenderedHTML = "";
  currentTOC = [];
  renderTOC([]);
  if (tocCountEl) tocCountEl.textContent = "0";
  if (metaEl) metaEl.textContent = `🖼️ 图片 · ${formatFileSize(data.fileSize)}`;
  contentEl.innerHTML = `<div class="image-viewer"><img class="image-viewer-img" src="${escapeHtml(data.imageUrl || "")}" alt="${escapeHtml(data.filename || "")}"></div>`;
  const img = contentEl.querySelector(".image-viewer-img");
  if (img) {
    img.addEventListener("click", () => openLightbox(img.src));
  }
  if (typeof updateEditorStatus === "function") updateEditorStatus();
}

function renderDocumentHTML(htmlStr, tocItems) {
  const contentEl = document.getElementById("content");
  const tocCountEl = document.getElementById("toc-count");
  const safeHtml = htmlStr || "";

  const fname = currentDocData ? currentDocData.filename : "未命名文档.md";
  const fpath = currentDocData ? currentDocData.filepath : "-";
  const words = currentDocData ? (currentDocData.wordCount || 0) : 0;

  const printHeaderHtml = `
    <div class="print-doc-header">
      <div class="print-title">${escapeHtml(fname)}</div>
      <div class="print-meta">
        路径: ${escapeHtml(fpath)} &nbsp;|&nbsp;
        字数: ${words.toLocaleString()} 字 &nbsp;|&nbsp;
        打印时间: ${new Date().toLocaleString()}
      </div>
    </div>
  `;

  // Block-level diff: identical top-level blocks keep their live DOM (images, KaTeX, expanded
  // state, scroll anchors) so live preview only touches what actually changed.
  if (lastRenderedHTML !== safeHtml || !contentEl.querySelector(":scope > .print-doc-header")) {
    patchContentDOM(contentEl, printHeaderHtml, safeHtml);
    lastRenderedHTML = safeHtml;
    enhanceRenderedContent();
  }

  if (typeof applyFocusParagraph === "function") applyFocusParagraph();
  currentTOC = tocItems || [];
  renderTOC(currentTOC);
  if (tocCountEl) tocCountEl.textContent = `${currentTOC.length}`;

  contentEl.querySelectorAll("a[href]").forEach(a => {
    const info = classifyDocumentLink(a.getAttribute("href"));
    if (info.kind === "external") {
      a.setAttribute("rel", "noopener noreferrer");
      if (!a.getAttribute("title")) {
        a.setAttribute("title", "在默认浏览器中打开: " + info.url);
      }
    }
  });
}

let lastRenderedHTML = "";

function blockSignature(node) {
  const s = node.outerHTML || node.textContent || "";
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  }
  return s.length + ":" + h.toString(36);
}

function patchContentDOM(contentEl, headerHtml, htmlStr) {
  let header = contentEl.querySelector(":scope > .print-doc-header");
  const headerTpl = document.createElement("template");
  headerTpl.innerHTML = headerHtml;
  const freshHeader = headerTpl.content.firstElementChild;
  if (!freshHeader) return;
  if (!header) {
    contentEl.prepend(freshHeader);
    header = freshHeader;
  } else if (header.innerHTML !== freshHeader.innerHTML) {
    header.innerHTML = freshHeader.innerHTML;
  }

  const tpl = document.createElement("template");
  tpl.innerHTML = htmlStr;
  const newNodes = Array.from(tpl.content.childNodes);
  const oldNodes = Array.from(contentEl.childNodes).filter(n => n !== header);
  const max = Math.max(oldNodes.length, newNodes.length);
  for (let i = 0; i < max; i++) {
    const oldN = oldNodes[i];
    const newN = newNodes[i];
    if (oldN && !newN) {
      contentEl.removeChild(oldN);
      continue;
    }
    if (!oldN && newN) {
      if (newN.nodeType === 1) newN.dataset.blockSig = blockSignature(newN);
      contentEl.appendChild(newN);
      continue;
    }
    if (!oldN || !newN) continue;

    const sig = blockSignature(newN);
    const oldSig = oldN.nodeType === 1 ? oldN.dataset.blockSig : undefined;
    // Signature match means the block is unchanged even if enhancers mutated its DOM
    // (tables wrapped, mermaid replaced, code-block buttons injected).
    if (oldSig && oldSig === sig) continue;
    if (!oldSig && oldN.isEqualNode(newN)) {
      if (oldN.nodeType === 1) oldN.dataset.blockSig = sig;
      continue;
    }
    if (newN.nodeType === 1) newN.dataset.blockSig = sig;
    contentEl.replaceChild(newN, oldN);
  }
}

function enhanceRenderedContent() {
  if (typeof enhanceRichMedia === "function") {
    enhanceRichMedia();
  }
  enhanceCodeBlocks();
  enhanceAlertCallouts();
  enhanceTables();
  if (typeof enhanceTaskCheckboxes === "function") enhanceTaskCheckboxes();
  enhanceImages();
  if (typeof applyCodeLineNumbers === "function") applyCodeLineNumbers();
}

// Sidebar Tabs: TOC vs Folder Siblings
function switchSidebarTab(tab) {
  const tocBtn = document.getElementById("tab-btn-toc");
  const filesBtn = document.getElementById("tab-btn-files");
  tocBtn.classList.toggle("active", tab === "toc");
  filesBtn.classList.toggle("active", tab === "files");
  tocBtn.setAttribute("aria-selected", String(tab === "toc"));
  filesBtn.setAttribute("aria-selected", String(tab === "files"));
  document.getElementById("panel-toc").classList.toggle("active", tab === "toc");
  document.getElementById("panel-files").classList.toggle("active", tab === "files");
  if (tab === "files" && typeof sidebarFilesView !== "undefined" && sidebarFilesView === "tree") {
    loadWorkspaceTreeRoot();
  }
}

async function loadSiblingFiles() {
  const fileListEl = document.getElementById("file-list");
  const countEl = document.getElementById("files-count");
  if (!fileListEl) return;

  try {
    const data = await rpcCall("doc.siblings");
    const files = data.files || [];
    if (countEl) countEl.textContent = `${files.length}`;

    if (files.length === 0) {
      fileListEl.innerHTML = `<li style="padding:15px; color:var(--text-muted); font-size:12px; text-align:center;">当前目录暂无其他支持的文档</li>`;
      return;
    }

    fileListEl.innerHTML = files.map(f => {
      const icon = getFileIcon(f.ext);
      const extLabel = (f.ext || "").replace(".", "").toUpperCase();
      return `
        <li>
          <a class="file-item ${f.isCurrent ? 'active' : ''}" data-path="${escapeHtml(f.path)}" title="${escapeHtml(f.path)}">
            <span class="file-item-left">
              <span>${icon}</span>
              <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(f.name)}</span>
            </span>
            <span class="file-ext-badge">${escapeHtml(extLabel)}</span>
          </a>
        </li>
      `;
    }).join("");
  } catch (e) {}
}

function getFileIcon(ext) {
  switch (ext) {
    case ".md":
    case ".markdown": return "📝";
    case ".docx":
    case ".doc": return "📘";
    case ".xlsx":
    case ".xls":
    case ".csv":
    case ".tsv": return "📊";
    case ".pptx": return "🖥️";
    case ".epub": return "📚";
    case ".html":
    case ".htm": return "🌐";
    case ".json":
    case ".yaml":
    case ".yml": return "⚙️";
    case ".png":
    case ".jpg":
    case ".jpeg":
    case ".gif":
    case ".webp":
    case ".bmp":
    case ".ico":
    case ".svg":
    case ".avif": return "🖼️";
    default: return "📄";
  }
}

function filterSiblingFiles(query) {
  const filter = query.trim().toLowerCase();
  document.querySelectorAll("#file-list .file-item").forEach(el => {
    const text = el.textContent.toLowerCase();
    el.parentElement.style.display = text.includes(filter) ? "block" : "none";
  });
}

let currentTOCNodes = [];
// Fold state is keyed by heading anchor id so live-preview TOC rebuilds keep user folds.
let collapsedTOCIds = new Set();
let tocAllFolded = false;

// Render Table of Contents
function renderTOC(items) {
  const tocList = document.getElementById("toc-list");
  const foldAllBtn = document.getElementById("toc-fold-all-btn");

  if (!items || items.length === 0) {
    currentTOCNodes = [];
    tocAllFolded = false;
    if (foldAllBtn) foldAllBtn.style.display = "none";
    tocList.innerHTML = `<li style="padding:15px; color:var(--text-muted); font-size:12px; text-align:center;">本文暂无标题大纲</li>`;
    return;
  }

  currentTOCNodes = computeTOCParents(items);
  const parents = currentTOCNodes.filter(n => n.hasChildren);
  tocAllFolded = parents.length > 0 && parents.every(n => collapsedTOCIds.has(n.id));
  if (foldAllBtn) {
    foldAllBtn.style.display = parents.length > 0 ? "" : "none";
    foldAllBtn.textContent = tocAllFolded ? "展开" : "折叠";
  }

  tocList.innerHTML = currentTOCNodes.map(node => `
    <li class="toc-row" data-toc-idx="${node.index}" data-parent-idx="${node.parentIndex}">
      <div class="toc-entry toc-level-${node.level}">
        ${node.hasChildren
          ? `<button type="button" class="toc-fold-btn" data-fold-idx="${node.index}" aria-expanded="true" aria-label="折叠章节">▾</button>`
          : `<span class="toc-fold-spacer"></span>`}
        <a href="#${escapeHtml(node.id)}" class="toc-item" data-id="${escapeHtml(node.id)}">${escapeHtml(node.title)}</a>
      </div>
    </li>
  `).join("");
  applyTOCVisibility();
}

function applyTOCVisibility() {
  const filterInput = document.getElementById("toc-filter-input");
  const query = filterInput ? filterInput.value.trim().toLowerCase() : "";
  document.querySelectorAll("#toc-list .toc-row").forEach(row => {
    const idx = Number(row.getAttribute("data-toc-idx"));
    const node = currentTOCNodes[idx];
    const foldBtn = row.querySelector(".toc-fold-btn");
    if (foldBtn) {
      const isFolded = !!(node && collapsedTOCIds.has(node.id));
      foldBtn.textContent = isFolded ? "▸" : "▾";
      foldBtn.setAttribute("aria-expanded", String(!isFolded));
    }
    if (query) {
      row.classList.remove("toc-collapsed");
      const text = row.textContent.toLowerCase();
      row.style.display = text.includes(query) ? "" : "none";
      return;
    }
    let p = node ? node.parentIndex : -1;
    let hidden = false;
    while (p !== -1) {
      const parent = currentTOCNodes[p];
      if (parent && collapsedTOCIds.has(parent.id)) {
        hidden = true;
        break;
      }
      p = parent ? parent.parentIndex : -1;
    }
    row.style.display = "";
    row.classList.toggle("toc-collapsed", hidden);
  });
}

function toggleTOCFold(idx) {
  const node = currentTOCNodes[idx];
  if (!node) return;
  if (collapsedTOCIds.has(node.id)) {
    collapsedTOCIds.delete(node.id);
  } else {
    collapsedTOCIds.add(node.id);
  }
  tocAllFolded = false;
  const btn = document.getElementById("toc-fold-all-btn");
  if (btn) btn.textContent = "折叠";
  applyTOCVisibility();
}

function toggleAllTOCFold() {
  const parents = currentTOCNodes.filter(n => n.hasChildren);
  if (!tocAllFolded) {
    parents.forEach(n => collapsedTOCIds.add(n.id));
    tocAllFolded = true;
  } else {
    parents.forEach(n => collapsedTOCIds.delete(n.id));
    tocAllFolded = false;
  }
  const btn = document.getElementById("toc-fold-all-btn");
  if (btn) btn.textContent = tocAllFolded ? "展开" : "折叠";
  applyTOCVisibility();
}

function filterTOC(query) {
  applyTOCVisibility();
}

function scrollToHeading(e, id) {
  if (e) e.preventDefault();
  // In edit modes, jump the source caret to the heading line instead of only scrolling preview.
  if (typeof isEditorOpen !== "undefined" && isEditorOpen) {
    const textarea = document.getElementById("editor-textarea");
    if (textarea && typeof refreshEditorAnchors === "function") {
      const anchors = refreshEditorAnchors(textarea.value);
      const hit = anchors.find(a => a.id === id);
      if (hit) {
        const lines = textarea.value.split("\n");
        const lineIdx = Math.max(0, Math.min(hit.line, lines.length - 1));
        let pos = 0;
        for (let i = 0; i < lineIdx; i++) pos += lines[i].length + 1;
        textarea.focus();
        textarea.setSelectionRange(pos, pos);
        const lh = typeof editorLineHeightPx === "function" ? editorLineHeightPx(textarea) : 23;
        const targetLeftTop = Math.max(0, (lineIdx - 2) * lh);
        if (typeof setProgrammaticScroll === "function") setProgrammaticScroll(textarea, "editor", targetLeftTop);
        else textarea.scrollTop = targetLeftTop;
        if (typeof updateEditorStatus === "function") updateEditorStatus();
        if (typeof editorMode !== "undefined" && editorMode === "split") {
          const target = document.getElementById(id);
          const scroller = document.getElementById("content-area");
          if (target && scroller && typeof offsetTopWithin === "function") {
            const inset = typeof previewSyncInset === "function" ? previewSyncInset() : 12;
            const destTop = Math.max(0, offsetTopWithin(target, scroller) - inset);
            if (typeof setProgrammaticScroll === "function") setProgrammaticScroll(scroller, "preview", destTop);
            else scroller.scrollTop = destTop;
          }
        }
        history.replaceState(null, null, `#${id}`);
        updateActiveTOC(id);
        return;
      }
    }
  }
  const target = document.getElementById(id);
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    history.replaceState(null, null, `#${id}`);
    updateActiveTOC(id);
  }
}

function updateActiveTOC(activeId) {
  document.querySelectorAll(".toc-item").forEach(item => {
    item.classList.toggle("active", item.getAttribute("data-id") === activeId);
  });
}

function renderLoadErrorCard(data) {
  const contentEl = document.getElementById("content");
  const tocList = document.getElementById("toc-list");
  const metaEl = document.getElementById("doc-meta");
  const tocCountEl = document.getElementById("toc-count");
  const tbDoc = document.getElementById("titlebar-doc-name");

  const info = describeLoadError(data.loadErrorKind);
  const fname = data.filename || "未知文件";
  const fpath = data.filepath || "";

  if (metaEl) metaEl.textContent = "无法打开";
  if (tbDoc) {
    tbDoc.textContent = fname;
    tbDoc.title = fpath;
  }
  document.title = `${fname} - Go Markdown Reader`;
  if (tocList) tocList.innerHTML = `<li style="padding:15px; color:var(--text-muted); font-size:12px; text-align:center;">暂无目录</li>`;
  if (tocCountEl) tocCountEl.textContent = "0";

  const showDetails = (data.loadErrorKind === "other" || data.loadErrorKind === "parse") && data.loadError;
  const detailsHtml = showDetails
    ? `<details class="load-error-details"><summary>详细信息</summary><code>${escapeHtml(data.loadError)}</code></details>`
    : "";
  const pathHtml = fpath ? `<code class="load-error-path">${escapeHtml(fpath)}</code>` : "";

  contentEl.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">${info.icon}</div>
      <div class="empty-title">${escapeHtml(info.title)}</div>
      <div class="empty-desc">${escapeHtml(info.desc)}</div>
      ${pathHtml}
      ${detailsHtml}
      <div class="empty-actions" id="load-error-actions"></div>
    </div>
  `;

  const actionsEl = document.getElementById("load-error-actions");
  if (actionsEl) {
    const reopenBtn = document.createElement("button");
    reopenBtn.type = "button";
    reopenBtn.className = "btn btn-primary btn-lg";
    reopenBtn.textContent = "📂 重新选择文件";
    reopenBtn.addEventListener("click", () => openFileDialog());
    actionsEl.appendChild(reopenBtn);

    if (data.loadErrorKind === "notfound" && fpath) {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn btn-lg";
      removeBtn.textContent = "🗑️ 从最近列表移除";
      removeBtn.addEventListener("click", () => {
        removeRecentFile(fpath);
        showToast("✓ 已从最近列表移除");
        removeBtn.disabled = true;
      });
      actionsEl.appendChild(removeBtn);
    }
  }
}

function renderWelcomeRecent() {
  const container = document.getElementById("welcome-recent");
  if (!container) return;
  const recent = Array.isArray(uiPrefsCache.recentFiles) ? uiPrefsCache.recentFiles.slice(0, 5) : [];
  if (recent.length === 0) {
    container.innerHTML = "";
    return;
  }

  const itemsHtml = recent.map(item => {
    const extMatch = (item.name || "").match(/\.[^.]+$/);
    const ext = extMatch ? extMatch[0].toLowerCase() : "";
    const p = item.path || "";
    const sepIdx = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
    const parentDir = sepIdx > 0 ? p.slice(0, sepIdx) : p;
    return `
      <button type="button" class="welcome-recent-item" data-path="${escapeHtml(p)}" title="${escapeHtml(p)}">
        <span class="welcome-recent-icon">${getFileIcon(ext)}</span>
        <span class="welcome-recent-text">
          <span class="welcome-recent-name">${escapeHtml(item.name)}</span>
          <span class="welcome-recent-path">${escapeHtml(parentDir)}</span>
        </span>
      </button>
    `;
  }).join("");

  container.innerHTML = `<div class="welcome-recent-title">最近打开</div>${itemsHtml}`;

  if (!container.dataset.clickBound) {
    container.dataset.clickBound = "1";
    container.addEventListener("click", (e) => {
      const btn = e.target.closest(".welcome-recent-item[data-path]");
      if (!btn) return;
      const p = btn.getAttribute("data-path");
      if (btn.classList.contains("missing")) {
        removeRecentFile(p);
        renderWelcomeRecent();
        showToast("✓ 已从最近列表移除");
        return;
      }
      openRecentPath(p);
    });
  }

  markMissingRecent(container);
}

// --- Session persistence (tabs + view mode) ---

let sessionSaveTimer = null;

function buildSessionSnapshot() {
  const tabs = (typeof openTabs !== "undefined" ? openTabs : []).slice(0, 50).map(t => ({
    id: t.id,
    path: t.path || "",
    name: t.name || "",
    isMemory: !!t.isMemory,
    dirty: !!t.dirty,
    pinned: !!t.pinned
  }));
  return {
    version: 1,
    tabs,
    activeTabId: typeof activeTabId !== "undefined" ? activeTabId : "",
    editorOpen: !!isEditorOpen,
    editorMode: typeof editorMode !== "undefined" ? editorMode : "split"
  };
}

function scheduleSessionSave() {
  if (typeof rpcCall !== "function") return;
  if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(saveSessionNow, 400);
}

async function saveSessionNow() {
  sessionSaveTimer = null;
  try {
    await rpcCall("session.save", { data: buildSessionSnapshot() });
  } catch (e) {}
}

// restoreSession rebuilds tabs and view mode from the last session. Returns true when it
// loaded the active tab (so the caller skips the default loadFile).
function sameLaunchPath(a, b) {
  if (!a || !b) return false;
  const norm = s => String(s).replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

// markMissingSessionTabs flags disk tabs whose files have moved or been deleted.
// Batches doc.exists calls (max 20 paths per call) once after session restore; never polls.
function markMissingSessionTabs() {
  const paths = Array.from(new Set(openTabs.filter(t => !t.isMemory && t.path).map(t => t.path)));
  if (paths.length === 0 || typeof rpcCall !== "function") return Promise.resolve();
  const chunks = [];
  for (let i = 0; i < paths.length; i += 20) chunks.push(paths.slice(i, i + 20));
  return Promise.all(chunks.map(p => rpcCall("doc.exists", { paths: p }).catch(() => null)))
    .then(results => {
      const existsMap = {};
      results.forEach(r => {
        if (r && r.exists) Object.assign(existsMap, r.exists);
      });
      let changed = false;
      openTabs.forEach(t => {
        if (t.isMemory || !t.path) return;
        const ex = existsMap[t.path];
        if (typeof ex === "boolean" && !!t.missing !== !ex) {
          t.missing = !ex;
          changed = true;
        }
      });
      if (changed) renderTabBar();
    });
}

async function restoreSession(preloadedSession, preloadedDoc) {
  let res;
  if (preloadedSession !== undefined) {
    res = await preloadedSession;
    if (!res) return false;
  } else {
    try {
      res = await rpcCall("session.load");
    } catch (e) {
      return false;
    }
  }
  if (!res || !res.exists || !res.data) return false;
  const sess = res.data;
  if (!sess || !Array.isArray(sess.tabs) || sess.tabs.length === 0) return false;

  let currentData = null;
  try {
    currentData = preloadedDoc !== undefined ? await preloadedDoc : await rpcCall("doc.get");
  } catch (e) {}

  const tabs = [];
  let maxMemSeq = 0;
  for (const t of sess.tabs) {
    if (!t || !t.id || !t.name) continue;
    const id = String(t.id);
    const isMemory = !!t.isMemory;
    const path = t.path || "";
    if (!isMemory && !path) continue;
    if (!isMemory) {
      const dup = tabs.find(x => !x.isMemory && sameLaunchPath(x.path, path));
      if (dup) {
        dup.pinned = dup.pinned || !!t.pinned;
        continue;
      }
    }
    const tab = {
      id,
      path,
      name: String(t.name),
      isMemory,
      // Disk tabs reload from disk; unsaved edits are offered back via the draft prompt.
      dirty: isMemory ? !!t.dirty : false,
      pinned: !!t.pinned,
      draftContent: "",
      rawContent: "",
      scrollTop: 0,
      missing: false
    };
    if (isMemory) {
      const m = id.match(/^mem:(\d+)$/);
      if (m) maxMemSeq = Math.max(maxMemSeq, Number(m[1]));
    }
    tabs.push(tab);
  }
  if (tabs.length === 0) return false;

  tabSeq = Math.max(tabSeq, maxMemSeq);
  openTabs = tabs;

  const backendPath = currentData && currentData.hasFile && !currentData.isMemory ? currentData.filepath : "";
  let active = null;
  if (backendPath) {
    active = tabs.find(t => !t.isMemory && sameLaunchPath(t.path, backendPath));
    if (!active) {
      active = {
        id: "path:" + backendPath,
        path: backendPath,
        name: currentData.filename || backendPath,
        isMemory: false,
        dirty: false,
        draftContent: "",
        rawContent: "",
        scrollTop: 0
      };
      tabs.push(active);
    }
  } else {
    active = tabs.find(t => t.id === sess.activeTabId) || tabs[0];
  }

  if (sess.editorOpen) {
    isEditorOpen = true;
    editorMode = sess.editorMode === "only" ? "only" : "split";
  } else {
    isEditorOpen = false;
  }
  activeTabId = active.id;
  renderTabBar();
  if (typeof applyEditorLayout === "function") applyEditorLayout();

  if (!active.isMemory && active.path) {
    // Backend already opened this exact file (or preloaded it) — reuse the in-flight
    // parse result instead of doing a redundant doc.open + second full doc.get parse.
    if (currentData && currentData.hasFile && !currentData.loadErrorKind && !currentData.isMemory && sameLaunchPath(currentData.filepath, active.path)) {
      await loadFile(false, currentData);
      return true;
    }
    try {
      await rpcCall("doc.open", { mode: "path", path: active.path });
    } catch (e) {
      active.missing = true;
      activeTabId = active.id;
      renderMissingTabCard(active, e);
      renderTabBar();
      await markMissingSessionTabs();
      return true;
    }
    await loadFile(false);
    await markMissingSessionTabs();
    return true;
  }

  // Memory tab: restore its auto-saved draft content if any.
  let content = "";
  const key = typeof draftKeyForTab === "function" ? draftKeyForTab(active) : "";
  if (key) {
    try {
      const d = await rpcCall("draft.load", { key });
      if (d && d.exists) content = d.content || "";
    } catch (e) {}
  }
  try {
    await rpcCall("doc.open", { mode: "content", name: active.name, content });
  } catch (e) {
    openTabs = [];
    activeTabId = "";
    renderTabBar();
    return false;
  }
  await loadFile(false);
  if (active.dirty && content) {
    const textarea = document.getElementById("editor-textarea");
    if (textarea) textarea.value = content;
    isEditorDirty = true;
    markActiveTabDirty(true, content);
    if (typeof schedulePreviewRender === "function") schedulePreviewRender();
    if (typeof updateEditorStatus === "function") updateEditorStatus();
  }
  return true;
}

