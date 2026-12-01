#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { git, hasGit } from "../src/git.js";
import { fromPayload, readHookPayload } from "../src/hookinput.js";
import { HOOK_AGENTS, install, uninstall } from "../src/install.js";
import { apply, plan } from "../src/restore.js";
import { list, snap } from "../src/snapshots.js";
import { deleteStore, openStore } from "../src/store.js";

const HELP = `ai-undo: undo what your coding agent did to your files.

Snapshots go to a hidden git repository under ~/.ai-undo, separate from your
own git history. Uncommitted and untracked files are covered; .gitignore is respected.

Usage
  ai-undo install <agent> [--per-tool] [--project] snapshot on every prompt (and before each file-changing tool)
                                                    agent: claude, codex, gemini (pi and opencode: see below)
  ai-undo uninstall <agent> [--project]
  ai-undo snap [--agent <name>] [--label <text>]    take a snapshot now
  ai-undo list [-n <count>]                         snapshots, newest first
  ai-undo diff [<n>] [--patch]                      what changed since snapshot #n (default: last undo point)
  ai-undo undo [<n>] [--dry-run] [--yes] [-- <paths>...]
                                                    revert the agent's last change, or go back to snapshot #n
  ai-undo redo [--yes]                              revert the last undo
  ai-undo status                                    where snapshots are kept and how many
  ai-undo clear [--yes]                             delete all snapshots of this project

Options
  --dir <path>   project directory (default: current directory)
  --project      install the hook for this project only (default: for all projects)
  --yes, -y      do not ask for confirmation
  --quiet, -q    no output, always exit 0 (for hooks)

Pi:        pi install npm:ai-undo
OpenCode:  add "opencode-ai-undo" to "plugins" in opencode.json
`;

/** @param {string[]} argv */
function parse(argv) {
  /** @type {{_: string[], paths: string[], [k: string]: any}} */
  const o = { _: [], paths: [] };
  const alias = { y: "yes", q: "quiet", n: "count", p: "patch", h: "help", v: "version" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      o.paths = argv.slice(i + 1);
      break;
    }
    const m = a.match(/^--?([^=]+)(?:=(.*))?$/);
    if (!m || /^-\d/.test(a)) {
      o._.push(a);
      continue;
    }
    const key = alias[/** @type {keyof typeof alias} */ (m[1])] || m[1];
    const takes = ["dir", "agent", "label", "tool", "session", "hook", "count"].includes(key);
    if (m[2] !== undefined) o[key] = m[2];
    else if (takes) o[key] = argv[++i];
    else o[key] = true;
  }
  return o;
}

/** @param {number} t */
function ago(t) {
  const s = Math.max(0, Math.round(Date.now() / 1000 - t));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** @param {string} q */
function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(q, (a) => (rl.close(), res(/^y(es)?$/i.test(a.trim())))));
}

/** @param {{status: string, path: string}[]} files */
function printFiles(files) {
  const word = { A: "restore", D: "delete ", M: "revert " };
  for (const f of files.slice(0, 50)) {
    console.log(`  ${word[/** @type {"A"|"D"|"M"} */ (f.status)] || f.status} ${f.path}`);
  }
  if (files.length > 50) console.log(`  ... and ${files.length - 50} more`);
}

