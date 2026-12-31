// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's own warehouse tables (ADR 0016), kept apart from the
// shared ones so they can be dropped together. A draft is the applicant's
// own unsubmitted work and is never read. An application shows its outcome
// only once released; a score comes only from a submitted review, without
// its comment or its reviewer. A budget line shows what the applicant
// planned; what was contracted and spent, and every instalment of an award,
// show only once the award is released, as do its agreement once offered,
// its conditions, variations and closeout: never its terms, a variation's
// reason or a closeout's note.

import { figuresOn } from '@pixel-scientists/db';
import { currencyOf, readCustomFields } from '@pixel-scientists/domain/platform';
import {
  ownFieldRows,
  warehouseOwnFields,
  type WarehouseContribution,
} from '@pixel-scientists/domain/warehouse';

import { stillLate } from './applications/late.ts';
import { awardDb } from './award/tables.ts';
import { fellowshipDb } from './fellowships/tables.ts';
import { voteDb } from './votes/tables.ts';
import type { Tx } from './programme/tables.ts';
import { iso, isoOrNull, required } from './warehouse-values.ts';

/**
 * The submitted applications among `ids`, each with whether an organisation
 * made it: figures are never kept about an application a person made for
 * themselves (ADR 0130).
 */
export async function applicationsForFigures(
  tx: Tx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, { readonly byOrganisation: boolean }>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .$extendTables<Sources>()
    .selectFrom('grants.application')
    .select(['id', 'organisation_id'])
    .where('status', '<>', 'draft')
    .where('id', 'in', ids)
    .execute();
  return new Map(rows.map((row) => [row.id, { byOrganisation: row.organisation_id !== null }]));
}

/** The columns these readers use (migrations 0009, 0011, 0012, 0013, 0132 and 0146). */
type Sources = {
  'grants.round': {
    id: string;
    programme_id: string;
    title: string;
    opens_at: Date;
    closes_at: Date;
    budget_minor: string;
    award_min_minor: string;
    award_max_minor: string;
    currency: string;
    created_at: Date;
  };
  'grants.application': {
    id: string;
    round_id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    applicant_kind: string;
    host_organisation_id: string | null;
    status: string;
    submitted_at: Date | null;
    submitted_late: boolean;
    withdrawn_at: Date | null;
    created_at: Date;
    custom: unknown;
  };
  'app.tenant': { id: string; custom_fields: unknown; base_currency: string };
  'grants.assignment': {
    id: string;
    application_id: string;
    round_id: string;
    status: string;
    submitted_at: Date | null;
  };
  'grants.rubric_criterion': { id: string; label: string; weight: number };
  'grants.score': {
    id: string;
    assignment_id: string;
    stage_id: string;
    criterion_id: string;
    score: number;
  };
  'grants.decision': {
    id: string;
    application_id: string;
    outcome: string;
    released_at: Date | null;
  };
  'grants.application_country': {
    id: string;
    application_id: string;
    role: string;
    country_code: string;
    position: number;
  };
  'grants.budget_line': {
    id: string;
    application_id: string;
    category: string;
    year: number;
    quarter: number | null;
    planned_minor: string;
    contracted_minor: string | null;
    actual_minor: string | null;
    position: number;
  };
  'grants.payment': {
    id: string;
    application_id: string;
    due_on: string;
    amount_minor: string;
    basis: string;
    condition: string;
    paid_on: string | null;
    requested_at: Date | null;
    position: number;
  };
};

/** An amount in pence as a number, or null where none is stored. */
const minorOrNull = (amount: string | null): number | null =>
  amount === null ? null : Number(amount);

export const grantsModuleTables: Pick<
  WarehouseContribution<'grants', Tx>['tables'],
  | 'grants_round'
  | 'grants_application'
  | 'grants_score'
  | 'grants_budget_line'
  | 'grants_payment'
  | 'grants_application_country'
  | 'grants_application_field'
  | 'grants_agreement'
  | 'grants_award_condition'
  | 'grants_variation'
  | 'grants_closeout'
  | 'grants_fellowship'
  | 'grants_vote'
