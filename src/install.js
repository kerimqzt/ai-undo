import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MARK = "ai-undo snap";
const FILE_TOOLS = "Edit|Write|MultiEdit|NotebookEdit|Bash";

/** @param {string} agent */
export function snapCommand(agent) {
  return `npx -y ai-undo snap --hook ${agent} --quiet`;
}

/**
 * @param {{root: string, global?: boolean}} opts
 */
function claudeSettingsPath(opts) {
  if (opts.global) {
    const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
    return path.join(base, "settings.json");
  }
  return path.join(opts.root, ".claude", "settings.local.json");
}

/** @param {string} file */
function readJson(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, "utf8");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; fix it first, nothing was changed.`);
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
 * Add ai-undo hooks to Claude Code settings: a snapshot when each prompt is submitted
 * (undo = "revert the agent's last turn"), and with `perTool` also before every file-changing tool.
 * Idempotent.
 * @param {{root: string, global?: boolean, perTool?: boolean}} opts
 * @returns {{file: string, changed: boolean}}
 */
export function installClaude(opts) {
  const file = claudeSettingsPath(opts);
  const settings = readJson(file);
  const before = JSON.stringify(settings);
  settings.hooks ||= {};
  const hook = { type: "command", command: snapCommand("claude"), timeout: 60 };
  const ensure = (/** @type {string} */ event, /** @type {any} */ group) => {
    const groups = (settings.hooks[event] ||= []);
    const i = groups.findIndex(isOurs);
    if (i === -1) groups.push(group);
    else groups[i] = group;
  };
  ensure("UserPromptSubmit", { hooks: [hook] });
  if (opts.perTool) ensure("PreToolUse", { matcher: FILE_TOOLS, hooks: [hook] });
  else removeFrom(settings, "PreToolUse");
  const changed = JSON.stringify(settings) !== before;
  if (changed) writeJson(file, settings);
  return { file, changed };
}

/**
 * @param {any} settings
 * @param {string} event
 */
function removeFrom(settings, event) {
  const groups = settings.hooks?.[event];
  if (!Array.isArray(groups)) return;
  const kept = groups.filter((g) => !isOurs(g));
  if (kept.length) settings.hooks[event] = kept;
  else delete settings.hooks[event];
}

/**
 * @param {{root: string, global?: boolean}} opts
 * @returns {{file: string, changed: boolean}}
 */
export function uninstallClaude(opts) {
  const file = claudeSettingsPath(opts);
  if (!fs.existsSync(file)) return { file, changed: false };
  const settings = readJson(file);
  const before = JSON.stringify(settings);
  for (const event of Object.keys(settings.hooks || {})) removeFrom(settings, event);
  if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks;
  const changed = JSON.stringify(settings) !== before;
  if (changed) writeJson(file, settings);
  return { file, changed };
}
