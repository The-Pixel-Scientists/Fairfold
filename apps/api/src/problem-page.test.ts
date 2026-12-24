// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto';

import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureLogs } from '../test/support.ts';
import { createLogger } from './logger.ts';
import { ApiError, PROBLEM_CONTENT_TYPE } from './problems.ts';
import { createServer } from './server.ts';

// Building the server loads Fastify, which is slow on a cold start.
vi.setConfig({ testTimeout: 15_000 });

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const FOLLOWED = { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' };

async function follow(url: string, headers: Record<string, string> = FOLLOWED) {
  const server = createServer(createLogger({ level: 'info', destination: captureLogs().stream }));
  app = server;
  server.get('/files/:id', () => {
    throw new ApiError(404);
  });
  server.get('/refused', () => {
    throw new ApiError(403, 'Only <b>Ada & "Jo"</b> may open this.');
  });
  server.get('/broken', () => {
    throw new Error('a secret');
  });
  await server.ready();
  return server.inject({ url, headers });
}

describe('a link to the API that fails', () => {
  it('shows a page in words, under a policy that allows its own styles and nothing else', async () => {
    const response = await follow('/files/1');
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body).toContain('<h1>File or page not found</h1>');
    expect(response.body).toContain(`${response.headers['x-request-id'] as string}</p>`);
    expect(response.body).not.toMatch(/<script|\sstyle=|\son\w+=/u);

    const style = /<style>([\s\S]*)<\/style>/u.exec(response.body)?.[1] ?? '';
    const hash = createHash('sha256').update(style).digest('base64');
    expect(response.headers['content-security-policy']).toBe(
      `default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
  });

  it('leads back to the page the link was on', async () => {
    const response = await follow('/files/1', {
      ...FOLLOWED,
      referer: 'https://console.example.org/northfield/documents?page=2&sort=name',
    });
    expect(response.body).toContain(
      '<a href="/northfield/documents?page=2&amp;sort=name">Go back to the page you were on</a>',
    );
  });

  it.each([
    ['another site', { 'sec-fetch-site': 'cross-site', referer: 'https://elsewhere.example/a' }],
    ['a path that would name another host', { referer: 'https://console.example.org//evil.test' }],
    ['the API itself', { referer: 'https://console.example.org/api/console/files/1' }],
    ['no page', {}],
    ['words that are no address', { referer: 'javascript' }],
  ])('leads home from %s', async (_, headers) => {
    const response = await follow('/files/1', { ...FOLLOWED, ...headers });
    expect(response.body.match(/href="[^"]*"/gu)).toEqual(['href="/"']);
  });

  it('escapes what a problem says', async () => {
    const response = await follow('/refused');
    expect(response.statusCode).toBe(403);
    expect(response.body).toContain(
      '<p>Only &lt;b&gt;Ada &amp; &quot;Jo&quot;&lt;/b&gt; may open this.</p>',
    );
  });

  it('says nothing of an unexpected error', async () => {
    const response = await follow('/broken');
    expect(response.statusCode).toBe(500);
    expect(response.body).toContain('<h1>Something went wrong</h1>');
    expect(response.body).not.toContain('secret');
  });

  it('answers a screen, or a program, with a problem as before', async () => {
    const others: Record<string, string>[] = [
      {},
      { 'sec-fetch-mode': 'cors' },
      { accept: 'text/html' },
    ];
    for (const headers of others) {
      const response = await follow('/files/1', headers);
      expect(response.headers['content-type']).toBe(PROBLEM_CONTENT_TYPE);
      await app?.close();
    }
  });
});
