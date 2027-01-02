// Interactive Tables: Sorting & Copy as TSV for Excel
function enhanceTables() {
  document.querySelectorAll(".markdown-body table").forEach(table => {
    if (table.parentElement && table.parentElement.classList.contains("table-wrapper")) return;

    const wrapper = document.createElement("div");
    wrapper.className = "table-wrapper";
    if (table.dataset.blockSig) wrapper.dataset.blockSig = table.dataset.blockSig;
    table.parentNode.insertBefore(wrapper, table);
    wrapper.appendChild(table);

    // Copy Table as TSV button
    const copyBtn = document.createElement("button");
    copyBtn.className = "code-btn table-copy-btn";
    copyBtn.textContent = "📋 复制表格 (可粘贴至 Excel)";
    copyBtn.addEventListener("click", () => {
      const rows = Array.from(table.querySelectorAll("tr"));
      const tsv = rows.map(r => {
        return Array.from(r.querySelectorAll("th, td"))
          .map(c => c.innerText.replace(/\t/g, " ").replace(/\n/g, " ").trim())
          .join("\t");
      }).join("\n");

      navigator.clipboard.writeText(tsv).then(() => {
        copyBtn.textContent = "✓ 已复制表格数据";
        copyBtn.classList.add("copied");
        showToast("✓ 表格数据已复制，可直接粘贴到 Excel 中");
        setTimeout(() => {
          copyBtn.textContent = "📋 复制表格 (可粘贴至 Excel)";
          copyBtn.classList.remove("copied");
        }, 1800);
      });
    });
    wrapper.appendChild(copyBtn);

    // Sortable Table Headers
    const headers = table.querySelectorAll("th");
    headers.forEach((th, colIdx) => {
      th.title = "点击按此列排序";
      let asc = true;
      th.addEventListener("click", () => {
        const tbody = table.querySelector("tbody") || table;
        const rows = Array.from(tbody.querySelectorAll("tr")).filter(r => !r.querySelector("th"));
        if (rows.length <= 1) return;

        rows.sort((a, b) => {
          const cellA = a.children[colIdx] ? a.children[colIdx].innerText.trim() : "";
          const cellB = b.children[colIdx] ? b.children[colIdx].innerText.trim() : "";
          const numA = parseFloat(cellA.replace(/,/g, ""));
          const numB = parseFloat(cellB.replace(/,/g, ""));
          if (!isNaN(numA) && !isNaN(numB)) {
            return asc ? numA - numB : numB - numA;
          }
          return asc
            ? cellA.localeCompare(cellB, "zh-CN", { numeric: true })
            : cellB.localeCompare(cellA, "zh-CN", { numeric: true });
        });

        rows.forEach(r => tbody.appendChild(r));
        asc = !asc;
      });
    });
  });
}

// Image Lightbox Viewer
function enhanceImages() {
  document.querySelectorAll(".markdown-body img").forEach(img => {
    if (img.dataset.lightboxBound) return;
    img.dataset.lightboxBound = "1";
    img.addEventListener("click", () => {
      openLightbox(img.src);
    });
  });
}

function openLightbox(src) {
  const modal = document.getElementById("lightbox-modal");
  const img = document.getElementById("lightbox-img");
  lightboxZoom = 1;
  img.style.transform = `scale(1)`;
  img.src = src;
  modal.classList.add("show");
}

function closeLightbox() {
  const modal = document.getElementById("lightbox-modal");
  if (modal) modal.classList.remove("show");
}

function initLightboxWheel() {
  const modal = document.getElementById("lightbox-modal");
  const img = document.getElementById("lightbox-img");
  if (!modal || !img) return;

  modal.addEventListener("wheel", (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    lightboxZoom = Math.min(4, Math.max(0.4, lightboxZoom + delta));
    img.style.transform = `scale(${lightboxZoom})`;
  });
}

