document.addEventListener("DOMContentLoaded", async () => {
  // Fire prefs and session reads together so they overlap on disk/IPC instead of queueing.
  const prefsPreload = (typeof rpcCall === "function") ? rpcCall("prefs.get").catch(() => null) : null;
  const sessionPreload = (typeof rpcCall === "function") ? rpcCall("session.load").catch(() => null) : null;
  const docPreload = (typeof rpcCall === "function") ? rpcCall("doc.get").catch(() => null) : null;
  let restored = false;
  try {
    await initReadingPrefs(prefsPreload);
    initWindowChrome();
    initDataEventDelegation();
    if (window.__gmrMotion) window.__gmrMotion.init();
    initDragDrop();
    initShortcuts();
    initToolbarKeyboard();
    initScrollProgress();
    initBackToTop();
    initLightboxWheel();
    initDelegatedLists();
    initSidebarResizer();
    initEditorScrollSync();
    if (typeof initEditorEnhancements === "function") initEditorEnhancements();
    if (typeof initEditorSplitter === "function") initEditorSplitter();
    if (typeof applyEditorLayout === "function") applyEditorLayout();
    if (typeof initWorkspaceTree === "function") initWorkspaceTree();
    if (typeof applyEditorPreferences === "function") applyEditorPreferences();
    if (typeof initEditorSelectionTracking === "function") initEditorSelectionTracking();
    if (typeof initContextMenu === "function") initContextMenu();
    if (typeof initTooltips === "function") initTooltips();
    if (typeof restoreSession === "function") {
      try {
        restored = await restoreSession(sessionPreload, docPreload);
      } catch (e) {
        restored = false;
      }
    }
    if (!restored) {
      await loadFile(false, await docPreload);
    }
    if (typeof applyLaunchParams === "function") {
      try {
        await applyLaunchParams();
      } catch (e) {}
    }
  } catch (e) {
  } finally {
    // Remove boot splash & re-enable animations only after first document render settled,
    // so startup never flashes raw unstyled frames or replays fold/fade animations.
    if (typeof window !== "undefined" && typeof window.finishBootSplash === "function") {
      window.finishBootSplash();
    } else if (typeof finishBootSplash === "function") {
      finishBootSplash();
    }
  }
  if (typeof maybeShowReleaseGuide === "function") {
    try {
      await maybeShowReleaseGuide({ restored });
    } catch (e) {}
  }
  renderRecentMenu();
  if (typeof rpcCall === "function") {
    rpcCall("ota.config.get").then(cfg => {
      const ver = cfg && cfg.currentVersion;
      if (!ver) return;
      const pill = document.getElementById("titlebar-ver-pill");
      if (pill) pill.textContent = ver;
    }).catch(() => {});
  }

  // Close dropdowns on press outside .dropdown (capture phase): titlebar drag calls
  // preventDefault + WM_NCLBUTTONDOWN synchronously on mousedown, swallowing the click.
  window.addEventListener("pointerdown", (e) => {
    const el = e.target instanceof Element ? e.target : (e.target && e.target.parentElement);
    if (!el || !el.closest(".dropdown")) {
      closeAllDropdowns();
    }
  }, true);

  window.addEventListener("click", (e) => {
    const el = e.target instanceof Element ? e.target : (e.target && e.target.parentElement);
    if (!el || !el.closest(".dropdown")) {
      closeAllDropdowns();
    }
  });

  if (typeof initDropdownScrollbarFade === "function") {
    initDropdownScrollbarFade();
  }
});

// Frameless Custom In-App Window Controls & Native Drag/Resize Bridge
let isWindowMaximized = false;

window.__syncWindowMaximized = function (max) {
  isWindowMaximized = !!max;
  document.body.classList.toggle("window-maximized", isWindowMaximized);
  const maxIcon = document.getElementById("win-max-icon");
  const restoreIcon = document.getElementById("win-restore-icon");
  const maxBtn = document.getElementById("win-max-btn");
  if (maxIcon && restoreIcon) {
    maxIcon.style.display = isWindowMaximized ? "none" : "block";
    restoreIcon.style.display = isWindowMaximized ? "block" : "none";
  }
  if (maxBtn) {
    maxBtn.setAttribute("aria-label", isWindowMaximized ? "还原窗口" : "最大化");
    maxBtn.title = isWindowMaximized ? "向下还原" : "最大化";
  }
};

