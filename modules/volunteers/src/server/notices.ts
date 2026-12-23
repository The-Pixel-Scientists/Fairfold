// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails to volunteers (migration 0429): a place on a shift given or taken
// away by staff, a shift they have a place on moved or cancelled, and news of
// an application or a claim. The row is written with the change it tells of
// and sent by the worker, so a change that fails sends nothing.
//
// An email about a shift says when it is, because somebody may be about to
// set off for it. It never names the role, which can say who the organisation
// helps, or the place. An application or a claim is read on the portal.

import { funderFormats } from '@pixel-scientists/db';
import { dateFormatOf, momentWords } from '@pixel-scientists/domain/platform';
import type {
  FormatCountry,
  NoticeOutcome,
  PersonEmail,
  PersonEmailFacts,
  SendPersonEmail,
} from '@pixel-scientists/domain/platform';

import {
  volunteersDb,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';
import { readRules } from './settings.ts';

export type ShiftNews = 'place_given' | 'place_taken' | 'shift_moved' | 'shift_cancelled';
export type VolunteerNoticeKind = ShiftNews | 'application' | 'claim';

/** Who to tell, and what about. */
export type VolunteerNews =
  | { readonly volunteerId: string; readonly kind: 'application' | 'claim' }
  | {
      readonly volunteerId: string;
      readonly kind: ShiftNews;
      readonly shiftId: string;
      /** How many places a cancelled series took from them, `shiftId` being the first. */
      readonly shifts?: number;
    };

/** Writes a notice for each volunteer and queues it, unless the organisation has switched them off. */
export function volunteerTeller(deps: Pick<VolunteersDependencies, 'queueNotice'>) {
  return async (
    tx: Tx,
    context: VolunteersContext,
    news: readonly VolunteerNews[],
  ): Promise<void> => {
    if (news.length === 0 || (await readRules(tx))?.emails_volunteers !== true) return;
    const rows = await volunteersDb(tx)
      .insertInto('volunteers.notice')
      .values((eb) =>
        news.map((item) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          volunteer_id: item.volunteerId,
          kind: item.kind,
          shift_id: 'shiftId' in item ? item.shiftId : null,
          shifts: 'shiftId' in item ? (item.shifts ?? 1) : 1,
        })),
      )
      .returning('id')
      .execute();
    for (const { id } of rows) {
      await deps.queueNotice(tx, id, {
        requestId: context.requestId,
        membershipId: context.membership.id,
      });
    }
  };
}

/** "Monday 4 January 2027 at 9am", on the organisation's clocks and in its country's formats. */
export function shiftWhen(timeZone: string, startsAt: Date, formats: FormatCountry): string {
  const day = dateFormatOf({
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(startsAt, formats);
  return `${day} at ${momentWords(startsAt, timeZone, formats).time}`;
}

const SUBJECTS: Readonly<Record<VolunteerNoticeKind, string>> = {
  place_given: 'You have a place on a shift',
  place_taken: 'You no longer have a place on a shift',
  shift_moved: 'A shift of yours has changed',
  shift_cancelled: 'A shift of yours is cancelled',
  application: 'There is news about your application',
  claim: 'There is news about your expense claim',
};

/** The email, in the words of docs/CONTENT-STYLE.md. */
export function volunteerNoticeEmail(
  notice: { readonly kind: VolunteerNoticeKind; readonly when: string; readonly shifts: number },
  { organisation, givenName, link }: PersonEmailFacts,
): PersonEmail {
  const { when, shifts } = notice;
  const said: Readonly<Record<VolunteerNoticeKind, string>> = {
    place_given: `${organisation} has given you a place on a shift on ${when}. If you cannot make it, let them know, or give up your place in your account.`,
    place_taken: `You no longer have a place on the shift on ${when}.`,
    shift_moved: `A shift you have a place on has changed. It is on ${when}. Sign in to see how long it is and where. If you cannot make it, let ${organisation} know, or give up your place in your account.`,
    shift_cancelled:
      shifts === 1
        ? `The shift you had a place on, on ${when}, is cancelled.`
        : `${String(shifts)} shifts you had a place on are cancelled. The first was on ${when}.`,
    application: `${organisation} has updated your application to volunteer. Sign in to read it.`,
    claim: `${organisation} has updated an expense claim of yours. Sign in to read it.`,
  };
  const several = notice.kind === 'shift_cancelled' && shifts > 1;
  return {
    subject: `${several ? 'Shifts of yours are cancelled' : SUBJECTS[notice.kind]}: ${organisation}`,
    text: [
      `Hello ${givenName ?? 'there'},`,
      '',
      said[notice.kind],
      '',
      `Your volunteering: ${link}`,
    ].join('\n'),
  };
}

/** The organisation's time zone: the worker may not read its currency beside it. */
async function zoneOf(tx: Tx): Promise<string> {
  const { timezone } = await volunteersDb(tx)
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirstOrThrow();
  return timezone;
}

/** One attempt at one notice. */
export function sendVolunteerNotice(deliver: SendPersonEmail<Tx>) {
  return async (
    tx: Tx,
    job: { readonly noticeId: string; readonly requestId: string },
  ): Promise<NoticeOutcome> => {
    const db = volunteersDb(tx);
    const row = await db
      .selectFrom('volunteers.notice')
      .select(['status', 'kind', 'volunteer_id', 'shift_id', 'shifts'])
      .where('id', '=', job.noticeId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';
    const volunteer = await db
      .selectFrom('volunteers.volunteer')
      .select('person_id')
      .where('id', '=', row.volunteer_id)
      .executeTakeFirst();
    // Read as it is sent, so a shift that moved twice is told as it now stands.
    const shift =
      row.shift_id === null
        ? undefined
        : await db
            .selectFrom('volunteers.shift')
            .select('starts_at')
            .where('id', '=', row.shift_id)
            .executeTakeFirstOrThrow();
    const when =
      shift === undefined
        ? ''
        : shiftWhen(await zoneOf(tx), shift.starts_at, await funderFormats(tx));
    const result = await deliver(tx, {
      personId: volunteer?.person_id ?? null,
      requestId: job.requestId,
      words: (facts) =>
        volunteerNoticeEmail(
          { kind: row.kind as VolunteerNoticeKind, when, shifts: row.shifts },
          facts,
        ),
    });
    if (result === 'retry') return 'retry';
    await db
      .updateTable('volunteers.notice')
      .set({ status: result.status, outcome_code: result.code })
      .where('id', '=', job.noticeId)
      .execute();
    return 'done';
  };
}