// Reading progress bar and active TOC tracking on scroll
let scrollSaveTimer = null;
let scrollProgressRaf = 0;
function initScrollProgress() {
  const container = document.getElementById("content-area");
  const bar = document.getElementById("progress-bar");

  container.addEventListener("scroll", () => {

    if (!scrollProgressRaf) {
      scrollProgressRaf = requestAnimationFrame(() => {
        scrollProgressRaf = 0;
        const scrollTop = container.scrollTop;
        const scrollHeight = container.scrollHeight - container.clientHeight;
        const progress = scrollHeight > 0 ? (scrollTop / scrollHeight) * 100 : 0;
        bar.style.width = `${progress}%`;
        const psProgress = document.getElementById("ps-progress");
        if (psProgress) {
          const label = `${Math.round(progress)}%`;
          if (psProgress.textContent !== label) psProgress.textContent = label;
        }

        const headings = document.querySelectorAll(".markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4");
        let currentId = "";
        headings.forEach(h => {
          const top = h.offsetTop - container.offsetTop;
          if (top <= scrollTop + 60) {
            currentId = h.id;
          }
        });
        if (currentId) {
          updateActiveTOC(currentId);
        }

        const backToTopBtn = document.getElementById("back-to-top");
        if (backToTopBtn) {
          backToTopBtn.style.display = scrollTop > 300 ? "flex" : "none";
        }

        if (currentDocData && currentDocData.filepath && !currentDocData.isMemory) {
          const fpath = currentDocData.filepath;
          const top = Math.round(scrollTop);
          if (!uiPrefsCache.scrollPositions) uiPrefsCache.scrollPositions = {};
          uiPrefsCache.scrollPositions[fpath] = top;
          clearTimeout(scrollSaveTimer);
          scrollSaveTimer = setTimeout(() => {
            persistUIPrefs({ scrollPath: fpath, scrollTop: top });
          }, 250);
        }
      });
    }
  }, { passive: true });
}

function initBackToTop() {
  const btn = document.getElementById("back-to-top");
  if (btn) btn.style.display = "none";
}

function scrollToTop() {
  const container = document.getElementById("content-area");
  if (container) {
    container.scrollTo({ top: 0, behavior: "smooth" });
  }
}

// Enhance code blocks with copy, word-wrap toggle, and language label
function enhanceCodeBlocks() {
  document.querySelectorAll(".markdown-body pre").forEach(pre => {
    if (pre.querySelector(".code-actions")) return;

    const code = pre.querySelector("code");
    let lang = "";
    if (code) {
      const classes = (code.className || "").split(" ");
      for (const cls of classes) {
        if (cls.startsWith("language-") || cls.startsWith("chroma-")) {
          lang = cls.replace("language-", "").replace("chroma-", "");
          break;
        }
      }
    }

    if (lang) {
      const badge = document.createElement("span");
      badge.className = "code-lang-badge";
      badge.textContent = lang;
      pre.appendChild(badge);
    }

    const actions = document.createElement("div");
    actions.className = "code-actions";

    const wrapBtn = document.createElement("button");
    wrapBtn.className = "code-btn";
    wrapBtn.textContent = "折行";
    wrapBtn.title = "切换自动换行";
    wrapBtn.addEventListener("click", () => {
      pre.classList.toggle("wrap-code");
      wrapBtn.textContent = pre.classList.contains("wrap-code") ? "单行" : "折行";
      if (typeof applyCodeLineNumbers === "function") applyCodeLineNumbers();
    });

    const copyBtn = document.createElement("button");
    copyBtn.className = "code-btn";
    copyBtn.textContent = "复制";
    copyBtn.addEventListener("click", () => {
      const textToCopy = code ? code.innerText : Array.from(pre.childNodes)
        .filter(n => !(n.nodeType === 1 && (n.classList.contains("code-line-gutter") || n.classList.contains("code-actions") || n.classList.contains("code-lang-badge"))))
        .map(n => n.textContent)
        .join("");
      navigator.clipboard.writeText(textToCopy).then(() => {
        copyBtn.textContent = "已复制 ✓";
        copyBtn.classList.add("copied");
        showToast("✓ 代码已复制到剪贴板");
        setTimeout(() => {
          copyBtn.textContent = "复制";
          copyBtn.classList.remove("copied");
        }, 1800);
      });
    });

    actions.appendChild(wrapBtn);
    actions.appendChild(copyBtn);
    pre.appendChild(actions);
  });
}

