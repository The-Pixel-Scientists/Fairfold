// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether the mail relay vouches for who a logged email is from (ADR 0062,
// RFC 8601). The relay that received the message adds an
// Authentication-Results header naming itself (its authserv-id), and is
// required to remove any that arrived naming it already. Only the topmost
// header with the configured authserv-id is read, since relays add theirs
// above what came before.
//
// The sender is vouched for when that header records DMARC passing for the
// From domain, or DKIM passing with a signing domain the From domain is, or
// is under. SPF alone is not enough: it checks the envelope sender, which
// need not be the From address. Anything else, including no such header,
// is not vouched for.

import type { Header } from './mime.ts';

/** One `method=result` of the header, with its properties such as `header.d`. */
interface Result {
  readonly method: string;
  readonly result: string;
  readonly properties: ReadonlyMap<string, string>;
}

/** The header's results, leniently: comments are dropped and unknown text is ignored. */
export function readResults(value: string): { authservId: string; results: Result[] } {
  const text = value.replace(/\([^()]*\)/g, ' ');
  const [first = '', ...rest] = text.split(';');
  const authservId = (first.trim().split(/\s+/)[0] ?? '').toLowerCase();
  const results: Result[] = [];
  for (const statement of rest) {
    const tokens = statement.trim().split(/\s+/).filter(Boolean);
    const head = /^([a-z0-9-]+)=([a-z0-9-]+)$/i.exec(tokens[0] ?? '');
    if (head === null) continue;
    const properties = new Map<string, string>();
    for (const token of tokens.slice(1)) {
      const property = /^([a-z0-9-]+\.[a-z0-9.-]+)=(.+)$/i.exec(token);
      if (property !== null) {
        properties.set(
          (property[1] ?? '').toLowerCase(),
          (property[2] ?? '').replace(/^"|"$/g, '').toLowerCase(),
        );
      }
    }
    results.push({
      method: (head[1] ?? '').toLowerCase(),
      result: (head[2] ?? '').toLowerCase(),
      properties,
    });
  }
  return { authservId, results };
}

const domainOf = (value: string) => value.slice(value.lastIndexOf('@') + 1).toLowerCase();

const within = (domain: string, signer: string) =>
  signer !== '' && (domain === signer || domain.endsWith(`.${signer}`));

/** Whether the relay `authservId` vouches that the message is from `fromAddress`. */
export function senderVouched(
  headers: readonly Header[],
  authservId: string,
  fromAddress: string,
): boolean {
  const wanted = authservId.trim().toLowerCase();
  if (wanted === '') return false;
  const own = headers
    .filter((field) => field.name === 'authentication-results')
    .map((field) => readResults(field.value))
    .find((parsed) => parsed.authservId === wanted);
  if (own === undefined) return false;
  const domain = domainOf(fromAddress);
  return own.results.some(({ method, result, properties }) => {
    if (result !== 'pass') return false;
    if (method === 'dmarc') return properties.get('header.from') === domain;
    if (method === 'dkim') {
      const signer = properties.get('header.d') ?? domainOf(properties.get('header.i') ?? '');
      return within(domain, signer);
    }
    return false;
  });
}
