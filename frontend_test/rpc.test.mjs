import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rpcSource = fs.readFileSync(path.resolve(__dirname, "..", "assets", "rpc.js"), "utf8");

function loadRpcSandbox(overrides = {}) {
  const windowObj = {};
  const sandbox = {
    window: windowObj,
    document: { getElementById: () => null },
    btoa: (bin) => Buffer.from(bin, "binary").toString("base64"),
    setTimeout,
    clearTimeout,
    Uint8Array,
    Map,
    Promise,
    Error,
    JSON,
    String,
    ...overrides
  };
  sandbox.window = windowObj;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(rpcSource, ctx, { filename: "assets/rpc.js" });

  return {
    window: windowObj,
    rpcCall: (method, params) => vm.runInContext(`rpcCall`, ctx)(method, params),
    pendingSize: () => vm.runInContext(`rpcPending.size`, ctx),
    escapeHtml: vm.runInContext(`escapeHtml`, ctx),
    escapeRegex: vm.runInContext(`escapeRegex`, ctx),
    arrayBufferToBase64: vm.runInContext(`arrayBufferToBase64`, ctx),
    describeLoadError: vm.runInContext(`describeLoadError`, ctx),
    calcSyncedScrollTop: vm.runInContext(`calcSyncedScrollTop`, ctx),
    computeTOCParents: vm.runInContext(`computeTOCParents`, ctx),
    filterCommandItems: vm.runInContext(`filterCommandItems`, ctx),
    classifyDocumentLink: vm.runInContext(`classifyDocumentLink`, ctx),
    applyInlineWrap: vm.runInContext(`applyInlineWrap`, ctx),
    applyLineHeading: vm.runInContext(`applyLineHeading`, ctx),
    applyLinePrefix: vm.runInContext(`applyLinePrefix`, ctx),
    applyIndent: vm.runInContext(`applyIndent`, ctx),
    applySmartEnter: vm.runInContext(`applySmartEnter`, ctx),
    applyMarkdownLinkOrImage: vm.runInContext(`applyMarkdownLinkOrImage`, ctx),
    clampMenuPosition: vm.runInContext(`clampMenuPosition`, ctx),
    extractFirstHeadingTitle: vm.runInContext(`extractFirstHeadingTitle`, ctx),
    computeTabDisplayTitle: vm.runInContext(`computeTabDisplayTitle`, ctx),
    toggleTaskLineInText: vm.runInContext(`toggleTaskLineInText`, ctx),
    buildInlineStyleString: vm.runInContext(`buildInlineStyleString`, ctx),
    computePageTurnDelta: vm.runInContext(`computePageTurnDelta`, ctx),
    calcTooltipPosition: vm.runInContext(`calcTooltipPosition`, ctx)
  };
}

test("rpcCall rejects when WebView2 bridge is not ready", async () => {
  const env = loadRpcSandbox();
  await assert.rejects(() => env.rpcCall("doc.get"), /WebView2 IPC/);
  assert.equal(env.pendingSize(), 0);
});

test("rpcCall assigns monotonic ids and resolves out-of-order responses accurately", async () => {
  const env = loadRpcSandbox();
  const dispatched = [];
  env.window.__appCall = (id, method, paramsJSON) => {
    dispatched.push({ id, method, params: JSON.parse(paramsJSON) });
  };

  const p1 = env.rpcCall("doc.get", { a: 1 });
  const p2 = env.rpcCall("doc.preview", { content: "# hi" });
  const p3 = env.rpcCall("prefs.get");

  assert.equal(env.pendingSize(), 3);
  assert.deepEqual(dispatched, [
    { id: 1, method: "doc.get", params: { a: 1 } },
    { id: 2, method: "doc.preview", params: { content: "# hi" } },
    { id: 3, method: "prefs.get", params: {} }
  ]);

  // Out-of-order resolution + rejection
  env.window.__rpcResolve(2, { html: "<h1>hi</h1>" });
  env.window.__rpcReject(3, "权限不足");
  env.window.__rpcResolve(1, { filename: "a.md" });

  assert.deepEqual(await p2, { html: "<h1>hi</h1>" });
  await assert.rejects(() => p3, { message: "权限不足" });
  assert.deepEqual(await p1, { filename: "a.md" });
  assert.equal(env.pendingSize(), 0);
});

