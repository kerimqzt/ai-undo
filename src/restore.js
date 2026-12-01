import fs from "node:fs";
import path from "node:path";
import { git } from "./git.js";
import { changes, currentTree, list, snap } from "./snapshots.js";
import { homeDir } from "./store.js";

/**
 * @typedef {import("./snapshots.js").Snapshot} Snapshot
 * @typedef {{target: Snapshot, tree: string, files: {status: string, path: string}[]}} Plan
 */

/**
 * Work out what `undo` / `redo` / `undo <n>` would restore, without touching files.
 * Default undo target: the newest regular snapshot whose content differs from the work tree,
 * i.e. the state right before the agent's last change.
 * @param {import("./store.js").Store} store
 * @param {{n?: number, redo?: boolean, paths?: string[]}} opts
 * @returns {Plan|{error: string}}
 */
export function plan(store, opts) {
  const all = list(store);
  if (!all.length) return { error: "No snapshots yet for this project." };
  const tree = currentTree(store);
  let target;
  if (opts.n) {
    target = all.find((s) => s.n === opts.n);
    if (!target) return { error: `No snapshot #${opts.n} (there are ${all.length}).` };
  } else if (opts.redo) {
    target = all.find((s) => s.kind === "backup");
    if (!target) return { error: "Nothing to redo: no undo has been made yet." };
  } else {
    target = all.find((s) => s.kind !== "backup" && s.tree !== tree);
    if (!target) return { error: "Nothing to undo: the files match every snapshot." };
  }
  let files = changes(store, tree, target.tree).filter((f) => !insideStore(store, f.path));
  if (opts.paths?.length) {
    const wanted = opts.paths.map((p) => toRel(store, p));
    files = files.filter((f) => wanted.some((w) => f.path === w || f.path.startsWith(`${w}/`)));
  }
  return { target, tree, files };
}

/**
 * Safety net for snapshots taken before the store was excluded: never touch our own files.
 * @param {import("./store.js").Store} store
 * @param {string} rel
 */
function insideStore(store, rel) {
  const abs = path.join(store.root, rel);
  const r = path.relative(store.gitDir, abs);
  const h = path.relative(realish(homeDir()), realish(abs));
  return (!r.startsWith("..") && !path.isAbsolute(r)) || (!h.startsWith("..") && !path.isAbsolute(h));
}

/**
 * @param {import("./store.js").Store} store
 * @param {string} p
 */
function toRel(store, p) {
  return path.relative(store.root, realish(path.resolve(p))).split(path.sep).join("/").replace(/\/$/, "");
}

/**
 * Canonical spelling of a path that may no longer exist (a deleted file):
 * resolve the nearest existing parent and append the rest.
 * @param {string} abs
 */
function realish(abs) {
  const rest = [];
  let cur = abs;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * Apply a plan: back up the current state, then make the files match the target snapshot.
 * Only paths known to the shadow repository are written or removed; ignored files are left alone.
 * @param {import("./store.js").Store} store
 * @param {Plan} p
 * @param {{agent?: string}} [meta]
 * @returns {{backup: string|null, restored: number}}
 */
export function apply(store, p, meta = {}) {
  if (!p.files.length) return { backup: null, restored: 0 };
  const backup = snap(store, {
    kind: "backup",
    label: `before restoring #${p.target.n} (${p.target.commit.slice(0, 7)})`,
    agent: meta.agent,
    tree: p.tree,
    force: true,
  });
  const paths = p.files.map((f) => f.path);
  for (let i = 0; i < paths.length; i += 200) {
    const chunk = paths.slice(i, i + 200);
    git(store, ["restore", `--source=${p.target.commit}`, "--staged", "--worktree", "--", ...chunk.map((c) => `:(literal)${c}`)]);
  }
  for (const f of p.files) {
    if (f.status === "D") removeEmptyParents(store.root, f.path);
  }
  return { backup: backup?.commit || null, restored: paths.length };
}

/**
 * @param {string} root
 * @param {string} rel
 */
function removeEmptyParents(root, rel) {
  let dir = path.dirname(path.join(root, rel));
  while (dir.length > root.length && dir.startsWith(root)) {
    try {
      fs.rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}
