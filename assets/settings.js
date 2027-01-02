// Document Stats Modal
function showStatsModal() {
  if (!currentDocData || !currentDocData.hasFile) return;

  const modal = document.getElementById("stats-modal");
  document.getElementById("stat-words").textContent = (currentDocData.wordCount || 0).toLocaleString();
  document.getElementById("stat-read-time").textContent = `${Math.max(1, Math.round((currentDocData.wordCount || 0) / 350))} 分钟`;
  document.getElementById("stat-lines").textContent = (currentDocData.lineCount || 0).toLocaleString();

  const sizeKB = currentDocData.fileSize ? (currentDocData.fileSize / 1024).toFixed(1) : "0";
  document.getElementById("stat-size").textContent = `${sizeKB} KB`;
  document.getElementById("stat-headings").textContent = (currentDocData.toc || []).length;
  document.getElementById("stat-mtime").textContent = currentDocData.modTime || "-";
  document.getElementById("stat-path").textContent = currentDocData.filepath || "-";

  modal.classList.add("show");
}

function closeStatsModal(e) {
  if (e && e.target !== e.currentTarget && !e.target.classList.contains("stats-card-close")) return;
  const modal = document.getElementById("stats-modal");
  if (modal) modal.classList.remove("show");
}

// File Associations & Notepad Replacement Settings Modal
let currentAssocCatalog = [];
let currentNotepadReplaced = false;

function renderNotepadStatus(st) {
  const txtEl = document.getElementById("notepad-status-text");
  const btn = document.getElementById("btn-notepad-toggle");
  currentNotepadReplaced = !!(st && st.replaced);
  if (!txtEl || !btn) return;

  if (currentNotepadReplaced) {
    txtEl.textContent = "✓ 已设为默认记事本，点击右侧可恢复原样";
    txtEl.style.color = "#10b981";
    btn.textContent = "🔄 恢复原样";
    btn.className = "btn";
  } else {
    txtEl.textContent = "未设置（当前使用系统记事本）";
    txtEl.style.color = "var(--text-muted)";
    btn.textContent = "📝 设为默认记事本";
    btn.className = "btn btn-primary";
  }
}