// Transform GitHub Alert Callouts
function enhanceAlertCallouts() {
  const alertIcons = {
    note: `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>`,
    tip: `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.913.307.541.469 1.18.529 1.98H9.6c.06-.8.222-1.439.529-1.98.203-.357.45-.649.673-.913l.214-.253c.56-.679.984-1.32.984-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5Zm1 2.5h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1 0-1.5Z"/></svg>`,
    important: `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H9.06l-2.573 2.573A1.458 1.458 0 0 1 4 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h3a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h5.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm6.25 3.25a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 1 .75-.75Zm0 5.5a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z"/></svg>`,
    warning: `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"/></svg>`,
    caution: `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4.47.047A1.75 1.75 0 0 1 5.707 0h4.586c.464 0 .909.184 1.237.513l3.966 3.966c.329.328.513.773.513 1.237v4.586a1.75 1.75 0 0 1-.513 1.237l-3.966 3.966a1.75 1.75 0 0 1-1.237.513H5.707a1.75 1.75 0 0 1-1.237-.513L.504 11.539A1.75 1.75 0 0 1 0 10.302V5.716c0-.464.184-.909.513-1.237ZM5.707 1.5a.25.25 0 0 0-.177.073L1.573 5.539a.25.25 0 0 0-.073.177v4.586c0 .066.026.13.073.177l3.957 3.957a.25.25 0 0 0 .177.073h4.586a.25.25 0 0 0 .177-.073l3.957-3.957a.25.25 0 0 0 .073-.177V5.716a.25.25 0 0 0-.073-.177L9.47 1.573A.25.25 0 0 0 9.293 1.5ZM8 3.75a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 3.75Zm0 7a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>`
  };

  document.querySelectorAll(".markdown-body blockquote").forEach(bq => {
    const firstP = bq.querySelector("p");
    if (!firstP) return;

    const text = firstP.innerHTML.trim();
    const match = text.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i);
    if (!match) return;

    const type = match[1].toLowerCase();
    const cleanText = text.replace(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(<br\s*\/?>)?/i, "");
    firstP.innerHTML = cleanText;

    bq.className = `alert alert-${type}`;
    const header = document.createElement("div");
    header.className = "alert-title";
    header.innerHTML = `${alertIcons[type] || ""} <span>${type.toUpperCase()}</span>`;
    bq.insertBefore(header, firstP);
  });
}

// Robust Drag & Drop Handling
function initDragDrop() {
  const overlay = document.getElementById("drag-overlay");
  let dragCounter = 0;

  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragCounter++;
    overlay.classList.add("active");
  });

  window.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      overlay.classList.remove("active");
    }
  });

  window.addEventListener("dragover", (e) => {
    e.preventDefault();
  });

  window.addEventListener("drop", async (e) => {
    e.preventDefault();
    dragCounter = 0;
    overlay.classList.remove("active");

    const files = e.dataTransfer.files;
    if (files.length === 0) return;
    if (typeof stashActiveTabState === "function") stashActiveTabState();

    const file = files[0];
    const filePath = file.path || "";

    if (filePath) {
      try {
        await rpcCall("doc.open", { mode: "path", path: filePath });
        showToast(`✓ 已加载: ${file.name}`);
        loadFile(false);
        return;
      } catch (err) {}
    }

    try {
      const buf = await file.arrayBuffer();
      await rpcCall("doc.open", {
        mode: "binary",
        name: file.name,
        dataBase64: arrayBufferToBase64(buf)
      });
      showToast(`✓ 已打开: ${file.name}`);
      loadFile(false);
    } catch (err) {
      showToast("❌ 打开文件失败: " + err.message);
    }
  });
}

