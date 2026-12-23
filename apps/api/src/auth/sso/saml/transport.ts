// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a SAML provider's answer reaches the ACS route: the browser posts it as
// an HTML form from the provider's own site. This reads a urlencoded form for
// that route alone; any other route keeps the usual 415. A field sent twice
// becomes a list, which the contract's strict body refuses.

import type { RouteContract } from '@pixel-scientists/domain/api';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { ApiError } from '../../../problems.ts';

const FORM = 'application/x-www-form-urlencoded';
/** The contract's 262,144 characters of base64, with its escapes, and the other field. */
const BODY_LIMIT_BYTES = 400_000;

/** Whether the request is a form posted to the route whose contract is the SAML ACS. */
export function isSamlAcs(request: FastifyRequest): boolean {
  const contract = (request.routeOptions.config as { contract?: RouteContract } | undefined)
    ?.contract;
  const type = (request.headers['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase();
  return (
    request.method === 'POST' &&
    type === FORM &&
    contract?.audience === 'auth' &&
    'ssoCompletion' in contract &&
    contract.ssoCompletion === 'saml_acs'
  );
}

/** Call once on the scope the auth routes are registered on, when SAML is on. */
export function registerSamlTransport(app: FastifyInstance): void {
  app.addContentTypeParser(
    FORM,
    { parseAs: 'string', bodyLimit: BODY_LIMIT_BYTES },
    (request, body, done) => {
      if (!isSamlAcs(request)) {
        done(new ApiError(415, undefined, { reason: 'not_json' }));
        return;
      }
      const fields = Object.create(null) as Record<string, string | string[]>;
      const form = new URLSearchParams(body as string);
      // A provider that starts a sign-in by itself may send none; the route then says what to do.
      if (!form.has('RelayState')) form.set('RelayState', '');
      for (const [name, value] of form) {
        const seen = fields[name];
        fields[name] = seen === undefined ? value : [seen, value].flat();
      }
      done(null, fields);
    },
  );
}