async function toggleNotepadReplacement() {
  const btn = document.getElementById("btn-notepad-toggle");
  const wantReplace = !currentNotepadReplaced;
  if (wantReplace) {
    const choice = await showConfirmDialog({
      title: "设为默认记事本",
      message: "将用本软件替代系统记事本（需要管理员权限），随时可恢复原样。",
      buttons: [
        { id: "ok", label: "确定", variant: "primary" },
        { id: "cancel", label: "取消" }
      ]
    });
    if (choice !== "ok") return;
  }
  if (btn) btn.disabled = true;
  try {
    const data = await rpcCall("assoc.notepad.set", { replace: wantReplace });
    renderNotepadStatus(data.status);
    showToast(wantReplace ? "✓ 已设为默认记事本" : "✓ 已恢复系统记事本");
  } catch (err) {
    showToast("❌ 设置失败: " + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function showAssocModal() {
  const modal = document.getElementById("assoc-modal");
  const container = document.getElementById("assoc-list-container");
  const ctxCheckbox = document.getElementById("assoc-ctx-menu");
  if (!modal || !container) return;

  try {
    const [data, trayData, npData] = await Promise.all([
      rpcCall("assoc.get"),
      rpcCall("tray.get"),
      rpcCall("assoc.notepad.get")
    ]);
    currentAssocCatalog = data.extensions || [];
    ctxCheckbox.checked = !!data.contextMenu;

    const minTrayCb = document.getElementById("pref-minimize-tray");
    if (minTrayCb && trayData) {
      minTrayCb.checked = !!trayData.minimizeToTray;
    }

    if (npData && npData.status) {
      renderNotepadStatus(npData.status);
    }

    container.innerHTML = currentAssocCatalog.map(item => `
      <label class="stats-item choice-card">
        <input type="checkbox" class="assoc-ext-cb" value="${escapeHtml(item.ext)}" data-cat="${escapeHtml(item.category)}" ${item.isAssociated ? "checked" : ""}>
        <div style="overflow:hidden;">
          <div class="choice-title">${escapeHtml(item.ext)}</div>
          <div class="choice-desc">${escapeHtml(item.name)}</div>
        </div>
      </label>
    `).join("");

    modal.classList.add("show");
  } catch (err) {
    showToast("❌ 获取系统关联状态失败: " + err.message);
  }
}

function closeAssocModal(e) {
  if (e && e.target !== e.currentTarget && !e.target.classList.contains("stats-card-close")) return;
  const modal = document.getElementById("assoc-modal");
  if (modal) modal.classList.remove("show");
}

function selectAssocPreset(mode) {
  document.querySelectorAll(".assoc-ext-cb").forEach(cb => {
    const ext = cb.value;
    const cat = cb.getAttribute("data-cat");
    if (mode === "none") {
      cb.checked = false;
    } else if (mode === "recommended") {
      cb.checked = (ext === ".md" || ext === ".markdown" || ext === ".txt");
    } else if (mode === "all") {
      cb.checked = (cat !== "office");
    }
  });
}

async function saveAssocSettings() {
  const selectedExts = Array.from(document.querySelectorAll(".assoc-ext-cb:checked")).map(cb => cb.value);
  const contextMenu = document.getElementById("assoc-ctx-menu").checked;
  const minTrayCb = document.getElementById("pref-minimize-tray");
  const minimizeToTray = minTrayCb ? minTrayCb.checked : true;

  try {
    await Promise.all([
      rpcCall("assoc.apply", { extensions: selectedExts, contextMenu }),
      rpcCall("tray.set", { minimizeToTray })
    ]);
    closeAssocModal();
    showToast("✓ 设置已保存");
  } catch (err) {
    showToast("❌ 保存失败: " + err.message);
  }
}

// Online Update Management (with real percentage progress & idempotent guards)
let otaCheckInFlight = false;
let otaDownloadInFlight = false;
let otaApplyInFlight = false;
let otaKnownTotalBytes = 0;

function formatBytesMB(bytes) {
  if (!bytes || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function resetOTAProgress() {
  otaKnownTotalBytes = 0;
  const wrap = document.getElementById("ota-progress-wrap");
  const fill = document.getElementById("ota-progress-fill");
  const track = document.getElementById("ota-progress-track");
  const phaseEl = document.getElementById("ota-progress-phase");
  const statsEl = document.getElementById("ota-progress-stats");
  if (wrap) wrap.style.display = "none";
  if (fill) {
    fill.classList.remove("done", "indeterminate");
    fill.style.width = "0%";
  }
  if (track) track.setAttribute("aria-valuenow", "0");
  if (phaseEl) phaseEl.textContent = "准备下载...";
  if (statsEl) statsEl.textContent = "0%";
}

function renderOTAProgress(progress) {
  if (!progress) return;
  const wrap = document.getElementById("ota-progress-wrap");
  const fill = document.getElementById("ota-progress-fill");
  const track = document.getElementById("ota-progress-track");
  const phaseEl = document.getElementById("ota-progress-phase");
  const statsEl = document.getElementById("ota-progress-stats");
  if (!wrap || !fill || !phaseEl || !statsEl) return;

  wrap.style.display = "block";
  const pct = typeof progress.percent === "number" ? progress.percent : -1;
  const downloaded = progress.bytesDownloaded || 0;
  if (progress.totalBytes && progress.totalBytes > 0) {
    otaKnownTotalBytes = progress.totalBytes;
  }
  const total = (progress.totalBytes && progress.totalBytes > 0) ? progress.totalBytes : otaKnownTotalBytes;

  fill.classList.remove("done", "indeterminate");

  if (progress.phase === "ready") {
    fill.classList.add("done");
    fill.style.width = "100%";
    if (track) track.setAttribute("aria-valuenow", "100");
    phaseEl.textContent = "下载完成 ✓";
    statsEl.textContent = total > 0 ? `100% (${formatBytesMB(total)})` : "100%";
    return;
  }

  if (progress.phase === "verifying") {
    fill.style.width = "100%";
    if (track) track.setAttribute("aria-valuenow", "100");
    phaseEl.textContent = "校验文件中...";
    statsEl.textContent = total > 0 ? `100% (${formatBytesMB(downloaded)})` : "100%";
    return;
  }

  if (progress.phase === "error") {
    phaseEl.textContent = "下载中断，可重试";
    statsEl.textContent = pct >= 0 ? `${pct}%` : formatBytesMB(downloaded);
    return;
  }

  phaseEl.textContent = "下载中...";
  if (pct >= 0 && total > 0) {
    const clamped = Math.max(0, Math.min(100, pct));
    fill.style.width = `${clamped}%`;
    if (track) track.setAttribute("aria-valuenow", String(clamped));
    statsEl.textContent = `${clamped}% (${formatBytesMB(downloaded)} / ${formatBytesMB(total)})`;
  } else {
    fill.classList.add("indeterminate");
    if (track) track.removeAttribute("aria-valuenow");
    statsEl.textContent = formatBytesMB(downloaded);
  }
}

function showStagedReadyUI(st) {
  const applyBtn = document.getElementById("btn-ota-apply");
  const dlBtn = document.getElementById("btn-ota-download");
  const assetInfoEl = document.getElementById("ota-asset-info");
  if (assetInfoEl) {
    assetInfoEl.textContent = `已就绪: ${st.assetName}`;
  }
  if (dlBtn) dlBtn.style.display = "none";
  if (applyBtn) applyBtn.style.display = "inline-flex";
}

async function showOTAModal() {
  const modal = document.getElementById("ota-modal");
  if (!modal) return;

  try {
    const cfg = await rpcCall("ota.config.get");
    applyOTAConfigToUI(cfg);
  } catch (e) {}
  modal.classList.add("show");
}

function applyOTAConfigToUI(cfg) {
  const verEl = document.getElementById("ota-current-ver");
  if (verEl) verEl.textContent = (cfg && cfg.currentVersion) || "-";
  const preEl = document.getElementById("ota-prerelease");
  if (preEl) preEl.checked = !!(cfg && cfg.includePrerelease);
}

function closeOTAModal(e) {
  if (e && e.target !== e.currentTarget && !e.target.classList.contains("stats-card-close")) return;
  const modal = document.getElementById("ota-modal");
  if (modal) modal.classList.remove("show");
}

async function saveOTAPrerelease() {
  const preEl = document.getElementById("ota-prerelease");
  const includePrerelease = !!(preEl && preEl.checked);
  try {
    const data = await rpcCall("ota.config.save", { includePrerelease });
    applyOTAConfigToUI(data.config);
    return true;
  } catch (err) {
    showToast("❌ 保存更新偏好失败: " + err.message);
    return false;
  }
}

async function checkOTAUpdate() {
  if (otaCheckInFlight || otaDownloadInFlight) return;
  otaCheckInFlight = true;

  const btn = document.getElementById("btn-ota-check");
  const resultBox = document.getElementById("ota-result-box");
  const statusLine = document.getElementById("ota-status-line");
  const notesEl = document.getElementById("ota-release-notes");
  const assetInfoEl = document.getElementById("ota-asset-info");
  const dlBtn = document.getElementById("btn-ota-download");
  const applyBtn = document.getElementById("btn-ota-apply");

  btn.disabled = true;
  btn.textContent = "⏳ 检查中...";
  dlBtn.style.display = "none";
  applyBtn.style.display = "none";
  resetOTAProgress();

  try {
    const saved = await saveOTAPrerelease();
    if (!saved) return;

    const data = await rpcCall("ota.check");
    resultBox.style.display = "block";

    const r = data.result;
    notesEl.style.display = r.releaseNotes ? "block" : "none";
    notesEl.textContent = r.releaseNotes || "";

    if (r.hasUpdate) {
      statusLine.textContent = `🎉 发现新版本: ${r.latestVersion}`;
      statusLine.style.color = "#10b981";
      if (data.staged) {
        renderOTAProgress({
          phase: "ready",
          percent: 100,
          bytesDownloaded: r.asset ? r.asset.size : 0,
          totalBytes: r.asset ? r.asset.size : 0,
          reusedCache: true
        });
        showStagedReadyUI(data.staged);
      } else if (r.asset) {
        const mb = (r.asset.size / (1024 * 1024)).toFixed(2);
        assetInfoEl.textContent = `安装包: ${r.asset.name} (${mb} MB)`;
        dlBtn.style.display = "inline-flex";
      } else {
        assetInfoEl.textContent = "该版本暂无可用安装包";
      }
    } else {
      statusLine.textContent = `✓ 已是最新版本 (${r.currentVersion})`;
      statusLine.style.color = "var(--text-main)";
      assetInfoEl.textContent = "";
    }
  } catch (err) {
    resultBox.style.display = "block";
    statusLine.textContent = "❌ 检查失败: " + err.message;
    statusLine.style.color = "#ef4444";
    notesEl.style.display = "none";
    assetInfoEl.textContent = "";
  } finally {
    otaCheckInFlight = false;
    btn.disabled = false;
    btn.textContent = "🔍 检查更新";
  }
}

async function downloadOTAUpdate() {
  if (otaDownloadInFlight || otaApplyInFlight) return;
  otaDownloadInFlight = true;

  const dlBtn = document.getElementById("btn-ota-download");
  const checkBtn = document.getElementById("btn-ota-check");
  const applyBtn = document.getElementById("btn-ota-apply");

  dlBtn.disabled = true;
  if (checkBtn) checkBtn.disabled = true;
  dlBtn.textContent = "⏳ 下载中...";
  renderOTAProgress({ phase: "downloading", percent: 0, bytesDownloaded: 0, totalBytes: 0 });

  try {
    const data = await rpcCall("ota.download");
    const st = data.staged;
    renderOTAProgress({ phase: "ready", percent: 100, reusedCache: !!st.reusedCache });
    showStagedReadyUI(st);
    showToast("✓ 安装包已就绪，点击即可更新重启");
  } catch (err) {
    renderOTAProgress({ phase: "error", percent: 0, bytesDownloaded: 0, totalBytes: 0 });
    showToast("❌ 下载失败: " + err.message);
  } finally {
    otaDownloadInFlight = false;
    dlBtn.disabled = false;
    if (checkBtn) checkBtn.disabled = false;
    dlBtn.textContent = "⬇️ 下载更新";
    if (applyBtn && applyBtn.style.display !== "none") {
      dlBtn.style.display = "none";
    }
  }
}

async function applyOTAUpdate() {
  if (otaApplyInFlight) return;
  otaApplyInFlight = true;

  const applyBtn = document.getElementById("btn-ota-apply");
  applyBtn.disabled = true;
  applyBtn.textContent = "⏳ 正在重启...";
  try {
    await rpcCall("ota.apply");
  } catch (err) {
    otaApplyInFlight = false;
    showToast("❌ 更新失败: " + err.message);
    applyBtn.disabled = false;
    applyBtn.textContent = "🚀 立即更新并重启";
  }
}

const systemThemeQuery = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
if (systemThemeQuery && typeof systemThemeQuery.addEventListener === "function") {
  systemThemeQuery.addEventListener("change", () => {
    if ((uiPrefsCache.theme || "light") === "system") {
      applyNativeWindowTheme("system");
      if (typeof rerenderMermaidForTheme === "function") {
        rerenderMermaidForTheme();
      }
    }
  });
}

function isEffectiveDarkTheme(themeId) {
  if (themeId === "dark" || themeId === "nord") return true;
  if (themeId === "system") {
    return !!(systemThemeQuery && systemThemeQuery.matches);
  }
  return false;
}

function applyNativeWindowTheme(themeId) {
  const isDark = isEffectiveDarkTheme(themeId);
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.content = themeId === "system" ? "light dark" : (isDark ? "dark" : "light");
  }
  if (typeof window.__winSetThemeDark === "function") {
    window.__winSetThemeDark(isDark);
  }
}

function updateAppearanceControlsUI() {
  const activeTheme = uiPrefsCache.theme || "light";
  const activeFont = uiPrefsCache.fontFamily || "sans";
  const activeWidth = uiPrefsCache.contentWidth || "standard";

  document.querySelectorAll(".theme-swatch-btn[data-theme-id]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-theme-id") === activeTheme);
  });
  document.querySelectorAll(".appearance-seg-btn[data-font-id]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-font-id") === activeFont);
  });
  document.querySelectorAll(".appearance-seg-btn[data-width-id]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-width-id") === activeWidth);
  });
  const activeTabTitle = uiPrefsCache.tabTitleMode === "heading" ? "heading" : "filename";
  document.querySelectorAll(".appearance-seg-btn[data-tabtitle-id]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-tabtitle-id") === activeTabTitle);
  });
}

