import fs from "node:fs";
import path from "node:path";
import { git } from "./git.js";
import { REF } from "./store.js";

/**
 * @typedef {object} Snapshot
 * @property {number} n          1 = newest
 * @property {string} commit
 * @property {string} tree
 * @property {number} time       unix seconds
 * @property {string} kind       "snap" | "backup"
 * @property {string} agent
 * @property {string} tool
 * @property {string} label
 * @property {string} session
 */

/** @param {import("./store.js").Store} store */
export function head(store) {
  return git(store, ["rev-parse", "--verify", "--quiet", REF], { allowFail: true }).trim() || null;
}

/**
 * Stage the whole work tree into the shadow index and return its tree hash.
 * Retries briefly when a concurrent hook holds the index lock.
 * @param {import("./store.js").Store} store
 */
export function currentTree(store) {
  for (let attempt = 0; ; attempt++) {
    try {
      git(store, ["add", "--all", "--", "."]);
      return git(store, ["write-tree"]).trim();
    } catch (err) {
      const lock = path.join(store.gitDir, "index.lock");
      if (attempt >= 20 || !fs.existsSync(lock)) throw err;
      const age = Date.now() - fs.statSync(lock).mtimeMs;
      if (age > 60_000) fs.rmSync(lock, { force: true });
      sleep(100);
    }
  }
}

/** @param {number} ms */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** @param {Record<string, string|undefined>} meta */
function message(meta) {
  const title = meta.label || [meta.agent, meta.tool].filter(Boolean).join(" ") || "snapshot";
  const trailers = Object.entries(meta)
    .filter(([k, v]) => v && k !== "label")
    .map(([k, v]) => `ai-undo-${k}: ${String(v).replace(/\s+/g, " ").slice(0, 200)}`);
  return `${title}\n\n${trailers.join("\n")}\n`;
}

/**
 * Record a snapshot of the work tree. Returns null when nothing changed since the last one.
 * @param {import("./store.js").Store} store
 * @param {{kind?: string, agent?: string, tool?: string, session?: string, label?: string, tree?: string, force?: boolean}} meta
 * @returns {{commit: string, tree: string}|null}
 */
export function snap(store, meta = {}) {
  const tree = meta.tree || currentTree(store);
  const parent = head(store);
  if (parent && !meta.force) {
    const parentTree = git(store, ["rev-parse", `${parent}^{tree}`]).trim();
    if (parentTree === tree) return null;
  }
  const { tree: _t, force: _f, ...rest } = meta;
  const args = ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-F", "-"];
  const commit = git(store, args, { input: message({ kind: "snap", ...rest }) }).trim();
  git(store, ["update-ref", REF, commit, ...(parent ? [parent] : [])]);
  return { commit, tree };
}

/**
 * All snapshots, newest first.
 * @param {import("./store.js").Store} store
 * @param {{limit?: number}} [opts]
 * @returns {Snapshot[]}
 */
export function list(store, opts = {}) {
  if (!head(store)) return [];
  const args = ["log", "--format=%H%x1f%T%x1f%ct%x1f%B%x1e", REF];
  if (opts.limit) args.push(`-n${opts.limit}`);
  const out = git(store, args);
  return out
    .split("\x1e")
    .map((r) => r.replace(/^\n/, ""))
    .filter((r) => r.trim())
    .map((rec, i) => {
      const [commit, tree, time, body] = rec.split("\x1f");
      const t = (/** @type {string} */ key) =>
        (body.match(new RegExp(`^ai-undo-${key}: (.*)$`, "m")) || [])[1] || "";
      return {
        n: i + 1,
        commit,
        tree,
        time: Number(time),
        kind: t("kind") || "snap",
        agent: t("agent"),
        tool: t("tool"),
        session: t("session"),
        label: body.split("\n")[0],
      };
    });
}

/**
 * Files that differ between two trees/commits: [{status, path}] (status A/M/D from a to b).
 * @param {import("./store.js").Store} store
 * @param {string} a
 * @param {string} b
 */
export function changes(store, a, b) {
  const out = git(store, ["diff", "--name-status", "--no-renames", "-z", a, b]);
  const parts = out.split("\0").filter(Boolean);
  const res = [];
  for (let i = 0; i + 1 < parts.length; i += 2) res.push({ status: parts[i], path: parts[i + 1] });
  return res;
}
