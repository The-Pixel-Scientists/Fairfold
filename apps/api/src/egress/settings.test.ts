// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { isAllowed } from './allow.ts';
import { readEgressSettings } from './settings.ts';

describe('readEgressSettings', () => {
  it('always allows what Fairfold itself calls, and nothing more by default', () => {
    const { allowed, fixed } = readEgressSettings({ TPS_EGRESS_ALLOW: '' });

    expect(allowed.map(({ host }) => host)).toEqual([
      'api.pwnedpasswords.com',
      'database.clamav.net',
    ]);
    expect(fixed).toEqual([]);
  });

  it('takes the mail relays and the backup store from their own settings', () => {
    const { allowed, fixed } = readEgressSettings({
      TPS_SMTP_HOST: 'smtp.example.org',
      TPS_SMTP_PORT: '465',
      TPS_SMTP_MAILING_HOST: 'bulk.example.org',
      TPS_BACKUP_STORE_ENDPOINT: 'https://store.example.net:9000',
    });

    expect(isAllowed(fixed, 'smtp.example.org', 465)).toBe(true);
    expect(isAllowed(fixed, 'bulk.example.org', 465)).toBe(true);
    expect(isAllowed(fixed, 'store.example.net', 9000)).toBe(true);
    // Where an organisation's own addresses go, they are not listed.
    expect(isAllowed(allowed, 'store.example.net', 9000)).toBe(false);
  });

  it('uses the usual ports when none is given', () => {
    const { fixed } = readEgressSettings({
      TPS_SMTP_HOST: 'relay',
      TPS_BACKUP_STORE_ENDPOINT: 'https://store.example.net',
    });

    expect(fixed.map(({ host, port }) => [host, port])).toEqual([
      ['relay', 587],
      ['store.example.net', 443],
    ]);
  });

  it('refuses to start on an entry it cannot read, naming it', () => {
    expect(() =>
      readEgressSettings({ TPS_EGRESS_ALLOW: 'hooks.example.org https://x.example.org/' }),
    ).toThrow('TPS_EGRESS_ALLOW cannot hold https://x.example.org/.');
    expect(() => readEgressSettings({ TPS_SMTP_PORT: 'smtp' })).toThrow('TPS_SMTP_PORT');
    expect(() =>
      readEgressSettings({ TPS_BACKUP_STORE_ENDPOINT: 'http://store.example.net' }),
    ).toThrow('TPS_BACKUP_STORE_ENDPOINT');
  });
});
