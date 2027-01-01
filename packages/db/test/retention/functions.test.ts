// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.apply_retention(policy) (migration 0032): only app_worker may call
// it, only with a tenant set, and never for audit, which
// app.purge_expired_audit() applies. ADR 0003 approves it, as rule 7
// requires of every definer function. Its targets agree with the
// classification map: every column with a tenant_policy rule other than
// audit is in exactly one target, the function names no other table, and
// its owner may write only its targets' columns and never a decision,
// status or stage (rule 9).
//
// Migration 0064 adds the first targets, the crm import tables; a later
// one adds its targets to the function and TARGETS, with tests that it acts
// only past the tenant's setting (or the minimum), in its batch size, in the
// tenant set, and writes its audit event (test/crm/retention.test.ts).
// Migration 0113 adds forms_responses, whose rows are kept a fixed day past
// a time each row holds, so no tenant setting applies
// (test/forms/retention.test.ts). Migration 0435 adds the privacy policies
// (test/privacy/retention.test.ts). The map names the policy on those fixed
// rules, so the policies the function accepts are exactly the map's, which
// the retention sweep calls. Migration 0447 adds gift_aid_records, which
// empties a claim's names and addresses and deletes nothing
// (test/fundraising/retention.test.ts). Migration 0495 adds
// due_diligence_records, whose periods no tenant sets
// (test/assure/retention.test.ts). Migration 0505 adds payment_payers, which
// empties who paid (test/fundraising/retention.test.ts), and migration 0588
// grant_references (test/grants/reference-retention.test.ts).

import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { classification, type RetentionRule } from '../../classification.ts';
import { APP_ROLES, withClient } from '../connect.ts';
import { heldRights } from '../privilege-lint.ts';
import { asRoleIn, createTestTenant, outcome } from '../tenants.ts';

/** The policy, other than audit, that deletes a rule's values, if any. */
const policyOf = (retention: RetentionRule): string | undefined =>
  'policy' in retention && retention.policy !== 'audit' ? retention.policy : undefined;

interface Target {
  readonly policy: string;
  readonly table: string;
  /** Delete rows whose table is wholly under the policy; anonymise a referenced row (ADR 0027). */
  readonly action: 'delete' | 'anonymise';
  readonly columns: readonly string[];
}

/** A table wholly under one policy, whose rows the function deletes. */
const wholeTable = (policy: string, table: string): Target => ({
  policy,
  table,
  action: 'delete',
  columns: Object.keys(classification[table] ?? {}),
});

/** The columns under a policy in a table whose rows stay, which the function empties. */
const emptied = (policy: string, table: string): Target => ({
  policy,
  table,
  action: 'anonymise',
  columns: Object.entries(classification[table] ?? {}).flatMap(([column, { retention }]) =>
    policyOf(retention) === policy ? [column] : [],
  ),
});

const TARGETS: readonly Target[] = [
  wholeTable('crm_import_jobs', 'crm.import_job'),
  wholeTable('crm_import_rows', 'crm.import_row'),
  wholeTable('forms_responses', 'forms.respondent_token'),
  wholeTable('forms_responses', 'forms.response_note'),
  wholeTable('forms_responses', 'forms.response'),
  ...[
    'request_file',
    'request_message',
    'request_reminder',
    'request_task',
    'request_clock_event',
    'rights_request',
    'legal_hold',
  ].map((table) => wholeTable('privacy_rights_request', `privacy.${table}`)),
  wholeTable('privacy_breach', 'privacy.deadline_reminder'),
  wholeTable('privacy_breach', 'privacy.breach_assessment'),
  wholeTable('privacy_breach', 'privacy.breach'),
  ...[
    'match_decision',
    'screening_match',
    'screening_run',
    'lookup_officer',
    'lookup_snapshot',
    'organisation_income',
    'organisation_rating',
  ].map((table) => wholeTable('due_diligence_records', `assure.${table}`)),
  ...['reference_answer', 'named_referee', 'reference'].map((table) =>
    wholeTable('grant_references', `grants.${table}`),
  ),
  emptied('bank_details', 'finance.bank_account_version'),
  emptied('gift_aid_records', 'fundraising.claim_line'),
  emptied('gift_aid_records', 'fundraising.declaration'),
  emptied('payment_payers', 'fundraising.payment'),
  ...[
    'volunteer',
    'involvement',
    'stage_move',
    'booking',
    'hours',
    'expense_item',
    'expense_claim',
  ].map((table) => emptied('volunteer_records', `volunteers.${table}`)),
  ...['evidence', 'thanks', 'receipt'].map((table) =>
    wholeTable('volunteer_records', `volunteers.${table}`),
  ),
  ...['member', 'application', 'plan', 'goal', 'activity', 'review_member'].map((table) =>
    emptied('member_writing', `membership.${table}`),
  ),
  ...['contact', 'evidence', 'directory_entry'].map((table) =>
    wholeTable('member_writing', `membership.${table}`),
  ),
];