> = {
  async grants_round(tx) {
    const rows = await tx
      .$extendTables<Sources>()
      .selectFrom('grants.round')
      .select([
        'id',
        'programme_id',
        'title',
        'opens_at',
        'closes_at',
        'budget_minor',
        'award_min_minor',
        'award_max_minor',
        'currency',
        'created_at',
      ])
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map((row) => ({
      ...row,
      opens_at: iso(row.opens_at),
      closes_at: iso(row.closes_at),
      budget_minor: Number(row.budget_minor),
      award_min_minor: Number(row.award_min_minor),
      award_max_minor: Number(row.award_max_minor),
      created_at: iso(row.created_at),
    }));
  },

  async grants_application(tx) {
    const rows = await tx
      .$extendTables<Sources>()
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .leftJoin('grants.decision as d', (join) =>
        join.onRef('d.application_id', '=', 'a.id').on('d.released_at', 'is not', null),
      )
      .select([
        'a.id',
        'a.round_id',
        'a.organisation_id',
        'a.applicant_person_id',
        'a.applicant_kind',
        'a.host_organisation_id',
        'a.status',
        'a.submitted_at',
        'a.withdrawn_at',
        'd.outcome',
        'd.id as decision_id',
        'a.created_at',
      ])
      .select((eb) => stillLate(eb).as('submitted_late'))
      .where('a.status', '<>', 'draft')
      .orderBy('a.created_at')
      .orderBy('a.id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      round_id: row.round_id,
      organisation_id: row.organisation_id,
      applicant_person_id: row.applicant_person_id,
      applicant_kind: row.applicant_kind,
      host_organisation_id: row.host_organisation_id,
      status: row.status,
      submitted_at: iso(required(row.submitted_at)),
      submitted_late: row.submitted_late,
      withdrawn_at: isoOrNull(row.withdrawn_at),
      outcome: row.outcome,
      commitment_id: row.outcome === 'accepted' ? row.decision_id : null,
      created_at: iso(row.created_at),
    }));
  },

  async grants_score(tx) {
    const rows = await tx
      .$extendTables<Sources>()
      .selectFrom('grants.score as s')
      .innerJoin('grants.assignment as g', 'g.id', 's.assignment_id')
      .innerJoin('grants.rubric_criterion as c', 'c.id', 's.criterion_id')
      .select([
        's.id',
        'g.application_id',
        'g.round_id',
        's.stage_id',
        's.assignment_id',
        's.criterion_id',
        'c.label as criterion',
        'c.weight',
        's.score',
        'g.submitted_at',
      ])
      .where('g.status', '=', 'submitted')
      .orderBy('g.submitted_at')
      .orderBy('s.id')
      .execute();
    return rows.map((row) => ({ ...row, submitted_at: iso(required(row.submitted_at)) }));
  },

  async grants_budget_line(tx) {
    const rows = await tx
      .$extendTables<Sources>()
      .selectFrom('grants.budget_line as b')
      .innerJoin('grants.application as a', 'a.id', 'b.application_id')
      .leftJoin('grants.decision as d', (join) =>
        join
          .onRef('d.application_id', '=', 'a.id')
          .on('d.outcome', '=', 'accepted')
          .on('d.released_at', 'is not', null),
      )
      .select([
        'b.id',
        'b.application_id',
        'b.category',
        'b.year',
        'b.quarter',
        'b.planned_minor',
        'b.contracted_minor',
        'b.actual_minor',
        'b.position',
        'd.id as award_id',
      ])
      .where('a.status', '<>', 'draft')
      .orderBy('a.created_at')
      .orderBy('b.application_id')
      .orderBy('b.position')
      .execute();
    return rows.map((row) => {
      const awarded = row.award_id !== null;
      return {
        id: row.id,
        application_id: row.application_id,
        category: row.category,
        year: row.year,
        quarter: row.quarter,
        planned_minor: Number(row.planned_minor),
        contracted_minor: awarded ? minorOrNull(row.contracted_minor) : null,
        actual_minor: awarded ? minorOrNull(row.actual_minor) : null,
        position: row.position,
      };
    });
  },

  async grants_application_country(tx) {
    return tx
      .$extendTables<Sources>()
      .selectFrom('grants.application_country as c')
      .innerJoin('grants.application as a', 'a.id', 'c.application_id')
      .select(['c.id', 'c.application_id', 'c.role', 'c.country_code', 'c.position'])
      .where('a.status', '<>', 'draft')
      .orderBy('a.created_at')
      .orderBy('c.application_id')
      .orderBy('c.role', 'desc')
      .orderBy('c.position')
      .execute();
  },

  /** The funder's own fields on each submitted application, of every type but those marked personal (#180), then the figures its own warehouse sent back (ADR 0130). */
  async grants_application_field(tx) {
    const db = tx.$extendTables<Sources>();
    const tenant = await db
      .selectFrom('app.tenant')
      .select(['custom_fields', 'base_currency'])
      .executeTakeFirst();
    const fields = warehouseOwnFields(readCustomFields(tenant?.custom_fields), 'grant');
    const currency = currencyOf(tenant?.base_currency ?? 'GBP');
    const figures = await figuresOn(tx, 'grant');
    if (fields.length === 0 && figures.values.size === 0) return [];
    const applications = await db
      .selectFrom('grants.application')
      .select(['id', 'custom'])
      .where('status', '<>', 'draft')
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return applications.flatMap(({ id, custom }) =>
      [
        ...ownFieldRows(id, fields, custom, currency),
        ...ownFieldRows(id, figures.fields, figures.values.get(id) ?? {}, currency),
      ].map((row) => ({ ...row, application_id: id })),
    );
  },

  async grants_payment(tx) {
    const rows = await tx
      .$extendTables<Sources>()
      .selectFrom('grants.payment as p')
      .innerJoin('grants.decision as d', 'd.application_id', 'p.application_id')
      .innerJoin('grants.application as a', 'a.id', 'p.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .select((eb) => [
        'p.id',
        'p.application_id',
        'd.id as commitment_id',
        eb.cast<string>('p.due_on', 'text').as('due_on'),
        'p.amount_minor',
        'r.currency',
        'p.basis',
        'p.condition',
        eb.cast<string | null>('p.paid_on', 'text').as('paid_on'),
        'p.requested_at',
        'p.position',
      ])
      .where('d.outcome', '=', 'accepted')
      .where('d.released_at', 'is not', null)
      .orderBy('p.due_on')
      .orderBy('p.application_id')
      .orderBy('p.position')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      application_id: row.application_id,
      commitment_id: row.commitment_id,
      due_on: row.due_on,
      amount_minor: Number(row.amount_minor),
      currency: row.currency,
      basis: row.basis,
      condition: row.condition === '' ? null : row.condition,
      paid_on: row.paid_on,
      sent_at: isoOrNull(row.requested_at),
      // Payments holds the day the bank paid an instalment sent to it, so
      // the platform fills that in (apps/api/src/modules/grants-warehouse.ts).
      settled_on: row.requested_at === null ? row.paid_on : null,
      position: row.position,
    }));
  },

  async grants_agreement(tx) {
    const rows = await awardDb(tx)
      .selectFrom('grants.agreement as g')
      .innerJoin('grants.decision as d', 'd.application_id', 'g.application_id')
      .select(['g.id', 'g.application_id', 'g.state', 'g.offered_at', 'g.accepted_at'])
      .where('d.outcome', '=', 'accepted')
      .where('d.released_at', 'is not', null)
      .where('g.state', '<>', 'draft')
      .orderBy('g.offered_at')
      .orderBy('g.id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      application_id: row.application_id,
      state: row.state,
      offered_at: iso(required(row.offered_at)),
      accepted_at: isoOrNull(row.accepted_at),
    }));
  },

  async grants_award_condition(tx) {
    const rows = await awardDb(tx)
      .selectFrom('grants.award_condition as c')
      .innerJoin('grants.decision as d', 'd.application_id', 'c.application_id')
      .select([
        'c.id',
        'c.application_id',
        'c.title',
        'c.payment_id',
        'c.state',
        'c.decided_at',
        'c.position',
      ])
      .where('d.outcome', '=', 'accepted')
      .where('d.released_at', 'is not', null)
      .orderBy('c.application_id')
      .orderBy('c.position')
      .execute();
    return rows.map((row) => ({ ...row, decided_at: isoOrNull(row.decided_at) }));
  },

  async grants_variation(tx) {
    const rows = await awardDb(tx)
      .selectFrom('grants.variation as v')
      .innerJoin('grants.decision as d', 'd.application_id', 'v.application_id')
      .select([
        'v.id',
        'v.application_id',
        'v.award_before_minor',
        'v.award_after_minor',
        'v.status',
        'v.created_at',
        'v.settled_at',
      ])
      .where('d.outcome', '=', 'accepted')
      .where('d.released_at', 'is not', null)
      .orderBy('v.created_at')
      .orderBy('v.id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      application_id: row.application_id,
      award_before_minor: Number(row.award_before_minor),
      award_after_minor: Number(row.award_after_minor),
      status: row.status,
      created_at: iso(row.created_at),
      settled_at: isoOrNull(row.settled_at),
    }));
  },

  async grants_closeout(tx) {
    const rows = await awardDb(tx)
      .selectFrom('grants.closeout')
      .select([
        'id',
        'application_id',
        'award_minor',
        'paid_minor',
        'released_minor',
        'underspend_minor',
        'closed_at',
      ])
      .orderBy('closed_at')
      .orderBy('id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      application_id: row.application_id,
      award_minor: Number(row.award_minor),
      paid_minor: Number(row.paid_minor),
      released_minor: Number(row.released_minor),
      underspend_minor: Number(row.underspend_minor),
      closed_at: iso(row.closed_at),
    }));
  },
  async grants_fellowship(tx) {
    return fellowshipDb(tx)
      .selectFrom('grants.fellowship as f')
      .innerJoin('grants.decision as d', 'd.application_id', 'f.application_id')
      .select((eb) => [
        'f.id',
        'f.application_id',
        'f.host_organisation_id',
        eb.cast<string>('f.starts_on', 'text').as('starts_on'),
        eb.cast<string>('f.first_ends_on', 'text').as('first_ends_on'),
        eb.cast<string>('f.ends_on', 'text').as('ends_on'),
        'f.time_percent',
        'f.cohort',
      ])
      .where('d.outcome', '=', 'accepted')
      .where('d.released_at', 'is not', null)
      .orderBy('f.starts_on')
      .orderBy('f.id')
      .execute();
  },
  async grants_vote(tx) {
    const rows = await voteDb(tx)
      .selectFrom('grants.vote as v')
      .innerJoin('grants.vote_count as c', 'c.vote_id', 'v.id')
      .distinctOn(['v.closes_at', 'v.id'])
      .select([
        'v.id',
        'v.round_id',
        'v.kind',
        'v.opens_at',
        'v.closes_at',
        'c.voters',
        'c.ballots',
      ])
      .where('v.status', '=', 'published')
      .orderBy('v.closes_at')
      .orderBy('v.id')
      .orderBy('c.number', 'desc')
      .execute();
    return rows.map((row) => ({
      ...row,
      opens_at: iso(row.opens_at),
      closes_at: iso(row.closes_at),
    }));
  },
};
