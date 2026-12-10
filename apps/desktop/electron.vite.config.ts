import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@axumatic/data-database',
          '@axumatic/data-repositories',
          '@axumatic/engineering-domain',
          '@axumatic/engineering-geometry',
          '@axumatic/engineering-units',
          '@axumatic/platform-contracts',
        ],
      }),
    ],
    resolve: {
      alias: {
        '@main': fileURLToPath(new URL('./src/main', import.meta.url)),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
        },
      },
    },
  },
  renderer: {
    root: fileURLToPath(new URL('./src/renderer', import.meta.url)),
    plugins: [react()],
    resolve: {
      alias: {
        '@renderer': fileURLToPath(new URL('./src/renderer/src', import.meta.url)),
      },
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
    },
  },
});
