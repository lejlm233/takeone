# TakeOne

[![License: MIT](https://img.shields.io/badge/license-MIT-7c3aed.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-4b5563.svg)](#building-releases)
[![Stack](https://img.shields.io/badge/stack-Electron%20%7C%20React%20%7C%20pi-6d28d9.svg)](#tech-stack)

[简体中文](./README.md) · English

**Official site:** <https://takeoneai.cn> · **Repository:** <https://github.com/lejlm233/takeone>

TakeOne is an AI film studio in a single Electron app: describe a film in plain language, settle the plan with AI, and finish the whole pipeline — project, footage, narration, music, render and review — without leaving the window.

This is a conversation surface between you and AI, not a console full of render buttons. Capabilities are driven by the built-in agent or an external MCP client; you only need to judge the picture, click a clip, and say what to change.

## Highlights

- **One persistent assistant** — Luxi lives in the bottom-right corner on every page. It can create, open and close projects, remember inspirations, and hand work off to a project-bound agent session.
- **Projects are deterministic** — format and aspect ratio are chosen before a project exists and written into `project.json`. The agent cannot change them behind your back.
- **Preview before render** — the monitor loads a live `index.html` preview from the skill workspace; it plays with sound before any MP4 is produced.
- **Five-role pipeline** — planner, art director, editor, mixer and reviewer. Only the editor writes picture code and only the mixer writes audio code; domain fences are enforced in the main process.
- **No budget governance** — no turn caps, no spending caps, no pauses over token cost. Your keys, your bill.
- **Local-first data** — `project.json` is the single source of truth. Session logs are process records only; losing them never loses a film.

## Tech stack

- Renderer: React 19 + Tailwind CSS v3 + Electron 44 (electron-vite)
- Main process: Node + TypeScript, hand-written `node:http` routes (no framework), shared with the MCP bridge
- Agent runtime: pi (`@earendil-works/pi-agent-core` / `pi-ai`, MIT)
- Validation: zod contracts shared across processes; `@tabler/icons-react` icons; no emoji anywhere (`npm run verify`)
- Rendering: fully bundled `motion-showreel` skill; no Remotion dependency in this repo

## Quick start

```bash
npm install          # first run: Electron binaries and bundled Playwright libs
npm run dev          # development
npm test             # node:test suite
npm run verify       # emoji gate
npm run build:win    # Windows installer (runs typecheck first)
npm run skill:deps   # restore bundled skill deps when postinstall was skipped
```

The browser binary is not shipped in the installer. On first render, open **Settings → Runtime** and install Chromium, or let the app detect an existing Chrome / Edge installation.

## Connect an external AI (MCP)

Create a card from an inspiration entry ("Copy for external AI"), then point your MCP client at the stdio bridge in `mcp/index.ts`:

```json
{
  "mcpServers": {
    "takeone": {
      "command": "node",
      "args": ["<path-to-this-repo>/mcp/index.ts"]
    }
  }
}
```

The bridge forwards every tool call to the main process loopback HTTP API. There are 44 tools: status, project lifecycle, media, inspirations, audio, studio source, render, focus, cover, review and journal. Start with `get_status`. Port overrides: `--port 5190`, or `TAKEONE_API` / `TAKEONE_PORT` / `TAKEONE_PORT_FILE`.

## Internal agent

The composer in the editor is the single input surface. While a run is active the composer injects a message into it; after a run finishes it resumes the same session. The dialog is a read-only mirror of main-process events — never a second chat state in the renderer.

Studio source files are written through `read_studio_file` / `write_studio_file` with a complete overwrite under a role-based allowlist defined in `config/agent-rules.yaml`. If that table cannot be read or fails validation, the write channel closes with an explicit reason instead of falling back to "allow everything".

## Project layout

```
src/renderer/    React UI (home, editor, settings, shared components)
src/main/        Electron main process (skills/, agent/, about, update check)
src/preload/     preload bridge
src/shared/      contracts and pure functions shared by both processes
mcp/             stdio MCP bridge
test/            node:test suites
scripts/         gates and release tooling
```

A project directory holds only `project.json`, `media/` and `audio/`. Picture code and the final film live under the skill workspace (`studio.dir`).

## Building releases

`electron-builder.yml` is the single source of truth for all three platforms. macOS signing and notarization can only happen on macOS; a Windows runner cannot produce a dmg because `hdiutil` is unavailable. Release jobs live in `.github/workflows/release.yml` (tag `v*` or manual trigger); signing credentials come from CI secrets only.

There is no `publish` section and no electron-updater. A cloud version check is available through `GET /system/update-check` (cloud `checkUpdate`, `X-App-Id: takeone`, dual-domain fallback); entering the home page checks silently and an update icon appears next to the settings button only when a newer version exists. The dialog shows release notes and opens the configured download link — it never replaces the installed package.

## License

[MIT](./LICENSE). Bundled third-party assets keep their own licenses: the render skill and style-card texts are MIT, the 99 style posters are CC BY 4.0 (LemoLab). See `resources/lemo-styles/ATTRIBUTION.md` and the in-app **Settings → About** page.
