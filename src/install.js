import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MARK = "ai-undo snap";

/**
 * How each agent wants its hooks. `turn` fires once per user prompt (before the agent acts),
 * `tool` before every file-changing tool call.
 * Sources: Claude Code https://code.claude.com/docs/en/hooks,
 * Codex https://developers.openai.com/codex/hooks,
 * Gemini CLI https://geminicli.com/docs/hooks/reference/
 */
const AGENTS = {
  claude: {
    global: (/** @type {string} */ home) => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json"),
    project: (/** @type {string} */ root) => path.join(root, ".claude", "settings.local.json"),
    turn: "UserPromptSubmit",
    tool: "PreToolUse",
    matcher: "Edit|Write|NotebookEdit|Bash|PowerShell",
    hook: (/** @type {string} */ command) => ({ type: "command", command, timeout: 30, onFailure: "continue" }),
    note: "",
  },
  codex: {
    global: (/** @type {string} */ home) => path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "hooks.json"),
    project: (/** @type {string} */ root) => path.join(root, ".codex", "hooks.json"),
    turn: "UserPromptSubmit",
    tool: "PreToolUse",
    matcher: "Bash|apply_patch",
    hook: (/** @type {string} */ command) => ({ type: "command", command, timeout: 30 }),
    note: "Codex runs new hooks only after you trust them: open Codex and run /hooks once.",
  },
  gemini: {
    global: (/** @type {string} */ home) => path.join(home, ".gemini", "settings.json"),
    project: (/** @type {string} */ root) => path.join(root, ".gemini", "settings.json"),
    turn: "BeforeAgent",
    tool: "BeforeTool",
    matcher: "^(write_file|replace|run_shell_command)$",
    hook: (/** @type {string} */ command) => ({ name: "ai-undo", type: "command", command, timeout: 30000 }),
    note: "",
  },
};

/** @typedef {keyof typeof AGENTS} HookAgent */
export const HOOK_AGENTS = /** @type {HookAgent[]} */ (Object.keys(AGENTS));

/**
 * The command the hook runs. Gemini CLI runs hooks in PowerShell on Windows, where `npx`
 * can resolve to a blocked npx.ps1, so it gets the npx.cmd shim.
 * @param {HookAgent} agent
 */
export function snapCommand(agent) {
  const win = process.platform === "win32";
  // a global install starts ~2s faster per prompt than npx
  if (globalBin()) return `${win && agent === "gemini" ? "ai-undo.cmd" : "ai-undo"} snap --hook ${agent} --quiet`;
  const npx = win && agent === "gemini" ? "npx.cmd" : "npx";
  return `${npx} -y ai-undo snap --hook ${agent} --quiet`;
}

/** Is `ai-undo` installed globally (on PATH, not a temporary npx copy)? */
function globalBin() {
  if (process.env.AI_UNDO_FORCE_NPX) return false;
  const names = process.platform === "win32" ? ["ai-undo.cmd"] : ["ai-undo"];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir || /[\\/]_npx[\\/]/.test(dir) || /node_modules[\\/]\.bin/.test(dir)) continue;
    if (names.some((n) => fs.existsSync(path.join(dir, n)))) return true;
  }
  return false;
}

/**
 * @typedef {{root: string, project?: boolean, perTool?: boolean, home?: string}} InstallOpts
 */

/**
 * @param {HookAgent} agent
 * @param {InstallOpts} opts
 */
export function configPath(agent, opts) {
  const spec = AGENTS[agent];
  if (!spec) throw new Error(`unknown agent: ${agent}`);
  return opts.project ? spec.project(opts.root) : spec.global(opts.home || os.homedir());
}

/** @param {string} file */
function readJson(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, "utf8");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not plain JSON (comments?); add the hook by hand, nothing was changed.`);
  }
}

/**
 * @param {string} file
 * @param {any} data
 */
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

/** @param {any} group */
const isOurs = (group) => (group?.hooks || []).some((h) => String(h?.command || "").includes(MARK));

/**
 * @param {any} cfg
 * @param {string} event
 */
function removeFrom(cfg, event) {
  const groups = cfg.hooks?.[event];
  if (!Array.isArray(groups)) return;
  const kept = groups.filter((g) => !isOurs(g));
  if (kept.length) cfg.hooks[event] = kept;
  else delete cfg.hooks[event];
}

/**
 * Add ai-undo hooks for an agent: a snapshot when each prompt is submitted
 * (undo = "revert the agent's last turn"), and with `perTool` also before every
 * file-changing tool call. Idempotent; other hooks are kept.
 * @param {HookAgent} agent
 * @param {InstallOpts} opts
 * @returns {{file: string, changed: boolean, note: string}}
 */
export function install(agent, opts) {
  const spec = AGENTS[agent];
  const file = configPath(agent, opts);
  const cfg = readJson(file);
  const before = JSON.stringify(cfg);
  cfg.hooks ||= {};
  const hook = spec.hook(snapCommand(agent));
  const ensure = (/** @type {string} */ event, /** @type {any} */ group) => {
    const groups = (cfg.hooks[event] ||= []);
    const i = groups.findIndex(isOurs);
    if (i === -1) groups.push(group);
    else groups[i] = group;
  };
  ensure(spec.turn, { hooks: [hook] });
  if (opts.perTool) ensure(spec.tool, { matcher: spec.matcher, hooks: [hook] });
  else removeFrom(cfg, spec.tool);
  const changed = JSON.stringify(cfg) !== before;
  if (changed) writeJson(file, cfg);
  return { file, changed, note: spec.note };
}

/**
 * Remove only the hooks ai-undo added.
 * @param {HookAgent} agent
 * @param {InstallOpts} opts
 * @returns {{file: string, changed: boolean}}
 */
export function uninstall(agent, opts) {
  const file = configPath(agent, opts);
  if (!fs.existsSync(file)) return { file, changed: false };
  const cfg = readJson(file);
  const before = JSON.stringify(cfg);
  for (const event of Object.keys(cfg.hooks || {})) removeFrom(cfg, event);
  if (cfg.hooks && !Object.keys(cfg.hooks).length) delete cfg.hooks;
  const changed = JSON.stringify(cfg) !== before;
  if (changed) writeJson(file, cfg);
  return { file, changed };
}
