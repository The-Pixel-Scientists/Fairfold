// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Fundraising module's own warehouse tables (ADR 0016, ADR 0075): what
// came in, what was promised, left and asked for, the campaigns it counts
// towards, and the Gift Aid claimed. A donor is their id on the shared
// record. Notes, letters, what an ask or a gift is for, the name of an
// estate, and the name and address on a declaration never go.

import { column, nullable, type WarehouseTable } from './model.ts';

export const fundraisingTables = {
  fundraising_campaign: {
    module: 'fundraising',
    rows: 'Each campaign and each appeal inside one, closed ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'fundraising.campaign.id'),
      // The campaign an appeal is part of.
      parent_id: nullable('uuid', 'fundraising.campaign.parent_id'),
      name: column('text', 'fundraising.campaign.name'),
      // The organisation's own word.
      campaign_kind: column('text', 'fundraising.campaign.kind_key', 'fundraising.settings.words'),
      starts_on: nullable('date', 'fundraising.campaign.starts_on'),
      ends_on: nullable('date', 'fundraising.campaign.ends_on'),
      target_minor: nullable('bigint', 'fundraising.campaign.target_minor'),
      currency: column('text', 'fundraising.campaign.currency'),
      fund_id: nullable('uuid', 'fundraising.campaign.fund_id'),
      closed_at: nullable('timestamptz', 'fundraising.campaign.closed_at'),
    },
  },
  fundraising_ask: {
    module: 'fundraising',
    rows: 'Each sum asked of a trust, a company or a major donor, won and lost ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'fundraising.ask.id'),
      party_id: column('uuid', 'fundraising.ask.party_id'),
      // The organisation's own words for the kind and the stage.
      ask_kind: column('text', 'fundraising.ask.kind_key', 'fundraising.settings.words'),
      stage: column('text', 'fundraising.ask.stage_key', 'fundraising.settings.words'),
      // open, won or lost.
      outcome: column('text', 'fundraising.ask.stage_key', 'fundraising.settings.words'),
      stage_since: column('date', 'fundraising.ask.stage_since'),
      amount_minor: nullable('bigint', 'fundraising.ask.amount_minor'),
      currency: column('text', 'fundraising.ask.currency'),
      likelihood: column('integer', 'fundraising.ask.likelihood'),
      decision_on: nullable('date', 'fundraising.ask.decision_on'),
      campaign_id: nullable('uuid', 'fundraising.ask.campaign_id'),
      fund_id: nullable('uuid', 'fundraising.ask.fund_id'),
      closed_on: nullable('date', 'fundraising.ask.closed_on'),
      created_at: column('timestamptz', 'fundraising.ask.created_at'),
    },
  },
  fundraising_promise: {
    module: 'fundraising',
    rows: 'Each regular gift and each pledge, stopped ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'fundraising.promise.id'),
      // regular or pledge.
      promise_kind: column('text', 'fundraising.promise.kind'),
      donor_party_id: column('uuid', 'fundraising.promise.donor_party_id'),
      // Each payment of a regular gift, and the whole of a pledge.
      amount_minor: column('bigint', 'fundraising.promise.amount_minor'),
      currency: column('text', 'fundraising.promise.currency'),
      // weekly, monthly, quarterly or yearly; none for a pledge.
      frequency: nullable('text', 'fundraising.promise.frequency'),
      method: column('text', 'fundraising.promise.method_key', 'fundraising.settings.words'),
      starts_on: column('date', 'fundraising.promise.starts_on'),
      ends_on: nullable('date', 'fundraising.promise.ends_on'),
      stopped_on: nullable('date', 'fundraising.promise.stopped_on'),
      campaign_id: nullable('uuid', 'fundraising.promise.campaign_id'),
      fund_id: nullable('uuid', 'fundraising.promise.fund_id'),
    },
  },
  fundraising_legacy: {
    module: 'fundraising',
    rows: 'Each gift left in a will.',
    key: 'id',
    columns: {
      id: column('uuid', 'fundraising.legacy.id'),
      // residue, sum, item or unknown.
      share: column('text', 'fundraising.legacy.share'),
      stage: column('text', 'fundraising.legacy.stage_key', 'fundraising.settings.words'),
      // open, paid or lost.
      outcome: column('text', 'fundraising.legacy.stage_key', 'fundraising.settings.words'),
      told_on: column('date', 'fundraising.legacy.told_on'),
      estimate_minor: nullable('bigint', 'fundraising.legacy.estimate_minor'),
      currency: column('text', 'fundraising.legacy.currency'),
      expected_on: nullable('date', 'fundraising.legacy.expected_on'),
      campaign_id: nullable('uuid', 'fundraising.legacy.campaign_id'),
      fund_id: nullable('uuid', 'fundraising.legacy.fund_id'),
      closed_on: nullable('date', 'fundraising.legacy.closed_on'),
    },
  },
  fundraising_gift: {
    module: 'fundraising',
    rows: 'Each gift that came in, leaving out any taken out since.',
    key: 'id',
    columns: {
      id: column('uuid', 'fundraising.gift.id'),
      donor_party_id: nullable('uuid', 'fundraising.gift.donor_party_id'),
      received_on: column('date', 'fundraising.gift.received_on'),
      amount_minor: column('bigint', 'fundraising.gift.amount_minor'),
      currency: column('text', 'fundraising.gift.currency'),
      method: column('text', 'fundraising.gift.method_key', 'fundraising.settings.words'),
      campaign_id: nullable('uuid', 'fundraising.gift.campaign_id'),
      fund_id: nullable('uuid', 'fundraising.gift.fund_id'),
      promise_id: nullable('uuid', 'fundraising.gift.promise_id'),
      legacy_id: nullable('uuid', 'fundraising.gift.legacy_id'),
      ask_id: nullable('uuid', 'fundraising.gift.ask_id'),
    },
  },
  fundraising_given_back: {
    module: 'fundraising',
    // Added to the gifts by the day they came in, and taken off by the day it
    // went back, it gives what each year raised as Fundraising counts it.
    rows: 'Each time all or part of a gift was given back, leaving out gifts recorded by mistake.',
    key: 'id',
    columns: {
      // The gift's own id. Its return is named first, as each table's key comes from a column of its own.
      id: column('uuid', 'fundraising.gift.given_back_on', 'fundraising.gift.id'),
      donor_party_id: nullable('uuid', 'fundraising.gift.donor_party_id'),
      received_on: column('date', 'fundraising.gift.received_on'),
      given_back_on: column('date', 'fundraising.gift.given_back_on', 'fundraising.gift.voided_at'),
      // What went back: where part of a gift was kept, only the rest.
      amount_minor: column('bigint', 'fundraising.gift.amount_minor'),
      currency: column('text', 'fundraising.gift.currency'),
      campaign_id: nullable('uuid', 'fundraising.gift.campaign_id'),
      fund_id: nullable('uuid', 'fundraising.gift.fund_id'),
    },
  },
  fundraising_claim: {
    module: 'fundraising',
    rows: 'Each Gift Aid claim, in pounds.',
    key: 'id',
    columns: {
      id: column('uuid', 'fundraising.claim.id'),
      number: column('integer', 'fundraising.claim.number'),
      // draft, sent or settled.
      status: column('text', 'fundraising.claim.status'),
      to_on: column('date', 'fundraising.claim.to_on'),
      gifts: column('integer', 'fundraising.claim_line.id'),
      donations_minor: column('bigint', 'fundraising.claim_line.donation_minor'),
      // The tax asked for, after what is given back on gifts paid back since.
      tax_minor: column(
        'bigint',
        'fundraising.claim_line.donation_minor',
        'fundraising.claim.rate_percent',
      ),
      sent_on: nullable('date', 'fundraising.claim.sent_on'),
      settled_on: nullable('date', 'fundraising.claim.settled_on'),
      received_minor: nullable('bigint', 'fundraising.claim.received_minor'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
