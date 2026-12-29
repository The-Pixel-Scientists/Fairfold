// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's contribution to the shared warehouse (ADR 0016, ADR
// 0072): periods, funds, budgets, figures from the accounts, what draws on each fund and the moves
// between budgets, read in the caller's transaction. What is spent comes
// from the tool the money was paid through, joined by the source's id. Who
// gave a fund, what they asked for, notes and reasons stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { fundsDb, isoOrNull, type Tx } from './context.ts';
import { readSettings, typeOf } from './settings.ts';

export const fundsWarehouse: WarehouseContribution<'funds', Tx> = {
  module: 'funds',
  contractVersion: 1,
  tables: {
    async funds_period(tx) {
      const rows = await fundsDb(tx)
        .selectFrom('funds.period')
        .select((eb) => [
          'id',
          'name',
          eb.cast<string>('starts_on', 'text').as('starts_on'),
          eb.cast<string>('ends_on', 'text').as('ends_on'),
          'closed_at',
        ])
        .orderBy('starts_on')
        .execute();
      return rows.map((row) => ({ ...row, closed_at: isoOrNull(row.closed_at) }));
    },
    async funds_fund(tx) {
      const settings = await readSettings(tx);
      const rows = await fundsDb(tx)
        .selectFrom('funds.fund')
        .select((eb) => [
          'id',
          'name',
          'code',
          'type_key',
          'currency',
          eb.cast<string | null>('spend_from', 'text').as('spend_from'),
          eb.cast<string | null>('spend_by', 'text').as('spend_by'),
          'closed_at',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => {
        const { label, treatment } = typeOf(settings, row.type_key);
        return {
          id: row.id,
          name: row.name,
          code: row.code,
          fund_type: label,
          treatment,
          currency: row.currency,
          spend_from: row.spend_from,
          spend_by: row.spend_by,
          closed_at: isoOrNull(row.closed_at),
          created_at: row.created_at.toISOString(),
        };
      });
    },
    async funds_budget(tx) {
      const rows = await fundsDb(tx)
        .selectFrom('funds.budget')
        .select(['id', 'fund_id', 'period_id', 'amount_minor', 'currency'])
        .orderBy('period_id')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, amount_minor: Number(row.amount_minor) }));
    },
    async funds_accounts_figure(tx) {
      const rows = await fundsDb(tx)
        .selectFrom('funds.accounts_figure')
        .select((eb) => [
          'id',
          'fund_id',
          eb.cast<string>('as_at', 'text').as('as_at'),
          'amount_minor',
          'overdrawn',
          'promised_minor',
          'currency',
          'created_at',
        ])
        .where('removed_at', 'is', null)
        .orderBy('as_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        amount_minor: Number(row.amount_minor),
        promised_minor: Number(row.promised_minor),
        created_at: row.created_at.toISOString(),
      }));
    },
    async funds_allocation(tx) {
      const rows = await fundsDb(tx)
        .selectFrom('funds.allocation')
        .select([
          'id',
          'fund_id',
          'source_module',
          'source_kind',
          'source_id',
          'amount_minor',
          'currency',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(({ source_module, amount_minor, created_at, ...row }) => ({
        ...row,
        used_by: source_module,
        amount_minor: Number(amount_minor),
        created_at: created_at.toISOString(),
      }));
    },
    async funds_budget_move(tx) {
      const rows = await fundsDb(tx)
        .selectFrom('funds.budget_move')
        .select([
          'id',
          'from_fund_id',
          'from_period_id',
          'to_fund_id',
          'to_period_id',
          'amount_minor',
          'currency',
          'status',
          'created_at',
          'settled_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        amount_minor: Number(row.amount_minor),
        created_at: row.created_at.toISOString(),
        settled_at: isoOrNull(row.settled_at),
      }));
    },
  },
};
