// Workspace file tree, local history versions, editor preferences, writing focus & TTS.
// All updates are event/rAF-driven (no polling timers).

let sidebarFilesView = "siblings"; // "siblings" | "tree"
let workspaceRootDir = "";
const expandedTreeDirs = new Set();
const loadedTreeDirs = new Map(); // dir path -> children ul element
let currentHistoryItems = [];

function switchFilesView(view) {
  sidebarFilesView = view === "tree" ? "tree" : "siblings";
  const sibBtn = document.getElementById("files-view-siblings-btn");
  const treeBtn = document.getElementById("files-view-tree-btn");
  if (sibBtn) sibBtn.classList.toggle("active", sidebarFilesView === "siblings");
  if (treeBtn) treeBtn.classList.toggle("active", sidebarFilesView === "tree");
  const sibView = document.getElementById("siblings-view");
  const treeView = document.getElementById("tree-view");
  if (sibView) sibView.style.display = sidebarFilesView === "siblings" ? "block" : "none";
  if (treeView) treeView.style.display = sidebarFilesView === "tree" ? "flex" : "none";
  if (sidebarFilesView === "tree") loadWorkspaceTreeRoot();
}

async function openWorkspaceFolder(source) {
  try {
    const isDialog = source == null || source === "dialog";
    const path = !isDialog && typeof source === "string" ? source : "";
    const res = isDialog || !path
      ? await rpcCall("workspace.open")
      : await rpcCall("workspace.set", { path });
    if (!res || !res.ok) return res || { ok: false };
    workspaceRootDir = res.root || "";
    expandedTreeDirs.add(workspaceRootDir);
    switchSidebarTab("files");
    switchFilesView("tree");
    return res;
  } catch (err) {
    showToast("❌ 打开文件夹失败: " + err.message);
    return { ok: false };
  }
}

async function loadWorkspaceTreeRoot() {
  const listEl = document.getElementById("workspace-tree");
  if (!listEl) return;
  try {
    const data = await rpcCall("fs.tree", { dir: workspaceRootDir || "" });
    if (!data || !data.ok) return;
    workspaceRootDir = data.root || workspaceRootDir;
    if (workspaceRootDir) expandedTreeDirs.add(workspaceRootDir);
    const rootLabel = document.getElementById("workspace-tree-root");
    if (rootLabel) {
      rootLabel.textContent = workspaceRootDir || "未打开文档目录";
      rootLabel.title = workspaceRootDir || "";
    }
    loadedTreeDirs.clear();
    loadedTreeDirs.set(workspaceRootDir, listEl);
    renderTreeEntries(listEl, data.entries || []);
    if (data.truncated) {
      const li = document.createElement("li");
      li.className = "tree-more-note";
      li.textContent = "…目录项过多，仅显示前部分";
      listEl.appendChild(li);
    }
    // Restore already-expanded subdirectories sequentially (bounded).
    await restoreExpandedInList(listEl, 0);
  } catch (err) {
    listEl.innerHTML = `<li class="tree-empty-note">${escapeHtml(err.message || "读取目录失败")}</li>`;
  }
}

async function restoreExpandedInList(ulEl, depth) {
  if (!ulEl || depth > 5 || expandedTreeDirs.size <= 1) return;
  const dirLis = Array.from(ulEl.children).filter(li => li && li.hasAttribute("data-dir-path"));
  for (const li of dirLis) {
    const dir = li.getAttribute("data-dir-path");
    if (!expandedTreeDirs.has(dir)) continue;
    const childUl = li.querySelector(":scope > ul.tree-children");
    if (!childUl) continue;
    try {
      const sub = await rpcCall("fs.tree", { dir });
      if (sub && sub.ok) {
        renderTreeEntries(childUl, sub.entries || []);
        await restoreExpandedInList(childUl, depth + 1);
      }
    } catch (e) {}
  }
}

