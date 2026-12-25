// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The dca tables' own rules (migration 0444): nothing changes under a
// closed project, a project closes with nothing half bought and no contract
// running, a purchase stays as its approver saw it, an approval settles
// once as its request did, a contract's payments never come to more than it
// is worth, and a file belongs to one document.

import { beforeAll, describe, expect, it } from 'vitest';

import { asMember, attempt, committedAs, decide } from '../app/workflow-fixtures.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  insertStatement,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addProject,
  addPurchaseParts,
  addStaff,
  approvalRow,
  ask,
  contractPaymentRow,
  contractRow,
  costRow,
  milestoneRow,
  projectRow,
  purchaseRow,
  quoteRow,
  sharedCostRow,
  supportRow,
  type Member,
} from './fixtures.ts';

let tenant: TestTenant;
let clerk: Member;
let approver: Member;
let supplier: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  clerk = await addStaff(tenant);
  approver = await addStaff(tenant);
  supplier = await asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant));
}, 60_000);

/** Every statement of `work` as the clerk, undone at the end. */
const asClerk = <T>(work: Parameters<typeof asMember<T>>[2]) => asMember(tenant.id, clerk, work);

type Client = Parameters<Parameters<typeof asMember>[2]>[0];

/** What adding a row gives, undone, or kept for the rest of the transaction. */
function adding(client: Client, table: string, row: Row, keep = false): Promise<string> {
  const { text, values } = insertStatement(client, table, row);
  return attempt(client, text, values, keep);
}

const change = (client: Client, table: string, id: string, set: string, keep = false) =>
  attempt(client, `UPDATE dca.${table} SET ${set} WHERE id = $1`, [id], keep);

const remove = (client: Client, table: string, id: string) =>
  attempt(client, `DELETE FROM dca.${table} WHERE id = $1`, [id]);

const CLOSED = '23514 project_is_closed';

const close = (client: Client, project: string, keep = false) =>
  change(client, 'project', project, `closed_at = now(), closed_by = '${clerk.id}'`, keep);

describe('dca.project', { timeout: 60_000 }, () => {
  it('has one reference, and dates in order', async () => {
    await asClerk(async (client) => {
      const project = projectRow(tenant, clerk.id);
      expect(await adding(client, 'dca.project', project, true)).toBe('ok');
      expect(await adding(client, 'dca.project', project)).toBe('23505 project_reference_once');
      expect(
        await adding(
          client,
          'dca.project',
          projectRow(tenant, clerk.id, { starts_on: '2026-04-01', ends_on: '2026-03-31' }),
        ),
      ).toBe('23514 project_dates');
    });
  });

  it('keeps everything under it as it stood once closed, until it is opened again', async () => {
    await asClerk(async (client) => {
      const project = await addProject(client, tenant, clerk.id);
      const milestone = await insertRow(
        client,
        'dca.milestone',
        milestoneRow(tenant, clerk.id, project),
      );
      const cost = await insertRow(client, 'dca.cost', costRow(tenant, clerk.id, project));
      expect(await close(client, project, true)).toBe('ok');

      expect(await adding(client, 'dca.cost', costRow(tenant, clerk.id, project))).toBe(CLOSED);
      expect(await adding(client, 'dca.purchase', purchaseRow(tenant, clerk.id, project))).toBe(
        CLOSED,
      );
      expect(await change(client, 'milestone', milestone, "done_on = '2026-06-01'")).toBe(CLOSED);
      expect(await remove(client, 'milestone', milestone)).toBe(CLOSED);
      expect(
        await change(client, 'cost', cost, `status = 'voided', voided_by = '${clerk.id}'`),
      ).toBe(CLOSED);
      expect(await change(client, 'project', project, "name = 'Another name'")).toBe(CLOSED);

      expect(
        await change(client, 'project', project, 'closed_at = NULL, closed_by = NULL', true),
      ).toBe('ok');
      expect(await change(client, 'milestone', milestone, "done_on = '2026-06-01'")).toBe('ok');
    });
  });

  it('does not close while a contract runs', async () => {
    await asClerk(async (client) => {
      const project = await addProject(client, tenant, clerk.id);
      const contract = await insertRow(
        client,
        'dca.contract',
        contractRow(tenant, clerk.id, { project, supplier }),
      );
      expect(await close(client, project)).toBe('23514 project_unfinished');
      expect(await change(client, 'contract', contract, "ended_on = '2026-09-01'", true)).toBe(
        'ok',
      );
      expect(await close(client, project)).toBe('ok');
    });
  });

  it('is never deleted, and nor is a cost, a purchase or a contract', async () => {
    await asClerk(async (client) => {
      for (const table of ['project', 'cost', 'purchase', 'purchase_approval', 'contract']) {
        expect(await attempt(client, `DELETE FROM dca.${table}`)).toMatch(/^42501/);
      }
    });
  });
});

