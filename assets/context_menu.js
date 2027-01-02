// Custom Context-Aware Right-Click Menu (Popover + Focusgroup + Safe Triangle Submenu)
(function () {
  const supportsPopover = typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");
  const supportsAnchorPos = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("position-area: block-end");
  const supportsToggleSource = typeof ToggleEvent !== "undefined" && "source" in ToggleEvent.prototype;
  const supportsFocusGroup = typeof HTMLElement !== "undefined" && ("focusGroup" in HTMLElement.prototype);
  const canHover = typeof window.matchMedia === "function" ? window.matchMedia("(hover: hover)") : { matches: true };

  let subMenuSeq = 0;
  let previousFocusEl = null;
  let isMenuOpenFlag = false;
  let submenuHoverTimer = null;
  let lastPointerOpenCoords = { x: 0, y: 0 };

  function getMenuEl() {
    return document.getElementById("ctx-menu");
  }

  function getListEl() {
    return document.getElementById("ctx-menu-list");
  }

  function getAnchorEl() {
    return document.getElementById("ctx-menu-anchor");
  }

  function isContextMenuOpen() {
    const menu = getMenuEl();
    if (!menu) return false;
    if (supportsPopover) {
      try {
        return menu.matches(":popover-open");
      } catch (e) {}
    }
    return isMenuOpenFlag || menu.classList.contains("ctx-menu-fallback-open");
  }

  function showPopoverCompat(el, sourceEl) {
    if (!el) return;
    if (supportsPopover && typeof el.showPopover === "function") {
      try {
        if (sourceEl && supportsToggleSource) {
          el.showPopover({ source: sourceEl });
        } else {
          el.showPopover();
        }
        return;
      } catch (e) {}
    }
    el.classList.add("ctx-menu-fallback-open");
  }

  function hidePopoverCompat(el) {
    if (!el) return;
    if (supportsPopover && typeof el.hidePopover === "function") {
      try {
        if (el.matches(":popover-open")) {
          el.hidePopover();
        }
      } catch (e) {}
    }
    el.classList.remove("ctx-menu-fallback-open");
  }

  function positionMenuFallback(menuEl, x, y) {
    if (!menuEl) return;
    menuEl.style.left = "0px";
    menuEl.style.top = "0px";
    const rect = menuEl.getBoundingClientRect();
    const pos = clampMenuPosition(x, y, rect.width || 220, rect.height || 260, window.innerWidth, window.innerHeight, 8);
    menuEl.style.left = `${pos.left}px`;
    menuEl.style.top = `${pos.top}px`;
  }

  function positionSubmenuFallback(submenuEl, triggerEl) {
    if (!submenuEl || !triggerEl) return;
    const trigRect = triggerEl.getBoundingClientRect();
    submenuEl.style.left = "0px";
    submenuEl.style.top = "0px";
    const subRect = submenuEl.getBoundingClientRect();
    const subW = subRect.width || 220;
    const subH = subRect.height || 260;

    let x = trigRect.right + 2;
    if (x + subW + 8 > window.innerWidth && trigRect.left - subW - 2 >= 8) {
      x = trigRect.left - subW - 2;
    }
    const pos = clampMenuPosition(x, Math.max(8, trigRect.top - 6), subW, subH, window.innerWidth, window.innerHeight, 8);
    submenuEl.style.left = `${pos.left}px`;
    submenuEl.style.top = `${pos.top}px`;
  }

  function startBridge(submenu, event) {
    if (!canHover.matches || !submenu) return;
    const openMatch = supportsPopover ? (() => { try { return submenu.matches(":popover-open"); } catch (e) { return false; } })() : submenu.classList.contains("ctx-menu-fallback-open");
    if (!openMatch) return;

    const rect = submenu.getBoundingClientRect();
    const left = event.clientX < rect.left;
    if (!left && event.clientX <= rect.right) return;

    submenu.style.setProperty("--pointer-x", `${event.clientX - rect.left}px`);
    submenu.style.setProperty("--pointer-y", `${event.clientY - rect.top}px`);
    submenu.dataset.bridge = "";

    let timer = null;
    let lastX = event.clientX;
    const stop = () => {
      clearTimeout(timer);
      submenu.removeEventListener("pointermove", extend);
      submenu.removeAttribute("data-bridge");
    };
    const extend = ({ target, clientX }) => {
      if (target !== submenu || (left ? clientX < lastX : clientX > lastX)) {
        stop();
        return;
      }
      lastX = clientX;
      clearTimeout(timer);
      timer = setTimeout(stop, 300);
    };
    timer = setTimeout(stop, 300);
    submenu.addEventListener("pointermove", extend);
    submenu.addEventListener("toggle", stop, { once: true });
  }

  function installFocusGroupFallback(groupEl) {
    if (supportsFocusGroup || !groupEl) return;
    groupEl.setAttribute("role", "menu");
    groupEl.querySelectorAll(":scope > button:not([role])").forEach(btn => {
      btn.setAttribute("role", "menuitem");
    });
    if (groupEl.dataset.fgFallbackBound) return;
    groupEl.dataset.fgFallbackBound = "1";
    groupEl.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const items = Array.from(groupEl.querySelectorAll("button"))
        .filter(item => item.closest('[focusgroup]') === groupEl)
        .filter(item => !item.disabled && item.getAttribute("aria-disabled") !== "true");
      if (items.length === 0) return;
      const current = items.indexOf(document.activeElement);
      const next = event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : current < 0
            ? 0
            : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
      event.preventDefault();
      event.stopPropagation();
      items[next].focus({ preventScroll: true });
    });
  }

  function closeSiblingSubmenus(parentList, exceptSubmenu = null) {
    if (!parentList) return;
    parentList.querySelectorAll(":scope > .ctx-submenu").forEach(sub => {
      if (sub === exceptSubmenu) return;
      hidePopoverCompat(sub);
      const prevBtn = sub.previousElementSibling;
      if (prevBtn && prevBtn.hasAttribute("aria-expanded")) {
        prevBtn.setAttribute("aria-expanded", "false");
      }
    });
  }

  function openSubmenu(trigger, submenu, focusFirst = false) {
    const parentList = trigger.closest('[focusgroup~="menu"]');
    closeSiblingSubmenus(parentList, submenu);
    showPopoverCompat(submenu, trigger);
    if (!supportsAnchorPos || !supportsToggleSource || !supportsPopover) {
      positionSubmenuFallback(submenu, trigger);
    }
    trigger.setAttribute("aria-expanded", "true");
    if (focusFirst) {
      const first = submenu.querySelector("button:not(:disabled)");
      if (first) first.focus({ preventScroll: true });
    }
  }

  function hideSubmenu(submenu, trigger, restoreFocus = false) {
    if (restoreFocus && trigger) {
      trigger.focus({ preventScroll: true });
    }
    hidePopoverCompat(submenu);
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  }

  function closeContextMenu(restoreFocus = false) {
    clearTimeout(submenuHoverTimer);
    const menu = getMenuEl();
    if (!menu) return;
    menu.querySelectorAll(".ctx-submenu").forEach(sub => hidePopoverCompat(sub));
    menu.querySelectorAll('[aria-expanded="true"]').forEach(btn => btn.setAttribute("aria-expanded", "false"));
    hidePopoverCompat(menu);
    isMenuOpenFlag = false;
    const focusTarget = restoreFocus ? previousFocusEl : null;
    previousFocusEl = null;
    if (focusTarget && typeof focusTarget.focus === "function" && focusTarget.isConnected) {
      focusTarget.focus({ preventScroll: true });
    }
  }

  function buildMenuListDOM(listEl, items, label) {
    listEl.innerHTML = "";
    if (label) {
      listEl.setAttribute("aria-label", label);
    }

    items.forEach(item => {
      if (!item) return;
      if (item.type === "sep") {
        const hr = document.createElement("hr");
        hr.className = "ctx-menu-sep";
        listEl.appendChild(hr);
        return;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ctx-menu-item" + (item.danger ? " ctx-menu-item-danger" : "");
      if (item.disabled) btn.disabled = true;

      const iconSpan = document.createElement("span");
      iconSpan.className = "ctx-menu-icon";
      iconSpan.setAttribute("aria-hidden", "true");
      iconSpan.textContent = item.icon || "";
      btn.appendChild(iconSpan);

      const labelSpan = document.createElement("span");
      labelSpan.className = "ctx-menu-label";
      labelSpan.textContent = item.label || "";
      btn.appendChild(labelSpan);

      const hasSub = Array.isArray(item.submenu) && item.submenu.length > 0;
      const hintText = hasSub ? "›" : (item.hint || "");
      if (hintText) {
        const hintSpan = document.createElement("span");
        hintSpan.className = "hint";
        hintSpan.setAttribute("aria-hidden", "true");
        hintSpan.textContent = hintText;
        btn.appendChild(hintSpan);
      }

      btn.addEventListener("pointermove", (e) => {
        if (btn.disabled) return;
        const under = document.elementFromPoint(e.clientX, e.clientY);
        if (!under || !btn.contains(under)) return;
        if (document.activeElement !== btn) {
          btn.focus({ preventScroll: true });
        }
        if (!hasSub) {
          clearTimeout(submenuHoverTimer);
          submenuHoverTimer = setTimeout(() => {
            closeSiblingSubmenus(listEl);
          }, 90);
        }
      });

      if (hasSub) {
        subMenuSeq++;
        const trigId = `ctx-sub-trig-${subMenuSeq}`;
        const subId = `ctx-sub-menu-${subMenuSeq}`;
        btn.id = trigId;
        btn.classList.add("ctx-submenu-trigger");
        btn.setAttribute("aria-haspopup", "menu");
        btn.setAttribute("aria-expanded", "false");
        btn.setAttribute("commandfor", subId);
        btn.setAttribute("command", "toggle-popover");

        const subPop = document.createElement("div");
        subPop.id = subId;
        subPop.className = "ctx-menu ctx-submenu";
        subPop.setAttribute("popover", "auto");

        const subList = document.createElement("div");
        subList.className = "ctx-menu-list";
        subList.setAttribute("focusgroup", "menu nomemory");
        subList.setAttribute("aria-labelledby", trigId);
        buildMenuListDOM(subList, item.submenu, null);
        subPop.appendChild(subList);

        subPop.addEventListener("toggle", (ev) => {
          const isOpen = ev.newState === "open";
          btn.setAttribute("aria-expanded", String(isOpen));
          if (isOpen && (!supportsAnchorPos || !supportsToggleSource)) {
            positionSubmenuFallback(subPop, btn);
          }
        });

        subPop.addEventListener("keydown", (ev) => {
          if (ev.key === "Escape" || ev.key === "ArrowLeft") {
            ev.preventDefault();
            ev.stopPropagation();
            hideSubmenu(subPop, btn, true);
          }
        });

        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (!supportsPopover || !("command" in btn)) {
            const isOpen = subPop.classList.contains("ctx-menu-fallback-open") || (supportsPopover && subPop.matches(":popover-open"));
            if (isOpen) hideSubmenu(subPop, btn, false);
            else openSubmenu(btn, subPop, ev.detail === 0);
          } else if (!supportsAnchorPos || !supportsToggleSource) {
            requestAnimationFrame(() => positionSubmenuFallback(subPop, btn));
          }
        });

        btn.addEventListener("pointerenter", () => {
          clearTimeout(submenuHoverTimer);
          submenuHoverTimer = setTimeout(() => {
            openSubmenu(btn, subPop, false);
          }, 110);
        });

        btn.addEventListener("pointerleave", (ev) => {
          clearTimeout(submenuHoverTimer);
          startBridge(subPop, ev);
        });

        btn.addEventListener("keydown", (ev) => {
          if (ev.key === "ArrowRight") {
            ev.preventDefault();
            ev.stopPropagation();
            openSubmenu(btn, subPop, true);
          }
        });

        listEl.appendChild(btn);
        listEl.appendChild(subPop);
      } else {
        btn.addEventListener("click", () => {
          if (btn.disabled) return;
          closeContextMenu(false);
          if (typeof item.onSelect === "function") {
            item.onSelect();
          }
        });
        listEl.appendChild(btn);
      }
    });

    installFocusGroupFallback(listEl);
  }

  function copyTextQuiet(text, toastMessage) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        if (toastMessage && typeof showToast === "function") showToast(toastMessage);
      }).catch(() => {});
      return;
    }
    const tmp = document.createElement("textarea");
    tmp.value = text;
    tmp.style.position = "fixed";
    tmp.style.opacity = "0";
    document.body.appendChild(tmp);
    tmp.select();
    try {
      document.execCommand("copy");
      if (toastMessage && typeof showToast === "function") showToast(toastMessage);
    } catch (e) {}
    tmp.remove();
  }

  async function pasteIntoEditor(textarea, savedSel) {
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(savedSel.start, savedSel.end);
    let pasted = "";
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        pasted = await navigator.clipboard.readText();
      }
    } catch (e) {
      let ok = false;
      try { ok = document.execCommand("paste"); } catch (err) {}
      if (!ok && typeof showToast === "function") {
        showToast("💡 请使用 Ctrl+V 粘贴剪贴板内容");
      }
      return;
    }
    if (!pasted) return;
    if (savedSel.end > savedSel.start && /^https?:\/\/\S+$/i.test(pasted.trim())) {
      applyTextareaEdit(textarea, applyMarkdownLinkOrImage(textarea.value, savedSel.start, savedSel.end, false, pasted.trim()));
      showToast("✓ 已自动转换为 Markdown 超链接");
      return;
    }
    const edit = makeEditResult(
      textarea.value,
      savedSel.start,
      savedSel.end,
      pasted,
      savedSel.start + pasted.length,
      savedSel.start + pasted.length
    );
    applyTextareaEdit(textarea, edit);
  }

  async function openDocumentLinkFromMenu(href) {
    const info = classifyDocumentLink(href);
    if (info.kind === "anchor") {
      let decoded = info.target;
      try { decoded = decodeURIComponent(info.target); } catch (e) {}
      const targetEl = document.getElementById(decoded) || document.getElementById(info.target);
      if (targetEl) scrollToHeading({ preventDefault() {} }, targetEl.id);
    } else if (info.kind === "external") {
      try {
        await rpcCall("shell.openExternal", { url: info.url });
      } catch (err) {
        showToast("❌ 打开链接失败: " + err.message);
      }
    } else if (info.kind === "relative" && info.path) {
      try {
        if (typeof stashActiveTabState === "function") stashActiveTabState();
        await rpcCall("doc.open", { mode: "relative", path: info.path });
        await loadFile(false);
        if (info.hash) {
          let decoded = info.hash;
          try { decoded = decodeURIComponent(info.hash); } catch (e) {}
          const hEl = document.getElementById(decoded) || document.getElementById(info.hash);
          if (hEl) scrollToHeading({ preventDefault() {} }, hEl.id);
        }
      } catch (err) {
        showToast("⚠️ " + err.message);
      }
    } else if (info.kind === "blocked") {
      showToast("⚠️ 已拦截不支持的链接协议");
    }
  }

  function buildTabContextItems(tabEl) {
    const tabId = tabEl.getAttribute("data-tab-id");
    const idx = typeof openTabs !== "undefined" ? openTabs.findIndex(t => t.id === tabId) : -1;
    const tab = idx >= 0 ? openTabs[idx] : null;
    const hasPath = !!(tab && !tab.isMemory && tab.path);
    const hasOthers = typeof openTabs !== "undefined" && openTabs.some(t => t.id !== tabId && !t.pinned);
    const hasRight = typeof openTabs !== "undefined" && openTabs.slice(idx + 1).some(t => !t.pinned);

    return [
      { label: "新建空白标签", icon: "＋", hint: "Ctrl+N", onSelect: () => newBlankTab() },
      { label: tab && tab.pinned ? "取消固定标签" : "固定标签", icon: "📌", onSelect: () => toggleTabPin(tabId) },
      { type: "sep" },
      { label: "关闭当前标签", icon: "✕", hint: "Ctrl+W", onSelect: () => closeTab(tabId) },
      { label: "关闭其他标签", icon: "◫", disabled: !hasOthers, onSelect: () => closeOtherTabs(tabId) },
      { label: "关闭右侧标签", icon: "⇥", disabled: !hasRight, onSelect: () => closeTabsToRight(tabId) },
      { label: "关闭全部标签", icon: "🗑️", danger: true, onSelect: () => closeAllTabs() },
      ...(tab && tab.missing ? [{ label: "重新选择文件定位", icon: "📂", onSelect: () => relocateMissingTab(tabId) }] : []),
      { type: "sep" },
      {
        label: (typeof uiPrefsCache !== "undefined" && uiPrefsCache.tabTitleMode === "heading") ? "标签改用文件名显示" : "标签改用首个 H1 标题显示",
        icon: "🏷️",
        onSelect: () => {
          const next = (typeof uiPrefsCache !== "undefined" && uiPrefsCache.tabTitleMode === "heading") ? "filename" : "heading";
          setTabTitleMode(next, true);
        }
      },
      {
        label: "复制文件路径",
        icon: "📋",
        disabled: !hasPath,
        onSelect: () => copyTextQuiet(tab.path, "✓ 已复制文件路径")
      }
    ];
  }

  function buildSidebarFileItems(fileEl) {
    const filePath = fileEl.getAttribute("data-path") || "";
    return [
      { label: "打开此文件", icon: "📂", onSelect: () => openRecentPath(filePath) },
      { label: "复制文件路径", icon: "📋", disabled: !filePath, onSelect: () => copyTextQuiet(filePath, "✓ 已复制文件路径") }
    ];
  }

  function buildEditorContextItems(textarea, savedSel) {
    const hasSel = savedSel.end > savedSel.start;
    const runMd = (action) => () => applyEditorAction(action, savedSel);

    return [
      {
        label: "剪切",
        icon: "✂️",
        hint: "Ctrl+X",
        disabled: !hasSel,
        onSelect: () => {
          const text = textarea.value;
          const selected = text.slice(savedSel.start, savedSel.end);
          copyTextQuiet(selected);
          applyTextareaEdit(textarea, makeEditResult(text, savedSel.start, savedSel.end, "", savedSel.start, savedSel.start));
        }
      },
      {
        label: "复制",
        icon: "📋",
        hint: "Ctrl+C",
        disabled: !hasSel,
        onSelect: () => copyTextQuiet(textarea.value.slice(savedSel.start, savedSel.end), "✓ 已复制选中文本")
      },
      {
        label: "粘贴",
        icon: "📥",
        hint: "Ctrl+V",
        onSelect: () => pasteIntoEditor(textarea, savedSel)
      },
      {
        label: "全选",
        icon: "⬜",
        hint: "Ctrl+A",
        disabled: !textarea.value.length,
        onSelect: () => {
          textarea.focus();
          textarea.setSelectionRange(0, textarea.value.length);
        }
      },
      { type: "sep" },
      {
        label: "Markdown 格式",
        icon: "✨",
        submenu: [
          { label: "粗体", icon: "𝐁", hint: "Ctrl+B", onSelect: runMd("bold") },
          { label: "斜体", icon: "𝐼", hint: "Ctrl+I", onSelect: runMd("italic") },
          { label: "删除线", icon: "S̶", hint: "Ctrl+Shift+X", onSelect: runMd("strike") },
          { label: "行内代码", icon: "`", hint: "Ctrl+`", onSelect: runMd("inlineCode") },
          { type: "sep" },
          { label: "一级标题 H1", icon: "H1", hint: "Ctrl+1", onSelect: runMd("h1") },
          { label: "二级标题 H2", icon: "H2", hint: "Ctrl+2", onSelect: runMd("h2") },
          { label: "三级标题 H3", icon: "H3", hint: "Ctrl+3", onSelect: runMd("h3") },
          { label: "清除标题格式", icon: "¶", onSelect: runMd("paragraph") },
          { type: "sep" },
          { label: "无序列表", icon: "•", hint: "Ctrl+Shift+U", onSelect: runMd("ul") },
          { label: "有序列表", icon: "1.", hint: "Ctrl+Shift+O", onSelect: runMd("ol") },
          { label: "待办清单", icon: "☑", hint: "Ctrl+Shift+T", onSelect: runMd("task") },
          { label: "引用块", icon: "”", hint: "Ctrl+Shift+Q", onSelect: runMd("quote") },
          { type: "sep" },
          { label: "超链接", icon: "🔗", hint: "Ctrl+Shift+K", onSelect: runMd("link") },
          { label: "插入图片", icon: "🖼", onSelect: runMd("image") },
          { label: "代码块", icon: "</>", hint: "Ctrl+Shift+C", onSelect: runMd("codeBlock") },
          { label: "提示框", icon: "💡", onSelect: runMd("callout") },
          { label: "插入表格", icon: "⊞", onSelect: runMd("table") },
          { label: "分割线", icon: "—", hint: "Ctrl+Shift+-", onSelect: runMd("hr") }
        ]
      },
      { type: "sep" },
      { label: "一键自动排版", icon: "✨", hint: "Ctrl+Shift+F", onSelect: () => autoFormatDocument() },
      { label: "保存修改", icon: "💾", hint: "Ctrl+S", onSelect: () => saveCurrentContent() }
    ];
  }

  function buildPreviewContextItems(target) {
    const selectedText = (window.getSelection ? window.getSelection().toString() : "").trim();
    const linkEl = target.closest ? target.closest("a[href]") : null;
    const imgEl = target.closest ? target.closest("img") : null;
    const preEl = target.closest ? target.closest("pre") : null;
    const hasFile = !!(currentDocData && currentDocData.hasFile);
    const items = [];

    if (selectedText) {
      items.push(
        {
          label: "复制选中文本",
          icon: "📋",
          hint: "Ctrl+C",
          onSelect: () => copyTextQuiet(selectedText, "✓ 已复制选中文本")
        },
        {
          label: "复制为 Markdown 引用",
          icon: "💬",
          onSelect: () => {
            const quoted = selectedText.split(/\r?\n/).map(line => `> ${line}`).join("\n");
            copyTextQuiet(quoted, "✓ 已复制为 Markdown 引用");
          }
        },
        {
          label: "在文档中查找",
          icon: "🔍",
          onSelect: () => {
            const container = document.getElementById("search-container");
            const input = document.getElementById("search-input");
            if (container && !container.classList.contains("active")) {
              toggleSearch();
            }
            if (input) {
              input.value = selectedText.slice(0, 80);
              handleSearch(input.value);
              input.focus();
            }
          }
        }
      );
    }

    if (linkEl) {
      const href = linkEl.getAttribute("href") || "";
      items.push(
        {
          label: "打开链接",
          icon: "🌐",
          onSelect: () => openDocumentLinkFromMenu(href)
        },
        {
          label: "复制链接地址",
          icon: "🔗",
          onSelect: () => copyTextQuiet(href, "✓ 已复制链接地址")
        }
      );
    }

    if (imgEl && imgEl.src) {
      items.push(
        {
          label: "放大查看图片",
          icon: "🔍",
          onSelect: () => openLightbox(imgEl.src)
        },
        {
          label: "复制图片地址",
          icon: "🖼️",
          onSelect: () => copyTextQuiet(imgEl.getAttribute("src") || imgEl.src, "✓ 已复制图片地址")
        }
      );
    }

    if (preEl) {
      const codeNode = preEl.querySelector("code");
      const codeText = (codeNode ? codeNode.innerText : preEl.innerText) || "";
      items.push({
        label: "复制代码块内容",
        icon: "📄",
        disabled: !codeText.trim(),
        onSelect: () => copyTextQuiet(codeText, "✓ 已复制代码块")
      });
    }

    if (items.length > 0) {
      items.push({ type: "sep" });
    }

    const isZen = document.body.classList.contains("zen-mode");
    items.push(
      {
        label: isEditorOpen ? "关闭分屏编辑" : "开启分屏编辑",
        icon: isEditorOpen ? "👁️" : "✏️",
        hint: "Ctrl+E",
        onSelect: () => toggleEditor()
      },
      {
        label: "一键自动排版",
        icon: "✨",
        hint: "Ctrl+Shift+F",
        disabled: !hasFile,
        onSelect: () => autoFormatDocument()
      },
      {
        label: "页内查找文字",
        icon: "🔍",
        hint: "Ctrl+F",
        disabled: !hasFile,
        onSelect: () => toggleSearch()
      },
      {
        label: "导出与复制",
        icon: "📤",
        disabled: !hasFile,
        submenu: [
          { label: "导出为独立网页 (HTML)", icon: "🌐", onSelect: () => exportStandaloneHTML() },
          { label: "打印 / 另存为 PDF", icon: "🖨️", hint: "Ctrl+P", onSelect: () => triggerPrint() },
          { type: "sep" },
          { label: "复制 Markdown 源码", icon: "📝", onSelect: () => copyMarkdownSource() },
          { label: "复制纯文本", icon: "📄", onSelect: () => copyPlainText() }
        ]
      },
      { type: "sep" },
      {
        label: isZen ? "退出专注模式" : "专注阅读模式",
        icon: "🧘",
        hint: "F11",
        onSelect: () => toggleZenMode()
      },
      {
        label: "回到顶部",
        icon: "⬆️",
        disabled: !hasFile,
        onSelect: () => scrollToTop()
      }
    );

    return items;
  }

  function buildChromeFallbackItems() {
    const isSidebarHidden = document.getElementById("sidebar")?.classList.contains("hidden");
    return [
      { label: "打开文档", icon: "📂", hint: "Ctrl+O", onSelect: () => openFileDialog() },
      { label: isSidebarHidden ? "展开侧栏" : "收起侧栏", icon: "📋", hint: "Ctrl+B", onSelect: () => toggleSidebar() },
      { label: "命令面板", icon: "⌘", hint: "Ctrl+K", onSelect: () => showCommandPalette() },
      { type: "sep" },
      { label: "快捷键说明", icon: "⌨️", hint: "?", onSelect: () => showShortcutsModal() }
    ];
  }

  function resolveContextItems(target) {
    const tabEl = target.closest ? target.closest(".tab-item[data-tab-id]") : null;
    if (tabEl) {
      return { items: buildTabContextItems(tabEl), label: "标签页菜单", savedSelection: null };
    }

    const fileEl = target.closest ? target.closest(".file-item[data-path]") : null;
    if (fileEl) {
      return { items: buildSidebarFileItems(fileEl), label: "文件菜单", savedSelection: null };
    }

    const editorEl = document.getElementById("editor-textarea");
    if (editorEl && (target === editorEl || editorEl.contains(target))) {
      const savedSel = { start: editorEl.selectionStart, end: editorEl.selectionEnd };
      return { items: buildEditorContextItems(editorEl, savedSel), label: "编辑区菜单", savedSelection: savedSel };
    }

    const contentArea = document.getElementById("content-area");
    if (contentArea && (target === contentArea || contentArea.contains(target))) {
      return { items: buildPreviewContextItems(target), label: "阅读区菜单", savedSelection: null };
    }

    return { items: buildChromeFallbackItems(), label: "快捷菜单", savedSelection: null };
  }

  function openMenuAt(x, y, items, label, openedViaKeyboard) {
    const menu = getMenuEl();
    const list = getListEl();
    const anchor = getAnchorEl();
    if (!menu || !list || !anchor) return;

    closeAllDropdowns();
    hideTooltip();
    buildMenuListDOM(list, items, label);

    anchor.style.left = `${x}px`;
    anchor.style.top = `${y}px`;
    showPopoverCompat(menu, anchor);
    isMenuOpenFlag = true;

    if (!supportsAnchorPos || !supportsToggleSource || !supportsPopover) {
      positionMenuFallback(menu, x, y);
    }

    if (openedViaKeyboard) {
      const first = list.querySelector("button:not(:disabled)");
      if (first) first.focus({ preventScroll: true });
    }
  }

  function initContextMenu() {
    const menu = getMenuEl();
    if (!menu || menu.dataset.ctxBound) return;
    menu.dataset.ctxBound = "1";

    menu.addEventListener("toggle", (e) => {
      if (e.target !== menu) return;
      if (e.newState === "closed") {
        isMenuOpenFlag = false;
        clearTimeout(submenuHoverTimer);
        menu.querySelectorAll(".ctx-submenu").forEach(sub => hidePopoverCompat(sub));
        menu.querySelectorAll('[aria-expanded="true"]').forEach(btn => btn.setAttribute("aria-expanded", "false"));
      }
    });

    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeContextMenu(true);
      } else if (e.key === "Tab") {
        closeContextMenu(false);
      }
    });

    document.addEventListener("contextmenu", (e) => {
      // Hold Shift+Right-Click to bypass custom menu and allow native browser menu
      if (e.shiftKey) return;

      const target = e.target;
      if (!target) return;

      // Preserve native editing menu for utility search/filter inputs
      if (target.closest && target.closest("input, textarea:not(#editor-textarea)")) {
        return;
      }

      // If right-clicked inside our own custom menu, just suppress nested browser menu
      if (target.closest && target.closest(".ctx-menu")) {
        e.preventDefault();
        return;
      }

      e.preventDefault();
      previousFocusEl = document.activeElement;

      const viaKeyboard = (e.clientX === 0 && e.clientY === 0);
      let x = e.clientX;
      let y = e.clientY;
      if (viaKeyboard && target.getBoundingClientRect) {
        const r = target.getBoundingClientRect();
        x = Math.round(r.left + Math.min(40, r.width / 2));
        y = Math.round(r.top + Math.min(24, r.height / 2));
      }
      lastPointerOpenCoords = { x, y };

      const ctx = resolveContextItems(target);
      openMenuAt(x, y, ctx.items, ctx.label, viaKeyboard);
    });

    // Outside click dismiss fallback when native popover auto-dismiss isn't available
    document.addEventListener("pointerdown", (e) => {
      if (!isContextMenuOpen()) return;
      if (e.target && e.target.closest && e.target.closest(".ctx-menu")) return;
      if (!supportsPopover) {
        closeContextMenu(false);
      }
    });

    document.addEventListener("scroll", (e) => {
      if (!isContextMenuOpen()) return;
      if (e.target && e.target.closest && e.target.closest(".ctx-menu")) return;
      closeContextMenu(false);
    }, true);

    window.addEventListener("blur", () => {
      if (isContextMenuOpen()) closeContextMenu(false);
    });

    window.addEventListener("resize", () => {
      if (isContextMenuOpen()) closeContextMenu(false);
    });
  }

  // Accessible Singleton Tooltip Popover (WCAG 1.4.13 Hoverable/Dismissible/Persistent)
  let activeTipTrigger = null;
  let tipShowTimer = null;
  let tipHideTimer = null;
  let lastTipShownAt = 0;

  function getTooltipEl() {
    return document.getElementById("app-tooltip");
  }

  function isTooltipHintSupported() {
    const probe = document.createElement("div");
    probe.popover = "hint";
    return probe.popover === "hint";
  }

  function isTooltipOpen(tip) {
    if (!tip) return false;
    if (supportsPopover) {
      try {
        return tip.matches(":popover-open");
      } catch (e) {}
    }
    return tip.classList.contains("app-tooltip-fallback-open");
  }

  function hideTooltip() {
    clearTimeout(tipShowTimer);
    clearTimeout(tipHideTimer);
    const tip = getTooltipEl();
    if (activeTipTrigger && activeTipTrigger.getAttribute("aria-describedby") === "app-tooltip") {
      activeTipTrigger.removeAttribute("aria-describedby");
    }
    activeTipTrigger = null;
    if (!tip) return;
    if (supportsPopover && typeof tip.hidePopover === "function") {
      try {
        if (tip.matches(":popover-open")) tip.hidePopover();
      } catch (e) {}
    }
    tip.classList.remove("app-tooltip-fallback-open");
  }

  function renderTooltipContent(tip, titleText, shortcutText, descText) {
    tip.textContent = "";
    const row = document.createElement("div");
    row.className = "app-tooltip-row";

    const titleEl = document.createElement("span");
    titleEl.className = "app-tooltip-title";
    titleEl.textContent = titleText;
    row.appendChild(titleEl);

    if (shortcutText) {
      const kbd = document.createElement("kbd");
      kbd.className = "app-tooltip-kbd";
      kbd.textContent = shortcutText;
      row.appendChild(kbd);
    }
    tip.appendChild(row);

    if (descText) {
      const descEl = document.createElement("div");
      descEl.className = "app-tooltip-desc";
      descEl.textContent = descText;
      tip.appendChild(descEl);
    }
  }

  function showTooltipFor(trigger) {
    const tip = getTooltipEl();
    if (!tip || !trigger || !trigger.isConnected) return;
    if (isContextMenuOpen()) return;

    const titleText = (trigger.getAttribute("data-tooltip") || "").trim();
    const shortcutText = (trigger.getAttribute("data-shortcut") || "").trim();
    const descText = (trigger.getAttribute("data-tooltip-desc") || "").trim();
    if (!titleText) return;

    if (activeTipTrigger && activeTipTrigger !== trigger && activeTipTrigger.getAttribute("aria-describedby") === "app-tooltip") {
      activeTipTrigger.removeAttribute("aria-describedby");
    }
    activeTipTrigger = trigger;

    renderTooltipContent(tip, titleText, shortcutText, descText);

    if (!supportsPopover) {
      tip.classList.add("app-tooltip-fallback-open");
    } else {
      if (!isTooltipHintSupported() && tip.getAttribute("popover") === "hint") {
        tip.setAttribute("popover", "manual");
      }
      if (isTooltipOpen(tip)) {
        try { tip.hidePopover(); } catch (e) {}
      }
      try {
        tip.showPopover();
      } catch (e) {
        tip.classList.add("app-tooltip-fallback-open");
      }
    }

    tip.style.left = "0px";
    tip.style.top = "0px";
    const trigRect = trigger.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const pos = calcTooltipPosition(
      trigRect,
      tipRect.width || 160,
      tipRect.height || 32,
      window.innerWidth,
      window.innerHeight,
      8
    );

    tip.style.left = `${pos.left}px`;
    tip.style.top = `${pos.top}px`;
    tip.setAttribute("data-placement", pos.placement);
    tip.style.setProperty("--tooltip-arrow-x", `${pos.arrowX}px`);

    const accessibleName = (
      trigger.getAttribute("aria-label") ||
      trigger.textContent ||
      ""
    ).replace(/\s+/g, " ").trim();
    const fullHintText = [titleText, shortcutText, descText].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (!trigger.hasAttribute("aria-describedby") && fullHintText && fullHintText !== accessibleName) {
      trigger.setAttribute("aria-describedby", "app-tooltip");
    }

    lastTipShownAt = Date.now();
  }

  function scheduleShowTooltip(trigger, delayMs) {
    clearTimeout(tipShowTimer);
    clearTimeout(tipHideTimer);
    const warm = (Date.now() - lastTipShownAt) < 350;
    const wait = warm ? 0 : delayMs;
    if (wait <= 0) {
      showTooltipFor(trigger);
    } else {
      tipShowTimer = setTimeout(() => showTooltipFor(trigger), wait);
    }
  }

  function scheduleHideTooltip(delayMs = 110) {
    clearTimeout(tipShowTimer);
    clearTimeout(tipHideTimer);
    tipHideTimer = setTimeout(() => hideTooltip(), delayMs);
  }

  function initTooltips() {
    const tip = getTooltipEl();
    if (!tip || tip.dataset.tipBound) return;
    tip.dataset.tipBound = "1";

    if (!isTooltipHintSupported()) {
      tip.setAttribute("popover", "manual");
    }

    // Upfront ARIA scan so icon-only controls always carry an accessible name
    document.querySelectorAll("[data-tooltip]").forEach(el => {
      const hasName = el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") || el.textContent.trim().length > 0;
      if (!hasName) {
        el.setAttribute("aria-label", el.getAttribute("data-tooltip") || "");
      }
    });

    document.addEventListener("pointerover", (e) => {
      const trigger = e.target && e.target.closest ? e.target.closest("[data-tooltip]") : null;
      if (!trigger) return;
      if (e.relatedTarget && trigger.contains(e.relatedTarget)) return;
      scheduleShowTooltip(trigger, 260);
    });

    document.addEventListener("pointerout", (e) => {
      const trigger = e.target && e.target.closest ? e.target.closest("[data-tooltip]") : null;
      if (!trigger) return;
      if (e.relatedTarget && (trigger.contains(e.relatedTarget) || tip.contains(e.relatedTarget))) return;
      scheduleHideTooltip(110);
    });

    tip.addEventListener("pointerenter", () => {
      clearTimeout(tipHideTimer);
    });

    tip.addEventListener("pointerleave", (e) => {
      if (e.relatedTarget && activeTipTrigger && activeTipTrigger.contains(e.relatedTarget)) return;
      scheduleHideTooltip(110);
    });

    document.addEventListener("focusin", (e) => {
      const trigger = e.target && e.target.closest ? e.target.closest("[data-tooltip]") : null;
      if (!trigger) return;
      try {
        if (!trigger.matches(":focus-visible")) return;
      } catch (err) {}
      scheduleShowTooltip(trigger, 0);
    });

    document.addEventListener("focusout", (e) => {
      if (!activeTipTrigger) return;
      if (e.relatedTarget && activeTipTrigger.contains(e.relatedTarget)) return;
      hideTooltip();
    });

    document.addEventListener("pointerdown", () => hideTooltip());
    document.addEventListener("scroll", () => {
      if (isTooltipOpen(tip) || tipShowTimer) hideTooltip();
    }, true);
    window.addEventListener("blur", () => hideTooltip());
    window.addEventListener("resize", () => hideTooltip());
  }

  window.initContextMenu = initContextMenu;
  window.closeContextMenu = closeContextMenu;
  window.isContextMenuOpen = isContextMenuOpen;
  window.initTooltips = initTooltips;
  window.hideTooltip = hideTooltip;
})();