function renderTreeEntries(listEl, entries) {
  const curPath = (typeof currentDocData !== "undefined" && currentDocData && currentDocData.filepath) || "";
  listEl.innerHTML = (entries || []).map(e => {
    const p = e.path || "";
    const safeP = escapeHtml(p);
    if (e.isDir) {
      const open = expandedTreeDirs.has(p);
      return `<li class="tree-item tree-dir-item" data-dir-path="${safeP}">
        <button type="button" class="tree-node tree-dir-node" data-tree-toggle="${safeP}" aria-expanded="${open}">
          <span class="tree-caret">${open ? "▾" : "▸"}</span>
          <span class="tree-icon">📁</span>
          <span class="tree-name">${escapeHtml(e.name)}</span>
        </button>
        <ul class="tree-children" style="display:${open ? "block" : "none"};"></ul>
      </li>`;
    }
    const ext = e.ext || "";
    const activeCls = p && p === curPath ? " active" : "";
    return `<li class="tree-item">
      <button type="button" class="tree-node tree-file${activeCls}" data-tree-file="${safeP}" title="${safeP}">
        <span class="tree-caret"></span>
        <span class="tree-icon">${getFileIcon(ext)}</span>
        <span class="tree-name">${escapeHtml(e.name)}</span>
      </button>
    </li>`;
  }).join("");
}

function initWorkspaceTree() {
  const treeEl = document.getElementById("workspace-tree");
  if (!treeEl || treeEl.dataset.bound) return;
  treeEl.dataset.bound = "1";
  treeEl.addEventListener("click", async (e) => {
    const toggle = e.target.closest("[data-tree-toggle]");
    if (toggle) {
      const dir = toggle.getAttribute("data-tree-toggle");
      const li = toggle.closest("li[data-dir-path]");
      const ul = li && li.querySelector(":scope > ul.tree-children");
      if (!li || !ul) return;
      const caret = toggle.querySelector(".tree-caret");
      const opening = !expandedTreeDirs.has(dir);
      if (opening) expandedTreeDirs.add(dir); else expandedTreeDirs.delete(dir);
      toggle.setAttribute("aria-expanded", String(opening));
      if (caret) caret.textContent = opening ? "▾" : "▸";
      ul.style.display = opening ? "block" : "none";
      if (opening) {
        try {
          const sub = await rpcCall("fs.tree", { dir });
          if (sub && sub.ok) renderTreeEntries(ul, sub.entries || []);
        } catch (err) {
          showToast("⚠️ 读取目录失败: " + err.message);
        }
      }
      return;
    }
    const fileNode = e.target.closest("[data-tree-file]");
    if (fileNode) {
      const p = fileNode.getAttribute("data-tree-file");
      if (p) await openRecentPath(p);
      // Refresh active highlight without collapsing expanded folders
      document.querySelectorAll("#workspace-tree .tree-file.active").forEach(el => el.classList.remove("active"));
      fileNode.classList.add("active");
    }
  });
}

// --- Local history versions ---
let currentHistoryPath = "";

let historyIncludeHidden = false;
let historyHiddenCount = 0;

function buildHistoryItemHTML(it, idx) {
  const noteBadge = it.note ? `<span class="history-note-badge" title="${escapeHtml(it.note)}">🏷️ ${escapeHtml(it.note)}</span>` : "";
  const hiddenBadge = it.hidden ? `<span class="history-note-badge">已隐藏</span>` : "";
  return `
    <div class="history-item${it.hidden ? " history-item-hidden" : ""}">
      <div class="history-item-head">
        <div class="history-item-meta">
          <strong>${escapeHtml(it.createdAt)}</strong>
          <span>${formatFileSize(it.size || 0)}</span>
          ${noteBadge}${hiddenBadge}
        </div>
        <div class="history-item-actions">
          <button type="button" class="btn btn-compact" data-history-view="${idx}">查看内容</button>
          <button type="button" class="btn btn-compact" data-history-diff="${idx}" data-diff-target="current">对比当前</button>
          <button type="button" class="btn btn-compact" data-history-diff="${idx}" data-diff-target="prev">对比上版</button>
          <button type="button" class="btn btn-compact" data-history-note-toggle="${idx}">备注</button>
          <button type="button" class="btn btn-compact" data-history-hide="${idx}">${it.hidden ? "取消隐藏" : "隐藏"}</button>
          <button type="button" class="btn btn-compact btn-primary" data-history-restore="${idx}">恢复到编辑器</button>
        </div>
      </div>
      <div class="history-item-preview">${escapeHtml(it.preview || "(无文本摘要)")}</div>
      <div class="history-note-row" id="history-note-row-${idx}" style="display:none;">
        <input type="text" class="history-note-input" id="history-note-input-${idx}" maxlength="120" placeholder="给这个版本起个名字，例如：发布前定稿" value="${escapeHtml(it.note || "")}" />
        <button type="button" class="btn btn-compact btn-primary" data-history-note-save="${idx}">保存备注</button>
      </div>
      <pre class="history-item-content" id="history-preview-${idx}" style="display:none;"></pre>
      <div class="history-diff-box" id="history-diff-${idx}" style="display:none;"></div>
    </div>`;
}

