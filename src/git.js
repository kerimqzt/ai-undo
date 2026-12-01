import { execFileSync } from "node:child_process";

/**
 * Run git against the shadow repository of a project.
 * The user's own repository (index, refs, config) is never touched:
 * GIT_DIR points to the shadow store and GIT_WORK_TREE to the project.
 *
 * @param {{gitDir: string, workTree: string}} store
 * @param {string[]} args
 * @param {{input?: string, allowFail?: boolean}} [opts]
 * @returns {string}
 */
export function git(store, args, opts = {}) {
  const env = {
    ...process.env,
    GIT_DIR: store.gitDir,
    GIT_WORK_TREE: store.workTree,
    GIT_INDEX_FILE: `${store.gitDir}/index`,
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    LC_ALL: "C",
  };
  // never inherit hooks or a user-configured pager/editor into the shadow repo
  delete env.GIT_EDITOR;
  delete env.GIT_PAGER;
  const base = [
    "-c", "core.autocrlf=false",
    "-c", "core.safecrlf=false",
    "-c", "core.quotepath=false",
    "-c", "core.longpaths=true",
    "-c", "advice.addEmbeddedRepo=false",
    "-c", "advice.detachedHead=false",
    "-c", "commit.gpgsign=false",
    "-c", "user.name=ai-undo",
    "-c", "user.email=ai-undo@localhost",
  ];
  try {
    return execFileSync("git", [...base, ...args], {
      cwd: store.workTree,
      env,
      input: opts.input,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // hook mode sets a limit so a stuck git can never hold up the agent
      timeout: Number(process.env.AI_UNDO_GIT_TIMEOUT_MS) || undefined,
    });
  } catch (err) {
    if (opts.allowFail) return "";
    const stderr = err.stderr ? String(err.stderr).trim() : "";
    const e = new Error(`git ${args[0]} failed${stderr ? `: ${stderr}` : ""}`);
    e.cause = err;
    throw e;
  }
}

/** @returns {boolean} */
export function hasGit() {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * `git rev-parse --show-toplevel` in the user's own repository, or null.
 * @param {string} dir
 * @returns {string|null}
 */
export function userRepoRoot(dir) {
  try {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}
