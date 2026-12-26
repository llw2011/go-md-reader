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
    nextDraftTabName: get("nextDraftTabName"),
    buildSearchRegex: get("buildSearchRegex"),
    encodingLabel: get("encodingLabel"),
    countWritingStats: get("countWritingStats"),
    computeTypewriterScroll: get("computeTypewriterScroll"),
    countCodeLines: get("countCodeLines"),
    sortTabsPinnedFirst: get("sortTabsPinnedFirst"),
    computeTabReorder: get("computeTabReorder"),
    buildDissolveParticles: get("buildDissolveParticles"),
    buildSparkleParticles: get("buildSparkleParticles"),
    stepParticles: get("stepParticles"),
    expApproach: get("expApproach"),
    classifyToastTone: get("classifyToastTone"),
    gmrSeededRandom: get("gmrSeededRandom"),    plain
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

test("nextDraftTabName assigns unique blank-tab names", () => {
  const env = loadSandbox();
  assert.equal(env.nextDraftTabName([]), "未命名草稿.md");
  assert.equal(env.nextDraftTabName(["notes.md"]), "未命名草稿.md");
  assert.equal(env.nextDraftTabName(["未命名草稿.md"]), "未命名草稿 2.md");
  assert.equal(env.nextDraftTabName(["未命名草稿.md", "未命名草稿 2.md"]), "未命名草稿 3.md");
  assert.equal(env.nextDraftTabName(["未命名草稿 2.md"]), "未命名草稿.md");
});

test("buildSearchRegex honors literal, case, whole-word and regex options", () => {
  const env = loadSandbox();
  assert.equal(env.buildSearchRegex("   "), null);
  assert.equal(env.buildSearchRegex(null), null);

  const literal = env.buildSearchRegex("a.b");
  assert.equal(literal.flags, "gi");
  assert.equal(literal.test("xa.by"), true);
  assert.equal(literal.test("xaXby"), false);

  const cs = env.buildSearchRegex("Hello", { caseSensitive: true });
  assert.equal(cs.flags, "g");
  assert.equal(cs.test("hello"), false);
  assert.equal(cs.test("Hello"), true);

  const ci = env.buildSearchRegex("hello");
  assert.equal(ci.test("HELLO"), true);

  const word = env.buildSearchRegex("cat", { wholeWord: true });
  assert.equal(word.test("concatenate"), false);
  assert.equal(word.test("a cat!"), true);

  const re = env.buildSearchRegex("w(or|orld)", { regex: true });
  assert.equal(re.test("world"), true);
  assert.equal(env.buildSearchRegex("(", { regex: true }), null);
});

test("encodingLabel maps backend encodings to display labels", () => {
  const env = loadSandbox();
  assert.equal(env.encodingLabel("utf-8"), "UTF-8");
  assert.equal(env.encodingLabel("UTF-8-BOM"), "UTF-8 BOM");
  assert.equal(env.encodingLabel("utf-16le"), "UTF-16 LE");
  assert.equal(env.encodingLabel("utf-16be"), "UTF-16 BE");
  assert.equal(env.encodingLabel("gb18030"), "GBK");
  assert.equal(env.encodingLabel("gbk"), "GBK");
  assert.equal(env.encodingLabel("gb2312"), "GBK");
  assert.equal(env.encodingLabel(""), "");
  assert.equal(env.encodingLabel(null), "");
});

test("countWritingStats counts CJK characters and Latin words", () => {
  const env = loadSandbox();
  assert.deepEqual(env.plain(env.countWritingStats("你好世界 hello world")), {
    chars: 16,
    nonSpace: 14,
    words: 6,
    readMinutes: 1
  });
  assert.deepEqual(env.plain(env.countWritingStats("")), {
    chars: 0, nonSpace: 0, words: 0, readMinutes: 0
  });
  assert.equal(env.countWritingStats("word ".repeat(900).trim()).readMinutes, 3);
});

