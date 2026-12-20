// SPDX-License-Identifier: AGPL-3.0-or-later

import { grantsWarehouse } from '@pixel-scientists/grants/server';
import { describe, expect, it } from 'vitest';

import { withPaidDates } from './grants-warehouse.ts';

type Tx = Parameters<(typeof grantsWarehouse.tables)['grants_payment']>[0];
type Row = Awaited<ReturnType<(typeof grantsWarehouse.tables)['grants_payment']>>[number];

const instalment = (id: string, change: Partial<Row>): Row => ({
  id,
  application_id: '00000000-0000-4000-8000-000000000100',
  commitment_id: '00000000-0000-4000-8000-000000000200',
  due_on: '2026-06-01',
  amount_minor: 500_000,
  currency: 'GBP',
  basis: 'liability',
  condition: null,
  paid_on: null,
  sent_at: null,
  settled_on: null,
  position: 0,
  ...change,
});

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tenant = { id: ID(900), slug: 'linnetford', timezone: 'Europe/London' } as never;
const tx = {} as never as Tx;

describe("grants' instalments in the warehouse", () => {
  it('are settled on the day recorded on the grant, or the day Payments paid one sent to it', async () => {
    const rows = [
      instalment(ID(1), { paid_on: '2026-05-02', settled_on: '2026-05-02' }),
      instalment(ID(2), { sent_at: '2026-05-01T09:00:00.000Z' }),
      instalment(ID(3), { sent_at: '2026-05-01T09:00:00.000Z' }),
      instalment(ID(4), {}),
    ];
    const asked: (readonly string[])[] = [];
    const contribution = withPaidDates(
      {
        ...grantsWarehouse,
        tables: { ...grantsWarehouse.tables, grants_payment: () => Promise.resolve(rows) },
      },
      (_tx, ids) => {
        asked.push(ids);
        return Promise.resolve(
          new Map([
            [ID(2), { paidOn: '2026-05-20' }],
            [ID(3), { paidOn: null }],
          ]),
        );
      },
    );
    const settled = await contribution.tables.grants_payment(tx, tenant);
    expect(settled.map((row) => [row.id, row.settled_on])).toEqual([
      [ID(1), '2026-05-02'],
      [ID(2), '2026-05-20'],
      [ID(3), null],
      [ID(4), null],
    ]);
    // Payments is asked about the sent instalments alone.
    expect(asked).toEqual([[ID(2), ID(3)]]);
  });

  it('asks Payments nothing when no instalment was sent to it', async () => {
    const rows = [instalment(ID(1), {})];
    const contribution = withPaidDates(
      {
        ...grantsWarehouse,
        tables: { ...grantsWarehouse.tables, grants_payment: () => Promise.resolve(rows) },
      },
      () => Promise.reject(new Error('Payments was asked.')),
    );
    expect(await contribution.tables.grants_payment(tx, tenant)).toEqual(rows);
  });
});
