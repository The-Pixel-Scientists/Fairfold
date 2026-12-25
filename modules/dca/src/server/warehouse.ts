// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' contribution to the shared warehouse (ADR 0016, ADR 0074):
// projects, their milestones, partners, budgets and costs, what they buy and
// the quotes for it, the contracts under them with each payment planned or
// made, and the help given to grantees, read in the caller's transaction. Whether a payment asked for
// was paid is in the Payments tables, joined by its id. Notes, reasons and
// what was said to a grantee stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { purchaseState } from '../contracts/buying.ts';
import { dcaDb, isoOrNull, type Tx } from './context.ts';
import { isSupport, readWords, stageOf, wordOf } from './settings.ts';

/**
 * Where a purchase has got to. The console also says whether an open one has
 * the quotes its rule asks for; a report can count them for itself.
 */
function boughtState(row: {
  readonly cancelled_at: Date | null;
  readonly contract_id: string | null;
  readonly status: string | null;
}): string {
  const state = purchaseState({
    cancelled: row.cancelled_at !== null,
    contracted: row.contract_id !== null,
    approval: row.status as 'requested' | 'applied' | null,
    quotes: 0,
    wanted: 1,
  });
  return state === 'quoting' ? 'open' : state;
}

export const dcaWarehouse: WarehouseContribution<'dca', Tx> = {
  module: 'dca',
  contractVersion: 1,
  tables: {
    async dca_project(tx) {
      const settings = await readWords(tx);
      const rows = await dcaDb(tx)
        .selectFrom('dca.project')
        .select((eb) => [
          'id',
          'reference',
          'name',
          'kind_key',
          'stage_key',
          'activity_key',
          eb.cast<string | null>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
          'currency',
          'closed_at',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => {
        const stage = stageOf(settings, row.stage_key);
        return {
          id: row.id,
          reference: row.reference,
          name: row.name,
          project_kind: wordOf(settings, 'kinds', row.kind_key).label,
          stage: stage.label,
          phase: stage.phase,
          activity:
            row.activity_key === null
              ? null
              : wordOf(settings, 'activities', row.activity_key).label,
          starts_on: row.starts_on,
          ends_on: row.ends_on,
          currency: row.currency,
          closed_at: isoOrNull(row.closed_at),
          created_at: row.created_at.toISOString(),
        };
      });
    },
    async dca_milestone(tx) {
      return dcaDb(tx)
        .selectFrom('dca.milestone')
        .select((eb) => [
          'id',
          'project_id',
          'name',
          eb.cast<string>('due_on', 'text').as('due_on'),
          eb.cast<string | null>('done_on', 'text').as('done_on'),
        ])
        .orderBy('project_id')
        .orderBy('due_on')
        .orderBy('id')
        .execute();
    },
    async dca_partner(tx) {
      const settings = await readWords(tx);
      const rows = await dcaDb(tx)
        .selectFrom('dca.partner')
        .select((eb) => [
          'id',
          'project_id',
          'party_id',
          'role_key',
          eb.cast<string | null>('from_on', 'text').as('from_on'),
          eb.cast<string | null>('to_on', 'text').as('to_on'),
        ])
        .orderBy('project_id')
        .orderBy('id')
        .execute();
      return rows.map(({ role_key: role, ...row }) => ({
        ...row,
        partner_role: wordOf(settings, 'partnerRoles', role).label,
      }));
    },
    async dca_budget_line(tx) {
      const settings = await readWords(tx);
      const rows = await dcaDb(tx)
        .selectFrom('dca.budget_line')
        .select(['id', 'project_id', 'category_key', 'amount_minor'])
        .orderBy('project_id')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        project_id: row.project_id,
        category: wordOf(settings, 'costCategories', row.category_key).label,
        support_cost: isSupport(settings, row.category_key),
        amount_minor: Number(row.amount_minor),
      }));
    },
    async dca_cost(tx) {
      const settings = await readWords(tx);
      const rows = await dcaDb(tx)
        .selectFrom('dca.cost')
        .select((eb) => [
          'id',
          'project_id',
          'category_key',
          eb.cast<string>('spent_on', 'text').as('spent_on'),
          'amount_minor',
        ])
        .where('status', '=', 'recorded')
        .orderBy('spent_on')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        project_id: row.project_id,
        category: wordOf(settings, 'costCategories', row.category_key).label,
        support_cost: isSupport(settings, row.category_key),
        spent_on: row.spent_on,
        amount_minor: Number(row.amount_minor),
      }));
    },
    async dca_purchase(tx) {
      const settings = await readWords(tx);
      const rows = await dcaDb(tx)
        .selectFrom('dca.purchase as p')
        // A purchase has at most one approval waiting or given.
        .leftJoin('dca.purchase_approval as a', (join) =>
          join.onRef('a.purchase_id', '=', 'p.id').on('a.status', 'in', ['requested', 'applied']),
        )
        .leftJoin('dca.contract as c', 'c.purchase_id', 'p.id')
        .select((eb) => [
          'p.id',
          'p.project_id',
          'p.title',
          'p.category_key',
          'p.estimate_minor',
          eb.cast<string | null>('p.needed_by', 'text').as('needed_by'),
          'p.cancelled_at',
          'p.created_at',
          'a.status',
          'a.settled_at',
          'c.id as contract_id',
        ])
        .orderBy('p.created_at')
        .orderBy('p.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        project_id: row.project_id,
        title: row.title,
        category: wordOf(settings, 'costCategories', row.category_key).label,
        state: boughtState(row),
        estimate_minor: Number(row.estimate_minor),
        needed_by: row.needed_by,
        approved_at: isoOrNull(row.settled_at),
        cancelled_at: isoOrNull(row.cancelled_at),
        created_at: row.created_at.toISOString(),
      }));
    },
    async dca_quote(tx) {
      const rows = await dcaDb(tx)
        .selectFrom('dca.quote as q')
        .leftJoin('dca.purchase_approval as a', (join) =>
          join.onRef('a.quote_id', '=', 'q.id').on('a.status', '=', 'applied'),
        )
        .select((eb) => [
          'q.id',
          'q.purchase_id',
          'q.supplier_party_id',
          'q.amount_minor',
          eb.cast<string>('q.received_on', 'text').as('received_on'),
          eb.cast<string | null>('q.valid_until', 'text').as('valid_until'),
          'a.quote_id',
        ])
        .orderBy('q.received_on')
        .orderBy('q.id')
        .execute();
      return rows.map(({ quote_id: approved, amount_minor: amount, ...row }) => ({
        ...row,
        amount_minor: Number(amount),
        approved: approved !== null,
      }));
    },
    async dca_contract(tx) {
      const settings = await readWords(tx);
      const rows = await dcaDb(tx)
        .selectFrom('dca.contract')
        .select((eb) => [
          'id',
          'project_id',
          'purchase_id',
          'supplier_party_id',
          'reference',
          'title',
          'category_key',
          'value_minor',
          'currency',
          eb.cast<string | null>('signed_on', 'text').as('signed_on'),
          eb.cast<string>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
          eb.cast<string | null>('ended_on', 'text').as('ended_on'),
        ])
        .orderBy('starts_on')
        .orderBy('id')
        .execute();
      return rows.map(({ category_key: category, value_minor: value, ...row }) => ({
        ...row,
        category: wordOf(settings, 'costCategories', category).label,
        value_minor: Number(value),
      }));
    },
    async dca_contract_payment(tx) {
      const rows = await dcaDb(tx)
        .selectFrom('dca.contract_payment')
        .select((eb) => [
          'id',
          'contract_id',
          eb.cast<string>('due_on', 'text').as('due_on'),
          'amount_minor',
          'status',
          eb.cast<string | null>('paid_on', 'text').as('paid_on'),
        ])
        .orderBy('due_on')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, amount_minor: Number(row.amount_minor) }));
    },
    async dca_support(tx) {
      const settings = await readWords(tx);
      const rows = await dcaDb(tx)
        .selectFrom('dca.support')
        .select((eb) => [
          'id',
          'grantee_party_id',
          'grant_id',
          'project_id',
          'kind_key',
          eb.cast<string>('given_on', 'text').as('given_on'),
          'minutes',
        ])
        .orderBy('given_on')
        .orderBy('id')
        .execute();
      return rows.map(({ kind_key: kind, ...row }) => ({
        ...row,
        support_kind: wordOf(settings, 'supportKinds', kind).label,
      }));
    },
  },
};
