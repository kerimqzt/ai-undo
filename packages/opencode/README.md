# opencode-ai-undo

OpenCode plugin for [ai-undo](https://github.com/kerimqzt/ai-undo): a snapshot of your working tree on every prompt, so you can revert what the agent did with `npx ai-undo undo`.

```jsonc
// opencode.json (OpenCode 2.x; use "plugin" on 1.x)
{ "plugins": ["opencode-ai-undo"] }
```

Set `AI_UNDO_PER_TOOL=1` to also snapshot before every `shell`, `edit`, `write` and `patch` call. OpenCode 1.x has no per-prompt hook, so there it snapshots before those tools.

Status: experimental. MIT license.
