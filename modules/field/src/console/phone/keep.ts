// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Keeps this page and its files on the phone, so it opens without a signal
// (ADR 0080). The page fills the cache itself and the service worker only
// answers from it, so the page knows when every file is there and says it is
// ready only then. No answer from the API is ever kept.

/** The files the page has loaded, from this origin and not the API. */
function loadedFiles(): string[] {
  const { origin } = window.location;
  const urls = [
    ...[...document.querySelectorAll<HTMLScriptElement>('script[src]')].map(({ src }) => src),
    ...[
      ...document.querySelectorAll<HTMLLinkElement>(
        'link[rel="stylesheet"], link[rel="modulepreload"], link[rel="icon"]',
      ),
    ].map(({ href }) => href),
    ...performance.getEntriesByType('resource').map(({ name }) => name),
  ];
  const paths = urls.flatMap((url) => {
    const at = new URL(url, origin);
    const ours = at.origin === origin && !at.pathname.startsWith('/api/');
    return ours && /\.(?:js|css|woff2|svg)$/.test(at.pathname) ? [at.pathname] : [];
  });
  return [...new Set(paths)];
}

/** The page's own script, which the kept page must name, or it belongs to another release. */
const entryScript = () =>
  document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src');

const isBuilt = () => document.querySelector('script[src*="/@vite/"]') === null;

export type Kept = 'ready' | 'cannot' | 'failed';

/** Keeps the page at `path`, which is also what the service worker looks after. */
export async function keepPage(path: string): Promise<Kept> {
  // The development server's files change under it, so it is never kept.
  if (!('serviceWorker' in navigator) || !('caches' in window) || !isBuilt()) return 'cannot';
  try {
    await navigator.serviceWorker.register('/field-worker.js', {
      scope: path,
      updateViaCache: 'none',
    });
    const cache = await caches.open(`fairfold-field:${path}`);
    const files = loadedFiles();
    const held = new Set((await cache.keys()).map(({ url }) => new URL(url).pathname));
    // Files in assets/ are named after what is in them. Any other may have changed.
    await cache.addAll(files.filter((file) => !file.startsWith('/assets/') || !held.has(file)));
    const page = await fetch(path, { headers: { accept: 'text/html' }, cache: 'no-store' });
    const entry = entryScript();
    const text = await page.clone().text();
    if (!page.ok || entry === undefined || entry === null || !text.includes(entry)) return 'failed';
    // Last, so a phone that lost its signal part way still has the page and files of one release.
    await cache.put(path, page);
    const wanted = new Set([...files, path]);
    for (const request of await cache.keys()) {
      if (!wanted.has(new URL(request.url).pathname)) await cache.delete(request);
    }
    return 'ready';
  } catch {
    return 'failed';
  }
}

/** Whether the page is on the phone from an earlier visit, for one opened without a signal. */
export async function isKept(path: string): Promise<boolean> {
  try {
    const cache = await caches.open(`fairfold-field:${path}`);
    return (await cache.match(path)) !== undefined;
  } catch {
    return false;
  }
}
