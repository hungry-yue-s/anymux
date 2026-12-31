---
name: anymux
description: >-
  Operate AnyMux workspaces, tmux sessions/windows/panes, `anymux://pane/<serverId>/<paneNum>`
  deep-link URIs, subagent orchestration (`worker start`, `mail`, `gate`, `team`),
  rich panes, Git worktrees, session vault search, scheduled automations, browser
  bridge, multi-server routing, tmux-agent HTTP MCP, and host panel/plugin
  maintenance. Use whenever the user mentions AnyMux, pastes an
  `anymux://pane/...` URI, mentions `$anymux`, `$anymux-cli`,
  `$anymux-orchestration`, `$tmux-agent`, asks to spawn or coordinate tmux
  subagents, manage panes or worktrees, route via `--server <id>`, or maintain
  the panel installation. For writing long documents, deterministic interactive
  diagrams (`anymux viz`), or themed HTML pages in the side panel, use
  `anymux-view`.
---

# AnyMux

This discovery stub loads the version-matched operational guide and on-demand capability references from your `anymux` CLI.

## Resolve the CLI for this session

Choose the executable once and reuse it for every later command:

1. If `ANYMUX_CLI_COMMAND` is set, use its value.
2. Otherwise, if global instructions (`AGENTS.md` / `CLAUDE.md`) name the panel CLI (such as `node ".../bin/anymux.mjs"`), use that exact command.
3. Otherwise, use `anymux`.

Substitute `ANYMUX` below with the resolved command; do not silently switch to a different checkout or release build.

## Load the operational guide first

```text
ANYMUX skills get anymux
```

## Deep-link Pane URIs (`anymux://pane/<serverId>/<paneNum>`)

The CLI natively parses `anymux://pane/<serverId>/<paneNum>` URIs (distinct from `anymux://connect?...` pairing URIs). When a user pastes or references one, pass it directly via `--pane` / `-t`, `--to`, or as a positional URI to real subcommands instead of converting IDs manually:

```text
ANYMUX capture --pane anymux://pane/local/114 --screen
ANYMUX capture anymux://pane/prod/42 --json
ANYMUX open --dock ./plan.md --pane anymux://pane/prod/42
ANYMUX pane wait anymux://pane/local/114 --for idle --json
ANYMUX mail send --to anymux://pane/prod/42 --type task --body "Check test output"
ANYMUX context anymux://pane/prod/42 --json
```

Use the real subcommands (`capture`, `run`, `open`, `pane wait`, `mail send`, `context`, `whereami`); there are no top-level `read`, `send`, or `wait` commands.

Load specialized workflows on demand with:

```text
ANYMUX skills get anymux --references
ANYMUX skills get anymux --reference <name>
```

Available references: `orchestration`, `worktrees`, `rich-panes`, `browser`, `automations`, `sessions`, `remote-servers`, `tmux-mcp`, `panel-admin`.
For writing Markdown documents (`anymux-view --reference markdown`), deterministic 10-type interactive diagrams (`anymux-view --reference diagrams`), on-demand Explainers / `--pp-*` HTML theme integration (`anymux-view --reference explainer`), or `git show` delivery cards (`anymux-view --reference docs`), use the `anymux-view` skill.
