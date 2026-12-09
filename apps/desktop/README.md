# Desktop Application (`@axumatic/desktop`)

Electron main process, restricted preload bridge, and React/TypeScript renderer for the Axumatic Windows desktop application.

## Responsibilities

- **Main process (`src/main/`):** Custom `axumatic://` protocol handler, Content Security Policy enforcement, trusted IPC sender validation, native menus and dialogs, and `.axp` project session management.
- **Preload (`src/preload/`):** Minimal, frozen `contextBridge` API (`window.axumatic`) compiled to CommonJS for sandboxed renderer isolation.
- **Renderer (`src/renderer/`):** Workspace UI, project lifecycle views, preferences, and diagnostics. Engineering domain truth and SQLite persistence remain outside the renderer.
