// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a browser may keep of a funder's public pages, for a short time
// (#240, amending ADR 0006 for these routes alone). Every page load reads
// the funder's name and preset, its stylesheet and its logo. Sent with
// no-store, one office behind one address ran out of public requests after
// about forty page loads a minute. These hold nothing private and are public
// by design, so a browser may keep them for five minutes and then ask again
// with the ETag, which costs a 304 and no body. The funder's own CSS for its
// portal is the same; a draft of it is not kept. So is the page of what the
// funder funds, its stories and their pictures (ADR 0071): a story taken
// down can stay readable for those five minutes to someone who had it open.
// Everything else keeps no-store. A funder who saves a new look reads the
// look again past the cache (refreshTenantAssets), so their own pages change
// at once; everyone else sees it within five minutes.

import { createHash } from 'node:crypto';

import {
  getLogo,
  getPublicPortalCss,
  getPublicTenant,
  getThemeCss,
} from '@pixel-scientists/domain/platform/settings';
import { publicPageRoutes } from '@pixel-scientists/engage/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** The public routes a browser may keep, by their contract's path. */
export const CACHED_PUBLIC_PATHS: ReadonlySet<string> = new Set([
  getPublicTenant.path,
  getThemeCss.path,
  getLogo.path,
  getPublicPortalCss.path,
  ...Object.values(publicPageRoutes).map(({ path }) => path),
]);

/** Seconds a browser may use its copy before it asks again. */
export const PUBLIC_LOOK_MAX_AGE = 300;

const contractPath = (request: FastifyRequest): unknown =>
  (request.routeOptions.config as { contract?: { path?: unknown } } | undefined)?.contract?.path;

/** Whether a request reads one of the funder's public look routes. */
export const readsPublicLook = (request: FastifyRequest): boolean => {
  const path = contractPath(request);
  return typeof path === 'string' && CACHED_PUBLIC_PATHS.has(path);
};

/** A strong validator for the exact bytes sent. */
const etagOf = (body: string | Buffer) =>
  `"${createHash('sha256').update(body).digest('base64url').slice(0, 32)}"`;

/** Whether an If-None-Match header names this ETag, weak or strong, or is `*`. */
function matches(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return [header]
    .flat()
    .flatMap((value) => value.split(','))
    .map((value) => value.trim().replace(/^W\//, ''))
    .some((value) => value === etag || value === '*');
}

export function registerPublicCaching(app: FastifyInstance): void {
  // On send, after the response headers every answer gets (headers.ts), and
  // only for a 200: a refusal or a missing funder is never kept.
  app.addHook('onSend', (request, reply, payload, done) => {
    if (
      request.method !== 'GET' ||
      reply.statusCode !== 200 ||
      !readsPublicLook(request) ||
      (typeof payload !== 'string' && !Buffer.isBuffer(payload))
    ) {
      done(null, payload);
      return;
    }
    const etag = etagOf(payload);
    void reply.header('cache-control', `public, max-age=${String(PUBLIC_LOOK_MAX_AGE)}`);
    void reply.header('etag', etag);
    if (matches(request.headers['if-none-match'], etag)) {
      void reply.code(304);
      void reply.removeHeader('content-type');
      void reply.removeHeader('content-length');
      void reply.removeHeader('content-disposition');
      done(null, '');
      return;
    }
    done(null, payload);
  });
}
