# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Server Operator ("Serop") is an Electron + React + TypeScript desktop app for managing remote Linux servers over SSH: file explorer (Monaco), Docker/Compose console, database client (MySQL/Postgres/Redis over SSH tunnel), git deploy pipelines, Nginx/systemd/firewall wizards, and terminal shells (xterm.js). Built with Vite + Tailwind.

## Commands

```bash
npm install               # also runs scripts/copy-monaco.js (postinstall) to vendor Monaco's editor worker assets into public/
npm run electron:dev      # vite dev server + electron pointed at it, live reload (primary way to run the app)
npm run dev                # vite only, no Electron shell (renderer has no window.serverOperator here — most features no-op)
tsc --noEmit -p tsconfig.json   # typecheck (no separate lint script exists)
npm run build              # tsc && vite build && electron-builder — full production build for the host OS
npm run electron:build:mac|:linux|:win   # platform-specific packaged builds, output to /release
```

There is no test suite and no lint config in this repo — don't invent `npm test`/`npm run lint` commands. Verify changes with `tsc --noEmit` and by running `electron:dev` and exercising the feature manually (most functionality requires a live SSH connection or the local "dummy" workspace, see below).

The `serop` and `server-operator-init` bin scripts (`scripts/serop.js`, `scripts/server-operator-init.js`) are the CLI companions installed alongside the app; they scaffold a project's `.server-operator/*.serop` shortcut files and don't touch the Electron app itself.

## Architecture

### Process split

- **`electron/main.js`** — single file, ~3.9k lines, is the entire backend: SSH/SFTP, Docker, database clients, git deploy pipeline, SQLite (deploy history + snippets), Cloudinary backups, window controls. Every capability is an `ipcMain.handle('namespace:action', ...)` handler.
- **`electron/preload.js`** — the only bridge between renderer and main. `contextBridge.exposeInMainWorld('serverOperator', {...})` whitelists each IPC channel as a method; push events (`shell-output`, `compose-logs-data`, etc.) are re-dispatched as `window` `CustomEvent`s.
- **`src/global.d.ts`** — TypeScript surface for `window.serverOperator` (`ServerOperatorAPI`).

Adding a new backend capability always touches three places together: an `ipcMain.handle` in `main.js`, an exposed method in `preload.js`, and a type entry in `global.d.ts`.

### Renderer