function buildHistoryDiffHTML(res, boxKey) {
  const lines = Array.isArray(res && res.lines) ? res.lines : [];
  const added = (res && res.added) || 0;
  const removed = (res && res.removed) || 0;
  const oldLabel = escapeHtml((res && res.oldLabel) || "旧版本");
  const newLabel = escapeHtml((res && res.newLabel) || "新版本");
  let html = `<div class="diff-summary"><span class="diff-legend">${oldLabel} → ${newLabel}</span><span class="diff-stat-add">+${added}</span><span class="diff-stat-del">-${removed}</span></div>`;
  if (added === 0 && removed === 0) {
    html += `<div class="diff-empty-note">两边内容完全一致，没有差异</div>`;
    return html;
  }

  const rowHTML = (l) => {
    const cls = l.type === "add" ? "diff-add" : (l.type === "del" ? "diff-del" : "diff-same");
    const sign = l.type === "add" ? "+" : (l.type === "del" ? "-" : " ");
    return `<div class="diff-row ${cls}"><span class="diff-ln">${l.oldLine || ""}</span><span class="diff-ln">${l.newLine || ""}</span><span class="diff-sign">${sign}</span><span class="diff-text">${escapeHtml(l.text)}</span></div>`;
  };

  let i = 0;
  let gapSeq = 0;
  while (i < lines.length) {
    if (lines[i].type !== "same") {
      html += rowHTML(lines[i]);
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].type === "same") j++;
    const run = lines.slice(i, j);
    if (run.length > 8) {
      const gapId = "history-gap-" + String(boxKey) + "-" + (gapSeq++);
      run.slice(0, 2).forEach(l => { html += rowHTML(l); });
      html += `<div class="diff-gap-bar" data-history-gap="${gapId}" data-gap-count="${run.length - 4}">⋯ 中间 ${run.length - 4} 行未变化，点击展开 ⋯</div>`;
      html += `<div id="${gapId}" style="display:none;">`;
      run.slice(2, run.length - 2).forEach(l => { html += rowHTML(l); });
      html += `</div>`;
      run.slice(run.length - 2).forEach(l => { html += rowHTML(l); });
    } else {
      run.forEach(l => { html += rowHTML(l); });
    }
    i = j;
  }
  return html;
}

async function reloadHistoryList() {
  const listEl = document.getElementById("history-list");
  if (!listEl) return;
  const docPath = currentHistoryPath || (currentDocData && currentDocData.filepath) || "";
  try {
    const res = await rpcCall("history.list", { path: docPath, includeHidden: historyIncludeHidden });
    currentHistoryItems = (res && res.items) || [];
    historyHiddenCount = (res && res.hiddenCount) || 0;
  } catch (err) {
    listEl.innerHTML = `<div style="padding:20px; color:var(--danger,#dc2626);">${escapeHtml(err.message)}</div>`;
    return;
  }

  const toolbar = `
    <div class="history-toolbar">
      <span>${historyIncludeHidden ? "已显示包含隐藏版本在内的全部快照" : "每次保存自动留档，相同内容不重复记录"}</span>
      ${historyHiddenCount > 0 ? `<button type="button" class="btn btn-compact" data-history-toggle-hidden="1">${historyIncludeHidden ? "收起隐藏版本" : `显示已隐藏（${historyHiddenCount}）`}</button>` : ""}
    </div>`;
  if (currentHistoryItems.length === 0) {
    listEl.innerHTML = toolbar + `<div style="padding:24px; text-align:center; color:var(--text-muted); font-size:13px;">${historyHiddenCount > 0 ? "可见快照为空，可点击上方按钮查看已隐藏版本" : "暂无历史快照，保存文档一次后即可在此查看历史版本"}</div>`;
  } else {
    listEl.innerHTML = toolbar + currentHistoryItems.map((it, idx) => buildHistoryItemHTML(it, idx)).join("");
  }
}

