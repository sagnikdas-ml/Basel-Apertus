import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/src/server/data/**', '**/.local/**', '**/recognition/private_data/**', '**/recognition/models/**', '**/recognition/.venv/**', '**/auth/**'] },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq, req) => {
            // Replace incoming forwarding headers: preserve the actual browser-facing
            // host even though the API request's Host is rewritten to 127.0.0.1.
            proxyReq.setHeader('x-forwarded-host', req.headers.host || '');
            proxyReq.setHeader('x-forwarded-proto', 'http');
          });
        },
      },
    },
  },
});