test("computeTypewriterScroll centers target line and clamps at zero", () => {
  const env = loadSandbox();
  assert.equal(env.computeTypewriterScroll(0, 20, 400), 0);
  assert.equal(env.computeTypewriterScroll(20, 20, 400), 210);
  assert.equal(env.computeTypewriterScroll(50, 0, 0), 50 * 23 - 200 + 11.5);
});

test("countCodeLines ignores trailing newline", () => {
  const env = loadSandbox();
  assert.equal(env.countCodeLines(""), 1);
  assert.equal(env.countCodeLines("a\nb"), 2);
  assert.equal(env.countCodeLines("a\nb\n"), 2);
});

test("sortTabsPinnedFirst and computeTabReorder keep stable order", () => {
  const env = loadSandbox();
  const tabs = [{ id: "a" }, { id: "b", pinned: true }, { id: "c", pinned: true }, { id: "d" }];
  assert.deepEqual(env.plain(env.sortTabsPinnedFirst(tabs).map(t => t.id)), ["b", "c", "a", "d"]);
  assert.deepEqual(env.plain(env.computeTabReorder(["a", "b", "c", "d"], "d", "b", false)), ["a", "d", "b", "c"]);
  assert.deepEqual(env.plain(env.computeTabReorder(["a", "b", "c", "d"], "a", "c", true)), ["b", "c", "a", "d"]);
  assert.deepEqual(env.plain(env.computeTabReorder(["a", "b"], "x", "b", false)), ["a", "b"]);
});

test("motion helpers: particles decay to zero and respect direction", () => {
  const env = loadSandbox();
  const rect = { left: 100, top: 50, width: 180, height: 32 };
  const parts = env.buildDissolveParticles(rect, { seed: 123 });
  assert.ok(parts.length > 50, "expected dense particle cloud");
  assert.ok(parts.every(p => p.life > 0.4 && p.life < 0.9));
  const first = parts[0];
  const startX = first.x;
  let alive = env.stepParticles([first], 0.05);
  assert.ok(alive.length === 1 && alive[0].x > startX && alive[0].alpha < 1);
  alive = env.stepParticles(alive, 5); // clamped to 0.05
  assert.equal(alive.length, 1);
  let pool = env.buildSparkleParticles(200, 100, { count: 20 });
  for (let i = 0; i < 40 && pool.length; i++) pool = env.stepParticles(pool, 0.05);
  assert.equal(pool.length, 0);
});

test("motion helpers: tone classification, expApproach convergence and seeded determinism", () => {
  const env = loadSandbox();
  assert.equal(env.classifyToastTone("❌ 保存失败"), "error");
  assert.equal(env.classifyToastTone("⚠️ 注意"), "warn");
  assert.equal(env.classifyToastTone("✓ 已保存: a.md"), "success");
  assert.equal(env.classifyToastTone("正在加载…"), "progress");
  assert.equal(env.classifyToastTone("普通提示"), "info");

  const next = env.expApproach(0, 100, 20, 0.016);
  assert.ok(next > 0 && next < 100);
  assert.equal(env.expApproach(100, 100, 20, 0.016), 100);

  const a = env.gmrSeededRandom(99);
  const b = env.gmrSeededRandom(99);
  assert.equal(a(), b());
});


test("boot hints parser whitelists theme and reads sidebar flag", () => {
  const sandbox = { URLSearchParams, module: { exports: {} } };
  sandbox.window = undefined;
  vm.createContext(sandbox);
  const bootSrc = fs.readFileSync(path.resolve(__dirname, "..", "assets", "boot.js"), "utf8");
  vm.runInContext(bootSrc, sandbox, { filename: "assets/boot.js" });
  const { parseBootHints } = sandbox.module.exports;
  assert.deepEqual(JSON.parse(JSON.stringify(parseBootHints("?theme=sepia&sb=1"))), { theme: "sepia", sidebarHidden: true });
  assert.deepEqual(JSON.parse(JSON.stringify(parseBootHints(""))), { theme: "light", sidebarHidden: false });
  assert.deepEqual(JSON.parse(JSON.stringify(parseBootHints("?theme=__proto__&sb=0"))), { theme: "light", sidebarHidden: false });
});