function bindHistoryListEvents(listEl) {
  if (listEl.dataset.bound) return;
  listEl.dataset.bound = "1";
  listEl.addEventListener("click", async (e) => {
    const viewBtn = e.target.closest("[data-history-view]");
    if (viewBtn) {
      await toggleHistoryPreview(Number(viewBtn.getAttribute("data-history-view")));
      return;
    }
    const restoreBtn = e.target.closest("[data-history-restore]");
    if (restoreBtn) {
      await restoreHistoryVersion(Number(restoreBtn.getAttribute("data-history-restore")));
      return;
    }
    const diffBtn = e.target.closest("[data-history-diff]");
    if (diffBtn) {
      await toggleHistoryDiff(Number(diffBtn.getAttribute("data-history-diff")), diffBtn.getAttribute("data-diff-target") || "current");
      return;
    }
    const gapBar = e.target.closest("[data-history-gap]");
    if (gapBar) {
      const target = document.getElementById(gapBar.getAttribute("data-history-gap"));
      if (target) {
        const open = target.style.display !== "none";
        target.style.display = open ? "none" : "block";
        const count = Number(gapBar.getAttribute("data-gap-count")) || 0;
        gapBar.textContent = open ? `⋯ 中间 ${count} 行未变化，点击展开 ⋯` : "▲ 收起未变化内容 ▲";
      }
      return;
    }
    const noteToggle = e.target.closest("[data-history-note-toggle]");
    if (noteToggle) {
      const idx = Number(noteToggle.getAttribute("data-history-note-toggle"));
      const row = document.getElementById("history-note-row-" + idx);
      if (row) {
        row.style.display = row.style.display === "none" ? "flex" : "none";
        const inp = document.getElementById("history-note-input-" + idx);
        if (inp && row.style.display !== "none") inp.focus();
      }
      return;
    }
    const noteSave = e.target.closest("[data-history-note-save]");
    if (noteSave) {
      await saveHistoryNote(Number(noteSave.getAttribute("data-history-note-save")));
      return;
    }
    const hideBtn = e.target.closest("[data-history-hide]");
    if (hideBtn) {
      await toggleHistoryItemHidden(Number(hideBtn.getAttribute("data-history-hide")));
      return;
    }
    if (e.target.closest("[data-history-toggle-hidden]")) {
      historyIncludeHidden = !historyIncludeHidden;
      await reloadHistoryList();
    }
  });
  listEl.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    const inp = e.target.closest(".history-note-input");
    if (!inp) return;
    e.preventDefault();
    const m = inp.id.match(/(\d+)$/);
    if (m) await saveHistoryNote(Number(m[1]));
  });
}

async function showHistoryModal() {
  closeAllDropdowns();
  const modal = document.getElementById("history-modal");
  const listEl = document.getElementById("history-list");
  if (!modal || !listEl) return;
  const isMem = currentDocData && currentDocData.isMemory;
  const docPath = !isMem && currentDocData && currentDocData.filepath ? currentDocData.filepath : "";
  if (!docPath) {
    showToast("⚠️ 文档保存到磁盘后才能使用本地历史版本");
    return;
  }
  currentHistoryPath = docPath;
  const sub = document.getElementById("history-subtitle");
  if (sub) sub.textContent = docPath + " · 恢复后需在编辑器中保存才写回磁盘。";
  modal.classList.add("show");
  listEl.innerHTML = `<div style="padding:20px; text-align:center; color:var(--text-muted);">正在加载…</div>`;
  bindHistoryListEvents(listEl);
  await reloadHistoryList();
}

