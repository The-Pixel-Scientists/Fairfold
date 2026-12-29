// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the demo funder's accounts said was in each fund (ADR 0102), so Fund
// Accounting shows what is left. Each open fund has the figure from the end
// of the last financial year, and the general fund the one from the year
// before, which shows how the two are compared. Income nobody chose a fund
// for goes to the general fund.
//
// Each figure is worked back from what the fund has promised and paid since,
// so most have some to spare and one, renewed every three years, has
// promised more than it holds. Run last of the parts that touch money: it
// reads the awards, projects and gifts as they left them.

import type { PartWriter } from '../wave1/write.ts';
import { holder } from './bank.ts';
import { backdated } from './desk.ts';

/** How much each fund had for every pound it had yet to pay, by the fund's code. */
const roomOf: Readonly<Record<string, number>> = {
  '100': 1.22,
  '210': 1.16,
  '315': 0.93,
  '330': 1.3,
  '340': 1.7,
};
/** The endowment is worth what it is invested in, not what it has promised. */
const ENDOWMENT = { code: '900', minor: 318_406_250 } as const;
const GENERAL = '100';
/** A year's interest on the general fund's deposits, which Fairfold is not told about. */
const INTEREST = 412_638;

interface Row {
  id: string;
  code: string;
  /** Paid since the end of the last financial year, or promised. */
  to_pay: string;
  received: string;
  /** Paid out in the last financial year, less what came in. */
  year_before: string;
}

export async function writeFundBalances(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const clerk = await holder(writer, 'funds_manager');
  const now = new Date();
  const thisYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const yearEnd = `${String(thisYear)}-03-31`;
  const before = `${String(thisYear - 1)}-03-31`;

  const { rows } = await client.query<Row>(
    `WITH out AS (
       SELECT al.fund_id, gp.paid_on AS paid,
              gp.amount_minor * al.amount_minor / d.amount_minor::numeric AS minor
         FROM funds.allocation al
         JOIN grants.decision d ON d.tenant_id = al.tenant_id AND d.application_id = al.source_id
         JOIN grants.payment gp ON gp.tenant_id = al.tenant_id AND gp.application_id = al.source_id
        WHERE al.tenant_id = $1 AND al.source_module = 'grants'
        UNION ALL
       SELECT al.fund_id, cost.paid,
              cost.amount_minor * al.amount_minor
                / (SELECT sum(every.amount_minor) FROM funds.allocation every
                    WHERE every.tenant_id = al.tenant_id AND every.source_module = 'dca'
                      AND every.source_id = al.source_id)
         FROM funds.allocation al
         JOIN (SELECT c.project_id, c.spent_on AS paid, c.amount_minor FROM dca.cost c
                WHERE c.tenant_id = $1 AND c.status = 'recorded'
                UNION ALL
               SELECT k.project_id, cp.paid_on, cp.amount_minor
                 FROM dca.contract_payment cp JOIN dca.contract k ON k.id = cp.contract_id
                WHERE cp.tenant_id = $1) cost ON cost.project_id = al.source_id
        WHERE al.tenant_id = $1 AND al.source_module = 'dca'
        UNION ALL
       -- What an open project may still spend, less the payments above that it has agreed.
       SELECT al.fund_id, NULL,
              greatest(al.amount_minor * (1 - used.minor / whole.minor), 0)
         FROM funds.allocation al
         JOIN dca.project p ON p.id = al.source_id AND p.closed_at IS NULL
         CROSS JOIN LATERAL (SELECT sum(every.amount_minor) AS minor FROM funds.allocation every
                              WHERE every.tenant_id = al.tenant_id AND every.source_module = 'dca'
                                AND every.source_id = al.source_id) whole
         CROSS JOIN LATERAL (SELECT coalesce(sum(minor), 0) AS minor
                               FROM (SELECT c.amount_minor AS minor FROM dca.cost c
                                      WHERE c.project_id = p.id AND c.status = 'recorded'
                                      UNION ALL
                                     SELECT cp.amount_minor FROM dca.contract_payment cp
                                       JOIN dca.contract k ON k.id = cp.contract_id
                                      WHERE k.project_id = p.id) spent) used
        WHERE al.tenant_id = $1 AND al.source_module = 'dca'
     ), came AS (
       SELECT coalesce(g.fund_id, (SELECT id FROM funds.fund WHERE tenant_id = $1 AND code = $4)) AS fund_id,
              g.received_on AS day, g.amount_minor AS minor
         FROM fundraising.gift g WHERE g.tenant_id = $1 AND g.status = 'recorded'
     )
     SELECT f.id, f.code,
            coalesce((SELECT sum(minor) FROM out
                       WHERE fund_id = f.id AND (paid IS NULL OR paid > $2)), 0) AS to_pay,
            coalesce((SELECT sum(minor) FROM came WHERE fund_id = f.id AND day > $2), 0) AS received,
            coalesce((SELECT sum(minor) FROM out
                       WHERE fund_id = f.id AND paid > $3 AND paid <= $2), 0)
              - coalesce((SELECT sum(minor) FROM came
                           WHERE fund_id = f.id AND day > $3 AND day <= $2), 0) AS year_before
       FROM funds.fund f
      WHERE f.tenant_id = $1 AND f.closed_at IS NULL
      ORDER BY f.code`,
    [tenantId, yearEnd, before, GENERAL],
  );

  await backdated(
    client,
    [
      ['funds.accounts_figure', 'set_created_at'],
      ['funds.settings', 'set_updated_at'],
    ],
    async () => {
      const add = (fund: string, asAt: string, minor: number, note: string) =>
        insert('funds.accounts_figure', {
          tenant_id: tenantId,
          fund_id: fund,
          as_at: asAt,
          amount_minor: minor,
          currency: 'GBP',
          note,
          // The books for a year are closed some weeks after it ends.
          created_at: new Date(`${asAt.slice(0, 4)}-04-24T10:05:00Z`),
          created_by: clerk,
        });
      for (const { id, code, ...row } of rows) {
        const room = roomOf[code];
        const minor =
          code === ENDOWMENT.code
            ? ENDOWMENT.minor
            : room === undefined
              ? null
              : Math.max(
                  Math.round(Number(row.to_pay) * room) - Math.round(Number(row.received)),
                  0,
                );
        if (minor === null) continue;
        await add(id, yearEnd, minor, 'From the year-end accounts.');
        if (code !== GENERAL) continue;
        const earlier = minor + Math.round(Number(row.year_before)) - INTEREST;
        if (earlier > 0) await add(id, before, earlier, 'From the year-end accounts.');
        await client.query('UPDATE funds.settings SET income_fund_id = $2 WHERE tenant_id = $1', [
          tenantId,
          id,
        ]);
      }
    },
  );
}
