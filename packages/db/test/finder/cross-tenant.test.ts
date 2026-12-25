// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every finder table (architecture rule 2), and each
// composite foreign key refusing another tenant's row.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { withClient } from '../connect.ts';
import { addOrganisation, addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addBidParts,
  addCleanFile,
  addSignOffRequest,
  answerRow,
  bidRow,
  budgetRow,
  choiceRow,
  funderRow,
  fundRow,
  questionRow,
  reminderRow,
  reportRow,
  stageRow,
  type BidParts,
} from './fixtures.ts';

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'finder.setting': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return { tenant_id: tenant.id, created_by: member, updated_by: member };
  },
  'finder.stage': async (client, tenant) => stageRow(tenant, await addMember(client, tenant)),
  'finder.choice': async (client, tenant) => choiceRow(tenant, await addMember(client, tenant)),
  'finder.fit_question': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return {
      tenant_id: tenant.id,
      question: 'Do they fund where we work?',
      created_by: member,
      updated_by: member,
    };
  },
  'finder.funder': async (client, tenant) => funderRow(tenant, await addMember(client, tenant)),
  'finder.funder_contact': async (client, tenant) => {
    const { member, funder } = await addBidParts(client, tenant);
    return {
      tenant_id: tenant.id,
      funder_id: funder,
      person_id: await addPerson(client, tenant),
      role: 'Grants officer',
      created_by: member,
      updated_by: member,
    };
  },
  'finder.fund': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const funder = await insertRow(client, 'finder.funder', funderRow(tenant, member));
    return fundRow(tenant, member, funder);
  },
  'finder.fit_check': async (client, tenant) => {
    const { member, fund } = await addBidParts(client, tenant);
    return {
      tenant_id: tenant.id,
      fund_id: fund,
      answers: '[{}]',
      score: 80,
      ruled_out: false,
      decision: 'bid',
      created_by: member,
    };
  },
  'finder.answer': async (client, tenant) => answerRow(tenant, await addMember(client, tenant)),
  'finder.answer_version': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const answer = await insertRow(client, 'finder.answer', answerRow(tenant, member));
    return {
      tenant_id: tenant.id,
      answer_id: answer,
      number: 1,
      body: 'Synthetic words',
      created_by: member,
    };
  },
  'finder.bid': async (client, tenant) => bidRow(tenant, await addBidParts(client, tenant)),
  'finder.bid_question': async (client, tenant) =>
    questionRow(tenant, await addBidParts(client, tenant)),
  'finder.budget_line': async (client, tenant) =>
    budgetRow(tenant, await addBidParts(client, tenant)),
  'finder.bid_note': async (client, tenant) => {
    const { member, bid } = await addBidParts(client, tenant);
    return { tenant_id: tenant.id, bid_id: bid, body: 'Synthetic note', created_by: member };
  },
  'finder.bid_task': async (client, tenant) => {
    const { member, bid } = await addBidParts(client, tenant);
    const task = await insertRow(client, 'app.task', {
      tenant_id: tenant.id,
      title: 'Synthetic task',
      created_by: member,
      updated_by: member,
    });
    return { tenant_id: tenant.id, task_id: task, bid_id: bid };
  },
  'finder.bid_file': async (client, tenant) => {
    const { member, bid } = await addBidParts(client, tenant);
    return {
      tenant_id: tenant.id,
      bid_id: bid,
      file_id: await addCleanFile(client, tenant, member),
      what: 'Synthetic budget',
      created_by: member,
      updated_by: member,
    };
  },
  'finder.bid_report': async (client, tenant) =>
    reportRow(tenant, await addBidParts(client, tenant)),
  'finder.reminder': async (client, tenant) =>
    reminderRow(tenant, await addBidParts(client, tenant)),
  'finder.bid_approval': async (client, tenant) => ({
    tenant_id: tenant.id,
    bid_id: (await addBidParts(client, tenant)).bid,
    approval_request_id: await addSignOffRequest(tenant),
    put_forward: '{}',
  }),
};

describe('finder cross-tenant denial', { timeout: 120_000 }, () => {
  it('covers every table', () =>
    withClient('app_api', async (client) => {
      const { rows } = await client.query<{ name: string }>(
        `SELECT 'finder.' || relname AS name FROM pg_catalog.pg_class
          WHERE relnamespace = 'finder'::regnamespace AND relkind = 'r'`,
      );
      expect(rows.map(({ name }) => name).sort()).toEqual(Object.keys(FACTORIES).sort());
    }));

  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('finder foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: BidParts;
  let theirs: BidParts & { person: string; organisation: string; answer: string; choice: string };

  beforeAll(async () => {
    a = await createTestTenant();
    const b = await createTestTenant();
    own = await asMigratorIn(a.id, (client) => addBidParts(client, a));
    theirs = await asMigratorIn(b.id, async (client) => {
      const parts = await addBidParts(client, b);
      const answer = await insertRow(client, 'finder.answer', answerRow(b, parts.member));
      return {
        ...parts,
        person: await addPerson(client, b),
        organisation: await addOrganisation(client, b),
        answer: await insertRow(client, 'finder.answer_version', {
          tenant_id: b.id,
          answer_id: answer,
          number: 1,
          body: 'Synthetic words',
          created_by: parts.member,
        }),
        choice: await insertRow(
          client,
          'finder.choice',
          choiceRow(b, parts.member, 'budget_heading'),
        ),
      };
    });
  });

  it('refuse each reference to another tenant', async () => {
    const cases: [string, string, Row][] = [
      ['owner', 'finder.funder', funderRow(a, own.member, { owner_id: theirs.member })],
      [
        'organisation',
        'finder.funder',
        funderRow(a, own.member, { organisation_id: theirs.organisation }),
      ],
      [
        'person',
        'finder.funder_contact',
        {
          tenant_id: a.id,
          funder_id: own.funder,
          person_id: theirs.person,
          role: 'Officer',
          created_by: own.member,
          updated_by: own.member,
        },
      ],
      ['funder', 'finder.fund', fundRow(a, own.member, theirs.funder)],
      ['funder', 'finder.bid', bidRow(a, own, { funder_id: theirs.funder, fund_id: null })],
      ['fund', 'finder.bid', bidRow(a, own, { fund_id: theirs.fund })],
      ['stage', 'finder.bid', bidRow(a, own, { stage_id: theirs.preparing })],
      ['owner', 'finder.bid', bidRow(a, own, { owner_id: theirs.member })],
      ['answer', 'finder.bid_question', questionRow(a, own, { answer_version_id: theirs.answer })],
      ['heading', 'finder.budget_line', budgetRow(a, own, { heading_id: theirs.choice })],
      ['bid', 'finder.bid_report', reportRow(a, { ...own, bid: theirs.bid })],
      ['bid', 'finder.reminder', reminderRow(a, { ...own, bid: theirs.bid })],
      ['member', 'finder.reminder', reminderRow(a, { ...own, member: theirs.member })],
    ];
    for (const [what, table, row] of cases) {
      const role = table === 'finder.reminder' ? 'app_worker' : 'app_api';
      const answer = await asRoleIn(role, a.id, (client) => {
        const { text, values } = insertStatement(client, table, row);
        return outcome(client, text, values);
      });
      expect(answer, `${table} ${what}`).toBe('23503');
    }
  });
});