test("duplicate or unknown resolve/reject calls are safe no-ops and empty message falls back", async () => {
  const env = loadRpcSandbox();
  env.window.__appCall = () => {};

  const p1 = env.rpcCall("doc.open", { path: "a.md" });
  assert.equal(env.pendingSize(), 1);

  env.window.__rpcResolve(999, { ignored: true });
  env.window.__rpcReject(999, "ignored");
  assert.equal(env.pendingSize(), 1);

  env.window.__rpcReject(1, "");
  // Duplicate resolve after settle must be ignored
  env.window.__rpcResolve(1, { stale: true });

  await assert.rejects(() => p1, { message: "操作失败" });
  assert.equal(env.pendingSize(), 0);
});

test("rpcCall cleans rpcPending map when __appCall throws synchronously", async () => {
  const env = loadRpcSandbox();
  env.window.__appCall = () => {
    throw new Error("IPC disconnected");
  };

  await assert.rejects(() => env.rpcCall("doc.save", {}), /IPC disconnected/);
  assert.equal(env.pendingSize(), 0);
});

test("rpc.js pure helpers escape HTML/regex and encode large binary buffers", () => {
  const env = loadRpcSandbox();

  assert.equal(env.escapeHtml(`<a href="x&y">`), `&lt;a href=&quot;x&amp;y&quot;&gt;`);
  assert.equal(env.escapeHtml(null), "");
  assert.equal(env.escapeRegex("a.b+(c)?[0]$"), "a\\.b\\+\\(c\\)\\?\\[0\\]\\$");

  const buf = new Uint8Array(70000);
  for (let i = 0; i < buf.length; i++) buf[i] = i & 0xff;
  const b64 = env.arrayBufferToBase64(buf.buffer);
  assert.equal(Buffer.from(b64, "base64").compare(Buffer.from(buf)), 0);
});

test("describeLoadError maps known and unknown error kinds to user-friendly messages", () => {
  const env = loadRpcSandbox();
  assert.equal(env.describeLoadError("notfound").title, "找不到这个文件");
  assert.equal(env.describeLoadError("denied").icon, "🔒");
  assert.equal(env.describeLoadError("parse").title, "文件内容无法显示");
  assert.equal(env.describeLoadError("toolarge").title, "文件太大");
  assert.equal(env.describeLoadError("something-else").title, env.describeLoadError("").title);
});

test("calcSyncedScrollTop scales scroll offsets proportionally and guards zero range", () => {
  const env = loadRpcSandbox();
  assert.equal(env.calcSyncedScrollTop(50, 100, 100, 1000, 200), 0);
  assert.equal(env.calcSyncedScrollTop(200, 1000, 200, 2200, 200), 500);
  assert.equal(env.calcSyncedScrollTop(9999, 500, 100, 900, 100), 800);
});

test("computeTOCParents builds heading parent links and child flags cleanly", () => {
  const env = loadRpcSandbox();
  const nodes = env.computeTOCParents([
    { level: 1, id: "a", title: "A" },
    { level: 2, id: "a1", title: "A1" },
    { level: 3, id: "a1x", title: "A1x" },
    { level: 1, id: "b", title: "B" }
  ]);
  assert.equal(nodes[0].parentIndex, -1);
  assert.equal(nodes[0].hasChildren, true);
  assert.equal(nodes[1].parentIndex, 0);
  assert.equal(nodes[1].hasChildren, true);
  assert.equal(nodes[2].parentIndex, 1);
  assert.equal(nodes[2].hasChildren, false);
  assert.equal(nodes[3].parentIndex, -1);
  assert.equal(nodes[3].hasChildren, false);
});

test("filterCommandItems matches titles and keywords case-insensitively", () => {
  const env = loadRpcSandbox();
  const list = [
    { title: "📂 打开文档", keywords: "open file", hint: "Ctrl+O" },
    { title: "🧘 专注阅读模式", keywords: "zen focus", hint: "F11" },
    { title: "切换皮肤：深色", keywords: "dark theme", hint: "皮肤" }
  ];
  assert.equal(env.filterCommandItems(list, "").length, 3);
  assert.deepEqual(env.filterCommandItems(list, "ZEN").map(x => x.hint), ["F11"]);
  assert.deepEqual(env.filterCommandItems(list, "皮肤").map(x => x.hint), ["皮肤"]);
  assert.equal(env.filterCommandItems(list, "nonexistent").length, 0);
});