async function main() {
  const o = parse(process.argv.slice(2));
  if (o.quiet) process.env.AI_UNDO_GIT_TIMEOUT_MS ||= "20000";
  const cmd = o._[0] || (o.version ? "version" : "help");
  if (o.help || cmd === "help") return void console.log(HELP);
  if (cmd === "version") {
    const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
    return void console.log(pkg.version);
  }
  if (!hasGit()) throw new Error("git is required but was not found on PATH.");

  if (cmd === "snap") {
    let meta = { agent: o.agent, tool: o.tool, session: o.session, label: o.label };
    let dir = o.dir || process.cwd();
    if (o.hook) {
      const p = fromPayload(await readHookPayload());
      meta = { ...meta, agent: o.agent || o.hook, tool: o.tool || p.tool, session: o.session || p.session };
      if (p.cwd && fs.existsSync(p.cwd)) dir = p.cwd;
    }
    const store = openStore(dir, { create: true });
    const res = snap(/** @type {any} */ (store), meta);
    if (!o.quiet) console.log(res ? `snapshot ${res.commit.slice(0, 7)} saved` : "no changes since the last snapshot");
    return;
  }

  if (cmd === "install" || cmd === "uninstall") {
    const agent = o._[1];
    if (agent === "pi") return void console.log("Pi loads ai-undo as a package:  pi install npm:ai-undo");
    if (agent === "opencode") {
      return void console.log('OpenCode: add "opencode-ai-undo" to "plugins" (2.x) or "plugin" (1.x) in opencode.json');
    }
    if (!HOOK_AGENTS.includes(/** @type {any} */ (agent))) {
      throw new Error(`usage: ai-undo ${cmd} <${HOOK_AGENTS.join("|")}|pi|opencode>`);
    }
    const root = openStore(o.dir || process.cwd(), { create: cmd === "install" && o.project })?.root || path.resolve(o.dir || ".");
    const opts = { root, project: Boolean(o.project), perTool: Boolean(o["per-tool"]) };
    const r = cmd === "install" ? install(/** @type {any} */ (agent), opts) : uninstall(/** @type {any} */ (agent), opts);
    console.log(`${r.changed ? "updated" : "already up to date"}: ${r.file}`);
    if (cmd === "install") {
      if ("note" in r && r.note) console.log(r.note);
      console.log(`Snapshots are taken ${opts.perTool ? "on every prompt and before each file-changing tool" : "on every prompt"}${opts.project ? " in this project" : " in every project"}.`);
      if (opts.project) {
        const s = openStore(root, { create: true });
        const first = snap(/** @type {any} */ (s), { label: "baseline at install" });
        if (first) console.log(`baseline snapshot ${first.commit.slice(0, 7)} saved`);
      }
    }
    return;
  }

  const store = openStore(o.dir || process.cwd());
  if (!store) {
    console.log("No snapshots for this project yet. Run `ai-undo install claude` or `ai-undo snap`.");
    process.exitCode = cmd === "status" || cmd === "list" ? 0 : 1;
    return;
  }

  if (cmd === "list" || cmd === "log") {
    const items = list(store, { limit: o.all ? undefined : Number(o.count) || 20 });
    if (!items.length) return void console.log("No snapshots yet.");
    for (const s of items) {
      const tag = s.kind === "backup" ? "[undo backup] " : "";
      const who = [s.agent, s.tool].filter(Boolean).join(" ");
      console.log(`#${String(s.n).padEnd(3)} ${s.commit.slice(0, 7)}  ${ago(s.time).padEnd(8)} ${tag}${who && who !== s.label ? `${who}: ` : ""}${s.label}`);
    }
    return;
  }

  if (cmd === "diff") {
    const n = o._[1] ? Number(o._[1]) : undefined;
    const p = plan(store, { n });
    if ("error" in p) throw new Error(p.error);
    if (!p.files.length) return void console.log("No differences.");
    console.log(`Changes since snapshot #${p.target.n} (${ago(p.target.time)}):`);
    process.stdout.write(git(store, ["diff", o.patch ? "--patch" : "--stat", "--no-renames", p.target.tree, p.tree]));
    return;
  }

  if (cmd === "undo" || cmd === "redo" || cmd === "restore") {
    const n = o._[1] ? Number(o._[1]) : undefined;
    if (o._[1] && !Number.isInteger(n)) throw new Error(`not a snapshot number: ${o._[1]}`);
    const p = plan(store, { n, redo: cmd === "redo", paths: o.paths });
    if ("error" in p) throw new Error(p.error);
    if (!p.files.length) return void console.log("Nothing to change.");
    console.log(`Going back to snapshot #${p.target.n} (${ago(p.target.time)}${p.target.label ? `, ${p.target.label}` : ""}):`);
    printFiles(p.files);
    if (o["dry-run"]) return;
    if (!o.yes) {
      if (!process.stdin.isTTY) throw new Error("Re-run with --yes to apply (no terminal to confirm).");
      if (!(await ask("Apply? [y/N] "))) return void console.log("Cancelled.");
    }
    const r = apply(store, p);
    console.log(`Done: ${r.restored} file(s). Run \`ai-undo redo\` to get the previous state back.`);
    return;
  }

  if (cmd === "status") {
    const items = list(store);
    console.log(`project:   ${store.root}\nsnapshots: ${items.length}\nstored in: ${store.gitDir}`);
    return;
  }

  if (cmd === "clear") {
    if (!o.yes) {
      if (!process.stdin.isTTY) throw new Error("Re-run with --yes to delete all snapshots.");
      if (!(await ask(`Delete all snapshots of ${store.root}? [y/N] `))) return void console.log("Cancelled.");
    }
    deleteStore(store);
    console.log("All snapshots of this project were deleted.");
    return;
  }

  throw new Error(`unknown command: ${cmd}\n\n${HELP}`);
}

main().catch((err) => {
  const quiet = process.argv.includes("--quiet") || process.argv.includes("-q");
  if (quiet) {
    if (process.env.AI_UNDO_DEBUG) console.error(err);
    process.exitCode = 0;
    return;
  }
  console.error(`ai-undo: ${err.message}`);
  if (process.env.AI_UNDO_DEBUG) console.error(err.cause || err);
  process.exitCode = 1;
});
