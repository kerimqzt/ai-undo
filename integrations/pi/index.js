// Pi coding agent extension: `pi install npm:ai-undo`
// Docs: https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md
import { snap } from "../../src/snapshots.js";
import { openStore } from "../../src/store.js";

const FILE_TOOLS = new Set(["bash", "edit", "write", "powershell"]);

/**
 * Snapshot in-process: no npx, no shell, never throws into Pi.
 * @param {string} cwd
 * @param {string} [tool]
 */
function take(cwd, tool) {
  try {
    const store = openStore(cwd || process.cwd(), { create: true });
    if (store) snap(store, { agent: "pi", tool });
  } catch (err) {
    if (process.env.AI_UNDO_DEBUG) console.error("ai-undo:", err);
  }
}

/** @param {any} pi */
export default function aiUndo(pi) {
  // once per prompt, before the agent starts working: `ai-undo undo` reverts the whole turn
  pi.on("before_agent_start", async (/** @type {any} */ _event, /** @type {any} */ ctx) => {
    take(ctx?.cwd);
  });
  if (process.env.AI_UNDO_PER_TOOL === "1") {
    pi.on("tool_call", async (/** @type {any} */ event, /** @type {any} */ ctx) => {
      if (FILE_TOOLS.has(event?.toolName)) take(ctx?.cwd, event.toolName);
    });
  }
}
