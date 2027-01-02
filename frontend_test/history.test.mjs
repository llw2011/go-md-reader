import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rpcSrc = fs.readFileSync(path.resolve(__dirname, "..", "assets", "rpc.js"), "utf8");
const docSrc = fs.readFileSync(path.resolve(__dirname, "..", "assets", "doc.js"), "utf8");
const wsSrc = fs.readFileSync(path.resolve(__dirname, "..", "assets", "workspace.js"), "utf8");

function loadSandbox() {
  const sandbox = {
    window: { addEventListener() {} },
    document: { getElementById: () => null, querySelectorAll: () => [], addEventListener() {} },
    navigator: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    String,
    Number
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(rpcSrc, ctx, { filename: "rpc.js" });
  vm.runInContext(docSrc, ctx, { filename: "doc.js" });
  vm.runInContext(wsSrc, ctx, { filename: "workspace.js" });
  return {
    itemHTML: (it, idx) => vm.runInContext("buildHistoryItemHTML", ctx)(it, idx),
    diffHTML: (res, key) => vm.runInContext("buildHistoryDiffHTML", ctx)(res, key)
  };
}

test("buildHistoryDiffHTML renders escaped add/del rows and collapses long unchanged runs", () => {
  const env = loadSandbox();
  const lines = [];
  for (let i = 1; i <= 12; i++) {
    lines.push({ type: "same", text: "ctx" + i + "<script>", oldLine: i, newLine: i });
  }
  lines.push({ type: "del", text: "removed", oldLine: 13, newLine: 0 });
  lines.push({ type: "add", text: "added <b>", oldLine: 0, newLine: 13 });
  const html = env.diffHTML({ lines, added: 1, removed: 1, oldLabel: "旧 <快照>", newLabel: "当前" }, 0);
  assert.ok(html.includes("diff-add"));
  assert.ok(html.includes("diff-del"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;b&gt;"));
  assert.ok(html.includes("旧 &lt;快照&gt;"));
  assert.ok(html.includes("中间 8 行未变化"));
  assert.ok(html.includes('data-history-gap="history-gap-0-0"'));

  const same = env.diffHTML({ lines: [{ type: "same", text: "x", oldLine: 1, newLine: 1 }], added: 0, removed: 0 }, 1);
  assert.ok(same.includes("没有差异"));
});

test("buildHistoryItemHTML escapes notes and shows action buttons", () => {
  const env = loadSandbox();
  const html = env.itemHTML({ id: "20260101-000000", createdAt: "2026-01-01 00:00:00", size: 1024, preview: "p", note: '定稿" onclick="x', hidden: false }, 2);
  assert.ok(html.includes("data-history-diff"));
  assert.ok(html.includes("data-history-note-toggle"));
  assert.ok(html.includes("data-history-hide"));
  assert.ok(!html.includes('onclick="x"'));
});
