import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';

export default defineConfig({
  plugins: [pluginReact()],
  source: { entry: { index: './src/index.tsx' } },
  html: { title: 'QueryFox', favicon: './src/shared/logo.svg' },
  // Must match devUrl in src-tauri/tauri.conf.json.
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  dev: { watchFiles: { paths: ['src/**'] } },
  output: {
    // The app's CSP forbids inline scripts, and fonts must be real files.
    inlineScripts: false,
    inlineStyles: false,
    dataUriLimit: 0,
    sourceMap: { js: false, css: false },
  },
  performance: { removeConsole: ['log'] },
});
