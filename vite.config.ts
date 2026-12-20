import * as path from 'path';
import { defineConfig } from 'vite';

// The dashboard's Vue templates live in index.html, so the runtime compiler build is required.
export default defineConfig({
  root: path.resolve(__dirname, 'dashboard'),
  resolve: {
    alias: { vue: 'vue/dist/vue.esm-bundler.js' },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/dashboard'),
    emptyOutDir: true,
  },
});
