// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The warehouse snapshot through the whole API against the test database,
// as app_api, for two tenants: only a tenant admin downloads it, it holds
// the tenant's released awards and nothing about an unreleased decision, a
// draft, a reviewer or a person's details, a budget shows what was contracted
// and an award its instalments only once released, another tenant's rows never
// appear, each download is audited, and the script loads with psql into a
// fresh PostgreSQL 16 container where commitments join to organisations and
// dates. Docker must be running.

import { readFile } from 'node:fs/promises';

import { classification } from '@pixel-scientists/db/classification';
import type { ClassificationLookup } from '@pixel-scientists/domain/warehouse';
import { keepsHistory, starName, warehouseTableNames } from '@pixel-scientists/domain/warehouse';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted, declined, startDecisionsApi, waitlisted } from '../../../test/decisions-api.ts';
import type { DecisionsApi } from '../../../test/decisions-api.ts';
import { startFreshPostgres, type FreshPostgres } from '../../../test/psql.ts';
import { answer, programmeBody } from '../../../test/programme-api.ts';
import { addMember, events, type Member } from '../../../test/settings-api.ts';
import { aVariationRequest } from '../../../../../packages/db/test/grants/variation-fixtures.ts';
import { asMigratorIn, insertRow } from '../../../../../packages/db/test/tenants.ts';
import { smtpTestSettings, tenantId } from '../../../test/support.ts';
import { loadConfig } from '../../config.ts';
import { openDatabase } from '../../database.ts';
import { createLogger } from '../../logger.ts';
import { formsWarehouse } from '../../modules/forms-warehouse.ts';
import { countField } from './handler.ts';
import { buildSnapshot } from './snapshot.ts';
import { grantsWarehouse } from '@pixel-scientists/grants/server';
import { financeWarehouse } from '@pixel-scientists/finance/server';
import { casesWarehouse } from '@pixel-scientists/cases/server';
import { connectWarehouse } from '@pixel-scientists/connect/server';
import { fieldWarehouse } from '@pixel-scientists/field/server';
import { finderWarehouse } from '@pixel-scientists/finder/server';
import { dcaWarehouse } from '@pixel-scientists/dca/server';
import { fundraisingWarehouse } from '@pixel-scientists/fundraising/server';
import { fundsWarehouse } from '@pixel-scientists/funds/server';
import { governanceWarehouse } from '@pixel-scientists/governance/server';
import { crmWarehouse } from '@pixel-scientists/crm/server';
import { assureWarehouse } from '@pixel-scientists/assure/server';
import { privacyWarehouse } from '@pixel-scientists/privacy/server';
import { engageWarehouse } from '@pixel-scientists/engage/server';
import { passportWarehouse } from '@pixel-scientists/passport/server';
import { atlasWarehouse } from '@pixel-scientists/atlas/server';
import { impactWarehouse } from '@pixel-scientists/impact/server';
import { partyWarehouse } from '@pixel-scientists/party/server';
import { membershipWarehouse } from '@pixel-scientists/membership/server';
import { peopleWarehouse } from '@pixel-scientists/people/server';
import { volunteersWarehouse } from '@pixel-scientists/volunteers/server';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const PATH = '/console/warehouse/snapshot';
const ORGANISATION = 'Northfield Allotment Society';
const COMMENT = 'Reviewer-only-comment-4f2a';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

let t: DecisionsApi;
let adminB: Member;
let postgres: FreshPostgres;
let seeded: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => {
  t = await startDecisionsApi('41070');
  adminB = await addMember(t.tenantB, 'console', 'tenant_admin');
  postgres = await startFreshPostgres();
  seeded = await seed();
}, 180_000);

afterAll(async () => {
  await t.close();
  await postgres.stop();
});

const download = (member: Member | undefined, path = PATH) => t.send(member, 'GET', path);

async function script(member: Member = t.adminA): Promise<string> {
  const response = await download(member);
  expect(response.statusCode, response.body).toBe(200);
  return response.body;
}