// Print & Export Suite
function triggerPrint() {
  closeAllDropdowns();
  window.print();
}

function copyMarkdownSource() {
  closeAllDropdowns();
  const textarea = document.getElementById("editor-textarea");
  const md = (isEditorOpen && textarea && textarea.value) ? textarea.value : (currentDocData ? currentDocData.rawContent : "");
  if (!md) {
    showToast("⚠️ 没有可复制的内容");
    return;
  }
  navigator.clipboard.writeText(md).then(() => {
    showToast("✓ 已复制 Markdown 源码");
  });
}

function copyPlainText() {
  closeAllDropdowns();
  const contentEl = document.getElementById("content");
  if (!contentEl || !currentDocData || !currentDocData.hasFile) {
    showToast("⚠️ 没有可复制的文字");
    return;
  }
  navigator.clipboard.writeText(contentEl.innerText).then(() => {
    showToast("✓ 已复制纯文本");
  });
}

async function exportStandaloneHTML() {
  closeAllDropdowns();
  if (!currentDocData || !currentDocData.html) {
    showToast("⚠️ 没有可导出的文档");
    return;
  }

  try {
    const cssParts = await Promise.all(
      ["assets/theme.css", "assets/style.css"].map(url => fetch(url).then(r => r.text()))
    );
    const cssText = cssParts.join("\n");
    const currentTheme = document.documentElement.getAttribute("data-theme") || "light";
    const currentFont = document.documentElement.getAttribute("data-font") || "sans";
    const currentWidth = document.documentElement.getAttribute("data-width") || "standard";

    const standaloneHTML = `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${currentTheme}" data-font="${currentFont}" data-width="${currentWidth}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(currentDocData.filename)}</title>
  <style>
${cssText}
  body { overflow: auto; height: auto; padding: 40px 20px; }
  .content-area { padding: 0; display: flex; justify-content: center; }
  </style>
</head>
<body>
  <div class="content-area">
    <article class="markdown-body">
      ${currentDocData.html}
    </article>
  </div>
</body>
</html>`;

    const saveData = await rpcCall("doc.save", {
      mode: "saveHtml",
      html: standaloneHTML,
      filename: currentDocData.filename || "document"
    });
    if (saveData.saved) {
      showToast(`✓ 已导出网页: ${saveData.path}`);
    } else if (saveData.error) {
      showToast("❌ 导出失败: " + saveData.error);
    }
    return;
  } catch (err) {
    showToast("❌ 导出失败: " + err.message);
  }
}

// --- Interactive GFM Task Checkboxes (preview click -> source write-back) ---
let taskToggleChain = Promise.resolve();

function enhanceTaskCheckboxes() {
  const contentEl = document.getElementById("content");
  if (!contentEl) return;
  contentEl.querySelectorAll('input[type="checkbox"]').forEach(input => {
    const li = input.closest("li[data-sl]");
    if (!li) return;
    input.disabled = false;
    input.classList.add("task-interactive");
    input.title = "点击切换任务状态并写回文件";
  });
  if (!contentEl.__gmrTaskBound) {
    contentEl.__gmrTaskBound = true;
    contentEl.addEventListener("change", (ev) => {
      const input = ev.target;
      if (!input || !input.matches || !input.matches('input[type="checkbox"].task-interactive')) return;
      handleTaskCheckboxToggle(input);
    });
  }
}

