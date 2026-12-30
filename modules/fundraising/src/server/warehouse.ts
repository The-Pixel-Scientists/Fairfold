// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's contribution to the shared warehouse (ADR 0016, ADR 0075):
// campaigns, asks, promises, legacies, gifts and Gift Aid claims, read in
// the caller's transaction. Notes, letters, what a donor said a gift is
// for, the names of estates and everything on a declaration stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { taxOn } from '../contracts/index.ts';
import { fundraisingDb, isoOrNull, type Tx } from './context.ts';
import { givenBack } from './income.ts';
import { askStageOf, legacyStageOf, readWords, wordOf } from './settings.ts';

const minorOrNull = (amount: string | null): number | null =>
  amount === null ? null : Number(amount);

export const fundraisingWarehouse: WarehouseContribution<'fundraising', Tx> = {
  module: 'fundraising',
  contractVersion: 1,
  tables: {
    async fundraising_campaign(tx) {
      const settings = await readWords(tx);
      const rows = await fundraisingDb(tx)
        .selectFrom('fundraising.campaign')
        .select((eb) => [
          'id',
          'parent_id',
          'name',
          'kind_key',
          eb.cast<string | null>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
          'target_minor',
          'currency',
          'fund_id',
          'closed_at',
        ])
        .orderBy('name')
        .orderBy('id')
        .execute();
      return rows.map(({ kind_key: kind, ...row }) => ({
        ...row,
        campaign_kind: wordOf(settings, 'campaignKinds', kind).label,
        target_minor: minorOrNull(row.target_minor),
        closed_at: isoOrNull(row.closed_at),
      }));
    },
    async fundraising_ask(tx) {
      const settings = await readWords(tx);
      const rows = await fundraisingDb(tx)
        .selectFrom('fundraising.ask')
        .select((eb) => [
          'id',
          'party_id',
          'kind_key',
          'stage_key',
          eb.cast<string>('stage_since', 'text').as('stage_since'),
          'amount_minor',
          'currency',
          'likelihood',
          eb.cast<string | null>('decision_on', 'text').as('decision_on'),
          'campaign_id',
          'fund_id',
          eb.cast<string | null>('closed_on', 'text').as('closed_on'),
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(({ kind_key: kind, stage_key: key, ...row }) => {
        const stage = askStageOf(settings, key);
        return {
          ...row,
          ask_kind: wordOf(settings, 'askKinds', kind).label,
          stage: stage.label,
          outcome: stage.outcome,
          amount_minor: minorOrNull(row.amount_minor),
          created_at: row.created_at.toISOString(),
        };
      });
    },
    async fundraising_promise(tx) {
      const settings = await readWords(tx);
      const rows = await fundraisingDb(tx)
        .selectFrom('fundraising.promise')
        .select((eb) => [
          'id',
          'kind as promise_kind',
          'donor_party_id',
          'amount_minor',
          'currency',
          'frequency',
          'method_key',
          eb.cast<string>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
          eb.cast<string | null>('stopped_on', 'text').as('stopped_on'),
          'campaign_id',
          'fund_id',
        ])
        .orderBy('starts_on')
        .orderBy('id')
        .execute();
      return rows.map(({ method_key: method, ...row }) => ({
        ...row,
        amount_minor: Number(row.amount_minor),
        method: wordOf(settings, 'methods', method).label,
      }));
    },
    async fundraising_legacy(tx) {
      const settings = await readWords(tx);
      const rows = await fundraisingDb(tx)
        .selectFrom('fundraising.legacy')
        .select((eb) => [
          'id',
          'share',
          'stage_key',
          eb.cast<string>('told_on', 'text').as('told_on'),
          'estimate_minor',
          'currency',
          eb.cast<string | null>('expected_on', 'text').as('expected_on'),
          'campaign_id',
          'fund_id',
          eb.cast<string | null>('closed_on', 'text').as('closed_on'),
        ])
        .orderBy('told_on')
        .orderBy('id')
        .execute();
      return rows.map(({ stage_key: key, ...row }) => {
        const stage = legacyStageOf(settings, key);
        return {
          ...row,
          stage: stage.label,
          outcome: stage.outcome,
          estimate_minor: minorOrNull(row.estimate_minor),
        };
      });
    },
    async fundraising_gift(tx) {
      const settings = await readWords(tx);
      const rows = await fundraisingDb(tx)
        .selectFrom('fundraising.gift')
        .select((eb) => [
          'id',
          'donor_party_id',
          eb.cast<string>('received_on', 'text').as('received_on'),
          'amount_minor',
          'currency',
          'method_key',
          'campaign_id',
          'fund_id',
          'promise_id',
          'legacy_id',
          'ask_id',
        ])
        .where('status', '=', 'recorded')
        .orderBy('received_on')
        .orderBy('id')
        .execute();
      return rows.map(({ method_key: method, ...row }) => ({
        ...row,
        amount_minor: Number(row.amount_minor),
        method: wordOf(settings, 'methods', method).label,
      }));
    },
    async fundraising_given_back(tx, { timezone }) {
      return (await givenBack(tx, timezone)).map(({ gift, on, amountMinor }) => ({
        id: gift.id,
        donor_party_id: gift.donorPartyId,
        received_on: gift.receivedOn,
        given_back_on: on,
        amount_minor: amountMinor,
        currency: gift.currency,
        campaign_id: gift.campaignId,
        fund_id: gift.fundId,
      }));
    },
    async fundraising_claim(tx) {
      const db = fundraisingDb(tx);
      const rows = await db
        .selectFrom('fundraising.claim')
        .select((eb) => [
          'id',
          'number',
          'status',
          eb.cast<string>('to_on', 'text').as('to_on'),
          'rate_percent',
          eb.cast<string | null>('sent_on', 'text').as('sent_on'),
          eb.cast<string | null>('settled_on', 'text').as('settled_on'),
          'received_minor',
        ])
        .orderBy('number')
        .execute();
      // A gift given back is taxed at the rate of the claim it was first on.
      const lines = await db
        .selectFrom('fundraising.claim_line as l')
        .innerJoin('fundraising.claim_line as o', (join) =>
          join.onRef('o.gift_id', '=', 'l.gift_id').on('o.kind', '=', 'gift'),
        )
        .innerJoin('fundraising.claim as c', 'c.id', 'o.claim_id')
        .select((eb) => [
          'l.claim_id',
          'l.kind',
          'c.rate_percent',
          eb.fn.count<string>('l.id').as('lines'),
          eb.fn.sum<string>('l.donation_minor').as('amount'),
        ])
        .groupBy(['l.claim_id', 'l.kind', 'c.rate_percent'])
        .execute();
      // Small donations in cash are on the same claims.
      const small = await db
        .selectFrom('fundraising.small_line as s')
        .innerJoin('fundraising.claim as c', 'c.id', 's.claim_id')
        .select((eb) => [
          's.claim_id',
          's.kind',
          'c.rate_percent',
          eb.fn.count<string>('s.id').as('lines'),
          eb.fn.sum<string>('s.amount_minor').as('amount'),
        ])
        .groupBy(['s.claim_id', 's.kind', 'c.rate_percent'])
        .execute();
      return rows.map((row) => {
        const own = [...lines, ...small].filter(({ claim_id: id }) => id === row.id);
        const gifts = own.filter(({ kind }) => kind === 'gift');
        const donations = gifts.reduce((sum, line) => sum + Number(line.amount), 0);
        // Each part is rounded down by itself, as the claim's own page has it.
        const taxOf = (kind: string) =>
          own
            .filter((line) => line.kind === kind)
            .reduce((sum, line) => sum + taxOn(Number(line.amount), line.rate_percent), 0);
        return {
          ...row,
          gifts: gifts.reduce((sum, line) => sum + Number(line.lines), 0),
          donations_minor: donations,
          tax_minor: taxOf('gift') - taxOf('adjustment'),
          received_minor: minorOrNull(row.received_minor),
        };
      });
    },
  },
};
