// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a person sees when a link straight to the API fails, such as the link
// to a file that is no longer kept. The browser opens that address itself, so
// no screen of ours is there to say what went wrong, and a problem document
// would show as code. This page says the same thing in words, with a way back.
//
// It runs no script and loads nothing. Everything it did not write itself is
// escaped, and the way back is a path on this host, only when the browser
// says the link was on this host.

import { createHash } from 'node:crypto';

import type { FastifyRequest } from 'fastify';

const STYLE = [
  ':root{color-scheme:light dark}',
  'body{margin:0;padding:3rem 1.5rem;font:1rem/1.5 system-ui,sans-serif;color:#1a1a1a;background:#f8f7f4}',
  'main{max-width:36rem;margin:0 auto}',
  'h1{margin:0 0 1rem;font-size:1.5rem;line-height:1.25}',
  'a{display:inline-block;padding:.25rem 0;color:#1d4ed8}',
  '.reference{color:#55534e;font-size:.875rem;overflow-wrap:anywhere}',
  '@media (prefers-color-scheme:dark){body{color:#f2f1ee;background:#1b1a18}a{color:#a9c4ff}.reference{color:#bdbab3}}',
].join('');

/** Allows the page's own styles by their hash, and nothing else at all. */
export const PROBLEM_PAGE_CSP = `default-src 'none'; style-src 'sha256-${createHash('sha256')
  .update(STYLE)
  .digest('base64')}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

export const PROBLEM_PAGE_CONTENT_TYPE = 'text/html; charset=utf-8';

const HEADINGS = new Map<number, string>([
  [401, 'You are signed out'],
  [403, 'You cannot open this'],
  [404, 'File or page not found'],
  [410, 'This is no longer available'],
  [429, 'Wait a moment, then try again'],
  [503, 'This is not available right now'],
]);

/** More than the plain text for the status, which was written for a reply to a screen. */
const MORE = new Map<number, string>([
  [401, 'Go back and sign in again, then open it once more.'],
  [404, 'If it was a file, it may have been removed, or you may no longer have access to it.'],
]);

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escaped = (text: string): string =>
  text.replace(/[&<>"']/gu, (character) => ENTITIES[character] ?? '');

/**
 * Whether a browser opened this address itself, by following a link or from
 * its address bar. Script cannot set or send this header value.
 */
export function openedInBrowser(request: FastifyRequest): boolean {
  return request.method === 'GET' && request.headers['sec-fetch-mode'] === 'navigate';
}

/** The page the link was on, as a path on this host, or null when it was anywhere else or was not said. */
function pageBefore(request: FastifyRequest): string | null {
  const { referer } = request.headers;
  if (request.headers['sec-fetch-site'] !== 'same-origin' || referer === undefined) return null;
  if (!URL.canParse(referer)) return null;
  const { pathname, search } = new URL(referer);
  // Two slashes would name another host, and the API's own pages lead nowhere.
  if (pathname.startsWith('//') || pathname.startsWith('/api/')) return null;
  return `${pathname}${search}`;
}

export function problemPage(request: FastifyRequest, status: number, detail: string): string {
  const heading = HEADINGS.get(status) ?? 'Something went wrong';
  const more = MORE.get(status);
  const before = pageBefore(request);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escaped(heading)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${escaped(heading)}</h1>`,
    `<p>${escaped(detail)}</p>`,
    ...(more === undefined ? [] : [`<p>${escaped(more)}</p>`]),
    before === null
      ? '<p><a href="/">Go to the home page</a></p>'
      : `<p><a href="${escaped(before)}">Go back to the page you were on</a></p>`,
    `<p class="reference">Reference for support: ${escaped(request.id)}</p>`,
    '</main>',
    '</body>',
    '</html>',
  ].join('\n');
}