/**
 * What the owner may touch besides its targets: the tenant's settings, read;
 * whether a donor was erased, read; its own audit event; the file a deleted
 * import job releases (ADR 0030); what a payment service calls whoever paid;
 * what a field said before, which goes with the row it was kept for (ADR 0141); and
 * when a Gift Aid record was emptied or a volunteer or a member cleared.
 */
const READS = ['app.retention_policy', 'party.party'];
const AUDIT_INSERT = [
  'tenant_id',
  'request_id',
  'actor_kind',
  'action',
  'entity_type',
  'entity_id',
  'changes',
];
const SIDE_WRITES = [
  'DELETE on app.earlier_value',
  ...AUDIT_INSERT.map((column) => `INSERT on column app.audit_event.${column}`),
  'UPDATE on column app.file.released_at',
  'UPDATE on column fundraising.claim_line.emptied_at',
  'UPDATE on column fundraising.declaration.emptied_at',
  'UPDATE on column fundraising.payment.payer_ref',
  'UPDATE on column volunteers.volunteer.cleared_at',
  'UPDATE on column membership.member.cleared_at',
];

const FUNCTION = 'app.apply_retention(text)';
const OWNER = 'owner_app_apply_retention';
const CALL = 'SELECT * FROM app.apply_retention($1)';
const ADR_0003 = new URL(
  '../../../../docs/adr/0003-query-builder-and-migrations.md',
  import.meta.url,
);

/** "<policy> <table>.<column>" for each column under a policy other than audit. */
const mapColumns = Object.entries(classification).flatMap(([table, columns]) =>
  Object.entries(columns).flatMap(([column, { retention }]) => {
    const policy = policyOf(retention);
    return policy === undefined ? [] : [`${policy} ${table}.${column}`];
  }),
);
const mapPolicies = [...new Set(mapColumns.map((entry) => entry.split(' ')[0] ?? ''))].sort();

