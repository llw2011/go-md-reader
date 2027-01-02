import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rpcSrc = fs.readFileSync(path.resolve(__dirname, "..", "assets", "rpc.js"), "utf8");
const docSrc = fs.readFileSync(path.resolve(__dirname, "..", "assets", "doc.js"), "utf8");

function makeEl() {
  return {
    innerHTML: "",
    textContent: "",
    value: "",
    title: "",
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    appendChild() {},
    querySelectorAll: () => [],
    getAttribute: () => null,
    setAttribute() {}
  };
}

function loadTabsSandbox(options = {}) {
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl());
    return elements.get(id);
  };
  const toasts = [];
  const diskFiles = new Map(Object.entries(options.files || {})); // path -> content
  let currentPath = options.currentPath || "";
  let currentContent = options.currentContent || "";

  const rpcCall = async (method, params) => {
    if (method === "doc.open" && params.mode === "path") {
      if (!diskFiles.has(params.path)) throw new Error("文件不存在或无法访问");
      currentPath = params.path;
      currentContent = diskFiles.get(params.path);
      return { ok: true, opened: true, path: params.path };
    }
    if (method === "doc.open" && params.mode === "content") {
      currentPath = "";
      currentContent = params.content || "";
      return { ok: true, opened: true };
    }
    if (method === "doc.open" && params.mode === "dialog") {
      if (options.dialogCancelled || !options.dialogPath) return { opened: false };
      const p = options.dialogPath;
      currentPath = p;
      currentContent = diskFiles.get(p) || "# relocated";
      return { ok: true, opened: true, path: p };
    }
    if (method === "doc.get") {
      if (!currentPath) return { hasFile: false };
      const name = currentPath.split(/[\\/]/).pop();
      return {
        hasFile: true, filepath: currentPath, filename: name,
        isMemory: false, rawContent: currentContent, html: "<p>" + currentContent + "</p>", toc: []
      };
    }
    if (method === "doc.exists") {
      const exists = {};
      const keys = Array.from(diskFiles.keys());
      for (const p of params.paths || []) {
        const hit = keys.some(k => k.toLowerCase() === p.toLowerCase());
        exists[p] = hit;
      }
      return { exists };
    }
    if (method === "session.save" || method === "doc.close") return { ok: true };
    if (method === "session.load") return options.sessionLoadResult || { exists: false };
    throw new Error("unexpected rpc: " + method);
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    window: {},
    document: {
      getElementById: getEl,
      createElement: makeEl,
      title: "",
      body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }
    },
    rpcCall
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(rpcSrc, ctx, { filename: "assets/rpc.js" });
  vm.runInContext(docSrc, ctx, { filename: "assets/doc.js" });

  // Override top-level function declarations from rpc.js/doc.js AFTER evaluation.
  sandbox.rpcCall = rpcCall;
  sandbox.getFileIcon = () => "doc";
  sandbox.onclickAttr = () => "";
  sandbox.showToast = (msg) => toasts.push(msg);
  sandbox.showConfirmDialog = async () => options.confirmChoice || "discard";
  sandbox.saveCurrentContent = async () => true;
  sandbox.applyEditorLayout = () => {};
  sandbox.updateEditorStatus = () => {};
  sandbox.loadFile = async () => {
    if (!currentPath) return;
    const name = currentPath.split(/[\\/]/).pop();
    sandbox.syncTabFromLoadedDoc({
      hasFile: true, filepath: currentPath, filename: name,
      isMemory: false, rawContent: currentContent
    });
  };

  return {
    run: (code) => vm.runInContext(code, ctx),
    getEl,
    toasts,
    diskFiles
  };
}

