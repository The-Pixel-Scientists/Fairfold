// SPDX-License-Identifier: AGPL-3.0-or-later

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { ProxyOptions } from 'vite';

import { routesChecked } from '../../scripts/routes-checked.ts';

// Where `/api` goes, so the portal reaches the API on its own origin, as it
// does in production. Only this file reads the variable, and nothing in the
// bundle can, since no `envPrefix` exposes it.
const apiOrigin = process.env['TPS_API_ORIGIN'];

// The browser's own X-Forwarded-* headers are the client's to forge, so they
// are dropped and replaced. The Host header stays as the browser sent it, so
// the API can tell the console from the portal.
const apiProxy: Record<string, ProxyOptions> | undefined = apiOrigin
  ? {
      '/api': {
        target: apiOrigin,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq, request) => {
            for (const name of proxyReq.getHeaderNames()) {
              if (name.startsWith('x-forwarded-')) proxyReq.removeHeader(name);
            }
            proxyReq.setHeader('x-forwarded-for', request.socket.remoteAddress ?? '');
            proxyReq.setHeader('x-forwarded-host', request.headers.host ?? '');
            proxyReq.setHeader('x-forwarded-proto', 'http');
          });
        },
      },
    }
  : undefined;

// The portal is served as portal.localhost in development (ADR 0005), so
// the dev and preview servers accept that host name and any other *.localhost.
// cspNonce puts a placeholder on the <style> elements Vite writes into
// index.html; the web server swaps in a fresh nonce on each response (ADR 0006).
export default defineConfig({
  plugins: [react(), tailwindcss(), routesChecked()],
  html: { cspNonce: 'TPS_CSP_NONCE' },
  // The portal, and the embed entry that the embed origin serves (ADR 0035).
  build: { rolldownOptions: { input: { main: 'index.html', embed: 'embed.html' } } },
  // scheme.js and the favicon, shared with the other app.
  publicDir: '../../packages/ui/src/public',
  server: { allowedHosts: ['.localhost'], proxy: apiProxy },
  preview: { allowedHosts: ['.localhost'], proxy: apiProxy },
});