async function toggleHistoryDiff(idx, target) {
  const box = document.getElementById("history-diff-" + idx);
  const item = currentHistoryItems[idx];
  if (!box || !item) return;
  if (box.style.display !== "none" && box.dataset.target === target) {
    box.style.display = "none";
    return;
  }
  box.style.display = "block";
  box.innerHTML = `<div style="padding:14px; color:var(--text-muted); font-size:12px;">正在计算差异…</div>`;
  try {
    const docPath = (currentDocData && currentDocData.filepath) || "";
    const params = { path: docPath, id: item.id, target };
    if (target === "current") {
      const ta = document.getElementById("editor-textarea");
      if (isEditorDirty && ta) params.currentContent = ta.value;
    }
    const res = await rpcCall("history.diff", params);
    if (!res || !res.ok) {
      box.innerHTML = `<div style="padding:12px; color:var(--text-muted); font-size:12px;">${escapeHtml((res && res.error) || "暂时无法生成差异对比")}</div>`;
      return;
    }
    box.dataset.target = target;
    box.innerHTML = buildHistoryDiffHTML(res, idx);
  } catch (err) {
    box.innerHTML = `<div style="padding:12px; color:var(--danger,#dc2626); font-size:12px;">${escapeHtml(err.message)}</div>`;
  }
}

async function saveHistoryNote(idx) {
  const item = currentHistoryItems[idx];
  const inp = document.getElementById("history-note-input-" + idx);
  if (!item || !inp) return;
  try {
    const res = await rpcCall("history.updateMeta", { path: currentHistoryPath, id: item.id, note: inp.value });
    if (res && res.ok) {
      item.note = (res.item && res.item.note) || "";
      const row = document.getElementById("history-note-row-" + idx);
      const prevFocus = document.activeElement;
      if (row) row.style.display = "none";
      // Update badge in place without destroying open diff/preview panels.
      const metaEl = inp.closest(".history-item").querySelector(".history-item-meta");
      if (metaEl) {
        let badge = metaEl.querySelector(".history-note-badge");
        if (item.note) {
          if (!badge) {
            badge = document.createElement("span");
            badge.className = "history-note-badge";
            metaEl.appendChild(badge);
          }
          badge.textContent = "🏷️ " + item.note;
          badge.title = item.note;
        } else if (badge) {
          badge.remove();
        }
      }
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      showToast(item.note ? "✓ 已保存版本备注" : "✓ 已清除版本备注");
    }
  } catch (err) {
    showToast("❌ 备注保存失败: " + err.message);
  }
}

async function toggleHistoryItemHidden(idx) {
  const item = currentHistoryItems[idx];
  if (!item) return;
  try {
    await rpcCall("history.updateMeta", { path: currentHistoryPath, id: item.id, hidden: !item.hidden });
    await reloadHistoryList();
    showToast(item.hidden ? "✓ 已恢复显示该快照" : "✓ 已隐藏该快照（不删除文件内容）");
  } catch (err) {
    showToast("❌ 操作失败: " + err.message);
  }
}

function closeHistoryModal(e) {
  if (e && e.target !== e.currentTarget && !e.target.classList.contains("stats-card-close")) return;
  const modal = document.getElementById("history-modal");
  if (modal) modal.classList.remove("show");
}

async function toggleHistoryPreview(idx) {
  const box = document.getElementById("history-preview-" + idx);
  const item = currentHistoryItems[idx];
  if (!box || !item) return;
  if (box.style.display !== "none" && box.dataset.loaded) {
    box.style.display = "none";
    return;
  }
  const docPath = (currentDocData && currentDocData.filepath) || "";
  try {
    const res = await rpcCall("history.get", { path: docPath, id: item.id });
    box.textContent = (res && res.content) || "";
    box.dataset.loaded = "1";
    box.style.display = "block";
  } catch (err) {
    showToast("❌ 读取快照失败: " + err.message);
  }
}