function winMinimize() {
  if (typeof window.__winMinimize === "function") {
    window.__winMinimize();
  }
}

async function winToggleMaximize() {
  if (typeof window.__winToggleMaximize === "function") {
    const nextMax = await window.__winToggleMaximize();
    window.__syncWindowMaximized(!!nextMax);
  }
}

function winClose() {
  if (typeof window.__winClose === "function") {
    window.__winClose();
  } else {
    window.close();
  }
}

function getResizeHitDirection(e) {
  if (isWindowMaximized) return 0;
  const edge = 6;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const left = e.clientX <= edge;
  const right = e.clientX >= w - edge;
  const top = e.clientY <= edge;
  const bottom = e.clientY >= h - edge;

  if (top && left) return 13;     // HTTOPLEFT
  if (top && right) return 14;    // HTTOPRIGHT
  if (bottom && left) return 16;  // HTBOTTOMLEFT
  if (bottom && right) return 17; // HTBOTTOMRIGHT
  if (left) return 10;            // HTLEFT
  if (right) return 11;           // HTRIGHT
  if (top) return 12;             // HTTOP
  if (bottom) return 15;          // HTBOTTOM
  return 0;
}

const RESIZE_CURSORS = {
  10: "ew-resize",
  11: "ew-resize",
  12: "ns-resize",
  13: "nwse-resize",
  14: "nesw-resize",
  15: "ns-resize",
  16: "nesw-resize",
  17: "nwse-resize",
};

function initWindowChrome() {
  if (typeof window.__winIsMaximized === "function") {
    window.__winIsMaximized().then(max => window.__syncWindowMaximized(!!max)).catch(() => {});
  }

  let activeEdgeCursor = "";
  document.addEventListener("pointermove", (e) => {
    const dir = getResizeHitDirection(e);
    const nextCursor = RESIZE_CURSORS[dir] || "";
    if (nextCursor !== activeEdgeCursor) {
      activeEdgeCursor = nextCursor;
      document.documentElement.style.cursor = nextCursor;
    }
  });

  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const dir = getResizeHitDirection(e);
    if (dir && typeof window.__winStartResize === "function") {
      e.preventDefault();
      window.__winStartResize(dir);
    }
  }, true);

  const titlebar = document.getElementById("app-titlebar");
  if (!titlebar) return;

  let lastClickTime = 0;
  let lastClickX = 0;
  let lastClickY = 0;

  titlebar.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (getResizeHitDirection(e)) return;
    if (e.target.closest(".no-drag, button, a, input, select, textarea")) return;

    const now = Date.now();
    const isDouble = now - lastClickTime < 420 && Math.hypot(e.screenX - lastClickX, e.screenY - lastClickY) <= 6;
    if (isDouble) {
      lastClickTime = 0;
      e.preventDefault();
      winToggleMaximize();
      return;
    }
    lastClickTime = now;
    lastClickX = e.screenX;
    lastClickY = e.screenY;

    if (typeof window.__winStartDrag === "function") {
      e.preventDefault();
      window.__winStartDrag();
    }
  });
}

// Single tab-stop roving focus fallback for toolbars when native focusgroup is unsupported
function initToolbarKeyboard() {
  if ("focusGroup" in HTMLElement.prototype) return;
  const bar = document.querySelector('.toolbar[role="toolbar"]');
  if (!bar) return;
  const getItems = () => Array.from(bar.querySelectorAll('button:not([disabled])')).filter(el => el.offsetParent !== null && !el.closest('#search-container') && !el.closest('.dropdown-menu'));
  const items = getItems();
  items.forEach((b, i) => { b.tabIndex = i === 0 ? 0 : -1; });

  bar.addEventListener("focusin", ({ target }) => {
    const cur = getItems();
    if (cur.includes(target)) {
      cur.forEach(b => { b.tabIndex = b === target ? 0 : -1; });
    }
  });

  bar.addEventListener("keydown", (e) => {
    const cur = getItems();
    const idx = cur.indexOf(document.activeElement);
    if (idx === -1) return;
    const rtl = getComputedStyle(bar).direction === "rtl";
    const steps = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 };
    let next = -1;
    if (e.key in steps) {
      next = (idx + steps[e.key] + cur.length) % cur.length;
    } else if (e.key === "Home") {
      next = 0;
    } else if (e.key === "End") {
      next = cur.length - 1;
    }
    if (next !== -1) {
      e.preventDefault();
      cur[next].focus();
    }
  });
}

