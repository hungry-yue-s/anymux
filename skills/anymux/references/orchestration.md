<!-- plugin-capability: orchestration -->
# AnyMux Orchestration

Use the `anymux` CLI to orient yourself inside tmux, collaborate asynchronously with other agents via stateful mail, and spawn or pull in worker panes cleanly without blocking or corrupting active TUIs.

## 1. Multi-View Spatial Orientation (`whereami`, `context`, `pane list`, `split`, `capture`)

Under Cockpit, Deck, Ribbon, Workplane, and parked panes, raw tmux geometry does not equal what the user sees on stage. Always use AnyMux's view-aware commands rather than raw `tmux list-panes` / `tmux split-window`:

```text
ANYMUX whereami --json              # current session, window, paneId, viewMode, stageRole, visibility, neighbors
ANYMUX context --ports --json       # stage-aware ASCII layout, view/stageGroup, offstagePanes, live viewers, team, dock, ports
ANYMUX pane list --json             # all logical panes in the window with stageRole (on_stage/in_group/offstage) and groupId
ANYMUX split -v --label tests       # view-aware split: joins current Cockpit/Deck pane group by default
ANYMUX split --standalone           # create an independent offstage card without splitting the active stage
ANYMUX capture --screen             # read only the visible pane viewport without scrollback
ANYMUX pane wait --pane %12 --for idle --timeout 60000 --json
```

- `context.view` follows the live `sizeLease` master client (falling back to persisted `stage-views.json` when no client holds control) and lists all active clients in `context.viewers`.
- `self.stageRole` distinguishes `on_stage` (solo on stage), `in_group` (split with peers on stage), and `offstage` (in background card list; check `groupNeighbors` if part of a saved pane group).
- `self.visibility` reports whether the user currently sees this pane (`focused`, `visible`, `offstage`, `background_window`, or `detached`).

## 2. Bidirectional Messaging (`mail`) & Human Decision Gates (`gate`)

Mail uses state-gated pointer wakeups: AnyMux writes a single-line wake command only when the recipient pane is idle, holding messages safely while a worker is busy or waiting on permission.

```text
# Non-blocking message (supports %N, pane:%N, dispatch:<id>, @all, @idle, @working, @codex)
ANYMUX mail send --to %12 --type task --body "Run unit tests in worker tree"

# Cross-node mail (requires Hub links; supports server:<id>/pane:%N, dispatch:<id>, run:<id>)
ANYMUX mail send --to server:gpu-01/pane:%22 --type task --body "Check GPU worker logs"

# Wait for unread messages or block until a reply arrives
ANYMUX mail check --pane "$TMUX_PANE" --json
ANYMUX mail check --wait --timeout 60000 --json

# Ask a question and reply to preserve threading / auto-resolve question records
ANYMUX mail ask --to %12 --question "Which adapter?" --options "sqlite,memory" --wait
ANYMUX mail reply --id msg_xxx --body "sqlite"

# Human decision gate (surfaces directly in the Team UI footer without occluding TUI prompt)
ANYMUX gate create --title "Migration" --question "Apply local schema?" --options "apply,skip"
ANYMUX gate resolve --id gate_xxx --choice apply --rationale "Reviewed SQL"
```

## 3. Worker Placement Defaults & Team Lifecycle (`worker`, `team`)

- **Default lightweight worker**: spawns in the hidden `_anymux-internal` tmux session (`--place background`), staying invisible in the sidebar while appearing in the top-rail Team Pill (`team-<group>` window inside `_anymux-internal`). Do not split the coordinator's pane unless asked or debugging. Background panes auto-reclaim after completion/idle (10m after `stop --keep-pane`, 30m idle after `done`, immediate on orphan/clear-done; joined panes or `working`/`permission`/`keepOpen` panes are never killed).
- **Explicit split placement**: pass `--place split-right`, `--place split-bottom`, or `--place window`.
- **Parallel code editing**: pass `--worktree new-child` so each worker runs in its own isolated Git worktree with `anymux.yaml` / `.worktreeinclude` setup.
- **Automatic escalation**: workers launched with `worker start` report `waiting_attention` / `permission` / `failed` states back to `parent_pane_id`'s mailbox and mark `unread_attention`.

```text
# Start background reviewer / worker
ANYMUX worker start --agent codex --name ui-review --place background --prompt "Audit CSS wrap"
ANYMUX worker start --agent codex --name db-mig --worktree new-child --branch feat/db --place background --prompt "Implement migration"

# Inspect, pull into view (multi-open right stack or bottom row), collapse, approve, sleep/resume, or stop
ANYMUX worker list --json
ANYMUX worker read disp_xxx --lines 80
ANYMUX worker join disp_xxx --dir right      # stacks vertically if right panes already exist
ANYMUX worker join disp_xxx --dir bottom     # aligns horizontally if bottom panes already exist
ANYMUX worker break disp_xxx                 # returns pane to background team window
ANYMUX worker approve disp_xxx               # sends approval keystroke to permission-blocked worker
ANYMUX worker sleep disp_xxx                 # pause idle worker while preserving session resume metadata
ANYMUX worker resume disp_xxx                # respawn/resume slept worker
ANYMUX worker stop disp_xxx                  # kills worker pane and releases awake lease

# Multi-agent DAG teams & worker checkpoints
ANYMUX team create --title "Refactor" --tasks @tasks.json --edges '[{"from":"spec","to":"impl"}]' --json
ANYMUX workspace checkpoint --status done --comment "2 narrow-pane clip bugs fixed"
```
<!-- /plugin-capability -->