async function restoreHistoryVersion(idx) {
  const item = currentHistoryItems[idx];
  if (!item) return;
  const docPath = (currentDocData && currentDocData.filepath) || "";
  try {
    const res = await rpcCall("history.get", { path: docPath, id: item.id });
    if (!res || !res.ok) return;
    const content = res.content || "";
    isEditorOpen = true;
    if (editorMode !== "only") editorMode = "split";
    applyEditorLayout();
    const textarea = document.getElementById("editor-textarea");
    if (textarea) {
      textarea.value = content;
      textarea.focus();
    }
    isEditorDirty = true;
    if (typeof markActiveTabDirty === "function") markActiveTabDirty(true, content);
    if (typeof updateEditorStatus === "function") updateEditorStatus();
    if (typeof schedulePreviewRender === "function") schedulePreviewRender();
    closeHistoryModal();
    showToast("✓ 历史版本已载入编辑器，按 Ctrl+S 保存后写回文件");
  } catch (err) {
    showToast("❌ 恢复失败: " + err.message);
  }
}

// --- Editor preferences ---

function applyEditorPreferences() {
  const ta = document.getElementById("editor-textarea");
  const wrap = uiPrefsCache.editorWrap !== false;
  if (ta) {
    ta.wrap = wrap ? "soft" : "off";
    ta.classList.toggle("no-wrap", !wrap);
    ta.style.tabSize = String(uiPrefsCache.editorTabSize || 4);
  }
  document.body.classList.toggle("editor-vertical", (uiPrefsCache.editorSplitDir === "vertical"));

  const markToggle = (id, on) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("checked", !!on);
    const state = el.querySelector(".pref-state");
    if (state) state.textContent = on ? "✓" : "";
  };
  markToggle("pref-editor-wrap", wrap);
  markToggle("pref-editor-splitdir", uiPrefsCache.editorSplitDir === "vertical");
  markToggle("pref-code-lines", !!uiPrefsCache.codeLineNumbers);
  markToggle("pref-typewriter", !!uiPrefsCache.typewriterMode);
  markToggle("pref-focus-para", !!uiPrefsCache.focusParagraph);
  document.querySelectorAll(".editor-tab-size-row [data-tabsize]").forEach(btn => {
    btn.classList.toggle("active", Number(btn.getAttribute("data-tabsize")) === (uiPrefsCache.editorTabSize || 4));
  });

}

function applyEditorSplitPreference() {
  applyEditorPreferences();
  applyEditorSplitWidth();
  scheduleSessionSaveSafe();
}

function scheduleSessionSaveSafe() {
  if (typeof scheduleSessionSave === "function") scheduleSessionSave();
}

function toggleEditorWrap() {
  uiPrefsCache.editorWrap = uiPrefsCache.editorWrap === false ? true : false;
  applyEditorPreferences();
  persistUIPrefs({ editorWrap: uiPrefsCache.editorWrap });
}

function setEditorTabSize(size) {
  const n = Number(size);
  if (![2, 4, 8].includes(n)) return;
  uiPrefsCache.editorTabSize = n;
  applyEditorPreferences();
  persistUIPrefs({ editorTabSize: n });
}

function toggleEditorSplitDirection() {
  uiPrefsCache.editorSplitDir = uiPrefsCache.editorSplitDir === "vertical" ? "horizontal" : "vertical";
  applyEditorSplitPreference();
  persistUIPrefs({ editorSplitDir: uiPrefsCache.editorSplitDir });
}

function toggleCodeLineNumbers() {
  uiPrefsCache.codeLineNumbers = !uiPrefsCache.codeLineNumbers;
  applyEditorPreferences();
  applyCodeLineNumbers();
  persistUIPrefs({ codeLineNumbers: !!uiPrefsCache.codeLineNumbers });
}

function toggleTypewriterMode() {
  uiPrefsCache.typewriterMode = !uiPrefsCache.typewriterMode;
  applyEditorPreferences();
  persistUIPrefs({ typewriterMode: !!uiPrefsCache.typewriterMode });
  if (uiPrefsCache.typewriterMode) maybeApplyTypewriter(true);
  showToast(uiPrefsCache.typewriterMode ? "✓ 打字机模式已开启（光标保持在编辑区中部）" : "已关闭打字机模式");
}

function toggleFocusParagraphMode() {
  uiPrefsCache.focusParagraph = !uiPrefsCache.focusParagraph;
  applyEditorPreferences();
  applyFocusParagraph();
  persistUIPrefs({ focusParagraph: !!uiPrefsCache.focusParagraph });
  showToast(uiPrefsCache.focusParagraph ? "✓ 专注段落已开启（预览仅高亮当前章节，Esc 或偏好菜单退出）" : "已关闭专注段落");
}