describe('dca.cost', { timeout: 60_000 }, () => {
  it('only changes by being taken out, once, at the time the database says', async () => {
    await asClerk(async (client) => {
      const project = await addProject(client, tenant, clerk.id);
      const cost = await insertRow(client, 'dca.cost', costRow(tenant, clerk.id, project));
      expect(await change(client, 'cost', cost, 'amount_minor = 1')).toMatch(/^42501/);
      const voided = `status = 'voided', voided_by = '${clerk.id}'`;
      expect(await change(client, 'cost', cost, voided, true)).toBe('ok');
      expect(await change(client, 'cost', cost, "status = 'recorded', voided_by = NULL")).toBe(
        '23514 cost_fixed',
      );
      const { rows } = await client.query<{ now: boolean }>(
        'SELECT voided_at = now() AS now FROM dca.cost WHERE id = $1',
        [cost],
      );
      expect(rows).toEqual([{ now: true }]);
    });
  });
});

describe('dca.purchase and its approval', { timeout: 60_000 }, () => {
  const settle = (client: Client, id: string, status: string) =>
    change(client, 'purchase_approval', id, `status = '${status}', settled_by = '${clerk.id}'`);

  it('stays as the approver saw it, and settles once, as the request did', async () => {
    const parts = await addPurchaseParts(tenant, clerk);
    const request = await committedAs(tenant.id, clerk, (client) =>
      ask(client, tenant, parts.version, clerk),
    );
    const approval = await committedAs(tenant.id, clerk, (client) =>
      insertRow(client, 'dca.purchase_approval', approvalRow(tenant, clerk, parts, request)),
    );
    await asClerk(async (client) => {
      const settled = '23514 purchase_is_settled';
      expect(await change(client, 'purchase', parts.purchase, "title = 'Other'")).toBe(settled);
      expect(
        await adding(
          client,
          'dca.quote',
          quoteRow(tenant, clerk.id, { purchase: parts.purchase, supplier }),
        ),
      ).toBe(settled);
      expect(await remove(client, 'quote', parts.quote)).toBe(settled);
      expect(await close(client, parts.project)).toBe('23514 project_unfinished');
      expect(await settle(client, approval, 'applied')).toBe('23514 purchase_approval_needed');
    });
    await committedAs(tenant.id, approver, async (client) => {
      await decide(client, tenant.id, request, approver);
      await client.query(
        "UPDATE app.approval_request SET status = 'approved', closed_by = $2 WHERE id = $1",
        [request, approver.id],
      );
    });
    await asClerk(async (client) => {
      const set = `status = 'applied', settled_by = '${clerk.id}'`;
      expect(await change(client, 'purchase_approval', approval, set, true)).toBe('ok');
      expect(await settle(client, approval, 'withdrawn')).toBe(
        '23514 purchase_approval_settled_fixed',
      );
      // Once approved it still stands, unless it is no longer wanted.
      expect(await change(client, 'purchase', parts.purchase, "title = 'Other'")).toBe(
        '23514 purchase_is_settled',
      );
      const cancelled = `cancelled_at = now(), cancelled_by = '${clerk.id}', cancel_reason = 'x'`;
      expect(await change(client, 'purchase', parts.purchase, cancelled, true)).toBe('ok');
      expect(await change(client, 'purchase', parts.purchase, "title = 'Other'")).toBe(
        '23514 purchase_is_cancelled',
      );
    });
  });

  it('has one ask waiting at a time', async () => {
    const parts = await addPurchaseParts(tenant, clerk);
    await asClerk(async (client) => {
      const first = await ask(client, tenant, parts.version, clerk);
      const second = await ask(client, tenant, parts.version, clerk);
      const row = (request: string) => approvalRow(tenant, clerk, parts, request);
      expect(await adding(client, 'dca.purchase_approval', row(first), true)).toBe('ok');
      expect(await adding(client, 'dca.purchase_approval', row(second))).toBe(
        '23505 purchase_approval_live',
      );
    });
  });
});