`src/App.tsx` is a large single root component that owns most cross-cutting state (server list, active view, proxy settings, notes, per-server repo/compose paths) and persists it directly to `localStorage` (there's no renderer-side store/reducer). It renders `Sidebar` + one view component from `src/components/` based on `ViewId`, with the active view mirrored into the URL hash (`viewFromHash`/`hashFromView`) rather than a router. Feature availability is gated by `FeatureFlagContext` (`src/contexts/FeatureFlagContext.tsx`), backed by `features:load`/`features:save` IPC; a few "core" flags can't be toggled off by the user.

Small pieces of view-local state (dropdown ordering, hidden items, etc.) are kept in the owning component and persisted under their own `localStorage` keys, namespaced by project/server path (e.g. `serop-file-order:<projectPath>`) rather than centralized — follow that pattern for similar per-view preferences instead of adding to `App.tsx`.

`src/components/Select.tsx` is the shared custom dropdown (portal-rendered, supports optional drag-reorder and per-item remove via opt-in props) used across views instead of a native `<select>`.

### Workbench (`src/workbench/`)

The frame around the views. `App.tsx` still owns connection and open-file state, and renders each view into a panel.

- **Panels** are listed in `panels.ts`. `layout.ts` is the only code that opens, moves, hides or saves them (docking engine: `dockview-react`). Panel content is portalled into a permanent host element (`hostFor`), so moving or closing a panel never remounts it. That is what keeps shells and queries alive; do not render panel content inside dockview components.
- **Commands** (`commands.ts`, list in `appCommands.ts`): every menu item, shortcut and palette entry is a registered command. Add one there instead of adding a `keydown` listener. Inside a terminal, plain Ctrl+letter goes to the shell.
- **Workspaces** (`workspaces.ts`) are saved layouts. A saved layout that names an unknown panel is dropped, so renaming a panel id resets the workspaces that use it.
- **Inspector**: describe a thing as an `Inspectable` (`PropertyGrid.tsx`) and the grid supplies fields, validation, search and reset.
- Panels, menus and dialogs use the tokens in `index.css`; see `design.md`. Theme surfaces must be plain hex, because Monaco and xterm read them.

### File explorer (`src/explorer/`, `electron/fileOps.js`)

One `FileExplorer` serves the Explorer and Projects panels. All file changes go through `fileApi.ts` and `electron/fileOps.js`, which works the same on local folders and over SSH. Rules to keep: resolve paths to absolute before acting, never overwrite without a `conflict` answer, send deleted or replaced items to `~/.serop-trash`, call `assertInProjectScope` (done in `open()`), and pass file contents over stdin (one SSH argument is limited to 128 KB). Root access (`sudo: true`) needs a password unless the machine allows sudo without one: the backend answers `needsPassword`, `fileApi` asks once and retries, and the password stays in the main process for 15 minutes. The editor owns its text: content from typing is never written back into Monaco.

### Database (`src/database/`, `electron/dbOps.js`)

`DatabaseView.tsx` owns connecting, the table list and the tabs; `TableTab` (rows, filters, edits, structure), `SqlTab` and `KeyTab` (Redis) sit on one `Grid`. `types.ts` decides from a column's type which editor a cell gets (`CellEditor.tsx`; JSON opens in `ValuePane.tsx`) and whether a typed value can be right: errors block saving, warnings do not, and anything only the database can judge is let through. Everything goes through `dbApi.ts` to the `db:*` channels. Rules to keep: values are driver parameters, never glued into SQL; grid edits run in one transaction and each must change exactly one row, or all are rolled back; numbers and dates stay the text the database prints, so nothing is rounded; Redis is read with `SCAN`, never `KEYS`. A SQLite file on a server is worked on as a local copy, so every write must end in `pushSqlite`, which refuses when the file changed on the server.

Backups (`electron/dbExport.js`, `src/database/exportJob.ts`) run the database's own dump tool next to the database, in the exact container that was picked, and stream the compressed output to a file. A file counts as complete only when it ends with the tool's closing line. The old table-by-table export in `main.js` is a fallback the user has to agree to, because it leaves things out.

### Views (`src/components/ui/view.tsx`)

Views are built from `ViewBar`, `Section`, `Field`, `Status` and `Message`, plus the `wb-list-row` and `wb-grid` classes. No cards, page titles, icon tiles or coloured pills. A plain `title` attribute is enough for a tooltip: `TitleTooltips` draws it in the app's style.

### Claude / MCP (`electron/mcp*.js`, `src/mcp/`)

Claude starts `mcp-bridge.js` (run by the app's own binary with `ELECTRON_RUN_AS_NODE`), which passes tool calls over a private socket or named pipe to `mcp.js`, and that hands them to the window, where `host.ts` carries them out. Tools are declared in `mcpTools.js`. Rules to keep: off by default, production servers off until chosen, no network port, secrets never in a result, and anything that changes something goes through `ask()` in `host.ts`, which shows exactly what will happen and runs nothing when the call was cancelled.

### Logs (`src/logs/`)

Server Logs (`LogsView.tsx`) and the Compose Logs panel (`ComposeLogs.tsx`) share `useLogBuffer` (batched, capped at 20,000 lines) and `LogRows`. Compose projects come from the labels of the containers; a compose path is only needed for a project that has none. Every log command runs through `startLogStream` in `main.js`. Each stream must be stopped when its view stops showing it, and stopping ends the whole process family, because `docker compose logs -f` ignores a polite signal.

### Connection model (`src/types.ts` `ServerConnection`)

Four `connectionType`s share the same IPC handlers in `main.js`, so most file/command/docker/database code has to branch on connection type:
- **`ec2`** — SSH with a private key file (`privateKeyPath`).
- **`password`** — SSH with username/password (keyboard-interactive).
- **`cloudflare`** — SSH tunneled through a local `cloudflared access ssh` subprocess instead of a raw TCP socket.
- **`local`** — no SSH at all; commands run directly on the host machine via `child_process`, starting in `connection.projectPath`/`cwd`. Relative paths stay inside that folder; full paths (`/etc/hosts`) may point anywhere, as in a terminal. There's also an implicit **dummy** workspace (`connection.id === 'dummy'`) that runs the same local path but is sandboxed to a `dummy-root/` folder (see `getDummyRoot`/`resolveDummyPath` in `main.js`) — used for trying the app without any real server.

Any global Tor/SOCKS5 proxy setting (`ProxySettings`) is layered on top of `ec2`/`password` SSH connections (`useProxy()` in `main.js`); a server can opt out with `useProxy: false`.

SSH clients are pooled and reused per `serverId:proxy` key (`connectionPool`/`getOrCreateConnection` in `main.js`, 5 min idle timeout) so repeated file/command operations don't reconnect every time; commands against the same pooled connection are queued to run sequentially.

Because `local`/`dummy` connections run shell commands directly on whatever OS the app is running on (including Windows), command-construction code paths generally need a `process.platform === 'win32'` branch (`cmd.exe` / `/d /s /c`) alongside the POSIX one (`/bin/sh -c`) — see the Docker/Compose helpers in `main.js` for the pattern to follow when adding new local-exec features. Remote (SSH) paths, by contrast, are always POSIX and normalized with `src/utils/remotePath.ts` (`joinRemotePath`/`normalizeRemotePath`), which never touches the local `path` module.

### Project commands (`src/deploy/`, `.serop` files)

Projects can carry a `.server-operator/*.serop` folder with `[Name]` blocks of shell commands (joined with `&&`), or `Name = command` one-liners. `serop.ts` is the only code that parses or edits these files: edits keep all other text and are refused when reading the result back shows any other command changed. `DeploySidebar.tsx` lists every file as a group. Running one dispatches `deploy-run-command`; `DeployView.tsx` types it into the idle terminal, or starts a background job when something is already running. `runs.ts` keeps the last result of each command, from the terminal's exit code marker or the job events. Commands that can destroy data (`isRisky`) ask first.

Deploy has two tabs, Terminal and Git. NGINX, certificates and cron are the `webserver` view; the config forms are the `templates` view, opened from "New from template" in the file menus. A server allows about ten SSH channels per connection, so never start many remote reads at once.

### Terminal/shell streaming

Look and behaviour come from `src/terminal/`: `terminalPrefs.ts` (settings and colour themes, applied live by `createTerminal`), `TerminalSettings.tsx`, and `highlight.ts`, which colours the command being typed. `electron/shellInit.js` is the one line typed into every new bash or zsh: tool colours, prompt, and the invisible markers `777;i;CODE` (last command done, with its exit code), `777;b` (typing starts here) and `777;x` (a command starts) that the highlighter and the busy state depend on. It must not touch files on the machine and must stay under 4096 bytes.

Local shells run under the system `script` tool, which gives them a pseudo-terminal without a native module; Windows gets one from the optional `@lydell/node-pty-win32-x64` module (`openWindowsPty`), because `cmd.exe` on plain pipes ignores Enter. Send folders to a terminal with `cdCommand`, which knows the Windows quotes. Interactive shells (`ProjectTerminal.tsx`, `Panel.tsx`) open a PTY-like SSH shell channel via `server:open-shell`, then stream bytes both ways: keystrokes go out via `shellWrite`, output arrives as `shell-output` events (re-dispatched by preload.js) and is fed into an `xterm.js` instance. The same `runCommand`-callback pattern (`onReady(runCommand, shellId)`) is used to let sibling components (e.g. a deploy shortcut button) inject a command into an already-open terminal instead of opening a new shell.

# >>> token-skill (auto-generated; do not edit) >>>
## Project map (token skill — graphify)
`graphify-out/graph.json` in this project is a code map. Goal: don't re-scan the project, spend fewer tokens.
- For code/architecture questions (where is it, what calls it, how does the flow go), BEFORE the first grep/read: `bash ~/.claude/skills/token/scripts/token.sh query "<question>" .` (it updates a stale map first, so answers never point at old names or lines). For a relationship use `graphify path "A" "B"`, for a single concept `graphify explain "X"`. Open raw files only for the lines the query points to. Pass this rule to every sub-agent that explores code.
- NEVER read/cat `graphify-out/graph.json` as a whole (hundreds of thousands of tokens). Use `GRAPH_REPORT.md` only for a high-level architecture overview.
- After changing code: `bash ~/.claude/skills/token/scripts/token.sh update .` (AST, no LLM, seconds). If the map is missing or "STALE", run `update` first.
- If the map looks wrong/incomplete, tell the user; don't silently fall back to raw scanning.
# <<< token-skill <<<