/** The rows of one table's COPY block, by column name. */
function table(text: string, name: string): Record<string, string>[] {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`COPY "${name}" (`));
  expect(start, `${name} has no COPY block`).toBeGreaterThanOrEqual(0);
  const columns = [...(lines[start] ?? '').matchAll(/"(\w+)"/g)].slice(1).map((match) => match[1]);
  const end = lines.indexOf('\\.', start);
  return lines.slice(start + 1, end).map((line) => {
    const values = line.split('\t');
    return Object.fromEntries(columns.map((column, index) => [column ?? '', values[index] ?? '']));
  });
}

/** One round whose four submissions are decided, three released and one not, and two reviews. */
async function seed() {
  const round = await t.reviewRound();
  const [a, b, c, d] = [
    await t.submission(round),
    await t.submission(round),
    await t.submission(round),
    await t.submission(round),
  ];
  await t.recorded(a, accepted(15_000));
  await t.recorded(b, waitlisted);
  await t.recorded(c, declined);
  await answer(t.release(round.open.round.id));
  await t.recorded(d, accepted(12_345));
  const draft = await t.aDraft(t.ann, round.open.round.id);
  // A budget and a schedule on the released award, and on the one not yet released.
  for (const [id, contractedMinor, first] of [
    [a, 600_000, 900_000],
    [d, 777_700, 333_300],
  ] as const) {
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${id}/budget`, {
        lines: [
          { category: 'Staff', year: 2027, quarter: 1, plannedMinor: 650_000, contractedMinor },
          { category: 'Equipment', year: 2027, quarter: null, plannedMinor: 120_050 },
        ].map((line) => ({ contractedMinor: null, actualMinor: null, ...line })),
      }),
    );
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${id}/payments`, {
        payments: [
          { dueOn: '2027-04-15', amountMinor: first, basis: 'liability', condition: '' },
          {
            dueOn: '2027-10-15',
            amountMinor: 200_000,
            basis: 'contingent',
            condition: 'Progress report accepted',
          },
        ].map((payment, index) => ({ ...payment, paidOn: index === 0 ? '2026-04-14' : null })),
      }),
    );
  }

  // An agreement and a condition on both; only the released award's offer and condition show.
  for (const id of [a, d]) {
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${id}/agreement`, {
        terms: 'Synthetic agreement terms.',
      }),
    );
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${id}/conditions`, {
        conditions: [{ title: 'A signed mandate', paymentId: null }],
      }),
    );
  }
  await answer(t.send(t.managerA, 'POST', `/console/submissions/${a}/agreement/offer`));

  await answer(
    t.send(t.managerA, 'PUT', `/console/submissions/${a}/countries`, {
      work: ['KE', 'UG'],
      benefit: ['KE'],
    }),
  );

  // The funder's own fields: a list on organisations and grants, a yes-or-no,
  // a long text and an amount of money (#180).
  const ownFields = {
    fields: [
      {
        key: 'themes',
        label: 'Themes',
        help: '',
        type: 'multi_choice',
        records: ['organisation', 'grant'],
        classification: 'internal',
        options: [
          { key: 'arts', label: 'Arts' },
          { key: 'sport', label: 'Sport' },
        ],
      },
      {
        key: 'faith_based',
        label: 'Faith based',
        help: '',
        type: 'yes_no',
        records: ['organisation'],
        classification: 'internal',
        options: [],
      },
      {
        key: 'notes',
        label: 'Notes',
        help: '',
        type: 'long_text',
        records: ['organisation'],
        classification: 'internal',
        options: [],
      },
      {
        key: 'reserves',
        label: 'Reserves',
        help: '',
        type: 'money',
        records: ['organisation'],
        classification: 'internal',
        options: [],
      },
    ],
  };
  await asMigratorIn(t.tenantA.id, async (client) => {
    await client.query('UPDATE app.tenant SET custom_fields = $1 WHERE id = $2', [
      JSON.stringify(ownFields),
      t.tenantA.id,
    ]);
    await client.query(
      `UPDATE party.organisation SET custom = $1
        WHERE id = (SELECT organisation_id FROM grants.application WHERE id = $2)`,
      [
        JSON.stringify({
          themes: ['sport'],
          faith_based: true,
          notes: 'Own-notes-9c1d\u202E kept\nover two lines',
          reserves: 250000,
        }),
        a,
      ],
    );
    await client.query('UPDATE grants.application SET custom = $1 WHERE id = ANY($2)', [
      JSON.stringify({ themes: ['arts', 'sport'] }),
      [a, draft.id],
    ]);
  });

  const scored = await t.assigned(t.grace, t.alan);
  const ids = await t.assignmentsOf(scored.submissionId);
  const scores = (comment: string) => ({
    scores: [
      { criterionId: scored.round.need.id, score: 4, comment },
      { criterionId: scored.round.impact.id, score: 2, comment },
    ],
  });
  await answer(
    t.send(
      t.grace,
      'POST',
      `/console/reviews/${ids.get(t.grace.membershipId) ?? ''}/submit`,
      scores(COMMENT),
    ),
  );
  await answer(
    t.send(
      t.alan,
      'PUT',
      `/console/reviews/${ids.get(t.alan.membershipId) ?? ''}/scores`,
      scores('Unsubmitted'),
    ),
  );
  await answer(
    t.send(t.managerB, 'POST', '/console/programmes', programmeBody({ title: 'Tenant B only' })),
    201,
  );
  const [decision] = await t.decisions<{ id: string }>('d.application_id = $1', [a]);
  const others = await t.decisions<{ id: string }>('d.application_id = ANY($1)', [[b, c, d]]);
  return {
    round,
    a,
    draft,
    decisionId: decision?.id ?? '',
    otherDecisionIds: others.map((row) => row.id),
    gradedAssignment: ids.get(t.grace.membershipId) ?? '',
  };
}

