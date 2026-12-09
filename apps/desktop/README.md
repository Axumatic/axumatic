# Desktop application

Phase 1 Electron main process, restricted preload bridge, and React/TypeScript renderer belong here. Keep renderer privileges minimal and keep engineering truth in renderer-independent packages.

The initial Electron/React shell is implemented in `src/` using electron-vite. Its production bundles and TypeScript checks pass; the development app also launches in Electron 45.6.1 with the preload bridge ready. better-sqlite3 13.2.0's prebuilt N-API binary passed the storage proof inside Electron, so the usual setup does not require a local C++ toolchain. Keep the bundler and driver provisional pending packaged/offline asset and installer checks.
