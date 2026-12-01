import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { git, userRepoRoot } from "./git.js";

export const REF = "refs/ai-undo/snapshots";

/** Directories that are almost never worth snapshotting. */
const DEFAULT_EXCLUDES = [
  "node_modules/",
  ".venv/",
  "venv/",
  "__pycache__/",
  ".ai-handover/",
  ".DS_Store",
  "Thumbs.db",
];

/** @returns {string} */
export function homeDir() {
  return process.env.AI_UNDO_HOME || path.join(os.homedir(), ".ai-undo");
}

/**
 * Project root: the user's git top-level if inside a repository, else the directory itself.
 * @param {string} dir
 */
export function projectRoot(dir) {
  const abs = path.resolve(dir);
  const top = userRepoRoot(abs);
  return canonical(path.resolve(top || abs));
}

/**
 * One spelling per directory, so a project never gets two stores
 * (Windows 8.3 short names like KERMGO~1, symlinks, drive-letter case).
 * @param {string} p
 */
function canonical(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

/** @param {string} root */
function keyFor(root) {
  const norm = process.platform === "win32" ? root.toLowerCase() : root;
  return createHash("sha1").update(norm).digest("hex").slice(0, 16);
}

/**
 * @typedef {{root: string, workTree: string, gitDir: string}} Store
 */

/**
 * Locate (and with `create`, initialise) the shadow store of a project.
 * @param {string} dir
 * @param {{create?: boolean}} [opts]
 * @returns {Store|null}
 */
export function openStore(dir, opts = {}) {
  const root = projectRoot(dir);
  if (!fs.existsSync(root)) return null;
  const gitDir = path.join(homeDir(), "repos", keyFor(root));
  /** @type {Store} */
  const store = { root, workTree: root, gitDir };
  if (!fs.existsSync(path.join(gitDir, "HEAD"))) {
    if (!opts.create) return null;
    fs.mkdirSync(gitDir, { recursive: true });
    git(store, ["init", "--quiet"]);
    git(store, ["config", "gc.auto", "256"]);
    git(store, ["config", "core.untrackedCache", "true"]);
    fs.writeFileSync(
      path.join(gitDir, "ai-undo.json"),
      JSON.stringify({ root, created: new Date().toISOString() }, null, 2),
    );
  }
  syncExcludes(store);
  return store;
}

/**
 * The shadow repository reads the project's .gitignore files from the work tree,
 * but not the user's .git/info/exclude: copy it in, plus our defaults.
 * @param {Store} store
 */
function syncExcludes(store) {
  const lines = ["# managed by ai-undo", ...DEFAULT_EXCLUDES];
  // never snapshot our own store (a project at or above the home directory contains it)
  const own = path.relative(store.root, canonical(homeDir()));
  if (own && !own.startsWith("..") && !path.isAbsolute(own)) lines.push(`/${own.split(path.sep).join("/")}/`);
  const userExclude = path.join(store.root, ".git", "info", "exclude");
  try {
    lines.push(fs.readFileSync(userExclude, "utf8"));
  } catch {
    /* not a git repo or no exclude file */
  }
  const target = path.join(store.gitDir, "info", "exclude");
  const content = `${lines.join("\n")}\n`;
  try {
    if (fs.readFileSync(target, "utf8") === content) return;
  } catch {
    /* first run */
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

/**
 * Remove the shadow store of a project.
 * @param {Store} store
 */
export function deleteStore(store) {
  fs.rmSync(store.gitDir, { recursive: true, force: true });
}
