/**
 * Read the JSON payload an agent hook writes to stdin (Claude Code, Codex, Gemini CLI ...).
 * Never blocks for long: gives up after `timeoutMs` and returns {}.
 * @param {number} [timeoutMs]
 * @returns {Promise<Record<string, any>>}
 */
export function readHookPayload(timeoutMs = 1500) {
  if (process.stdin.isTTY) return Promise.resolve({});
  return new Promise((resolve) => {
    let data = "";
    const done = () => {
      clearTimeout(timer);
      process.stdin.removeAllListeners();
      process.stdin.pause();
      try {
        resolve(data.trim() ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    };
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => {
      data += c;
    });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

/**
 * Normalise the fields different agents use in their hook payloads.
 * @param {Record<string, any>} p
 */
export function fromPayload(p) {
  const tool = p.tool_name || p.toolName || p.tool || "";
  return {
    cwd: p.cwd || p.workdir || p.directory || p.project_dir || "",
    session: p.session_id || p.sessionId || p.thread_id || "",
    tool: typeof tool === "string" ? tool : "",
    event: p.hook_event_name || p.event || "",
  };
}