function handleTaskCheckboxToggle(input) {
  const li = input.closest("li[data-sl]");
  if (!li || !currentDocData || !currentDocData.hasFile) return;
  const line = parseInt(li.getAttribute("data-sl"), 10);
  if (!Number.isInteger(line)) return;
  const checked = !!input.checked;
  const docPath = currentDocData.filepath || "";
  const canWriteDisk = !currentDocData.isMemory && !currentDocData.isConverted &&
    docPath && docPath !== "(拖拽导入内容)" && /\.(md|markdown|txt)$/i.test(docPath);

  taskToggleChain = taskToggleChain.then(async () => {
    try {
      if (canWriteDisk) {
        await writeTaskCheckboxToDisk(docPath, line, checked, input);
      } else {
        await toggleTaskCheckboxInDraft(line, checked, input);
      }
    } catch (err) {
      input.checked = !checked;
      showToast("❌ 勾选保存失败: " + (err && err.message ? err.message : err));
    }
  });
}

async function writeTaskCheckboxToDisk(docPath, line, checked, input) {
  const scrollContainer = document.getElementById("content-area");
  const prevScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;
  const textarea = document.getElementById("editor-textarea");
  const selStart = textarea ? textarea.selectionStart : 0;
  const selEnd = textarea ? textarea.selectionEnd : 0;
  const editorScrollTop = textarea ? textarea.scrollTop : 0;
  const useDraft = !!(isEditorOpen && textarea);

  const params = { path: docPath, line, checked };
  if (useDraft) params.content = textarea.value;

  const data = await rpcCall("task.toggle", params);
  if (!data || !data.ok) {
    input.checked = !checked;
    showToast("❌ 勾选写回失败: " + ((data && data.error) || "未知错误"));
    return;
  }

  currentDocData.rawContent = data.content || "";
  currentDocData.html = data.html || currentDocData.html;
  currentDocData.toc = data.toc || currentDocData.toc;
  currentDocData.wordCount = data.wordCount || 0;
  if (data.encoding) currentDocData.encoding = data.encoding;
  if (data.eol) currentDocData.eol = data.eol;

  isEditorDirty = false;
  if (textarea && (useDraft || !textarea.value)) {
    textarea.value = currentDocData.rawContent;
    try {
      textarea.setSelectionRange(Math.min(selStart, textarea.value.length), Math.min(selEnd, textarea.value.length));
      textarea.scrollTop = editorScrollTop;
    } catch (e) {}
  }

  if (typeof openTabs !== "undefined" && activeTabId) {
    const tab = openTabs.find(t => t.id === activeTabId);
    if (tab) {
      tab.dirty = false;
      tab.draftContent = "";
      tab.rawContent = currentDocData.rawContent;
    }
  }
  if (typeof draftTimer !== "undefined" && draftTimer) {
    clearTimeout(draftTimer);
    draftTimer = null;
  }
  const draftKey = typeof draftKeyForCurrent === "function" ? draftKeyForCurrent() : "";
  if (draftKey && typeof dismissedDrafts !== "undefined") {
    dismissedDrafts.add(draftKey);
    if (typeof draftPrompted !== "undefined") draftPrompted.delete(draftKey);
    rpcCall("draft.clear", { key: draftKey }).catch(() => {});
  }

  renderDocumentHTML(currentDocData.html, currentDocData.toc);
  if (scrollContainer) scrollContainer.scrollTop = prevScrollTop;
  if (typeof renderTabBar === "function") renderTabBar();
  if (typeof updateEditorStatus === "function") updateEditorStatus();
  const metaEl = document.getElementById("doc-meta");
  if (metaEl) {
    const words = currentDocData.wordCount || 0;
    metaEl.textContent = `${words.toLocaleString()} 字 · 约 ${Math.max(1, Math.round(words / 350))} 分钟`;
  }
  showToast(checked ? "✓ 已勾选并保存" : "✓ 已取消勾选并保存");
}

