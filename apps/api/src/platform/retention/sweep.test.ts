// SPDX-License-Identifier: AGPL-3.0-or-later

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { retentionPolicies, sweepPolicies } from './policies.ts';
import { AUDIT_PURGE_CAP, purgeAudit, sweepTenant } from './sweep.ts';

/** A transaction whose purge returns the next of `counts`, counting each call. */
function fakeTransaction(counts: number[]) {
  let calls = 0;
  const policies: string[] = [];
  const eb = {
    val: (value: string) => value,
    fn: (name: string, [policy]: string[]) => {
      if (name === 'app.apply_retention' && policy !== undefined) policies.push(policy);
      return { as: () => name };
    },
  };
  const trx = {
    selectNoFrom: () => ({
      executeTakeFirstOrThrow: () => {
        calls++;
        return Promise.resolve({ count: counts.shift() ?? 0 });
      },
    }),
    selectFrom: (from: (builder: typeof eb) => unknown) => {
      calls++;
      from(eb);
      return { selectAll: () => ({ execute: () => Promise.resolve([]) }) };
    },
  };
  return { trx, calls: () => calls, policies };
}

describe('the policies', () => {
  it('come from the classification map, each with its minimum and its default', () => {
    expect([...retentionPolicies]).toEqual([
      ['audit', { minimumDays: 365, defaultDays: 365 }],
      ['crm_import_jobs', { minimumDays: 90, defaultDays: 90 }],
      ['crm_import_rows', { minimumDays: 30, defaultDays: 30 }],
      ['grant_references', { minimumDays: 90, defaultDays: 365 }],
      ['privacy_breach', { minimumDays: 365, defaultDays: 2190 }],
      ['privacy_rights_request', { minimumDays: 365, defaultDays: 2190 }],
    ]);
  });
});

describe('the sweep policies', () => {
  it('add the fixed-rule policies and a tool’s own to the settable ones, which the settings list keeps alone', () => {
    expect(sweepPolicies).toEqual([
      'audit',
      'bank_details',
      'crm_import_jobs',
      'crm_import_rows',
      'due_diligence_records',
      'forms_responses',
      'gift_aid_records',
      'grant_references',
      'member_writing',
      'payment_payers',
      'privacy_breach',
      'privacy_rights_request',
      'volunteer_records',
    ]);
    expect(retentionPolicies.has('due_diligence_records')).toBe(false);
    expect(retentionPolicies.has('forms_responses')).toBe(false);
    expect(retentionPolicies.has('gift_aid_records')).toBe(false);
    expect(retentionPolicies.has('volunteer_records')).toBe(false);
    expect(retentionPolicies.has('member_writing')).toBe(false);
  });
});

describe('the audit purge', () => {
  it('calls again while a call returns the cap, and stops at the first that does not', async () => {
    const { trx, calls } = fakeTransaction([AUDIT_PURGE_CAP, AUDIT_PURGE_CAP, 40]);
    expect(await purgeAudit(trx as never, 20)).toEqual({
      deleted: 2 * AUDIT_PURGE_CAP + 40,
      calls: 3,
      remaining: false,
    });
    expect(calls()).toBe(3);
  });

  it('stops at its budget with work that may remain, and calls nothing with none left', async () => {
    const { trx, calls } = fakeTransaction(Array<number>(10).fill(AUDIT_PURGE_CAP));
    expect(await purgeAudit(trx as never, 4)).toEqual({
      deleted: 4 * AUDIT_PURGE_CAP,
      calls: 4,
      remaining: true,
    });
    expect(calls()).toBe(4);
    expect(await purgeAudit(trx as never, 0)).toEqual({ deleted: 0, calls: 0, remaining: true });
    expect(calls()).toBe(4);
  });

  it('makes one call for each policy when nothing has expired', async () => {
    const { trx, calls } = fakeTransaction([0]);
    expect(await sweepTenant(trx as never, 20)).toEqual({
      applied: [],
      audit: 0,
      remaining: false,
    });
    expect(calls()).toBe(sweepPolicies.length);
  });

  it('applies each policy a function deletes for, and never audit, through app.apply_retention()', async () => {
    const { trx, policies } = fakeTransaction([0]);
    await sweepTenant(trx as never, 20);
    expect(policies).toEqual([
      'bank_details',
      'crm_import_jobs',
      'crm_import_rows',
      'due_diligence_records',
      'forms_responses',
      'gift_aid_records',
      'grant_references',
      'member_writing',
      'payment_payers',
      'privacy_breach',
      'privacy_rights_request',
      'volunteer_records',
    ]);
  });
});

describe('the code under the retention paths', () => {
  const files = [join(import.meta.dirname), join(import.meta.dirname, '../../worker/jobs')].flatMap(
    (dir) =>
      readdirSync(dir)
        .filter((name) => /retention|sweep|settings|policies|index/.test(name))
        .filter((name) => name.endsWith('.ts') && !name.includes('.test.'))
        .map((name) => join(dir, name)),
  );

  it('deletes and updates through the database functions only', () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/\.deleteFrom\(|\.updateTable\(|\bsql`|CompiledQuery/);
      if (!file.endsWith('settings.ts')) expect(source, file).not.toMatch(/\.insertInto\(/);
    }
  });
});