test("classifyDocumentLink distinguishes anchors, external URLs, blocked schemes, and relative files", () => {
  const env = loadRpcSandbox();
  assert.deepEqual({ ...env.classifyDocumentLink("#section-1") }, { kind: "anchor", target: "section-1" });
  assert.deepEqual({ ...env.classifyDocumentLink("https://example.com/a?x=1") }, { kind: "external", url: "https://example.com/a?x=1" });
  assert.deepEqual({ ...env.classifyDocumentLink("//cdn.example.com/lib") }, { kind: "external", url: "https://cdn.example.com/lib" });
  assert.deepEqual({ ...env.classifyDocumentLink("mailto:hi@example.com") }, { kind: "external", url: "mailto:hi@example.com" });
  assert.equal(env.classifyDocumentLink("javascript:alert(1)").kind, "blocked");
  assert.equal(env.classifyDocumentLink("file:///c:/windows/win.ini").kind, "blocked");
  assert.deepEqual({ ...env.classifyDocumentLink("./sub/doc.md#s1") }, { kind: "relative", path: "./sub/doc.md", hash: "s1" });
});

test("applyInlineWrap wraps selection/placeholder and unwraps surrounding or inner tokens", () => {
  const env = loadRpcSandbox();
  // Wrap empty selection
  const w1 = env.applyInlineWrap("hello ", 6, 6, "**", "**", "文本");
  assert.equal(w1.value, "hello **文本**");
  assert.equal(w1.value.slice(w1.selectionStart, w1.selectionEnd), "文本");

  // Unwrap surrounding tokens
  const u1 = env.applyInlineWrap("hello **world**!", 8, 13, "**", "**");
  assert.equal(u1.value, "hello world!");
  assert.equal(u1.value.slice(u1.selectionStart, u1.selectionEnd), "world");

  // Unwrap selected tokens directly
  const u2 = env.applyInlineWrap("a ~~cut~~ b", 2, 9, "~~", "~~");
  assert.equal(u2.value, "a cut b");
  assert.equal(u2.value.slice(u2.selectionStart, u2.selectionEnd), "cut");

  // Single-star italic does not treat double-star bold as already italic
  const w2 = env.applyInlineWrap("**bold**", 2, 6, "*", "*");
  assert.equal(w2.value, "***bold***");
});

test("applyLineHeading toggles, switches, and clears Markdown heading levels", () => {
  const env = loadRpcSandbox();
  const h2 = env.applyLineHeading("Title line\nsecond", 3, 3, 2);
  assert.equal(h2.value, "## Title line\nsecond");

  const h3 = env.applyLineHeading("## Title line\nsecond", 5, 5, 3);
  assert.equal(h3.value, "### Title line\nsecond");

  const off = env.applyLineHeading("### Title line", 5, 5, 3);
  assert.equal(off.value, "Title line");

  const clear = env.applyLineHeading("# One\n## Two\n", 0, 13, 0);
  assert.equal(clear.value, "One\nTwo\n");
});

test("applyLinePrefix toggles ul, ol, task, and quote prefixes across multi-line selections", () => {
  const env = loadRpcSandbox();
  const ul = env.applyLinePrefix("alpha\nbeta", 0, 10, "ul");
  assert.equal(ul.value, "- alpha\n- beta");
  assert.equal(env.applyLinePrefix(ul.value, 0, ul.value.length, "ul").value, "alpha\nbeta");

  const ol = env.applyLinePrefix("- alpha\n- beta", 0, 14, "ol");
  assert.equal(ol.value, "1. alpha\n2. beta");
  assert.equal(env.applyLinePrefix(ol.value, 0, ol.value.length, "ol").value, "alpha\nbeta");

  const task = env.applyLinePrefix("1. todo one\n2. todo two", 0, 23, "task");
  assert.equal(task.value, "- [ ] todo one\n- [ ] todo two");
  assert.equal(env.applyLinePrefix(task.value, 0, task.value.length, "task").value, "todo one\ntodo two");

  const quote = env.applyLinePrefix("line 1\nline 2", 0, 13, "quote");
  assert.equal(quote.value, "> line 1\n> line 2");
  assert.equal(env.applyLinePrefix(quote.value, 0, quote.value.length, "quote").value, "line 1\nline 2");
});

