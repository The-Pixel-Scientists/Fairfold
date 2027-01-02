// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the one-click unsubscribe POST reaches the route (RFC 8058). A mail
// client sends `List-Unsubscribe=One-Click` as an HTML form, urlencoded or,
// as the RFC prefers, multipart, which the API otherwise refuses. This reads
// both for a route marked as a one-click unsubscribe and for no other:
// anything else gets the usual 415. The body is capped at 4 KiB. A key sent
// twice becomes a list, which the contract's strict body refuses; a multipart
// body with a file, an unexpected part header or any malformation is a 400.
// Both routes of the link send `Referrer-Policy: no-referrer`, so the token
// in the URL never leaves in a Referer header.
//
// One more route takes a form: an API client's token route (ADR 0044),
// which OAuth sends urlencoded and never as multipart.

import type { Buffer } from 'node:buffer';

import { getUnsubscribe } from '@pixel-scientists/party/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { ApiError } from '../../problems.ts';

const FORM = 'application/x-www-form-urlencoded';
const MULTIPART = 'multipart/form-data';
const BODY_LIMIT_BYTES = 4096;
const BOUNDARY = /;\s*boundary=(?:"([\w'()+,\-./:=? ]{1,70})"|([\w'()+,\-./:=?]{1,70}))\s*(?:;|$)/i;
/** A boundary with no quotes round it. Mail clients send ones such as `----=_Part_1`, which need them. */
const BARE_BOUNDARY = /(;\s*boundary=)([\w'()+,\-./:=?]{1,70})(?=\s*(?:;|$))/i;
const DISPOSITION = /^content-disposition:\s*form-data;\s*name="([^"\\\r\n]*)"\s*$/i;
const PART_TYPE = /^content-type:\s*text\/plain\s*(?:;\s*charset="?utf-8"?\s*)?$/i;

type Form = Record<string, string | string[]>;

const contractOf = (request: FastifyRequest) =>
  (
    request.routeOptions.config as
      | { contract?: { path?: unknown; oneClickUnsubscribe?: unknown; clientToken?: unknown } }
      | undefined
  )?.contract;

const malformed = () => new ApiError(400, undefined, { reason: 'bad_form' });

function toForm(entries: Iterable<[string, string]>): Form {
  const fields: Form = Object.create(null) as Form;
  for (const [key, value] of entries) {
    const seen = fields[key];
    fields[key] = seen === undefined ? value : [seen, value].flat();
  }
  return fields;
}

/** One part, `CRLF headers CRLF CRLF value CRLF`: a plain text field, never a file. */
function parsePart(part: string): [string, string] {
  const end = part.indexOf('\r\n\r\n');
  if (!part.startsWith('\r\n') || end < 0 || !part.endsWith('\r\n') || part.length < end + 6) {
    throw malformed();
  }
  const [disposition, ...others] = part.slice(2, end).split('\r\n');
  const name = DISPOSITION.exec(disposition ?? '')?.[1];
  if (name === undefined || others.some((header) => !PART_TYPE.test(header))) throw malformed();
  return [name, part.slice(end + 4, -2)];
}

/** The fields of a multipart body: no preamble, parts as above, and the closing delimiter. */
function parseMultipart(text: string, type: string): Form {
  const match = BOUNDARY.exec(type);
  const delimiter = `--${match?.[1] ?? match?.[2] ?? ''}`;
  if (match === null || !text.startsWith(delimiter)) throw malformed();
  const [, ...parts] = text.split(delimiter);
  if (parts.length < 2 || !/^--(?:\r\n)?$/.test(parts.pop() ?? '')) throw malformed();
  return toForm(parts.map(parsePart));
}

/** Call once on the scope the routes are registered on, when any route is a one-click unsubscribe or the client token route. */
export function registerUnsubscribeTransport(app: FastifyInstance): void {
  for (const type of [FORM, MULTIPART]) {
    app.addContentTypeParser(
      type,
      { parseAs: 'buffer', bodyLimit: BODY_LIMIT_BYTES },
      (request, body, done) => {
        const contract = contractOf(request);
        const takesForm =
          contract?.oneClickUnsubscribe === true ||
          (type === FORM && contract?.clientToken === true);
        if (!takesForm) {
          done(new ApiError(415, undefined, { reason: 'not_json' }));
          return;
        }
        const text = (body as Buffer).toString('utf8');
        try {
          done(
            null,
            type === FORM
              ? toForm(new URLSearchParams(text))
              : parseMultipart(text, request.headers['content-type'] ?? ''),
          );
        } catch (error) {
          done(error as Error);
        }
      },
    );
  }
  // Fastify refuses a type whose boundary should be quoted and is not, before
  // any parser sees it. An unsubscribe must not be lost to that.
  app.addHook('onRequest', (request, _reply, done) => {
    const type = request.raw.headers['content-type'];
    if (type !== undefined && contractOf(request)?.oneClickUnsubscribe === true) {
      request.raw.headers['content-type'] = type.replace(BARE_BOUNDARY, '$1"$2"');
    }
    done();
  });
  // On send, so a problem's own headers, which are set afresh, do not replace it.
  app.addHook('onSend', (request, reply, payload, done) => {
    if (contractOf(request)?.path === getUnsubscribe.path) {
      void reply.header('referrer-policy', 'no-referrer');
    }
    done(null, payload);
  });
}
