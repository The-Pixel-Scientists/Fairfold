// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's first, agreed and actual dates and values, put side by side.

import { todayIn } from '@pixel-scientists/domain/platform';

import type { Terms, TermsBudgetLine, TermsPayment, TermsReport } from '../../contracts/index.ts';
import type { ScheduleFunctions } from '../award/handlers.ts';
import { agreementState, currentAward, isClosed } from '../award/tables.ts';
import type { Tx } from '../programme/tables.ts';
import { fullName, peopleByMembership } from '../submissions/read.ts';
import { askedInBy } from '../variation-requests/read.ts';
import { grantDates } from './dates.ts';
import { originalTerms, type OriginalTerms } from './original.ts';
import { termsDb } from './tables.ts';

/** How an agreed date already recorded changes on a grant. */
export async function datesChange(
  tx: Tx,
  applicationId: string,
  heldBy: 'grant' | 'fellowship',
): Promise<Terms['dates']['change']> {
  if (heldBy === 'fellowship' || (await isClosed(tx, applicationId))) return 'never';
  return (await agreementState(tx, applicationId)) === 'accepted' ? 'by_variation' : 'directly';
}

/** Whether the first dates may be entered by hand: nobody recorded them, or they were entered that way. */
export const mayEnterOriginal = (original: OriginalTerms | null): boolean =>
  original !== null &&
  (original.datesByHand || (original.startsOn === null && original.endsOn === null));

type Schedule = Awaited<ReturnType<ScheduleFunctions['readPayments']>>['payments'];
type Budget = Awaited<ReturnType<ScheduleFunctions['readBudget']>>['lines'];

/** Every payment first agreed or agreed now, by the day it is or was due. */
export function paymentRows(
  first: OriginalTerms['payments'],
  now: Pick<Schedule[number], 'id' | 'dueOn' | 'amountMinor' | 'paidOn'>[],
): TermsPayment[] {
  const originals = new Map((first ?? []).map((payment) => [payment.id, payment]));
  const kept = new Set(now.map((payment) => payment.id));
  const rows = now.map((payment): TermsPayment => {
    const was = originals.get(payment.id);
    return {
      id: payment.id,
      original: was === undefined ? null : { dueOn: was.dueOn, amountMinor: was.amountMinor },
      agreed: { dueOn: payment.dueOn, amountMinor: payment.amountMinor },
      actual:
        payment.paidOn === null
          ? null
          : { paidOn: payment.paidOn, amountMinor: payment.amountMinor },
    };
  });
  const gone = [...originals.values()]
    .filter((payment) => !kept.has(payment.id))
    .map((payment): TermsPayment => ({
      id: payment.id,
      original: { dueOn: payment.dueOn, amountMinor: payment.amountMinor },
      agreed: null,
      actual: null,
    }));
  const day = (row: TermsPayment) => row.agreed?.dueOn ?? row.original?.dueOn ?? '';
  return [...rows, ...gone].sort((a, b) => day(a).localeCompare(day(b)));
}

/** The budget by category, in the order it is planned, with any line taken out since at the end. */
export function budgetRows(
  first: OriginalTerms['budget'],
  now: Pick<Budget[number], 'category' | 'plannedMinor' | 'contractedMinor' | 'actualMinor'>[],
): TermsBudgetLine[] {
  const originals = new Map<string, number>();
  for (const line of first ?? []) {
    originals.set(line.category, (originals.get(line.category) ?? 0) + line.amountMinor);
  }
  const rows = new Map<string, { agreedMinor: number; actualMinor: number | null }>();
  for (const line of now) {
    const row = rows.get(line.category) ?? { agreedMinor: 0, actualMinor: null };
    rows.set(line.category, {
      agreedMinor: row.agreedMinor + (line.contractedMinor ?? line.plannedMinor),
      actualMinor:
        line.actualMinor === null ? row.actualMinor : (row.actualMinor ?? 0) + line.actualMinor,
    });
  }
  return [
    ...[...rows].map(([category, row]) => ({
      category,
      originalMinor: originals.get(category) ?? null,
      ...row,
    })),
    ...[...originals]
      .filter(([category]) => !rows.has(category))
      .map(([category, originalMinor]) => ({
        category,
        originalMinor,
        agreedMinor: null,
        actualMinor: null,
      })),
  ];
}

