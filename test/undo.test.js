import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installClaude, uninstallClaude } from "../src/install.js";
import { apply, plan } from "../src/restore.js";
import { list, snap } from "../src/snapshots.js";
import { openStore } from "../src/store.js";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "ai-undo.js");
let tmp;

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-undo-test-"));
  process.env.AI_UNDO_HOME = path.join(tmp, "home");
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** @param {string} name @param {Record<string, string>} files */
function project(name, files) {
  const dir = path.join(tmp, name);
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  return dir;
}
const read = (/** @type {string} */ d, /** @type {string} */ f) => fs.readFileSync(path.join(d, f), "utf8");
const exists = (/** @type {string} */ d, /** @type {string} */ f) => fs.existsSync(path.join(d, f));

test("undo reverts edits, re-creates deleted files and removes created ones; redo brings them back", () => {
  const dir = project("basic", { "a.txt": "one\n", "src/b.js": "let b = 1;\n", "keep.md": "keep\n" });
  const store = openStore(dir, { create: true });
  assert.ok(snap(store, { agent: "test" }));

  // the "agent" works
  fs.writeFileSync(path.join(dir, "a.txt"), "two\n");
  fs.rmSync(path.join(dir, "src", "b.js"));
  fs.mkdirSync(path.join(dir, "new", "deep"), { recursive: true });
  fs.writeFileSync(path.join(dir, "new", "deep", "c.js"), "created\n");

  const p = plan(store, {});
  assert.ok(!("error" in p));
  const byPath = Object.fromEntries(p.files.map((f) => [f.path, f.status]));
  assert.deepEqual(byPath, { "a.txt": "M", "src/b.js": "A", "new/deep/c.js": "D" });

  apply(store, p);
  assert.equal(read(dir, "a.txt"), "one\n");
  assert.equal(read(dir, "src/b.js"), "let b = 1;\n");
  assert.ok(!exists(dir, "new/deep/c.js"));
  assert.ok(!exists(dir, "new"), "empty folders left by removed files are cleaned up");
  assert.equal(read(dir, "keep.md"), "keep\n");

  const r = plan(store, { redo: true });
  assert.ok(!("error" in r));
  apply(store, r);
  assert.equal(read(dir, "a.txt"), "two\n");
  assert.ok(!exists(dir, "src/b.js"));
  assert.equal(read(dir, "new/deep/c.js"), "created\n");
});

test("no snapshot is recorded when nothing changed", () => {
  const dir = project("nochange", { "x.txt": "x" });
  const store = openStore(dir, { create: true });
  assert.ok(snap(store, {}));
  assert.equal(snap(store, {}), null);
  assert.equal(list(store).length, 1);
});

test("ignored files are neither snapshotted nor removed", () => {
  const dir = project("ignored", { ".gitignore": "secret.env\nbuild/\n", "app.js": "1", "node_modules/m/index.js": "m" });
  const store = openStore(dir, { create: true });
  snap(store, {});
  fs.writeFileSync(path.join(dir, "secret.env"), "TOKEN=1");
  fs.mkdirSync(path.join(dir, "build"));
  fs.writeFileSync(path.join(dir, "build", "out.js"), "out");
  fs.writeFileSync(path.join(dir, "app.js"), "2");
  const p = plan(store, {});
  assert.ok(!("error" in p));
  assert.deepEqual(p.files.map((f) => f.path), ["app.js"]);
  apply(store, p);
  assert.equal(read(dir, "app.js"), "1");
  assert.ok(exists(dir, "secret.env") && exists(dir, "build/out.js") && exists(dir, "node_modules/m/index.js"));
});

