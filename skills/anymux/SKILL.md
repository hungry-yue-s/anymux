---
name: anymux
description: >-
  Operate AnyMux workspaces, tmux sessions/windows/panes, subagent orchestration
  (`worker start`, `mail`, `gate`, `team`), rich panes, Git worktrees, session
  vault search, scheduled automations, browser bridge, multi-server routing,
  tmux-agent HTTP MCP, and host panel/plugin maintenance. Use whenever the user
  mentions AnyMux, `$anymux`, `$anymux-cli`, `$anymux-orchestration`,
  `$tmux-agent`, asks to spawn or coordinate tmux subagents, manage panes or
  worktrees, route via `--server <id>`, or maintain the panel installation.
  For writing long documents, deterministic interactive diagrams (`anymux viz`),
  or themed HTML pages in the side panel, use `anymux-view`.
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

Load specialized workflows on demand with:

```text
ANYMUX skills get anymux --references
ANYMUX skills get anymux --reference <name>
```

Available references: `orchestration`, `worktrees`, `rich-panes`, `browser`, `automations`, `sessions`, `remote-servers`, `tmux-mcp`, `panel-admin`.
For writing Markdown documents (`anymux-view --reference markdown`), deterministic 10-type interactive diagrams (`anymux-view --reference diagrams`), on-demand Explainers / `--pp-*` HTML theme integration (`anymux-view --reference explainer`), or `git show` delivery cards (`anymux-view --reference docs`), use the `anymux-view` skill.