describe('the download', () => {
  it('is a SQL attachment with a header, one transaction, and every table of the model', async () => {
    const response = await download(t.adminA);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/sql/);
    expect(response.headers['content-disposition']).toMatch(
      /^attachment; filename="warehouse-snapshot-\d{4}-\d{2}-\d{2}\.sql"$/,
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    const lines = response.body.split('\n');
    expect(lines.slice(0, 2)).toEqual(['-- Warehouse snapshot', `-- Tenant: ${t.tenantA.id}`]);
    expect(lines).toContain('BEGIN;');
    expect(lines.at(-2)).toBe('COMMIT;');
    expect([...response.body.matchAll(/^CREATE TABLE "(\w+)"/gm)].map((match) => match[1])).toEqual(
      warehouseTableNames.map(starName),
    );
    expect([...response.body.matchAll(/^CREATE VIEW "(\w+)"/gm)].map((match) => match[1])).toEqual(
      warehouseTableNames.filter(keepsHistory).map((name) => `${starName(name)}_current`),
    );
  });

  it('holds the released award as a commitment and no unreleased decision', async () => {
    const text = await script();

    const commitments = table(text, 'fct_commitment');

    expect(commitments).toHaveLength(1);
    expect(commitments[0]).toMatchObject({
      commitment_id: seeded.decisionId,
      is_current: 't',
      valid_to: '\\N',
      source_module: 'grants',
      programme_id: seeded.round.open.programmeId,
      amount_minor: '1500000',
      currency: 'GBP',
    });
    for (const id of seeded.otherDecisionIds) expect(text).not.toContain(id);
    expect(text).not.toContain('1234500');

    const outcomes = new Map(
      table(text, 'fct_application').map((row) => [row['application_id'], row['outcome']] as const),
    );
    expect(outcomes.get(seeded.a)).toBe('accepted');
    expect([...outcomes.values()].sort()).toEqual([
      '\\N',
      '\\N',
      'accepted',
      'declined',
      'waitlisted',
    ]);
  });

  it('holds what an award contracted, and its instalments, only once the award is released', async () => {
    const text = await script();

    const lines = table(text, 'fct_budget_line');
    expect(
      lines.map((row) => [
        row['application_id'] === seeded.a ? 'released' : 'not released',
        row['category'],
        row['year'],
        row['quarter'],
        row['planned_minor'],
        row['contracted_minor'],
        row['actual_minor'],
      ]),
    ).toEqual([
      ['released', 'Staff', '2027', '1', '650000', '600000', '\\N'],
      ['released', 'Equipment', '2027', '\\N', '120050', '\\N', '\\N'],
      ['not released', 'Staff', '2027', '1', '650000', '\\N', '\\N'],
      ['not released', 'Equipment', '2027', '\\N', '120050', '\\N', '\\N'],
    ]);

    const payments = table(text, 'fct_instalment');
    expect(payments).toHaveLength(2);
    expect(payments[0]).toMatchObject({
      application_id: seeded.a,
      commitment_id: seeded.decisionId,
      due_on: '2027-04-15',
      amount_minor: '900000',
      basis: 'liability',
      condition: '\\N',
      paid_on: '2026-04-14',
      sent_at: '\\N',
    });
    expect(payments[1]).toMatchObject({
      application_id: seeded.a,
      due_on: '2027-10-15',
      amount_minor: '200000',
      basis: 'contingent',
      condition: 'Progress report accepted',
      paid_on: '\\N',
    });
    for (const unreleased of ['777700', '333300']) expect(text).not.toContain(unreleased);
  });

  it('holds the offered agreement of a released award and its conditions, never the terms', async () => {
    const text = await script();

    const agreements = table(text, 'fct_agreement');
    expect(agreements).toHaveLength(1);
    expect(agreements[0]).toMatchObject({
      application_id: seeded.a,
      state: 'offered',
      accepted_at: '\\N',
    });
    expect(text).not.toContain('Synthetic agreement terms.');
    const conditions = table(text, 'fct_award_condition');
    expect(conditions.map((row) => [row['application_id'], row['title'], row['state']])).toEqual([
      [seeded.a, 'A signed mandate', 'open'],
    ]);
    expect(table(text, 'fct_variation')).toEqual([]);
    expect(table(text, 'fct_closeout')).toEqual([]);
  });

  it('holds the countries where the work happens and who benefits, in order', async () => {
    const text = await script();

    expect(
      table(text, 'brg_application_country').map((row) => [
        row['application_id'],
        row['role'],
        row['country_code'],
        row['position'],
      ]),
    ).toEqual([
      [seeded.a, 'work', 'KE', '1'],
      [seeded.a, 'work', 'UG', '2'],
      [seeded.a, 'benefit', 'KE', '1'],
    ]);
  });

  it("holds the funder's own fields of every type, one row a choice, cleaned, and never a draft", async () => {
    const text = await script();
    const [organisation] = await t.rows<{ id: string }>(
      'SELECT organisation_id AS id FROM grants.application WHERE id = $1',
      [seeded.a],
    );
    const org = organisation?.id ?? '';

    expect(
      table(text, 'brg_organisation_field').map((row) => [
        row['organisation_field_id'],
        row['organisation_id'],
        row['field_label'],
        row['field_type'],
        row['value'],
        row['value_label'],
        row['value_minor'],
        row['currency'],
      ]),
    ).toEqual([
      [`${org}:themes:sport`, org, 'Themes', 'multi_choice', 'sport', 'Sport', '\\N', '\\N'],
      [`${org}:faith_based:yes`, org, 'Faith based', 'yes_no', 'yes', 'Yes', '\\N', '\\N'],
      [
        `${org}:notes`,
        org,
        'Notes',
        'long_text',
        'Own-notes-9c1d kept\\nover two lines',
        'Own-notes-9c1d kept\\nover two lines',
        '\\N',
        '\\N',
      ],
      [`${org}:reserves`, org, 'Reserves', 'money', '250000', '£2,500', '250000', 'GBP'],
    ]);
    expect(
      table(text, 'brg_application_field').map((row) => [row['application_id'], row['value']]),
    ).toEqual([
      [seeded.a, 'arts'],
      [seeded.a, 'sport'],
    ]);
    expect(text).not.toContain('\u202E');
    expect(text).not.toContain(seeded.draft.id);
  });

  it('holds submitted applications and reviews only, and no answer, comment, reviewer or person detail', async () => {
    const text = await script();

    expect(text).not.toContain(seeded.draft.id);
    expect(table(text, 'fct_application')).toHaveLength(5);
    expect(table(text, 'fct_score').map((row) => row['assignment_id'])).toEqual([
      seeded.gradedAssignment,
      seeded.gradedAssignment,
    ]);
    for (const hidden of [
      COMMENT,
      'Unsubmitted',
      t.grace.membershipId,
      t.alan.membershipId,
      'Grace',
      'Hopper',
      'Lovelace',
      '@example.org',
      'Ada Applicant-Secret',
      'Staff-only note',
      'A new roof for the village hall',
    ]) {
      expect(text).not.toContain(hidden);
    }
    // A person's key, status and when they were added, with its history: nothing else.
    expect(
      table(text, 'dim_person').every((row) =>
        Object.keys(row).every((column) =>
          [
            'person_sk',
            'person_id',
            'status',
            'created_at',
            'valid_from',
            'valid_to',
            'is_current',
          ].includes(column),
        ),
      ),
    ).toBe(true);
    expect(text).toContain(ORGANISATION);
  });

  it('records the rows in each table in the audit log', async () => {
    const before = (await events(t.tenantA, 'platform.warehouse.exported')).length;
    const text = await script();

    const recorded = await events(t.tenantA, 'platform.warehouse.exported');

    expect(recorded).toHaveLength(before + 1);
    const event = recorded.at(-1);
    expect(event?.actor_id).toBe(t.adminA.membershipId);
    expect(event?.entity_id).toBe(t.tenantA.id);
    expect(event?.changes).toEqual(
      Object.fromEntries(
        warehouseTableNames.map((name) => [
          countField(name),
          { before: null, after: table(text, starName(name)).length },
        ]),
      ),
    );
  });

  it('loads with psql into a fresh PostgreSQL where commitments join to organisations and dates', async () => {
    const loaded = await postgres.load(await script());

    expect(loaded.stderr).toBe('');
    expect(loaded.code).toBe(0);
    const joined = await postgres.json<Record<string, unknown>[]>(
      loaded.database,
      `SELECT coalesce(json_agg(j), '[]') FROM (
         SELECT o.name AS organisation, o.org_id, p.title AS programme, c.amount_minor,
                c.currency, c.source_module, d.year, d.fiscal_year
           FROM fct_commitment_current c
           JOIN dim_organisation o ON o.organisation_sk = c.organisation_sk
           JOIN dim_programme_current p ON p.programme_id = c.programme_id
           JOIN dim_date d ON d.date = c.committed_on) j`,
    );
    expect(joined).toEqual([
      {
        organisation: ORGANISATION,
        org_id: 'GB-CHC-1234567',
        programme: 'Community Spaces Fund',
        amount_minor: 1_500_000,
        currency: 'GBP',
        source_module: 'grants',
        year: expect.any(Number) as number,
        fiscal_year: expect.any(Number) as number,
      },
    ]);
    const organisations = await t.rows<{ count: string }>(
      'SELECT count(*) FROM party.organisation',
    );
    expect(
      await postgres.json<number>(loaded.database, 'SELECT count(*) FROM dim_organisation_current'),
    ).toBe(Number(organisations[0]?.count));
  });

  it('stores nothing from another tenant, whose own snapshot holds only its own rows', async () => {
    const own = await script();
    const other = await script(adminB);

    expect(other.split('\n')[1]).toBe(`-- Tenant: ${t.tenantB.id}`);
    expect(other).toContain('Tenant B only');
    expect(own).not.toContain('Tenant B only');
    expect(table(other, 'fct_commitment')).toEqual([]);
    expect(table(other, 'dim_organisation')).toEqual([]);
    const ids = (text: string) => new Set(text.match(UUID));
    const shared = [...ids(own)].filter((id) => ids(other).has(id));
    expect(shared).toEqual([]);
    expect(await events(t.tenantB, 'platform.warehouse.exported')).toHaveLength(1);
  });

  it('keeps each version of a changed row, and points a fact at the version in force when it happened', async () => {
    const { programmeId } = seeded.round.open;
    const versionsOf = (text: string) =>
      table(text, 'dim_programme').filter((row) => row['programme_id'] === programmeId);
    expect(versionsOf(await script())).toHaveLength(1);

    await answer(
      t.send(
        t.managerA,
        'PUT',
        `/console/programmes/${programmeId}`,
        programmeBody({ title: 'Community Spaces Fund, second phase' }),
      ),
    );
    const text = await script();

    const [first, second] = versionsOf(text);
    expect([
      first?.['title'],
      first?.['is_current'],
      second?.['title'],
      second?.['is_current'],
    ]).toEqual(['Community Spaces Fund', 'f', 'Community Spaces Fund, second phase', 't']);
    expect(second?.['valid_to']).toBe('\\N');
    expect(Date.parse(first?.['valid_to'] ?? '')).toBe(Date.parse(second?.['valid_from'] ?? ''));
    // The award was released before the change, so it points at the first version.
    const commitments = table(text, 'fct_commitment');
    expect(commitments).toHaveLength(1);
    expect(commitments[0]?.['programme_sk']).toBe(first?.['programme_sk']);
    // A download with nothing changed keeps no new version.
    expect(versionsOf(await script())).toHaveLength(2);
  });
});