// --- Code line numbers ---

function applyCodeLineNumbers() {
  const root = document.getElementById("content");
  if (!root) return;
  const enabled = !!uiPrefsCache.codeLineNumbers;
  root.querySelectorAll("pre").forEach(pre => {
    const existing = pre.querySelector(":scope > .code-line-gutter");
    if (!enabled || pre.classList.contains("wrap-code")) {
      if (existing) existing.remove();
      pre.classList.remove("has-line-numbers");
      return;
    }
    if (existing || pre.closest(".mermaid")) return;
    const count = countCodeLines(pre.textContent || "");
    const nums = [];
    for (let i = 1; i <= count; i++) nums.push(String(i));
    pre.classList.add("has-line-numbers");
    const span = document.createElement("span");
    span.className = "code-line-gutter";
    span.setAttribute("aria-hidden", "true");
    span.textContent = nums.join("\n");
    pre.insertBefore(span, pre.firstChild);
  });
}

// --- Writing focus & typewriter (rAF-driven, event-triggered) ---

let focusParaRaf = 0;

function scheduleWritingFocus() {
  if (!uiPrefsCache.focusParagraph && document.querySelector(".focus-dim") === null) return;
  if (focusParaRaf) return;
  focusParaRaf = requestAnimationFrame(() => {
    focusParaRaf = 0;
    applyFocusParagraph();
  });
}

function applyFocusParagraph() {
  const root = document.getElementById("content");
  if (!root) return;
  root.querySelectorAll(".focus-dim").forEach(el => el.classList.remove("focus-dim"));
  if (!uiPrefsCache.focusParagraph || !isEditorOpen) return;

  const textarea = document.getElementById("editor-textarea");
  if (!textarea) return;
  const upto = textarea.value.slice(0, textarea.selectionStart);
  const line = upto.split("\n").length - 1;
  const anchors = refreshEditorAnchors(textarea.value);
  let currentId = null;
  let nextId = null;
  for (const a of anchors) {
    if (a.line <= line) currentId = a.id; else { nextId = a.id; break; }
  }

  let inRange = currentId === null; // before first heading: focus intro blocks
  const blocks = Array.from(root.children).filter(el => !el.classList.contains("print-doc-header"));
  for (const el of blocks) {
    if (currentId !== null && el.id === currentId) inRange = true;
    if (nextId !== null && el.id === nextId) inRange = false;
    if (!inRange) el.classList.add("focus-dim");
  }
}

function maybeApplyTypewriter(force = false) {
  if (!uiPrefsCache.typewriterMode || !isEditorOpen) return;
  const ta = document.getElementById("editor-textarea");
  if (!ta) return;
  const line = ta.value.slice(0, ta.selectionStart).split("\n").length - 1;
  const lh = editorLineHeightPx(ta);
  const target = computeTypewriterScroll(line, lh, ta.clientHeight);
  setProgrammaticScroll(ta, "editor", target);
}

// --- Speech synthesis (select -> selection; else editor or rendered text) ---

let lastSpokenText = "";

function toggleSpeakDocument() {
  if (!("speechSynthesis" in window)) {
    showToast("⚠️ 当前环境不支持语音朗读");
    return;
  }
  const synth = window.speechSynthesis;
  if (synth.speaking || synth.pending) {
    synth.cancel();
    showToast("⏹ 已停止朗读");
    return;
  }
  const ta = document.getElementById("editor-textarea");
  let text = "";
  if (isEditorOpen && ta) {
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
    text = sel || ta.value.trim();
  } else {
    const content = document.getElementById("content");
    text = content ? content.innerText.trim() : "";
  }
  if (!text) {
    showToast("⚠️ 没有可朗读的内容");
    return;
  }
  if (text.length > 20000) text = text.slice(0, 20000);
  lastSpokenText = text;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "zh-CN";
  utter.rate = 1;
  utter.onend = () => { if (lastSpokenText === text) lastSpokenText = ""; };
  synth.speak(utter);
  showToast("🔊 开始朗读（再次点击按钮或菜单项停止）");
}

