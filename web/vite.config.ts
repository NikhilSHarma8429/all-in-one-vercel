import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/all-in-one/',
  plugins: [react()],
  build: { outDir: 'dist/all-in-one', emptyOutDir: true },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/all-in-one/api': { target: 'http://127.0.0.1:8001', ws: true, rewrite: (p) => p.replace('/all-in-one/api', '/all-in-one') } },
  },
});
