// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The outgoing proxy's settings, from the environment. The operator writes
// one list, TPS_EGRESS_ALLOW. The rest follows from settings the kit already
// has, so turning the proxy on never stops the mail or the backups.

import { HIBP } from '../outbound/pinned.ts';
import { parseAllowList, normalHost, type Allowed } from './allow.ts';

export interface EgressSettings {
  /** Hosts at public addresses: the operator's list, and what Fairfold itself calls. */
  readonly allowed: readonly Allowed[];
  /** The mail relays and the backup store, which may be on the operator's own network. */
  readonly fixed: readonly Allowed[];
}

/** The virus scanner's signatures. */
const SIGNATURES = { host: 'database.clamav.net', port: 443 };

export class EgressSettingsError extends Error {}

function port(text: string | undefined, name: string): number {
  const number = Number(text || '587');
  if (!Number.isInteger(number) || number < 1 || number > 65_535) {
    throw new EgressSettingsError(`${name} must be a port number.`);
  }
  return number;
}

export function readEgressSettings(
  env: Readonly<Record<string, string | undefined>>,
): EgressSettings {
  const { allowed, unread } = parseAllowList(env['TPS_EGRESS_ALLOW'] ?? '');
  if (unread.length > 0) {
    throw new EgressSettingsError(
      `TPS_EGRESS_ALLOW cannot hold ${unread.join(', ')}. ` +
        'List host names such as hooks.example.org, *.example.org or db.example.org:5432.',
    );
  }
  const exact = (host: string, at: number): Allowed => ({
    host: normalHost(host),
    under: false,
    port: at,
  });
  const smtpPort = port(env['TPS_SMTP_PORT'], 'TPS_SMTP_PORT');
  const relays = [env['TPS_SMTP_HOST'], env['TPS_SMTP_MAILING_HOST']]
    .filter((host) => host !== undefined && host !== '')
    .map((host) => exact(host as string, smtpPort));
  const store = env['TPS_BACKUP_STORE_ENDPOINT'];
  const url = store ? URL.parse(store) : null;
  if (store && url?.protocol !== 'https:') {
    throw new EgressSettingsError('TPS_BACKUP_STORE_ENDPOINT must be an https URL.');
  }
  return {
    allowed: [...allowed, exact(HIBP.host, HIBP.port), exact(SIGNATURES.host, SIGNATURES.port)],
    fixed: [...relays, ...(url === null ? [] : [exact(url.hostname, Number(url.port || 443))])],
  };
}