async function initReadingPrefs(preloaded) {
  // Apply URL launch hints synchronously before awaiting disk RPC so sidebar/theme never jump.
  if (typeof window !== "undefined" && window.__gmrBootHints) {
    const bh = window.__gmrBootHints;
    uiPrefsCache.theme = bh.theme;
    uiPrefsCache.sidebarHidden = !!bh.sidebarHidden;
    setTheme(bh.theme, false);
    const sideEl = document.getElementById("sidebar");
    if (sideEl) sideEl.classList.toggle("hidden", !!bh.sidebarHidden);
    const sbBtn = document.getElementById("sidebar-btn");
    if (sbBtn) {
      sbBtn.setAttribute("aria-pressed", String(!bh.sidebarHidden));
      sbBtn.classList.toggle("active", !bh.sidebarHidden);
    }
  }
  try {
    const data = preloaded ? await preloaded : await rpcCall("prefs.get");
    if (data) uiPrefsCache = { ...uiPrefsCache, ...data };
  } catch (e) {}

  setTheme(uiPrefsCache.theme || "light", false);
  setFontFamily(uiPrefsCache.fontFamily || "sans", false);
  setContentWidth(uiPrefsCache.contentWidth || "standard", false);
  setTabTitleMode(uiPrefsCache.tabTitleMode || "filename", false);

  const savedFont = uiPrefsCache.fontSize || 16;
  if (savedFont >= 12 && savedFont <= 26) {
    currentFontSize = savedFont;
    document.documentElement.style.setProperty("--content-font-size", `${currentFontSize}px`);
  }
  updateFontSizeLabel();

  const sidebar = document.getElementById("sidebar");
  const sidebarBtn = document.getElementById("sidebar-btn");
  if (sidebar && uiPrefsCache.sidebarHidden) {
    sidebar.classList.add("hidden");
  }
  if (sidebarBtn) {
    const isVisible = !uiPrefsCache.sidebarHidden;
    sidebarBtn.setAttribute("aria-pressed", String(isVisible));
    sidebarBtn.classList.toggle("active", isVisible);
  }
  applySidebarWidth(uiPrefsCache.sidebarWidth || 292, false);
}

