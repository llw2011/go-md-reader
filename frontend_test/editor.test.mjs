import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rpcSource = fs.readFileSync(path.resolve(__dirname, "..", "assets", "rpc.js"), "utf8");

function loadSandbox() {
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
    String
  };
  sandbox.window = windowObj;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(rpcSource, ctx, { filename: "assets/rpc.js" });
  const get = (name) => vm.runInContext(name, ctx);
  const plain = (v) => JSON.parse(JSON.stringify(v));
  return {
    isInsideFencedCode: get("isInsideFencedCode"),
    extractSourceHeadings: get("extractSourceHeadings"),
    pairHeadingsWithTOC: get("pairHeadingsWithTOC"),
    findEditorAnchor: get("findEditorAnchor"),
    computeLineCol: get("computeLineCol"),
    applySmartEnter: get("applySmartEnter"),
    plain
  };
}

test("isInsideFencedCode detects backtick and tilde fences", () => {
  const env = loadSandbox();
  const doc = "intro\n```go\nfunc main() {}\n```\n- item\n~~~\ncode\n~~~\nend";
  const goLine = doc.indexOf("func main");
  const afterFence = doc.indexOf("- item");
  const tildeLine = doc.indexOf("code");
  const endLine = doc.indexOf("end");
  assert.equal(env.isInsideFencedCode(doc, goLine), true);
  assert.equal(env.isInsideFencedCode(doc, afterFence), false);
  assert.equal(env.isInsideFencedCode(doc, tildeLine), true);
  assert.equal(env.isInsideFencedCode(doc, endLine), false);
  assert.equal(env.isInsideFencedCode("plain text with ``` inline", 5), false);
});

test("applySmartEnter does not continue list markers inside fenced code", () => {
  const env = loadSandbox();
  const inFence = "```\n- item";
  assert.equal(env.applySmartEnter(inFence, inFence.length, inFence.length), null);

  const outside = "- first";
  const edit = env.applySmartEnter(outside, outside.length, outside.length);
  assert.ok(edit, "expected list continuation outside fences");
  assert.equal(edit.replacement, "\n- ");
});

test("extractSourceHeadings skips frontmatter and fenced code", () => {
  const env = loadSandbox();
  const md = [
    "---",
    "title: demo",
    "---",
    "# Top",
    "",
    "```bash",
    "# not a heading",
    "```",
    "## Second ##",
    "### Third"
  ].join("\n");
  const heads = env.extractSourceHeadings(md);
  assert.deepEqual(env.plain(heads), [
    { line: 3, level: 1, text: "Top" },
    { line: 8, level: 2, text: "Second" },
    { line: 9, level: 3, text: "Third" }
  ]);
});

test("pairHeadingsWithTOC zips equal-length lists and falls back to text matching", () => {
  const env = loadSandbox();
  const heads = [
    { line: 2, level: 1, text: "A" },
    { line: 6, level: 2, text: "B" }
  ];
  const toc = [
    { level: 1, id: "a", title: "A" },
    { level: 2, id: "b", title: "B" }
  ];
  assert.deepEqual(env.plain(env.pairHeadingsWithTOC(heads, toc)), [
    { line: 2, level: 1, id: "a" },
    { line: 6, level: 2, id: "b" }
  ]);

  const mismatched = env.pairHeadingsWithTOC(
    [{ line: 4, level: 1, text: "Intro" }, { line: 9, level: 2, text: "Details" }],
    [{ level: 1, id: "intro", title: "Intro" }, { level: 2, id: "extra", title: "Other" }, { level: 2, id: "det", title: "Details" }]
  );
  assert.deepEqual(env.plain(mismatched), [
    { line: 4, level: 1, id: "intro" },
    { line: 9, level: 2, id: "det" }
  ]);
});

test("findEditorAnchor picks the heading covering a line", () => {
  const env = loadSandbox();
  const anchors = [
    { line: 0, level: 1, id: "h1" },
    { line: 10, level: 2, id: "h2" },
    { line: 20, level: 2, id: "h3" }
  ];
  assert.equal(env.findEditorAnchor(anchors, 5).current.id, "h1");
  assert.equal(env.findEditorAnchor(anchors, 10).current.id, "h2");
  assert.equal(env.findEditorAnchor(anchors, 25).current.id, "h3");
  assert.equal(env.findEditorAnchor(anchors, 25).next, null);
  assert.equal(env.findEditorAnchor([], 5), null);
});

test("computeLineCol returns 1-based line and column", () => {
  const env = loadSandbox();
  assert.deepEqual(env.plain(env.computeLineCol("abc\ndef", 0)), { line: 1, col: 1 });
  assert.deepEqual(env.plain(env.computeLineCol("abc\ndef", 4)), { line: 2, col: 1 });
  assert.deepEqual(env.plain(env.computeLineCol("abc\ndef", 6)), { line: 2, col: 3 });
  assert.deepEqual(env.plain(env.computeLineCol("", 0)), { line: 1, col: 1 });
});