describe('app.apply_retention', { timeout: 30_000 }, () => {
  it('may be called by app_worker alone', async () => {
    await withClient('migrator', async (client) => {
      const { rows } = await client.query<{ role: string }>(
        `SELECT r.role FROM pg_catalog.unnest($1::text[]) AS r(role)
          WHERE pg_catalog.has_function_privilege(r.role, $2, 'EXECUTE')`,
        [APP_ROLES, FUNCTION],
      );
      expect(rows.map(({ role }) => role)).toEqual(['app_worker']);
    });
    const tenant = await createTestTenant();
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, CALL, ['audit'])).toBe('42501');
    });
  });

  it('is an approved definer function in ADR 0003, callable by app_worker alone', async () => {
    const adr = await readFile(ADR_0003, 'utf8');
    const approved = adr.split('### Approved definer functions')[1]?.split('\n### ')[0] ?? '';
    const row = approved.split('\n').find((line) => line.startsWith('| `app.apply_retention('));
    expect(row, 'ADR 0003 does not approve app.apply_retention()').toBeDefined();
    expect(row?.split('|')[2]?.match(/`[a-z_]+`/g)).toEqual(['`app_worker`']);
  });

  it('refuses a call with no tenant set', async () => {
    await withClient('app_worker', async (client) => {
      await client.query('BEGIN');
      expect(await outcome(client, CALL, ['audit'])).toBe('55000');
      await client.query('ROLLBACK');
    });
  });

  it('refuses audit, which the audit purge applies, and every policy without targets', async () => {
    const tenant = await createTestTenant();
    await asRoleIn('app_worker', tenant.id, async (client) => {
      for (const policy of ['audit', 'documents', '']) {
        expect(await outcome(client, CALL, [policy]), policy).toBe('22023');
      }
    });
  });

  it('has exactly one target for each column the map puts under a policy', () => {
    const targeted = TARGETS.flatMap(({ policy, table, columns }) =>
      columns.map((column) => `${policy} ${table}.${column}`),
    );
    expect(new Set(targeted).size).toBe(targeted.length);
    expect(targeted.sort()).toEqual([...mapColumns].sort());
  });

  it('deletes forms rows a fixed day past the time each row holds, as the map says', () => {
    for (const [table, from] of [
      ['forms.respondent_token', 'expires_at'],
      ['forms.response_note', 'retain_until'],
      ['forms.response', 'retain_until'],
    ] as const) {
      for (const [column, { retention }] of Object.entries(classification[table] ?? {})) {
        expect(retention, `${table}.${column}`).toEqual({
          kind: 'fixed',
          days: 1,
          from,
          policy: 'forms_responses',
        });
      }
    }
  });

  it('accepts every policy the map names, and names no other', async () => {
    expect(mapPolicies).toEqual([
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
    const { rows } = await withClient('migrator', (client) =>
      client.query<{ source: string }>(
        'SELECT pg_catalog.pg_get_functiondef($1::regprocedure) AS source',
        [FUNCTION],
      ),
    );
    const named = [...(rows[0]?.source ?? '').matchAll(/(?:policy = |WHEN )'([a-z_]+)'/g)].map(
      ([, policy]) => policy,
    );
    expect([...new Set(named)].sort()).toEqual(['audit', ...mapPolicies].sort());
    const tenant = await createTestTenant();
    await asRoleIn('app_worker', tenant.id, async (client) => {
      for (const policy of mapPolicies) {
        expect(await outcome(client, CALL, [policy]), policy).toBe('ok');
      }
    });
  });

  it('names no table but its targets', async () => {
    const { rows } = await withClient('migrator', (client) =>
      client.query<{ source: string }>(
        'SELECT pg_catalog.pg_get_functiondef($1::regprocedure) AS source',
        [FUNCTION],
      ),
    );
    const schemas = new Set(Object.keys(classification).map((table) => table.split('.')[0]));
    const named = [...(rows[0]?.source ?? '').matchAll(/\b([a-z_]+)\.([a-z_]+)\b(?!\s*\()/g)]
      .filter(([, schema]) => schemas.has(schema ?? ''))
      .map(([table]) => table);
    const allowed = new Set([...TARGETS.map(({ table }) => table), ...READS, 'app.audit_event']);
    expect(named.filter((table) => !allowed.has(table))).toEqual([]);
  });

  it('lets its owner write only its targets, and never a decision, status or stage', async () => {
    const rights = await withClient('migrator', (client) => heldRights(client, [OWNER]));
    const writes = rights
      .filter(({ privilege }) => ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'].includes(privilege))
      .map(({ privilege, object }) => `${privilege} on ${object}`);
    const allowed = [
      ...TARGETS.flatMap(({ table, action, columns }) =>
        action === 'delete'
          ? [`DELETE on ${table}`]
          : columns.map((column) => `UPDATE on column ${table}.${column}`),
      ),
      ...SIDE_WRITES,
    ];
    expect(writes.filter((right) => !allowed.includes(right))).toEqual([]);
    // What an applicant was told is not the decision, and goes as erasure clears it.
    const words = 'UPDATE on column membership.application.decision_words';
    expect(
      writes.filter(
        (right) => right !== words && /\.(status|decision|stage|outcome)\w*$/.test(right),
      ),
    ).toEqual([]);
  });
});