test("missing tab click activates it, shows card, and repeated clicks keep working", async () => {
  const env = loadTabsSandbox({ files: { "D:/ok.md": "# ok" }, currentPath: "D:/ok.md" });
  env.run(`
    openTabs = [
      { id: "path:D:/ok.md", path: "D:/ok.md", name: "ok.md", isMemory: false, dirty: false },
      { id: "path:E:/gone.md", path: "E:/gone.md", name: "gone.md", isMemory: false, dirty: false }
    ];
    activeTabId = "path:D:/ok.md";
  `);
  await env.run(`switchTab("path:E:/gone.md")`);
  assert.equal(env.run("activeTabId"), "path:E:/gone.md");
  assert.equal(env.run("openTabs.find(t => t.id === activeTabId).missing"), true);
  assert.match(env.getEl("content").innerHTML, /找不到这个文件/);
  assert.ok(env.toasts.some(t => t.includes("gone.md")));

  // Second click on the SAME active missing tab must retry instead of early-returning.
  env.getEl("content").innerHTML = "cleared";
  await env.run(`switchTab("path:E:/gone.md")`);
  assert.match(env.getEl("content").innerHTML, /找不到这个文件/);

  // File comes back on disk -> same tab retries and succeeds cleanly.
  env.diskFiles.set("E:/gone.md", "# back");
  await env.run(`switchTab("path:E:/gone.md")`);
  assert.equal(env.run(`openTabs.filter(t => sameLaunchPath(t.path, "E:/gone.md")).length`), 1);
  assert.equal(env.run(`openTabs.find(t => t.path === "E:/gone.md").missing`), false);
});

test("closeTab removes missing tab and switches to neighbor even when neighbor is also missing", async () => {
  const env = loadTabsSandbox({ files: {} });
  env.run(`
    openTabs = [
      { id: "a", path: "E:/a.md", name: "a.md", isMemory: false, dirty: false },
      { id: "b", path: "E:/b.md", name: "b.md", isMemory: false, dirty: false }
    ];
    activeTabId = "";
  `);
  await env.run(`switchTab("a")`);
  await env.run(`closeTab("a")`);
  assert.equal(env.run("openTabs.length"), 1);
  assert.equal(env.run("openTabs[0].id"), "b");
  assert.equal(env.run("activeTabId"), "b");

  await env.run(`closeTab("b")`);
  assert.equal(env.run("openTabs.length"), 0);
  assert.equal(env.run("activeTabId"), "");
});

test("sameLaunchPath deduplicates case/slash variants in restoreSession and keeps surviving tabs when active file is gone", async () => {
  const env = loadTabsSandbox({
    files: { "D:/Docs/Alive.md": "# alive" }
  });
  const ok2 = await env.run(`restoreSession(Promise.resolve({
    exists: true,
    data: {
      tabs: [
        { id: "p1", path: "d:/docs/alive.md", name: "alive.md", isMemory: false },
        { id: "p2", path: "D:/Docs/Alive.md", name: "Alive.md", isMemory: false },
        { id: "g1", path: "E:/gone.md", name: "gone.md", isMemory: false },
        { id: "g2", path: "E:/gone2.md", name: "gone2.md", isMemory: false }
      ],
      activeTabId: "g1",
      editorOpen: false,
      editorMode: "split"
    }
  }), Promise.resolve({ hasFile: false }))`);
  assert.equal(ok2, true);
  assert.equal(env.run("openTabs.length"), 3, "duplicate path variants merged and gone tabs preserved");
  assert.match(env.getEl("content").innerHTML, /找不到这个文件/);
  await env.run("markMissingSessionTabs()");
  assert.equal(env.run(`openTabs.find(t => t.path === "E:/gone.md").missing`), true);
  assert.equal(env.run(`openTabs.find(t => t.path === "E:/gone2.md").missing`), true);
  assert.equal(env.run(`openTabs.find(t => t.path === "d:/docs/alive.md").missing`), false);
});

test("relocateMissingTab reuses the tab and merges any duplicate target tab", async () => {
  const env = loadTabsSandbox({
    files: { "E:/new/moved.md": "# moved", "D:/other.md": "# other" },
    dialogPath: "E:/new/moved.md"
  });
  env.run(`
    openTabs = [
      { id: "cur", path: "D:/other.md", name: "other.md", isMemory: false, dirty: false },
      { id: "old", path: "E:/old/moved.md", name: "moved.md", isMemory: false, dirty: false },
      { id: "otherDup", path: "e:/NEW/moved.md", name: "moved.md", isMemory: false, dirty: false }
    ];
    activeTabId = "cur";
  `);
  await env.run(`switchTab("old")`);
  assert.equal(env.run(`openTabs.find(t => t.id === "old").missing`), true);
  await env.run(`relocateMissingTab("old")`);
  assert.equal(env.run("openTabs.length"), 2, "duplicate tab pointing at relocated file merged away, unrelated tab kept");
  assert.equal(env.run(`openTabs.find(t => t.id === "old").path`), "E:/new/moved.md");
  assert.equal(env.run(`openTabs.find(t => t.id === "old").name`), "moved.md");
  assert.equal(env.run(`openTabs.find(t => t.id === "old").missing`), false);
});