async function toggleTaskCheckboxInDraft(line, checked, input) {
  const textarea = document.getElementById("editor-textarea");
  const base = (textarea && textarea.value) ? textarea.value : (currentDocData.rawContent || "");
  const res = toggleTaskLineInText(base, line, checked);
  if (!res.changed) {
    input.checked = !checked;
    showToast("⚠️ 未能在源码对应行找到任务标记");
    return;
  }
  const data = await rpcCall("doc.preview", { content: res.text, filename: currentDocData.filename || "" });
  currentDocData.rawContent = res.text;
  currentDocData.html = data.html || currentDocData.html;
  currentDocData.toc = data.toc || currentDocData.toc;
  if (textarea) textarea.value = res.text;
  isEditorDirty = true;
  if (typeof markActiveTabDirty === "function") markActiveTabDirty(true, res.text);
  const scrollContainer = document.getElementById("content-area");
  const prevScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;
  renderDocumentHTML(currentDocData.html, currentDocData.toc);
  if (scrollContainer) scrollContainer.scrollTop = prevScrollTop;
  if (typeof updateEditorStatus === "function") updateEditorStatus();
  showToast("✓ 已切换勾选（草稿未写盘，按 Ctrl+S 保存）");
}

// --- Rich HTML Copy (WeChat Official Account / Email clients) ---
const RICH_COPY_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote",
  "pre", "code", "span", "strong", "b", "em", "i", "del", "s", "strike", "u",
  "a", "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "br", "hr",
  "div", "sup", "sub", "mark", "figure", "figcaption", "dl", "dt", "dd"
]);
const RICH_COPY_SKIP_CLASSES = [
  "code-actions", "code-lang-badge", "code-line-gutter", "code-btn",
  "table-copy-btn", "print-doc-header", "katex-html"
];
const RICH_COMPUTED_PROPS = [
  "font-family", "font-size", "font-weight", "font-style", "line-height", "color",
  "text-align", "text-decoration-line", "background-color", "border-radius", "list-style-type"
];
for (const side of ["top", "right", "bottom", "left"]) {
  RICH_COMPUTED_PROPS.push(`margin-${side}`, `padding-${side}`, `border-${side}-width`, `border-${side}-style`, `border-${side}-color`);
}

