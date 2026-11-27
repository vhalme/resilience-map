import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The web app reaches the server only over HTTP (/api is proxied to the API).
const api = process.env.API_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: { port: 5180, strictPort: true, proxy: { '/api': api } },
  preview: { proxy: { '/api': api } },
});