function initDelegatedLists() {
  const fileListEl = document.getElementById("file-list");
  if (fileListEl) {
    fileListEl.addEventListener("click", (e) => {
      const item = e.target.closest(".file-item[data-path]");
      if (item) {
        openRecentPath(item.getAttribute("data-path"));
      }
    });
  }

  const recentMenuEl = document.getElementById("recent-menu");
  if (recentMenuEl) {
    recentMenuEl.addEventListener("click", (e) => {
      const item = e.target.closest(".dropdown-item[data-path]");
      if (!item) return;
      const p = item.getAttribute("data-path");
      if (item.classList.contains("missing")) {
        removeRecentFile(p);
        showToast("✓ 已从最近列表移除");
        return;
      }
      openRecentPath(p);
    });
  }

  document.querySelectorAll('[aria-haspopup]').forEach(trigger => {
    trigger.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const dropdown = trigger.closest(".dropdown");
        const menu = dropdown && dropdown.querySelector(".dropdown-menu");
        if (!menu) return;
        if (!menu.classList.contains("show")) {
          toggleDropdown(menu.id, e);
        }
        const first = menu.querySelector(".dropdown-item, button:not([disabled])");
        if (first) first.focus();
      }
    });
  });

  document.querySelectorAll(".dropdown-menu").forEach(menu => {
    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeAllDropdowns();
        const trigger = menu.closest(".dropdown") && menu.closest(".dropdown").querySelector('[aria-haspopup]');
        if (trigger) trigger.focus();
        return;
      }
      const items = Array.from(menu.querySelectorAll(".dropdown-item"));
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if ((e.key === "Enter" || e.key === " ") && idx !== -1) {
        e.preventDefault();
        items[idx].click();
      }
    });
  });

  const tocListEl = document.getElementById("toc-list");
  if (tocListEl) {
    tocListEl.addEventListener("click", (e) => {
      const foldBtn = e.target.closest(".toc-fold-btn[data-fold-idx]");
      if (foldBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleTOCFold(Number(foldBtn.getAttribute("data-fold-idx")));
        return;
      }
      const link = e.target.closest(".toc-item[data-id]");
      if (link) {
        scrollToHeading(e, link.getAttribute("data-id"));
      }
    });
  }

  const tabBarEl = document.getElementById("tab-bar");
  if (tabBarEl) {
    tabBarEl.addEventListener("click", (e) => {
      const closeBtn = e.target.closest(".tab-close-btn[data-close-tab]");
      if (closeBtn) {
        e.stopPropagation();
        closeTab(closeBtn.getAttribute("data-close-tab"));
        return;
      }
      const tabItem = e.target.closest(".tab-item[data-tab-id]");
      if (tabItem) {
        switchTab(tabItem.getAttribute("data-tab-id"));
      }
    });
    if (!tabBarEl.dataset.dragBound) {
      tabBarEl.dataset.dragBound = "1";
      let dragTabId = "";
      tabBarEl.addEventListener("dragstart", (e) => {
        const item = e.target.closest(".tab-item[data-tab-id]");
        if (!item) return;
        dragTabId = item.getAttribute("data-tab-id");
        item.classList.add("dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          try { e.dataTransfer.setData("text/plain", dragTabId); } catch (err) {}
        }
      });
      tabBarEl.addEventListener("dragover", (e) => {
        if (!dragTabId) return;
        e.preventDefault();
        const over = e.target.closest(".tab-item[data-tab-id]");
        tabBarEl.querySelectorAll(".tab-item.drop-before, .tab-item.drop-after").forEach(el => el.classList.remove("drop-before", "drop-after"));
        if (over && over.getAttribute("data-tab-id") !== dragTabId) {
          const rect = over.getBoundingClientRect();
          const after = (e.clientX - rect.left) > rect.width / 2;
          over.classList.add(after ? "drop-after" : "drop-before");
        }
      });
      tabBarEl.addEventListener("drop", (e) => {
        e.preventDefault();
        const over = e.target.closest(".tab-item[data-tab-id]");
        if (over && dragTabId) {
          const targetId = over.getAttribute("data-tab-id");
          const rect = over.getBoundingClientRect();
          const after = (e.clientX - rect.left) > rect.width / 2;
          if (typeof reorderOpenTabs === "function") reorderOpenTabs(dragTabId, targetId, after);
        }
        dragTabId = "";
        tabBarEl.querySelectorAll(".tab-item").forEach(el => el.classList.remove("dragging", "drop-before", "drop-after"));
      });
      tabBarEl.addEventListener("dragend", () => {
        dragTabId = "";
        tabBarEl.querySelectorAll(".tab-item").forEach(el => el.classList.remove("dragging", "drop-before", "drop-after"));
      });
      tabBarEl.addEventListener("auxclick", (e) => {
        // Middle-click closes unpinned tabs (browser-like convenience).
        if (e.button !== 1) return;
        const closeTarget = e.target.closest(".tab-item[data-tab-id]");
        if (closeTarget) closeTab(closeTarget.getAttribute("data-tab-id"));
      });
    }
  }

  const contentEl = document.getElementById("content");
  if (contentEl) {
    const handleDocLink = async (e) => {
      if (e.type === "auxclick" && e.button !== 1) return;
      const link = e.target.closest("a[href]");
      if (!link) return;
      e.preventDefault();

      const info = classifyDocumentLink(link.getAttribute("href"));
      if (info.kind === "anchor") {
        let decoded = info.target;
        try { decoded = decodeURIComponent(info.target); } catch (err) {}
        const targetEl = document.getElementById(decoded) || document.getElementById(info.target);
        if (targetEl) {
          scrollToHeading(e, targetEl.id);
        }
      } else if (info.kind === "external") {
        try {
          await rpcCall("shell.openExternal", { url: info.url });
        } catch (err) {
          showToast("❌ 打开链接失败: " + err.message);
        }
      } else if (info.kind === "relative") {
        if (!info.path) return;
        try {
          if (typeof stashActiveTabState === "function") stashActiveTabState();
          await rpcCall("doc.open", { mode: "relative", path: info.path });
          await loadFile(false);
          if (info.hash) {
            let decoded = info.hash;
            try { decoded = decodeURIComponent(info.hash); } catch (err) {}
            const hEl = document.getElementById(decoded) || document.getElementById(info.hash);
            if (hEl) scrollToHeading(e, hEl.id);
          }
        } catch (err) {
          showToast("⚠️ " + err.message);
        }
      } else if (info.kind === "blocked") {
        showToast("⚠️ 已拦截不支持的链接协议");
      }
    };
    contentEl.addEventListener("click", handleDocLink);
    contentEl.addEventListener("auxclick", handleDocLink);
  }
}

