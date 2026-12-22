// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The outgoing proxy's list of allowed hosts. An entry is a host name, or
// `*.` and a domain for every name under it, with a port after a colon when it
// is not 443. Addresses are refused as entries: every connection through the
// proxy checks a certificate, and a certificate names a host.

import { isIP } from 'node:net';

export interface Allowed {
  /** In lower case, without the `*.`. */
  readonly host: string;
  /** Every name under `host`, and not `host` itself. */
  readonly under: boolean;
  readonly port: number;
}

const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
const ENTRY = new RegExp(`^(\\*\\.)?(${LABEL}(?:\\.${LABEL})+)(?::(\\d{1,5}))?$`);

/** One form for comparing: lower case, without a trailing dot. */
export const normalHost = (host: string): string => host.toLowerCase().replace(/\.$/, '');

export function parseEntry(text: string): Allowed | undefined {
  const [, star, host, , , port = '443'] = ENTRY.exec(normalHost(text)) ?? [];
  if (host === undefined || isIP(host) !== 0) return undefined;
  const number = Number(port);
  if (number < 1 || number > 65_535) return undefined;
  return { host, under: star !== undefined, port: number };
}

/** The entries of a list separated by spaces or commas, and those that cannot be read. */
export function parseAllowList(text: string): { allowed: Allowed[]; unread: string[] } {
  const allowed: Allowed[] = [];
  const unread: string[] = [];
  for (const entry of text.split(/[\s,]+/).filter((part) => part !== '')) {
    const parsed = parseEntry(entry);
    if (parsed === undefined) unread.push(entry);
    else allowed.push(parsed);
  }
  return { allowed, unread };
}

export function isAllowed(list: readonly Allowed[], host: string, port: number): boolean {
  const name = normalHost(host);
  return list.some(
    (entry) =>
      entry.port === port && (entry.under ? name.endsWith(`.${entry.host}`) : name === entry.host),
  );
}
