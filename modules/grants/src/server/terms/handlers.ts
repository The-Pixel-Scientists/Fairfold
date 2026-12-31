// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's dates and values as first agreed, as agreed now and as they
// happened (ADR 0098), matched with their contracts in
// apps/api/src/modules.ts. Every change locks the application's row. The
// audit records the dates, never a reason.

import {
  awardMessages,
  grantDatesInputSchema,
  termsMessages,
  type GrantDatesInput,
  type Terms,
} from '../../contracts/index.ts';
import type { ScheduleFunctions } from '../award/handlers.ts';
import { tellingSigners, type SignerDependencies } from '../award/signers.ts';
import { currentAward, isClosed } from '../award/tables.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { refuseFarOff } from './changes.ts';
import { grantDates, writeGrantDates } from './dates.ts';
import { keepOriginal, originalTerms } from './original.ts';
import { datesChange, mayEnterOriginal, readTerms } from './read.ts';
import { termsDb } from './tables.ts';

type Submission = { params: { submissionId: string } };

export function termsHandlers(
  deps: Pick<GrantsDependencies, 'notFound' | 'refuse'> &
    SignerDependencies & {
      readonly schedule: Pick<ScheduleFunctions, 'readPayments' | 'readBudget'>;
    },
) {
  async function staffApplication(tx: Tx, submissionId: string, lock = false) {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    return application;
  }

  async function getTerms({ tx, input }: NoteArgs<Submission>): Promise<Terms> {
    const application = await staffApplication(tx, input.params.submissionId);
    return readTerms(tx, deps.schedule, application.id);
  }

  /** Enters, or corrects, the first dates of a grant agreed before Fairfold kept them. */
  async function enterOriginal(
    { tx, context }: NoteArgs<unknown>,
    applicationId: string,
    dates: { startsOn: string | null; endsOn: string | null },
  ): Promise<void> {
    const original = await originalTerms(tx, applicationId);
    if (original?.startsOn === dates.startsOn && original.endsOn === dates.endsOn) return;
    if (original === null) throw deps.refuse(409, termsMessages.notFixedYet);
    if (!mayEnterOriginal(original)) throw deps.refuse(409, termsMessages.originalFixed);
    await keepOriginal(tx, context, applicationId, null);
    await termsDb(tx)
      .updateTable('grants.original_terms')
      .set({
        starts_on: dates.startsOn,
        ends_on: dates.endsOn,
        dates_entered_by: context.membership.id,
      })
      .where('application_id', '=', applicationId)
      .execute();
    await context.audit.record({
      action: 'grants.application.dates_changed',
      entityId: applicationId,
      changes: {
        'grants.original_terms.starts_on': { before: original.startsOn, after: dates.startsOn },
        'grants.original_terms.ends_on': { before: original.endsOn, after: dates.endsOn },
      },
    });
  }

  async function setGrantDates(
    args: NoteArgs<Submission & { body: GrantDatesInput }>,
  ): Promise<Terms> {
    const { tx, context, input } = args;
    const { id } = await staffApplication(tx, input.params.submissionId, true);
    if ((await currentAward(tx, id)).awardMinor === null) {
      throw deps.refuse(409, awardMessages.notAwarded);
    }
    const { original, ...dates } = grantDatesInputSchema.parse(input.body);
    // Staff's today may run ahead of UTC's, by up to 14 hours.
    const latest = new Date(Date.now() + 14 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const early = (['startedOn', 'endedOn'] as const).filter(
      (field) => (dates[field] ?? '') > latest,
    );
    if (early.length > 0) {
      throw deps.refuse(
        400,
        termsMessages.notYet,
        early.map((field) => ({ field, message: termsMessages.notYet })),
      );
    }
    const before = await grantDates(tx, id);
    refuseFarOff(deps, dates, { ...before });
    const change = await datesChange(tx, id, before.heldBy);
    // A date nobody had recorded may be filled in whatever has been agreed since.
    const changed = (['startsOn', 'endsOn'] as const).filter(
      (field) => before[field] !== null && before[field] !== dates[field],
    );
    if (changed.length > 0 && change !== 'directly') {
      throw deps.refuse(
        409,
        before.heldBy === 'fellowship'
          ? termsMessages.heldByFellowship
          : (await isClosed(tx, id))
            ? termsMessages.closedDates
            : termsMessages.useNewDates,
      );
    }
    if (original !== undefined) {
      if (before.heldBy === 'fellowship') throw deps.refuse(409, termsMessages.heldByFellowship);
      await enterOriginal(args, id, original);
    }
    // A fellowship keeps its agreed dates itself, so only what happened is written here.
    const own = before.heldBy === 'grant';
    await tellingSigners(tx, deps, context, id, () =>
      writeGrantDates(tx, id, context.membership.id, {
        ...dates,
        startsOn: own ? dates.startsOn : null,
        endsOn: own ? dates.endsOn : null,
      }),
    );
    const columns = {
      startsOn: 'grants.grant_dates.starts_on',
      endsOn: 'grants.grant_dates.ends_on',
      startedOn: 'grants.grant_dates.started_on',
      endedOn: 'grants.grant_dates.ended_on',
    } as const;
    const changes = Object.fromEntries(
      (Object.keys(columns) as (keyof typeof columns)[])
        .filter((field) => before[field] !== dates[field])
        .map((field) => [columns[field], { before: before[field], after: dates[field] }]),
    );
    if (Object.keys(changes).length > 0) {
      await context.audit.record({
        action: 'grants.application.dates_changed',
        entityId: id,
        changes,
      });
    }
    return readTerms(tx, deps.schedule, id);
  }

  return { getTerms, setGrantDates };
}