function dashToCamelProp(name) {
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function readComputedMap(el) {
  const raw = getComputedStyle(el);
  const map = {};
  for (const p of RICH_COMPUTED_PROPS) {
    map[dashToCamelProp(p)] = raw.getPropertyValue(p);
  }
  return map;
}

function serializeRichNode(node, outDoc) {
  if (node.nodeType === 3) return outDoc.createTextNode(node.nodeValue || "");
  if (node.nodeType !== 1) return null;
  const tag = (node.tagName || "").toLowerCase();
  if (tag === "button" || tag === "script" || tag === "style" || tag === "noscript") return null;
  if (RICH_COPY_SKIP_CLASSES.some(cls => node.classList && node.classList.contains(cls))) return null;

  // Form checkboxes don't survive WeChat/email editors; render status glyph instead.
  if (tag === "input" && node.getAttribute("type") === "checkbox") {
    const span = outDoc.createElement("span");
    span.textContent = node.checked ? "☑ " : "☐ ";
    return span;
  }
  // KaTeX visual HTML is positioned for browser layout; use TeX source or plain math text.
  if (node.classList && node.classList.contains("katex")) {
    const ann = node.querySelector('annotation[encoding="application/x-tex"]');
    const code = outDoc.createElement("code");
    code.textContent = (ann && ann.textContent) || node.textContent || "";
    code.setAttribute("style", "font-family: Consolas, monospace");
    return code;
  }

  if (!RICH_COPY_TAGS.has(tag)) {
    const frag = outDoc.createDocumentFragment();
    node.childNodes.forEach(ch => {
      const r = serializeRichNode(ch, outDoc);
      if (r) frag.appendChild(r);
    });
    return frag;
  }

  const out = outDoc.createElement(tag);
  if (tag === "a") {
    const href = node.getAttribute("href") || "";
    if (href) out.setAttribute("href", href);
  } else if (tag === "img") {
    out.setAttribute("src", node.getAttribute("src") || "");
    out.setAttribute("alt", node.getAttribute("alt") || "");
  } else if (tag === "td" || tag === "th") {
    for (const a of ["colspan", "rowspan"]) {
      if (node.getAttribute(a)) out.setAttribute(a, node.getAttribute(a));
    }
  } else if (tag === "ol" && node.getAttribute("start")) {
    out.setAttribute("start", node.getAttribute("start"));
  }

  let styleStr = (typeof buildInlineStyleString === "function") ? buildInlineStyleString(readComputedMap(node), tag) : "";
  if (tag === "img") styleStr += (styleStr ? "; " : "") + "max-width: 100%; height: auto";
  if (tag === "pre") styleStr += (styleStr ? "; " : "") + "word-wrap: break-word; overflow-wrap: break-word";
  if (styleStr) out.setAttribute("style", styleStr);

  node.childNodes.forEach(ch => {
    const r = serializeRichNode(ch, outDoc);
    if (r) out.appendChild(r);
  });
  return out;
}

function fallbackCopyRichDOM(container) {
  const doc = document;
  const sel = window.getSelection();
  const prevRanges = [];
  if (sel) {
    for (let i = 0; i < sel.rangeCount; i++) prevRanges.push(sel.getRangeAt(i).cloneRange());
  }
  const range = doc.createRange();
  range.selectNodeContents(container);
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
  let ok = false;
  try { ok = doc.execCommand("copy"); } catch (e) { ok = false; }
  if (sel) {
    sel.removeAllRanges();
    prevRanges.forEach(r => sel.addRange(r));
  }
  return ok;
}

async function copyRichHTML() {
  closeAllDropdowns();
  const contentEl = document.getElementById("content");
  if (!contentEl || !currentDocData || !currentDocData.hasFile) {
    showToast("⚠️ 没有可复制的富文本内容");
    return false;
  }
  try {
    const wrapper = document.createElement("div");
    wrapper.className = "markdown-body rich-copy-export";
    const baseCs = readComputedMap(contentEl);
    const baseStyle = buildInlineStyleString({
      fontFamily: baseCs.fontFamily,
      fontSize: baseCs.fontSize,
      lineHeight: baseCs.lineHeight,
      color: baseCs.color
    }, "div");
    wrapper.setAttribute("style", baseStyle);
    contentEl.childNodes.forEach(ch => {
      const r = serializeRichNode(ch, document);
      if (r) wrapper.appendChild(r);
    });

    // Snapshot clean markup before applying offscreen-only positioning.
    const htmlPayload = wrapper.outerHTML;
    // Temporarily mount offscreen so innerText excludes skipped buttons cleanly.
    wrapper.style.position = "fixed";
    wrapper.style.left = "-100000px";
    wrapper.style.top = "0";
    wrapper.style.width = "720px";
    document.body.appendChild(wrapper);
    const plainText = wrapper.innerText || wrapper.textContent || "";

    if (typeof ClipboardItem !== "undefined" && navigator.clipboard && navigator.clipboard.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          "text/html": new Blob([htmlPayload], { type: "text/html" }),
          "text/plain": new Blob([plainText], { type: "text/plain" })
        })]);
        wrapper.remove();
        showToast("✓ 已复制富文本，可直接粘贴到公众号 / 邮件");
        return true;
      } catch (e) {}
    }
    const ok = fallbackCopyRichDOM(wrapper);
    wrapper.remove();
    if (ok) {
      showToast("✓ 已复制富文本，可直接粘贴到公众号 / 邮件");
      return true;
    }
    showToast("❌ 复制富文本失败，请改用「复制纯文本」");
    return false;
  } catch (err) {
    showToast("❌ 复制富文本失败: " + (err && err.message ? err.message : err));
    return false;
  }
}
