---
description: Undo the files changed in the last turn (ai-undo)
---
Run `npx -y ai-undo undo --dry-run` in the project directory and show me the list of files it would restore, delete or revert. Ask me to confirm. Only if I confirm, run `npx -y ai-undo undo --yes` and report the result. If I give a snapshot number or paths in "$ARGUMENTS", pass them on (`npx -y ai-undo undo <n> --yes -- <paths>`). Do not edit any files yourself.
