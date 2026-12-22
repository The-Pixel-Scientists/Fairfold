// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App page's service worker (ADR 0080). Its scope is one page,
// /<organisation>/field/phone, and it answers only for that page and its own
// files, from the cache the page fills (modules/field/src/console/phone/
// keep.ts). It keeps nothing itself, and a request to the API never goes
// through it. Plain JavaScript, served as it is written.

/* global self, caches, fetch, URL, AbortSignal */

(() => {
  const worker = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
  const page = new URL(worker.registration.scope).pathname;
  const cacheName = `fairfold-field:${page}`;
  /** A weak signal can hold a request for minutes, so the kept page is shown after this long. */
  const PATIENCE_MS = 4000;

  /** @param {string} path */
  const kept = async (path) => {
    const cache = await caches.open(cacheName);
    return cache.match(path, { ignoreSearch: true, ignoreVary: true });
  };

  /** The newest page the server has, or the one on the phone. */
  const openPage = async () => {
    try {
      const fresh = await fetch(page, {
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(PATIENCE_MS),
      });
      if (fresh.ok) return fresh;
      return (await kept(page)) ?? fresh;
    } catch (error) {
      const held = await kept(page);
      if (held === undefined) throw error;
      return held;
    }
  };

  worker.addEventListener('install', () => {
    void worker.skipWaiting();
  });

  worker.addEventListener('activate', (event) => {
    event.waitUntil(worker.clients.claim());
  });

  worker.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== worker.location.origin) return;
    if (request.mode === 'navigate') {
      if (url.pathname.replace(/\/$/, '') === page) event.respondWith(openPage());
      return;
    }
    if (url.pathname.startsWith('/api/')) return;
    event.respondWith(kept(url.pathname).then((held) => held ?? fetch(request)));
  });
})();