// Backend push event receiver (delivered via WebView2 Eval instead of HTTP SSE)
window.__onBackendEvent = function (event, payload) {
  if (event === "reload") {
    loadFile(true);
  } else if (event === "open-doc") {
    loadFile(false);
  } else if (event === "open-ota") {
    showOTAModal();
  } else if (event === "ota-progress") {
    renderOTAProgress(payload);
  } else if (event === "addon-progress") {
    renderAddonProgress(payload);
  } else if (event === "app-close-requested") {
    if (typeof handleAppCloseRequest === "function") handleAppCloseRequest();
  }
};

// Keyboard shortcuts
function initShortcuts() {
  window.addEventListener("keydown", (e) => {
    const activeEl = document.activeElement;
    const inEditorTextarea = !!(activeEl && activeEl.id === "editor-textarea");

    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      openFileDialog();
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      if (typeof newBlankTab === "function") newBlankTab();
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b") {
      if (inEditorTextarea) return;
      e.preventDefault();
      toggleSidebar();
    } else if (e.ctrlKey && e.key.toLowerCase() === "e") {
      e.preventDefault();
      toggleEditor();
    } else if (e.ctrlKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveCurrentContent();
    } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      autoFormatDocument();
    } else if (e.ctrlKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      toggleSearch();
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "h") {
      if (typeof openEditorReplace === "function" && isEditorOpen) {
        e.preventDefault();
        openEditorReplace();
      }
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      showCommandPalette();
    } else if (e.ctrlKey && e.key.toLowerCase() === "w") {
      e.preventDefault();
      if (typeof closeTab === "function" && typeof activeTabId !== "undefined" && activeTabId) {
        closeTab(activeTabId);
      }
    } else if (e.ctrlKey && e.key === "Tab") {
      e.preventDefault();
      if (typeof cycleTabs === "function") {
        cycleTabs(e.shiftKey ? -1 : 1);
      }
    } else if (e.key === "F11") {
      e.preventDefault();
      toggleZenMode();
    } else if (e.ctrlKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      triggerPrint();
    } else if (e.ctrlKey && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      adjustFontSize(1);
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === "-") {
      e.preventDefault();
      adjustFontSize(-1);
    } else if (e.ctrlKey && e.key === "0") {
      e.preventDefault();
      adjustFontSize(0);
    } else if (e.key === "F5" || (e.ctrlKey && e.key.toLowerCase() === "r")) {
      e.preventDefault();
      loadFile(true);
    } else if (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === " " || e.code === "Space" || e.key === "PageDown" || e.key === "PageUp")) {
      const overlayOpen = !!(document.querySelector(".modal-backdrop.show, .dropdown-menu.show") ||
        (typeof isContextMenuOpen === "function" && isContextMenuOpen()));
      const sc = document.getElementById("content-area");
      const delta = (typeof computePageTurnDelta === "function") ? computePageTurnDelta({
        key: e.key,
        code: e.code,
        shiftKey: e.shiftKey,
        activeTag: activeEl ? activeEl.tagName : "",
        isContentEditable: !!(activeEl && activeEl.isContentEditable),
        overlayOpen,
        editorOnly: document.body.classList.contains("editor-only"),
        clientHeight: sc ? sc.clientHeight : 600
      }) : 0;
      if (delta && sc) {
        e.preventDefault();
        const maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
        sc.scrollTop = Math.max(0, Math.min(maxTop, sc.scrollTop + delta));
      }
    } else if (e.key === "Escape") {
      const ctxOpen = typeof isContextMenuOpen === "function" && isContextMenuOpen();
      const hasOpenOverlay = ctxOpen || !!document.querySelector(".modal-backdrop.show, .search-container.active, .dropdown-menu.show");
      if (typeof closeContextMenu === "function") closeContextMenu();
      if (typeof hideTooltip === "function") hideTooltip();
      closeConfirmDialog();
      if (typeof closeHistoryModal === "function") closeHistoryModal();
      closeCommandPalette();
      closeShortcutsModal();
      closeSearch();
      closeStatsModal();
      closeAssocModal();
      closeOTAModal();
      closeAddonsModal();
      closeAllDropdowns();
      closeLightbox();
      if (!hasOpenOverlay && document.body.classList.contains("zen-mode")) {
        toggleZenMode(false);
      }
    } else if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key === "?") {
      const active = document.activeElement;
      const inInput = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable);
      if (!inInput) {
        e.preventDefault();
        showShortcutsModal();
      }
    } else if (e.key === "Enter") {
      const searchBox = document.getElementById("search-container");
      if (searchBox && searchBox.classList.contains("active") && document.activeElement === document.getElementById("search-input")) {
        e.preventDefault();
        navigateSearch(e.shiftKey ? -1 : 1);
      }
    }
  });
}