function applySidebarWidth(px, save = false) {
  const w = Math.max(200, Math.min(520, Math.round(Number(px) || 292)));
  document.documentElement.style.setProperty("--sidebar-width", `${w}px`);
  uiPrefsCache.sidebarWidth = w;
  if (save) {
    persistUIPrefs({ sidebarWidth: w });
  }
}

function initSidebarResizer() {
  const resizer = document.getElementById("sidebar-resizer");
  const sidebar = document.getElementById("sidebar");
  if (!resizer || !sidebar) return;

  resizer.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizer.classList.add("dragging");
    sidebar.classList.add("resizing");
    document.body.style.cursor = "col-resize";

    const onMove = (ev) => {
      applySidebarWidth(ev.clientX, false);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      resizer.classList.remove("dragging");
      sidebar.classList.remove("resizing");
      document.body.style.cursor = "";
      applySidebarWidth(uiPrefsCache.sidebarWidth, true);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  resizer.addEventListener("dblclick", () => {
    applySidebarWidth(292, true);
    showToast("✓ 已重置侧栏宽度");
  });
}

function showShortcutsModal() {
  const modal = document.getElementById("shortcuts-modal");
  if (modal) modal.classList.add("show");
}

function closeShortcutsModal(e) {
  if (e && e.target !== e.currentTarget && !e.target.classList.contains("stats-card-close")) return;
  const modal = document.getElementById("shortcuts-modal");
  if (modal) modal.classList.remove("show");
}

function toggleZenMode(force) {
  const next = typeof force === "boolean" ? force : !document.body.classList.contains("zen-mode");
  document.body.classList.toggle("zen-mode", next);
  if (next) {
    closeAllDropdowns();
    showToast("🧘 已进入专注阅读（鼠标移至顶部唤出工具栏，按 F11 退出）");
  }
}

let cmdPaletteFiltered = [];
let cmdPaletteActiveIdx = 0;

function buildCommandPaletteItems() {
  const items = [
    { id: "open", title: "📂 打开文档", keywords: "open file dakai", hint: "Ctrl+O", run: () => openFileDialog() },
    { id: "new", title: "📝 新建空白标签", keywords: "new blank tab xinjian biaoqian", hint: "Ctrl+N", run: () => newBlankTab() },
    { id: "sidebar", title: "📑 展开 / 收起侧栏", keywords: "sidebar outline celiang dagang", hint: "Ctrl+B", run: () => toggleSidebar() },
    { id: "editor", title: "✏️ 编辑 / 源码分屏", keywords: "edit markdown bianji", hint: "Ctrl+E", run: () => toggleEditor() },
    { id: "format", title: "✨ 一键自动排版", keywords: "format paiban", hint: "Ctrl+Shift+F", run: () => autoFormatDocument() },
    { id: "search", title: "🔍 页内查找文字", keywords: "find search sousuo", hint: "Ctrl+F", run: () => toggleSearch() },
    { id: "zen", title: "🧘 专注阅读模式", keywords: "zen focus zhuanzhu", hint: "F11", run: () => toggleZenMode() },
    { id: "openFolder", title: "📁 打开文件夹工作区（文件树）", keywords: "folder tree workspace wenjianjia gongzuqu", hint: "侧栏", run: () => openWorkspaceFolder() },
    { id: "history", title: "🕘 本地历史版本（回滚）", keywords: "history version snapshot lishi huigun", hint: "最多30份", run: () => showHistoryModal() },
    { id: "pinTab", title: "📌 固定 / 取消固定当前标签", keywords: "pin tab ding gu", hint: "标签", run: () => activeTabId && toggleTabPin(activeTabId) },
    { id: "wrap", title: "↩️ 切换编辑器软换行", keywords: "wrap soft ruanhuanhang", hint: "偏好", run: () => toggleEditorWrap() },
    { id: "splitDir", title: "↕️ 切换左右 / 上下分屏", keywords: "vertical split fensping shangxia", hint: "偏好", run: () => toggleEditorSplitDirection() },
    { id: "codeLines", title: "#️⃣ 切换代码块行号显示", keywords: "line numbers hanghao", hint: "偏好", run: () => toggleCodeLineNumbers() },
    { id: "typewriter", title: "⌨️ 打字机模式（光标居中）", keywords: "typewriter daziji", hint: "偏好", run: () => toggleTypewriterMode() },
    { id: "focusPara", title: "🎯 专注段落（淡化其他章节）", keywords: "focus paragraph zhuanzhu duanluo", hint: "偏好", run: () => toggleFocusParagraphMode() },
    { id: "speak", title: "🔊 朗读选中文字 / 全文（再次执行停止）", keywords: "tts speak read aloud langdu", hint: "语音", run: () => toggleSpeakDocument() },
    { id: "guide", title: "✨ 打开新功能导览", keywords: "guide tour welcome daolan xin gongneng", hint: "帮助", run: () => openReleaseGuideTab() },
    { id: "save", title: "💾 保存当前修改", keywords: "save baocun", hint: "Ctrl+S", run: () => saveCurrentContent() },
    { id: "saveAs", title: "💾 另存为 Markdown", keywords: "save as lingcunwei", hint: ".md", run: () => saveAsMarkdown() },
    { id: "exportHtml", title: "🌐 导出独立网页 (.html)", keywords: "export html daochu", hint: ".html", run: () => exportStandaloneHTML() },
    { id: "print", title: "🖨️ 打印 / 存为 PDF", keywords: "print pdf dayin", hint: "Ctrl+P", run: () => triggerPrint() },
    { id: "reload", title: "🔄 刷新当前文档", keywords: "reload shuaxin", hint: "F5", run: () => loadFile(true) },
    { id: "themeNext", title: "🎨 切换下一套皮肤", keywords: "theme skin pifu zhuti", hint: "外观", run: () => cycleTheme() },
    { id: "widthWide", title: "↔️ 宽屏 / 标准宽度切换", keywords: "wide kuangping", hint: "外观", run: () => setContentWidth(uiPrefsCache.contentWidth === "wide" ? "standard" : "wide", true) },
    { id: "fontSerif", title: "🔤 切换正文字体（黑体 / 衬线）", keywords: "font serif ziti", hint: "外观", run: () => setFontFamily(uiPrefsCache.fontFamily === "serif" ? "sans" : "serif", true) },
    { id: "tabTitleMode", title: "🏷️ 切换标签标题显示（文件名 / 首个 H1 标题）", keywords: "tab title heading h1 biaoti biaoqian", hint: "外观", run: () => setTabTitleMode(uiPrefsCache.tabTitleMode === "heading" ? "filename" : "heading", true) },
    { id: "addons", title: "🧩 扩展功能（KaTeX / Mermaid）", keywords: "addon katex mermaid kuozhan", hint: "设置", run: () => showAddonsModal() },
    { id: "assoc", title: "⚙️ 默认打开方式与记事本", keywords: "assoc notepad guanlian", hint: "设置", run: () => showAssocModal() },
    { id: "ota", title: "☁️ 检查更新", keywords: "update ota gengxin", hint: "设置", run: () => showOTAModal() },
    { id: "shortcuts", title: "⌨️ 快捷键说明", keywords: "shortcuts help kuaijiejian", hint: "?", run: () => showShortcutsModal() }
  ];

  THEMES.forEach(t => {
    items.push({
      id: "theme-" + t.id,
      title: `切换皮肤：${t.label}`,
      keywords: `theme pifu ${t.id} ${t.label}`,
      hint: "皮肤",
      run: () => setTheme(t.id, true)
    });
  });

  const recent = Array.isArray(uiPrefsCache.recentFiles) ? uiPrefsCache.recentFiles : [];
  recent.forEach(r => {
    items.push({
      id: "recent-" + r.path,
      title: `📄 打开最近：${r.name}`,
      keywords: `recent ${r.name} ${r.path}`,
      hint: "最近文档",
      run: () => openRecentPath(r.path)
    });
  });

  return items;
}

function showCommandPalette() {
  closeAllDropdowns();
  const modal = document.getElementById("cmd-modal");
  const input = document.getElementById("cmd-input");
  if (!modal || !input) return;

  if (!input.dataset.cmdKeyBound) {
    input.dataset.cmdKeyBound = "1";
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (cmdPaletteFiltered.length > 0) {
          cmdPaletteActiveIdx = (cmdPaletteActiveIdx + 1) % cmdPaletteFiltered.length;
          renderCommandPaletteList();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (cmdPaletteFiltered.length > 0) {
          cmdPaletteActiveIdx = (cmdPaletteActiveIdx - 1 + cmdPaletteFiltered.length) % cmdPaletteFiltered.length;
          renderCommandPaletteList();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = cmdPaletteFiltered[cmdPaletteActiveIdx];
        if (item) {
          closeCommandPalette();
          item.run();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }

  input.value = "";
  handleCommandInput("");
  modal.classList.add("show");
  input.focus();
}

function closeCommandPalette(e) {
  if (e && e.target !== e.currentTarget) return;
  const modal = document.getElementById("cmd-modal");
  if (modal) modal.classList.remove("show");
}

function handleCommandInput(query) {
  cmdPaletteFiltered = filterCommandItems(buildCommandPaletteItems(), query).slice(0, 12);
  cmdPaletteActiveIdx = 0;
  renderCommandPaletteList();
}

function renderCommandPaletteList() {
  const listEl = document.getElementById("cmd-list");
  if (!listEl) return;
  if (cmdPaletteFiltered.length === 0) {
    listEl.innerHTML = `<li style="padding:14px; text-align:center; font-size:12px; color:var(--text-muted);">未找到匹配的命令或文档</li>`;
    return;
  }
  listEl.innerHTML = "";
  cmdPaletteFiltered.forEach((it, idx) => {
    const li = document.createElement("li");
    li.className = "cmd-item" + (idx === cmdPaletteActiveIdx ? " active" : "");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(idx === cmdPaletteActiveIdx));
    const titleSpan = document.createElement("span");
    titleSpan.textContent = it.title;
    const hintSpan = document.createElement("span");
    hintSpan.className = "cmd-item-hint";
    hintSpan.textContent = it.hint || "";
    li.appendChild(titleSpan);
    li.appendChild(hintSpan);
    li.addEventListener("click", () => {
      closeCommandPalette();
      it.run();
    });
    listEl.appendChild(li);
  });
  const activeEl = listEl.querySelector(".cmd-item.active");
  if (activeEl && typeof activeEl.scrollIntoView === "function") {
    activeEl.scrollIntoView({ block: "nearest" });
  }
}

function toggleSidebar() {
  const sidebar = document.getElementById("sidebar");
  const sidebarBtn = document.getElementById("sidebar-btn");
  const isHidden = sidebar.classList.toggle("hidden");
  if (sidebarBtn) {
    sidebarBtn.setAttribute("aria-pressed", String(!isHidden));
    sidebarBtn.classList.toggle("active", !isHidden);
  }
  uiPrefsCache.sidebarHidden = isHidden;
  persistUIPrefs({ sidebarHidden: isHidden });
}

function applyWideMode(isWide, isAuto = false) {
  autoWideModeApplied = isAuto && isWide;
  const widthPreset = isWide ? "wide" : (uiPrefsCache.contentWidth === "narrow" ? "narrow" : "standard");
  document.documentElement.setAttribute("data-width", widthPreset);
  document.body.classList.toggle("wide-mode", isWide);
}

function setTabTitleMode(mode, save = true) {
  const val = mode === "heading" ? "heading" : "filename";
  uiPrefsCache.tabTitleMode = val;
  if (save) {
    persistUIPrefs({ tabTitleMode: val });
  }
  updateAppearanceControlsUI();
  if (typeof renderTabBar === "function") renderTabBar();
  if (typeof refreshActiveDocTitle === "function") refreshActiveDocTitle();
}

function setFontFamily(fontId, save = true) {
  const val = fontId === "serif" ? "serif" : "sans";
  document.documentElement.setAttribute("data-font", val);
  uiPrefsCache.fontFamily = val;
  if (save) {
    persistUIPrefs({ fontFamily: val });
  }
  updateAppearanceControlsUI();
}

function setContentWidth(widthId, save = true) {
  const val = (widthId === "narrow" || widthId === "wide") ? widthId : "standard";
  autoWideModeApplied = false;
  uiPrefsCache.contentWidth = val;
  document.documentElement.setAttribute("data-width", val);
  const isWide = val === "wide";
  document.body.classList.toggle("wide-mode", isWide);
  if (save) {
    persistUIPrefs({ contentWidth: val });
  }
  updateAppearanceControlsUI();
}

function selectTheme(themeId) {
  closeAllDropdowns();
  setTheme(themeId, true);
}

function cycleTheme() {
  const current = uiPrefsCache.theme || document.documentElement.getAttribute("data-theme") || "light";
  const idx = THEMES.findIndex(t => t.id === current);
  const next = THEMES[(idx + 1) % THEMES.length];
  setTheme(next.id, true);
  showToast(`已切换外观: ${next.label}`);
}

function setTheme(themeId, save = true) {
  if (save && typeof window !== "undefined" && window.__gmrMotion && typeof window.__gmrMotion.themeTransition === "function") {
    const btn = document.getElementById("theme-btn");
    let origin = null;
    if (btn) {
      const r = btn.getBoundingClientRect();
      origin = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    }
    window.__gmrMotion.themeTransition(() => applyThemeNow(themeId, true), origin);
    return;
  }
  applyThemeNow(themeId, save);
}

function applyThemeNow(themeId, save = true) {
  const found = THEMES.find(t => t.id === themeId) || THEMES[0];
  document.documentElement.setAttribute("data-theme", found.id);
  uiPrefsCache.theme = found.id;
  applyNativeWindowTheme(found.id);
  if (save) {
    persistUIPrefs({ theme: found.id });
  }
  const spaceIdx = found.label.indexOf(" ");
  const emoji = spaceIdx >= 0 ? found.label.slice(0, spaceIdx) : found.label;
  const text = spaceIdx >= 0 ? found.label.slice(spaceIdx + 1) : "";
  const icon = document.getElementById("theme-icon");
  if (icon) icon.textContent = emoji;
  const label = document.getElementById("theme-label");
  if (label) label.textContent = text ? " " + text : "";
  updateAppearanceControlsUI();
  if (typeof rerenderMermaidForTheme === "function") {
    rerenderMermaidForTheme();
  }
}

let currentFontSize = 16;
function updateFontSizeLabel() {
  const el = document.getElementById("font-size-val");
  if (el) el.textContent = String(currentFontSize);
}

function adjustFontSize(delta) {
  if (delta === 0) currentFontSize = 16;
  else currentFontSize = Math.min(26, Math.max(12, currentFontSize + delta));
  document.documentElement.style.setProperty("--content-font-size", `${currentFontSize}px`);
  uiPrefsCache.fontSize = currentFontSize;
  persistUIPrefs({ fontSize: currentFontSize });
  updateFontSizeLabel();
}
