# ai-undo

Undo what your AI coding agent did to your files.

Coding agents edit, create and delete files, and run shell commands that do the same. When a turn goes wrong, `git checkout` only helps for what you had committed. `ai-undo` takes a snapshot of the whole working tree (uncommitted and untracked files included, `.gitignore` respected) before every prompt, so any agent turn can be reverted, and the revert itself can be reverted.

Snapshots live in a hidden git repository under `~/.ai-undo`, completely separate from your own: your commits, branches, index and stash are never touched.

```sh
npx ai-undo install claude     # snapshot before every prompt you send to Claude Code
# ... the agent breaks something ...
npx ai-undo undo               # go back to the state before the agent's last turn
npx ai-undo redo               # changed your mind
```

## Commands

| Command | What it does |
|---|---|
| `ai-undo install claude [--per-tool] [--global]` | Adds a Claude Code hook that snapshots on every prompt. `--per-tool` also snapshots before each `Edit`, `Write`, `MultiEdit`, `NotebookEdit` and `Bash` call. Project-level by default (`.claude/settings.local.json`), `--global` for `~/.claude/settings.json`. |
| `ai-undo uninstall claude [--global]` | Removes only the hooks it added. |
| `ai-undo undo [<n>] [--dry-run] [--yes] [-- <paths>...]` | Without `<n>`: back to the snapshot right before the last change. With `<n>`: back to snapshot `#n` from `list`. With paths: restore only those files or folders. |
| `ai-undo redo` | Reverts the last undo (every undo first saves a backup snapshot). |
| `ai-undo list [-n <count>]` | Snapshots, newest first. |
| `ai-undo diff [<n>] [--patch]` | What changed since snapshot `#n`. |
| `ai-undo snap [--agent <name>] [--label <text>]` | Take a snapshot now (use it from any agent's hook or by hand). |
| `ai-undo status` / `ai-undo clear` | Where snapshots are stored; delete them for this project. |

`undo` shows the files it will restore, delete or revert and asks before changing anything. In scripts, pass `--yes`.

## Agents

| Agent | Status |
|---|---|
| Claude Code | `ai-undo install claude` |
| Codex CLI, Gemini CLI, OpenCode, Pi | coming next; meanwhile call `npx -y ai-undo snap --agent <name> --quiet` from the agent's hook or before you send a prompt |

Claude Code already has `/rewind` for its own file edits. `ai-undo` also covers files changed by shell commands, survives a closed session, and works the same way across agents.

## How it works

- One shadow repository per project at `~/.ai-undo/repos/<hash>` (`AI_UNDO_HOME` to move it). The project is your git top-level, or the current directory outside git.
- A snapshot is `git add --all` into the shadow index plus a commit on `refs/ai-undo/snapshots`. Unchanged files cost nothing; identical snapshots are skipped.
- Ignored files (your `.gitignore`, `.git/info/exclude`, plus `node_modules/`, `.venv/`, `__pycache__/`) are never stored, and never deleted by an undo.
- An undo restores the files that differ from the target snapshot, removes files that did not exist then, and records a backup snapshot first.
- In hook mode (`--quiet`) it always exits 0, so it can never block your agent.

## Requirements and limits

- Node.js 18 or later and `git` on `PATH`. Windows, macOS and Linux.
- The first snapshot of a large project takes a few seconds; later ones take a fraction of a second.
- Large files that are not ignored are stored too. Add them to `.gitignore` if they should not be.

## License

MIT
