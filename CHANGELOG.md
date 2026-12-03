# Changelog

## 0.1.2 (2026-12-03)

- Exclude `.ai-handover/` (briefs written by ai-handover) from snapshots, so an undo never removes a newer brief. The old `.ai-baton/` entry is gone.
- README: list which agents were tested end to end.

## 0.1.1 (2026-12-01)

- Fix: when the project contains the snapshot store (an agent started in the home directory), the store itself was snapshotted and an undo could try to restore it. It is now always excluded.
- Hooks call a global `ai-undo` when it is installed (`npm i -g ai-undo`), about 2 seconds faster per prompt than `npx`.

## 0.1.0 (2026-12-01)

- Snapshots of the working tree in a shadow git repository under `~/.ai-undo`.
- `undo`, `redo`, `list`, `diff`, `snap`, `status`, `clear`.
- Hooks for Claude Code, Codex CLI and Gemini CLI: `install <agent>` / `uninstall <agent>`.
- Pi extension (`pi install npm:ai-undo`), OpenCode plugin (`opencode-ai-undo`, experimental), Claude Code plugin and marketplace.