describe('who may download', () => {
  it('refuses everyone but a tenant admin, and records nothing', async () => {
    const before = (await events(t.tenantA, 'platform.warehouse.exported')).length;
    const refused = [
      [t.managerA, 403],
      [t.reviewerA, 403],
      [t.applicantA, 403],
      [undefined, 401],
    ] as const;

    for (const [member, status] of refused) {
      const response = await download(member);
      expect(response.statusCode, String(member?.app)).toBe(status);
      expect(response.body).not.toContain('CREATE TABLE');
    }

    expect(await events(t.tenantA, 'platform.warehouse.exported')).toHaveLength(before);
  });

  it('refuses a tenant named in the request, so the session alone decides', async () => {
    const before = (await events(t.tenantB, 'platform.warehouse.exported')).length;

    const response = await download(t.adminA, `${PATH}?tenantId=${t.tenantB.id}`);

    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain('CREATE TABLE');
    expect(await events(t.tenantB, 'platform.warehouse.exported')).toHaveLength(before);
  });
});

describe('the classification map', () => {
  /** The snapshot built in tenant A's transaction under `map`, as the route does. */
  async function built(map: ClassificationLookup): Promise<string> {
    const { database: settings } = loadConfig({
      ...process.env,
      ...smtpTestSettings,
      TPS_API_PORT: '41070',
      TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
    });
    const database = openDatabase(settings, createLogger({ level: 'silent' }));
    try {
      return await database.inTenant(tenantId(t.tenantA.id), async (tx) => {
        const { script: text } = await buildSnapshot(tx, {
          tenantId: t.tenantA.id,
          tenant: { timezone: 'Europe/London', fiscalYearStartMonth: 4 },
          contributions: [
            partyWarehouse,
            grantsWarehouse,
            formsWarehouse,
            impactWarehouse,
            financeWarehouse,
            governanceWarehouse,
            crmWarehouse,
            assureWarehouse,
            privacyWarehouse,
            engageWarehouse,
            fundsWarehouse,
            volunteersWarehouse,
            fieldWarehouse,
            passportWarehouse,
            peopleWarehouse,
            membershipWarehouse,
            casesWarehouse,
            atlasWarehouse,
            connectWarehouse,
            finderWarehouse,
            dcaWarehouse,
            fundraisingWarehouse,
          ],
          classification: map,
          at: new Date(),
          maxBytes: 5 * 1024 * 1024,
        });
        return text;
      });
    } finally {
      await database.close();
    }
  }

  const reclassify = (source: string, sensitivity: string): ClassificationLookup => {
    const dot = source.lastIndexOf('.');
    const name = source.slice(dot + 1);
    const tableName = source.slice(0, dot);
    return {
      ...classification,
      [tableName]: { ...classification[tableName], [name]: { sensitivity } },
    };
  };

  it('is what lets a column out: classify it personal and it leaves the file', async () => {
    const whole = await built(classification);
    expect(whole).toContain(ORGANISATION);
    expect(table(whole, 'fct_commitment')[0]).toHaveProperty('amount_minor', '1500000');

    const withoutName = await built(reclassify('party.organisation.name', 'personal'));
    expect(withoutName).not.toContain(ORGANISATION);
    expect(withoutName).not.toMatch(/^CREATE TABLE "dim_organisation" \([^;]*"name"/m);
    expect(table(withoutName, 'dim_organisation')[0]).not.toHaveProperty('name');

    const withoutAmount = await built(
      reclassify('grants.decision.amount_minor', 'special_category'),
    );
    expect(withoutAmount).not.toMatch(/^CREATE TABLE "fct_commitment" \([^;]*"amount_minor"/m);
    expect(withoutAmount).not.toContain('1500000');
    expect(table(withoutAmount, 'fct_commitment')[0]).toHaveProperty('currency', 'GBP');
  });
});

// Last, since it changes the award the tests above read.
describe('an award that changed', () => {
  it('keeps the award as released and gives the award as it stands beside it (#737)', async () => {
    const approval = await aVariationRequest(t.tenantA);
    await asMigratorIn(t.tenantA.id, async (client) => {
      const variation = await insertRow(client, 'grants.variation', {
        tenant_id: t.tenantA.id,
        application_id: seeded.a,
        reason: 'The project grew.',
        award_before_minor: 1_500_000,
        award_after_minor: 1_750_050,
        payments: JSON.stringify([]),
        approval_request_id: approval,
        created_by: t.adminA.membershipId,
      });
      await client.query(
        "UPDATE grants.variation SET status = 'applied', settled_by = $2 WHERE id = $1",
        [variation, t.adminA.membershipId],
      );
    });

    const [commitment] = table(await script(), 'fct_commitment').filter(
      (row) => row['is_current'] === 't',
    );
    expect(commitment).toMatchObject({
      commitment_id: seeded.decisionId,
      amount_minor: '1500000',
      current_amount_minor: '1750050',
    });
  });

  it('is worth nothing once its offer is withdrawn, here and on the starter dashboards (#1207)', async () => {
    const figures = async () => {
      const loaded = await postgres.load(await script());
      expect(loaded.code, loaded.stderr).toBe(0);
      const read = async (name: string) => {
        const file = new URL(
          `../../../../../infra/bi/dashboards/datasets/warehouse/${name}.yaml`,
          import.meta.url,
        );
        const sql = /^sql: \|-\n((?: {2}.*\n)+)/m.exec(await readFile(file, 'utf8'))?.[1] ?? '';
        return postgres.json<Record<string, unknown>[]>(
          loaded.database,
          `SELECT coalesce(json_agg(j), '[]') FROM (${sql.replaceAll('warehouse.', '')}) AS j`,
        );
      };
      return {
        awards: await read('awards'),
        funding: await read('funding'),
        payments: await read('payments'),
      };
    };
    const standing = await figures();
    expect(standing.awards).toHaveLength(1);
    expect(standing.funding).toHaveLength(1);
    expect(standing.payments).toMatchObject([{ committed: 17_500.5 }]);
    const { paid } = standing.payments[0] as { paid: number };
    expect(paid).toBeGreaterThan(0);

    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'grants.grant_status', {
        tenant_id: t.tenantA.id,
        application_id: seeded.a,
        status: 'offer_withdrawn',
        effective_on: '2026-12-01',
        recorded_by: t.adminA.membershipId,
      }),
    );
    const text = await script();
    expect(table(text, 'fct_commitment').find((row) => row['is_current'] === 't')).toMatchObject({
      commitment_id: seeded.decisionId,
      amount_minor: '1500000',
      current_amount_minor: '0',
    });
    expect(table(text, 'agg_commitment_month')).toEqual([]);
    // What was paid on it was still paid, and nothing more is to pay.
    expect(await figures()).toEqual({
      awards: [],
      funding: [],
      payments: [expect.objectContaining({ committed: paid, paid, to_pay: 0 }) as unknown],
    });
  });
});
