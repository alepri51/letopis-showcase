import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Интерфейс витрины: React + Tailwind + shadcn/ui. В разработке /api и /mcp проксируются на сервер витрины.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, './src'), '@shared': path.resolve(__dirname, './src/shared') } },
  server: { port: 5190, proxy: { '/api': 'http://127.0.0.1:8090', '/mcp': 'http://127.0.0.1:8090' } },
});