describe('dca.contract', { timeout: 60_000 }, () => {
  it('is in the currency of its project, and keeps a warning only with a reason', async () => {
    await asClerk(async (client) => {
      const project = await addProject(client, tenant, clerk.id);
      const row = (own: Row) => contractRow(tenant, clerk.id, { project, supplier }, own);
      expect(await adding(client, 'dca.contract', row({ currency: 'EUR' }))).toMatch(/^23503 /);
      expect(await adding(client, 'dca.contract', row({ warnings: ['not_approved'] }))).toBe(
        '23514 contract_reasoned',
      );
      expect(
        await adding(
          client,
          'dca.contract',
          row({ warnings: ['not_approved'], reason: 'The only supplier of these parts.' }),
        ),
      ).toBe('ok');
    });
  });

  it('is never paid more than it is worth, and only a planned payment changes', async () => {
    await asClerk(async (client) => {
      const project = await addProject(client, tenant, clerk.id);
      const contract = await insertRow(
        client,
        'dca.contract',
        contractRow(tenant, clerk.id, { project, supplier }, { value_minor: 300_000 }),
      );
      const payment = await insertRow(
        client,
        'dca.contract_payment',
        contractPaymentRow(tenant, clerk.id, contract),
      );
      const over = '23514 contract_payment_over';
      expect(
        await adding(
          client,
          'dca.contract_payment',
          contractPaymentRow(tenant, clerk.id, contract, { amount_minor: 50_001 }),
        ),
      ).toBe(over);
      expect(await change(client, 'contract_payment', payment, 'amount_minor = 300001')).toBe(over);
      expect(await change(client, 'contract', contract, 'value_minor = 249999')).toBe(over);

      expect(await change(client, 'contract_payment', payment, "status = 'asked'", true)).toBe(
        'ok',
      );
      const fixed = '23514 contract_payment_not_planned';
      expect(await change(client, 'contract_payment', payment, 'amount_minor = 1')).toBe(fixed);
      expect(await remove(client, 'contract_payment', payment)).toBe(fixed);
    });
  });
});

describe('dca.document', { timeout: 60_000 }, () => {
  it('links a clean file once, and releases it with its row', async () => {
    const [project, file, pending] = await asMigratorIn(tenant.id, async (client) => [
      await addProject(client, tenant, clerk.id),
      await addFile(client, tenant, clerk.id),
      await addFile(client, tenant, clerk.id, 'pending'),
    ]);
    const row = (id: string | undefined): Row => ({
      tenant_id: tenant.id,
      project_id: project,
      file_id: id,
      title: 'Synthetic document',
      created_by: clerk.id,
    });
    await asClerk(async (client) => {
      expect(await adding(client, 'dca.document', row(pending))).toMatch(/^55000/);
      const document = await insertRow(client, 'dca.document', row(file));
      expect(await adding(client, 'dca.document', row(file))).toBe(
        '23505 document_tenant_id_file_id_key',
      );
      await client.query('DELETE FROM dca.document WHERE id = $1', [document]);
      const { rows } = await client.query<{ released: boolean }>(
        'SELECT released_at IS NOT NULL AS released FROM app.file WHERE id = $1',
        [file],
      );
      expect(rows).toEqual([{ released: true }]);
    });
  });
});

describe('who reaches dca', { timeout: 60_000 }, () => {
  it('keeps what was said and why from the warehouse', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ column: string }>(
        `SELECT DISTINCT table_name || '.' || column_name AS column
           FROM information_schema.column_privileges
          WHERE table_schema = 'dca' AND grantee = 'app_warehouse'
            AND (column_name IN ('note', 'reason', 'summary', 'need', 'close_note', 'end_note',
                                 'cancel_reason', 'given_by', 'lead_id', 'description')
                 OR column_name IN ('cancelled_by', 'created_by', 'settled_by', 'warnings')
                 OR table_name IN ('team_member', 'document'))`,
      );
      expect(rows).toEqual([]);
    });
  });

  it('gives one shared cost a name once a year', async () => {
    await asClerk(async (client) => {
      const row = sharedCostRow(tenant, clerk.id);
      expect(await adding(client, 'dca.shared_cost', row, true)).toBe('ok');
      expect(await adding(client, 'dca.shared_cost', row)).toBe('23505 shared_cost_once');
      expect(
        await adding(client, 'dca.shared_cost', { ...row, year_starts_on: '2027-04-01' }),
      ).toBe('ok');
    });
  });

  it('takes help recorded for a grantee, and lets it be taken out again', async () => {
    await asClerk(async (client) => {
      const support = await insertRow(
        client,
        'dca.support',
        supportRow(tenant, clerk.id, supplier),
      );
      expect(await remove(client, 'support', support)).toBe('ok');
    });
  });
});
