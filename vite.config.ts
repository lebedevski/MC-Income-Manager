import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    proxy: {
      // Dev-mode proxy so Cookie login can also be tested directly in a desktop browser
      '/netease-api': {
        target: 'https://mc-launcher.webapp.163.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/netease-api/, ''),
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq, req) => {
            const forwardedCookie = req.headers['x-netease-cookie'];
            if (typeof forwardedCookie === 'string' && forwardedCookie.trim()) {
              proxyReq.setHeader('Cookie', `NTES_SESS=${forwardedCookie.trim()}`);
            }
            proxyReq.removeHeader('x-netease-cookie');
          });
        },
      },
    },
  },
  build: {
    target: 'es2020',
    minify: 'esbuild',
    sourcemap: false,
  },
});