test("the user's own git repository is left untouched", () => {
  const dir = project("userrepo", { "f.txt": "v1\n" });
  const g = (/** @type {string[]} */ ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8" }).trim();
  g("init", "-q", "-b", "main");
  g("add", ".");
  g("commit", "-q", "-m", "init");
  fs.writeFileSync(path.join(dir, "f.txt"), "v2\n");
  g("add", "f.txt"); // staged change in the user's index
  fs.writeFileSync(path.join(dir, "u.txt"), "untracked\n");
  const headBefore = g("rev-parse", "HEAD");
  const statusBefore = g("status", "--porcelain");

  const store = openStore(path.join(dir), { create: true });
  assert.equal(store.root, fs.realpathSync.native(dir));
  assert.equal(openStore(path.join(dir, "."), {})?.gitDir, store.gitDir);
  snap(store, {});
  fs.writeFileSync(path.join(dir, "f.txt"), "agent\n");
  fs.rmSync(path.join(dir, "u.txt"));
  const p = plan(store, {});
  assert.ok(!("error" in p));
  apply(store, p);

  assert.equal(read(dir, "f.txt"), "v2\n");
  assert.equal(read(dir, "u.txt"), "untracked\n");
  assert.equal(g("rev-parse", "HEAD"), headBefore);
  assert.equal(g("status", "--porcelain"), statusBefore);
  assert.equal(g("branch", "--list").includes("ai-undo"), false);
});

test("undo can be limited to some paths, and can target an older snapshot", () => {
  const dir = project("paths", { "a.txt": "a0", "b.txt": "b0" });
  const store = openStore(dir, { create: true });
  snap(store, { label: "first" });
  fs.writeFileSync(path.join(dir, "a.txt"), "a1");
  snap(store, { label: "second" });
  fs.writeFileSync(path.join(dir, "a.txt"), "a2");
  fs.writeFileSync(path.join(dir, "b.txt"), "b2");

  const only = plan(store, { paths: [path.join(dir, "b.txt")] });
  assert.ok(!("error" in only));
  apply(store, only);
  assert.equal(read(dir, "a.txt"), "a2");
  assert.equal(read(dir, "b.txt"), "b0");

  const first = list(store).find((s) => s.label === "first");
  const older = plan(store, { n: first?.n });
  assert.ok(!("error" in older));
  apply(store, older);
  assert.equal(read(dir, "a.txt"), "a0");
});

test("install/uninstall claude keeps the user's other hooks and is idempotent", () => {
  const dir = project("claude", { "x": "x" });
  const file = path.join(dir, ".claude", "settings.local.json");
  fs.mkdirSync(path.dirname(file));
  const other = { matcher: "Bash", hooks: [{ type: "command", command: "echo mine" }] };
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { PreToolUse: [other] } }));

  assert.equal(installClaude({ root: dir, perTool: true }).changed, true);
  assert.equal(installClaude({ root: dir, perTool: true }).changed, false);
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(s.permissions, { allow: ["Bash(ls)"] });
  assert.equal(s.hooks.PreToolUse.length, 2);
  assert.match(s.hooks.UserPromptSubmit[0].hooks[0].command, /ai-undo snap --hook claude/);

  uninstallClaude({ root: dir });
  const u = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(u.hooks, { PreToolUse: [other] });
});

test("cli: hook mode reads the project dir from the agent payload; --quiet never fails", () => {
  const dir = project("cli", { "main.py": "print(1)\n" });
  const env = { ...process.env, AI_UNDO_HOME: process.env.AI_UNDO_HOME };
  const run = (/** @type {string[]} */ args, /** @type {string} */ input = "") =>
    spawnSync(process.execPath, [BIN, ...args], { cwd: tmp, env, input, encoding: "utf8" });

  const payload = JSON.stringify({ cwd: dir, session_id: "s1", hook_event_name: "UserPromptSubmit" });
  assert.equal(run(["snap", "--hook", "claude", "--quiet"], payload).status, 0);
  fs.writeFileSync(path.join(dir, "main.py"), "print(2)\n");

  const ls = run(["list", "--dir", dir]);
  assert.equal(ls.status, 0);
  assert.match(ls.stdout, /#1 /);

  const dry = run(["undo", "--dir", dir, "--dry-run"]);
  assert.match(dry.stdout, /revert {2}main\.py/);
  assert.equal(read(dir, "main.py"), "print(2)\n");

  const noYes = run(["undo", "--dir", dir]);
  assert.equal(noYes.status, 1);
  assert.match(noYes.stderr, /--yes/);

  assert.equal(run(["undo", "--dir", dir, "--yes"]).status, 0);
  assert.equal(read(dir, "main.py"), "print(1)\n");

  const bad = run(["snap", "--dir", path.join(tmp, "does-not-exist"), "--quiet"]);
  assert.equal(bad.status, 0);
});
