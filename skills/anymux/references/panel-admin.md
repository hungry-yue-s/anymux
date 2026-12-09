# AnyMux Panel & Host Administration

The panel's **Settings → 管理中心** is the source of truth for plugin lifecycle, project-built tmux, managed skills/instructions, and host agent hooks. All management APIs are host-local (not relayed over `/n/:serverId`); read `GET /api/plugins` and `GET /api/managed-resources` before mutating state and verify `{success, data, error}`.

## CLI Skill Links & Service Restarts

```text
ANYMUX skills list --json
ANYMUX skills install [<name>...] [--agent universal|codex|claude|qoder|dsh|gemini|all] [--json]
ANYMUX skills update [<name>...] [--agent ...] [--json]
```

- Always use the OS service manager for panel restarts (`launchctl` on macOS, `systemd` on Linux, Scheduled Tasks on Windows); never manually kill and relaunch tmux or the panel daemon.
- Installing binaries or switching release symlinks does not update the running daemon until its service manager restarts it.

<!-- plugin-capability: panel-plugins -->
## Plugin Lifecycle (`tmux-agent`)

- Lifecycle mutations: `POST /api/plugins/tmux-agent/install|enable|disable|uninstall`.
- Connection details and bundled MCP plugin skill text: `GET /api/plugins/tmux-agent/connection`.
<!-- /plugin-capability -->

<!-- plugin-capability: managed-resources -->
## Runtime, Skills, Rules & Hooks

- **Pinned tmux runtime**: check `runtime.buildSupported` / `runtime.rollbackSupported` from `GET /api/managed-resources` first. When non-packaged, `POST /api/managed-resources/tmux/build` builds via `scripts/build-tmux.sh` and `POST /api/managed-resources/tmux/rollback` restores the previous binary without restarting running tmux sessions.
- **Tmux config & session protection**: tmux configuration and restarts live under `/api/session-protection` (`GET /`, `PUT /`, `POST /save`, `POST /restart-tmux`, `POST /base/link`), not `/api/managed-resources`.
- **Canonical skills (`2 × 6`)**: `POST /api/managed-resources/skills/{anymux|agent-docs}/{universal|codex|claude|qoder|dsh|gemini|all}/install|uninstall`.
- **Global agent-docs instructions (`4`)**: `POST /api/managed-resources/instructions/{codex|claude|qoder|dsh|all}/install|uninstall` updates marked `AGENTS.md` / `CLAUDE.md` blocks safely.
- **Agent lifecycle hooks**: `POST /api/managed-resources/hooks/settings` and `POST /api/managed-resources/hooks/{claude|codex|qoder|gemini|antigravity|dsh|all}/install|uninstall`.
- Foreign skill directories or modified external symlinks are reported as `conflict` and never overwritten.
<!-- /plugin-capability -->