test("applyIndent handles single-caret spaces and multi-line indent/outdent", () => {
  const env = loadRpcSandbox();
  const caret = env.applyIndent("abc", 1, 1, false, 2);
  assert.equal(caret.value, "a  bc");
  assert.equal(caret.selectionStart, 3);

  const ind = env.applyIndent("one\ntwo", 0, 7, false, 2);
  assert.equal(ind.value, "  one\n  two");

  const out = env.applyIndent("  one\n\ttwo", 2, 10, true, 2);
  assert.equal(out.value, "one\ntwo");
});

test("applySmartEnter continues lists/quotes and exits on empty markers", () => {
  const env = loadRpcSandbox();
  assert.equal(env.applySmartEnter("plain text", 5, 5), null);

  const taskCont = env.applySmartEnter("- [x] done", 10, 10);
  assert.equal(taskCont.value, "- [x] done\n- [ ] ");

  const olCont = env.applySmartEnter("  2. item", 9, 9);
  assert.equal(olCont.value, "  2. item\n  3. ");

  const quoteCont = env.applySmartEnter("> note", 6, 6);
  assert.equal(quoteCont.value, "> note\n> ");

  const exitEmpty = env.applySmartEnter("- [ ] item\n- [ ] ", 17, 17);
  assert.equal(exitEmpty.value, "- [ ] item\n");
});

test("applyMarkdownLinkOrImage formats selections, URLs, and pasted URLs", () => {
  const env = loadRpcSandbox();
  const pasted = env.applyMarkdownLinkOrImage("See Docs now", 4, 8, false, "https://go.dev");
  assert.equal(pasted.value, "See [Docs](https://go.dev) now");

  const selUrl = env.applyMarkdownLinkOrImage("https://example.com", 0, 19, false);
  assert.equal(selUrl.value, "[链接文本](https://example.com)");
  assert.equal(selUrl.value.slice(selUrl.selectionStart, selUrl.selectionEnd), "链接文本");

  const img = env.applyMarkdownLinkOrImage("logo", 0, 4, true);
  assert.equal(img.value, "![logo](path/to/image.png)");
  assert.equal(img.value.slice(img.selectionStart, img.selectionEnd), "path/to/image.png");
});

test("clampMenuPosition keeps context menu within viewport and flips near edges", () => {
  const env = loadRpcSandbox();
  assert.deepEqual({ ...env.clampMenuPosition(100, 120, 200, 260, 1280, 720) }, { left: 100, top: 120 });
  assert.deepEqual({ ...env.clampMenuPosition(1200, 680, 200, 260, 1280, 720) }, { left: 1000, top: 420 });
  assert.deepEqual({ ...env.clampMenuPosition(50, 50, 220, 300, 240, 320, 8) }, { left: 12, top: 12 });
});

test("calcTooltipPosition centers, clamps edge overflow with arrowX tracking, and flips to top", () => {
  const env = loadRpcSandbox();
  const centered = env.calcTooltipPosition({ left: 300, top: 80, width: 40, height: 28, bottom: 108 }, 120, 32, 1280, 720, 8);
  assert.deepEqual({ ...centered }, { left: 260, top: 116, placement: "bottom", arrowX: 60 });

  const clampedLeft = env.calcTooltipPosition({ left: 4, top: 80, width: 24, height: 28, bottom: 108 }, 120, 32, 1280, 720, 8);
  assert.deepEqual({ ...clampedLeft }, { left: 8, top: 116, placement: "bottom", arrowX: 12 });

  const flippedTop = env.calcTooltipPosition({ left: 400, top: 680, width: 40, height: 28, bottom: 708 }, 120, 32, 1280, 720, 8);
  assert.deepEqual({ ...flippedTop }, { left: 360, top: 640, placement: "top", arrowX: 60 });
});

test("extractFirstHeadingTitle skips frontmatter/fences, strips inline markup and truncates", () => {
  const env = loadRpcSandbox();
  const src = [
    "---",
    "title: fake",
    "---",
    "## 前置二级标题不算",
    "```markdown",
    "# 围栏内假标题",
    "```",
    "## 二级不算",
    "# **真实** `标题` [链接](https://example.com) &amp; *斜体* ###",
    "# 第二个 H1"
  ].join("\n");
  assert.equal(env.extractFirstHeadingTitle(src), "真实 标题 链接 & 斜体");
  assert.equal(env.extractFirstHeadingTitle("---\n---\n## 只有二级"), "");
  const long = "# " + "长".repeat(80);
  assert.equal(Array.from(env.extractFirstHeadingTitle(long, 20)).length, 21);
  assert.equal(env.computeTabDisplayTitle("a.md", src, "heading"), "真实 标题 链接 & 斜体");
  assert.equal(env.computeTabDisplayTitle("a.md", "正文无标题", "heading"), "a.md");
  assert.equal(env.computeTabDisplayTitle("a.md", src, "filename"), "a.md");
});