// --- Release guide (first run / post-upgrade tour) ---

function buildReleaseGuideMarkdown(ver) {
  const version = ver || "新版本";
  return [
    `# ✨ 欢迎使用 Go Markdown Reader ${version}`,
    "",
    "> 这是一份自动生成的导览页，不会占用你的磁盘空间，关闭标签即可。",
    "",
    "## 本次新亮点",
    "",
    "- **📁 文件树工作区**：侧栏「文件」里切换到「文件树」，点「📂 文件夹」选择任意项目目录，子目录随点随展开。",
    "- **🕘 本地历史版本**：每次 `Ctrl+S` 自动留一份快照（最多 30 份，相同内容不重复），点预览区「🕘 历史」随时回滚。",
    "- **📌 标签固定与拖拽排序**：右键标签可固定常用文档（固定标签不会被“关闭其他”批量关掉），标签可直接拖动换顺序。",
    "- **⚙ 编辑器偏好**：软换行开关、Tab 宽度（2/4/8）、左右 / 上下分屏、代码块行号、打字机模式（光标自动居中）。",
    "- **🎯 专注段落与朗读**：专注段落会淡化预览中其他章节；`🔊 朗读` 调用系统语音朗读选中文字或全文。",
    "- **🔍 搜索增强与编码感知**：正则 / 大小写 / 全词搜索、跨文件搜索、GBK / UTF-16 按原编码保存、图片直接粘贴进编辑器。",
    "",
    "## 常用姿势",
    "",
    "| 操作 | 快捷键 / 位置 |",
    "| :--- | :--- |",
    "| 新建空白标签 / 打开文档 | `Ctrl+N` / `Ctrl+O` |",
    "| 阅读 → 分屏 → 纯编辑 | `Ctrl+E` 循环切换 |",
    "| 源码查找替换 | `Ctrl+H`（编辑模式下） |",
    "| 命令面板（找全部功能） | `Ctrl+K` |",
    "| 命令行直达某行 | `go-md-reader.exe note.md --goto 12:3 --edit` |",
    "",
    "## 便携手册",
    "",
    "想要完全绿色运行？在 `go-md-reader.exe` 旁边放一个空的 `portable.flag` 文件即可，所有草稿、历史、配置都会存到同目录的 `data/` 文件夹里。",
    "",
    "---",
    "祝你写得顺手！"
  ].join("\n");
}

async function openReleaseGuideTab() {
  closeAllDropdowns();
  let ver = "v2.7.7";
  try {
    const cfg = await rpcCall("ota.config.get");
    if (cfg && cfg.currentVersion) ver = cfg.currentVersion;
  } catch (e) {}
  const md = buildReleaseGuideMarkdown(ver);
  try {
    if (typeof stashActiveTabState === "function") stashActiveTabState();
    await rpcCall("doc.open", { mode: "content", name: `✨ 新功能导览 ${ver}.md`, content: md });
    isEditorOpen = false;
    if (typeof applyEditorLayout === "function") applyEditorLayout();
    await loadFile(false);
  } catch (err) {
    showToast("❌ 打开导览失败: " + err.message);
  }
}

// Called on startup after session/CLI handling: show guide on first run or upgrade
// when the user did not explicitly open a file or pass CLI flags.
async function maybeShowReleaseGuide(opts = {}) {
  try {
    const cfg = await rpcCall("ota.config.get");
    const ver = (cfg && cfg.currentVersion) || "";
    if (!ver) return;
    const lastVer = uiPrefsCache.lastRunVersion || "";
    uiPrefsCache.lastRunVersion = ver;
    persistUIPrefs({ lastRunVersion: ver });
    const sp = new URLSearchParams(window.location ? window.location.search : "");
    const hasQuery = ["new", "edit", "goto", "find", "zoom"].some(k => sp.has(k));
    const currentHasRealDoc = !!(currentDocData && currentDocData.hasFile && !(currentDocData.isMemory && /^✨/.test(currentDocData.filename || "")));
    if (opts.restored || hasQuery || currentHasRealDoc) return;
    if (!lastVer || lastVer !== ver) {
      await openReleaseGuideTab();
    }
  } catch (e) {}
}
