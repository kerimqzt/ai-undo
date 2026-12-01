// OpenCode plugin for ai-undo. Works with OpenCode 2.x (`id` + `setup`) and 1.x (>= 1.18.29, `server`).
// Docs: https://opencode.ai/docs/build/plugins , https://opencode.ai/docs/plugins/
import { openStore, snap } from "ai-undo";

// 2.x tool names: shell, edit, write, patch; 1.x: bash, edit, write, apply_patch
const FILE_TOOLS = new Set(["shell", "bash", "edit", "write", "patch", "apply_patch"]);
const PER_TOOL = process.env.AI_UNDO_PER_TOOL === "1";

/**
 * @param {string} dir
 * @param {string} [tool]
 */
function take(dir, tool) {
  try {
    const store = openStore(dir || process.cwd(), { create: true });
    if (store) snap(store, { agent: "opencode", tool });
  } catch (err) {
    if (process.env.AI_UNDO_DEBUG) console.error("ai-undo:", err);
  }
}

export default {
  id: "ai-undo",

  /** OpenCode 2.x @param {any} ctx */
  async setup(ctx) {
    const dir = ctx?.location?.directory || process.cwd();
    await ctx.session.hook("prompt", async () => take(dir));
    if (PER_TOOL) {
      await ctx.tool.hook("execute.before", async (/** @type {any} */ e) => {
        if (FILE_TOOLS.has(e?.tool)) take(dir, e.tool);
      });
    }
  },

  /** OpenCode 1.x: no per-prompt hook, so snapshot before file-changing tools. @param {any} ctx */
  async server(ctx) {
    const dir = ctx?.directory || process.cwd();
    return {
      "tool.execute.before": async (/** @type {any} */ input) => {
        if (FILE_TOOLS.has(input?.tool)) take(dir, input.tool);
      },
    };
  },
};
