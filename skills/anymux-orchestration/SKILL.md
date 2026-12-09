---
name: anymux-orchestration
description: >-
  Orchestrate multi-agent workers and spatial tmux workflows in AnyMux:
  discover pane coordinates and neighboring panes (`whereami`, `context`),
  send and receive non-blocking mailbox messages (`mail send/reply/ask/check/inbox`),
  open human decision gates (`gate create/list/resolve`), launch subagents
  (`worker start/list/read/join/break/approve/stop`) with optional child Git
  worktrees, and coordinate DAG teams (`team create/list/show`).
---

# AnyMux Orchestration

Use the `anymux` CLI to orient yourself inside tmux, collaborate asynchronously with other agents via stateful mail, and spawn or pull in worker panes cleanly without blocking or corrupting active TUIs.

## 1. Spatial Orientation (`whereami`, `context`, `capture`)

```bash
anymux whereami --json              # current session, window, paneId, neighbors, teamCount
anymux context --ports --json       # ASCII layout + neighbor metadata + team + dock tabs + ports
anymux capture --screen             # read only the visible pane viewport without scrollback
anymux pane wait --pane %12 --for idle --timeout 60000 --json
```

## 2. Bidirectional Messaging (`mail`) & Human Decision Gates (`gate`)

Mail uses state-gated pointer wakeups: Anymux writes a single-line wake command ONLY when the recipient pane is idle, holding messages safely while a worker is busy or waiting on permission.

```bash
# Non-blocking message (supports %N, pane:%N, dispatch:<id>, @all, @idle, @working, @codex)
anymux mail send --to %12 --type task --body "Run unit tests in worker tree"

# Wait for unread messages or block until a reply arrives
anymux mail check --pane "$TMUX_PANE" --json
anymux mail check --wait --timeout 60000 --json

# Ask a question and reply to preserve threading / auto-resolve question records
anymux mail ask --to %12 --question "Which adapter?" --options "sqlite,memory" --wait
anymux mail reply --id msg_xxx --body "sqlite"

# Human decision gate (surfaces directly in the Team UI footer without occluding TUI prompt)
anymux gate create --title "Migration" --question "Apply local schema?" --options "apply,skip"
anymux gate resolve --id gate_xxx --choice apply --rationale "Reviewed SQL"
```

## 3. Worker Placement Defaults & Team Lifecycle (`worker`, `team`)

- **Default single lightweight worker**: spawns in the background (`--place background`) and appears in the top-rail Team Pill (`team-<group>` window). Do not split the coordinator's pane unless asked or debugging.
- **Explicit split placement**: pass `--place split-right`, `--place split-bottom`, or `--place window`.
- **Parallel code editing**: pass `--worktree new-child` so each worker runs in its own isolated Git worktree with `anymux.yaml` / `.worktreeinclude` setup.

```bash
# Start background reviewer / worker
anymux worker start --agent codex --name ui-review --place background --prompt "Audit CSS wrap"
anymux worker start --agent codex --name db-mig --worktree new-child --branch feat/db --place background --prompt "Implement migration"

# Inspect, pull into view (multi-open right stack or bottom row), collapse, approve, or stop
anymux worker list --json
anymux worker read disp_xxx --lines 80
anymux worker join disp_xxx --dir right      # stacks vertically if right panes already exist
anymux worker join disp_xxx --dir bottom     # aligns horizontally if bottom panes already exist
anymux worker break disp_xxx                 # returns pane to background team window
anymux worker approve disp_xxx               # sends approval keystroke to permission-blocked worker
anymux worker stop disp_xxx                  # kills worker pane and releases awake lease

# Multi-agent DAG teams & worker checkpoints
anymux team create --title "Refactor" --tasks @tasks.json --edges '[{"from":"spec","to":"impl"}]' --json
anymux workspace checkpoint --status done --comment "2 narrow-pane clip bugs fixed"
```