/** The day a report was first due: the one its first move since the terms were kept took it from. */
export function firstDue(
  dueOn: string,
  /** Its moves, the latest first. */
  moves: readonly { readonly from: string; readonly at: Date }[],
  fixedAt: Date | null,
): string | null {
  if (fixedAt === null) return null;
  const since = moves.filter((move) => move.at >= fixedAt);
  return since.at(-1)?.from ?? dueOn;
}

async function reportsOf(
  tx: Tx,
  applicationId: string,
  fixedAt: Date | null,
): Promise<TermsReport[]> {
  const db = termsDb(tx);
  const reports = await db
    .selectFrom('grants.progress_report')
    .select((eb) => ['id', 'title', eb.cast<string>('due_on', 'text').as('due_on'), 'submitted_at'])
    .where('application_id', '=', applicationId)
    .orderBy('due_on')
    .orderBy('created_at')
    .execute();
  if (reports.length === 0) return [];
  const changes = await db
    .selectFrom('grants.report_date_change')
    .select((eb) => [
      'id',
      'report_id',
      eb.cast<string>('due_before', 'text').as('due_before'),
      eb.cast<string>('due_after', 'text').as('due_after'),
      'reason',
      'created_at',
      'created_by',
    ])
    .where(
      'report_id',
      'in',
      reports.map((report) => report.id),
    )
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const people = await peopleByMembership(
    tx,
    changes.map((change) => change.created_by),
  );
  const asked = await askedInBy(
    tx,
    'report_date_change_id',
    changes.map((change) => change.id),
  );
  const zone =
    (await db.selectFrom('app.tenant').select('timezone').executeTakeFirst())?.timezone ??
    'Europe/London';
  return reports.map((report) => {
    const own = changes.filter((change) => change.report_id === report.id);
    return {
      id: report.id,
      title: report.title,
      original: firstDue(
        report.due_on,
        own.map((change) => ({ from: change.due_before, at: change.created_at })),
        fixedAt,
      ),
      agreed: report.due_on,
      actual: report.submitted_at === null ? null : todayIn(zone, report.submitted_at),
      moves: own.map((change) => ({
        id: change.id,
        from: change.due_before,
        to: change.due_after,
        reason: change.reason,
        by: fullName(people.get(change.created_by)),
        at: change.created_at.toISOString(),
        askedIn: asked.get(change.id) ?? null,
      })),
    };
  });
}

export async function readTerms(
  tx: Tx,
  schedule: Pick<ScheduleFunctions, 'readPayments' | 'readBudget'>,
  applicationId: string,
): Promise<Terms> {
  const original = await originalTerms(tx, applicationId);
  const dates = await grantDates(tx, applicationId);
  const award = await currentAward(tx, applicationId);
  const payments = await schedule.readPayments(tx, applicationId);
  const budget = await schedule.readBudget(tx, applicationId);
  return {
    currency: payments.currency,
    fixed:
      original === null ? null : { at: original.fixedAt.toISOString(), because: original.because },
    dates: {
      heldBy: dates.heldBy,
      startsOn: {
        original: dates.first?.startsOn ?? original?.startsOn ?? null,
        agreed: dates.startsOn,
        actual: dates.startedOn,
      },
      endsOn: {
        original: dates.first?.endsOn ?? original?.endsOn ?? null,
        agreed: dates.endsOn,
        actual: dates.endedOn,
      },
      change: await datesChange(tx, applicationId, dates.heldBy),
      mayEnterOriginal: dates.heldBy === 'grant' && mayEnterOriginal(original),
    },
    award: {
      originalMinor: award.decidedMinor,
      agreedMinor: award.awardMinor,
      actualMinor: payments.totals.paidMinor,
    },
    payments: {
      originalKnown: original !== null && original.payments !== null,
      rows: paymentRows(original?.payments ?? null, payments.payments),
    },
    reports: await reportsOf(tx, applicationId, original?.fixedAt ?? null),
    budget: {
      originalKnown: original !== null && original.budget !== null,
      rows: budgetRows(original?.budget ?? null, budget.lines),
    },
    updatedAt: dates.updatedAt?.toISOString() ?? null,
  };
}
