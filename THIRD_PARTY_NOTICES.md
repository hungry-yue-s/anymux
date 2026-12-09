# Third-Party Notices

This project incorporates and adapts concepts, algorithms, and open-source components licensed under permissive terms, including the MIT License.

## Runtime & Client Libraries

- **@xterm/xterm** & addons (`@xterm/addon-fit`, `@xterm/addon-search`, `@xterm/addon-unicode11`, `@xterm/addon-web-links`, `@xterm/addon-webgl`, `@xterm/headless`) — MIT License.
- **Cordis** (`cordis`) — MIT License.
- **Express**, **ws**, **yaml**, **marked**, **diff** — MIT / BSD Licenses (see `package.json` and `node_modules/*/LICENSE` for full texts).

## Adapted Architecture & Patterns (MIT)

Several internal subsystems adapt MIT-licensed engineering patterns for multi-agent worktree management, terminal stream flow control, output delta buffering, agent session resume catalogs, and mobile TUI interaction ergonomics. All ported logic has been rewritten and integrated natively under AnyMux's architecture, while preserving applicable MIT attribution notices here in accordance with MIT License requirements.
