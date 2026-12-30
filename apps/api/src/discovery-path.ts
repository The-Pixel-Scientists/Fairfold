// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an agent looks for a funder's sign-in. The MCP endpoint is
// /api/mcp/<slug>, and RFC 8414, RFC 9728 and OpenID Connect Discovery each
// put their well-known part before that path, so the first address an agent
// tries is outside /api/. The self-hosted edge and the web server's --api
// turn it into the API's own path before it gets here (infra/proxy/app.conf,
// scripts/web-server.ts). A load balancer that routes by path but cannot
// rewrite one sends it as it is, and the API turns it here (#722).

import { slugPattern } from '@pixel-scientists/domain/platform';

const DOCUMENTS = 'oauth-authorization-server|openid-configuration|oauth-protected-resource';
const DISCOVERY = new RegExp(
  `^/\\.well-known/(${DOCUMENTS})/api/mcp/(${slugPattern.source.replace(/^\^|\$$/g, '')})(\\?.*)?$`,
);

/** The API's own path for a sign-in document asked for at its well-known address; any other address as it is. */
export function ownPath(url = '/'): string {
  const [, document, slug, query = ''] = DISCOVERY.exec(url) ?? [];
  return document === undefined || slug === undefined
    ? url
    : `/api/mcp/${slug}/.well-known/${document}${query}`;
}