test("toggleTaskLineInText flips only target checkbox line across CRLF/ordered/indent variants", () => {
  const env = loadRpcSandbox();
  const src = "- [ ] a\r\n  - [x] b\r\n1. [X] c\r\nplain [ ] text";
  assert.equal(env.toggleTaskLineInText(src, 0, true).text, "- [x] a\n  - [x] b\n1. [X] c\nplain [ ] text");
  assert.equal(env.toggleTaskLineInText(src, 1, false).text, "- [ ] a\n  - [ ] b\n1. [X] c\nplain [ ] text");
  assert.equal(env.toggleTaskLineInText(src, 2, false).text, "- [ ] a\n  - [x] b\n1. [ ] c\nplain [ ] text");
  assert.equal(env.toggleTaskLineInText(src, 3, true).changed, false);
});

test("buildInlineStyleString emits compact inline CSS and skips transparent/default noise", () => {
  const env = loadRpcSandbox();
  const s = env.buildInlineStyleString({
    fontFamily: "Inter, sans-serif", fontSize: "16px", fontWeight: "400", fontStyle: "normal",
    lineHeight: "1.7", color: "rgb(30, 41, 59)", textAlign: "center",
    backgroundColor: "rgba(0, 0, 0, 0)", marginBottom: "12px", paddingLeft: "0px",
    borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "rgb(226, 232, 240)"
  }, "p");
  assert.ok(s.includes("font-family: Inter, sans-serif"));
  assert.ok(s.includes("text-align: center"));
  assert.ok(!s.includes("font-weight"));
  assert.ok(!s.includes("background-color"));
  assert.ok(s.includes("margin-bottom: 12px"));
  assert.ok(!s.includes("padding-left"));
  assert.ok(s.includes("border-bottom: 1px solid rgb(226, 232, 240)"));
});

test("computePageTurnDelta pages on Space/PgDn/PgUp and yields to inputs/modals/editor-only", () => {
  const env = loadRpcSandbox();
  const base = { activeTag: "BODY", clientHeight: 800 };
  assert.equal(env.computePageTurnDelta({ ...base, key: " " }), 704);
  assert.equal(env.computePageTurnDelta({ ...base, key: " ", shiftKey: true }), -704);
  assert.equal(env.computePageTurnDelta({ ...base, key: "PageDown" }), 704);
  assert.equal(env.computePageTurnDelta({ ...base, key: "PageUp" }), -704);
  // Focused button gets page-turned on Space instead of clicking (Enter still activates).
  assert.equal(env.computePageTurnDelta({ ...base, key: " ", activeTag: "BUTTON" }), 704);
  assert.equal(env.computePageTurnDelta({ ...base, key: " ", activeTag: "TEXTAREA" }), 0);
  assert.equal(env.computePageTurnDelta({ ...base, key: "PageDown", activeTag: "INPUT" }), 0);
  assert.equal(env.computePageTurnDelta({ ...base, key: " ", isContentEditable: true }), 0);
  assert.equal(env.computePageTurnDelta({ ...base, key: " ", overlayOpen: true }), 0);
  assert.equal(env.computePageTurnDelta({ ...base, key: " ", editorOnly: true }), 0);
  assert.equal(env.computePageTurnDelta({ ...base, key: " " + "a" }), 0);
});

test("proportional scrollbar sync round-trips within 1px so scrollbars never oscillate", () => {
  const env = loadRpcSandbox();
  // Editor track: 600px client, 5000px scroll (max 4400); preview track: 600px client, 12000px scroll (max 11400)
  for (const srcTop of [0, 1, 37, 1234, 2200, 4399, 4400]) {
    const pv = env.calcSyncedScrollTop(srcTop, 5000, 600, 12000, 600);
    const back = env.calcSyncedScrollTop(pv, 12000, 600, 5000, 600);
    assert.ok(Math.abs(back - srcTop) <= 1, `round trip drift too large for ${srcTop}: ${back}`);
  }
});
