// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one reminder a referee is sent (ADR 0117), by the worker, a week before
// their link stops working. It holds no link, because only the hash of a key
// is kept and a new one would end the link they have. It says which email the
// link is in, and like that email it does not say who it is about.

import { funderFormats } from '@pixel-scientists/db';
import { greeting, momentWords } from '@pixel-scientists/domain/platform';

import { REFEREE_REMINDER_DAYS, type GrantsAuditAction } from '../../contracts/index.ts';
import type { MailSender } from '../decisions/context.ts';
import type { Tx } from '../programme/tables.ts';
import { refereeSubject, type RefereeEmail } from './handlers.ts';
import { referenceDb } from './tables.ts';

/** The failures worth another try: the mail server was not reached, or did not answer in time. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

/** The email with no link, about the email that has one. */
export function refereeReminderEmail(facts: {
  readonly organisation: string;
  readonly referee: string;
  readonly askedDay: string;
  readonly lastDay: string;
}): RefereeEmail {
  const { organisation, referee, askedDay, lastDay } = facts;
  return {
    subject: `Reminder: ${refereeSubject(organisation)}`,
    text: [
      greeting(referee),
      `We emailed you on ${askedDay} to ask for a reference for someone who has applied to ${organisation} for a grant. We have not heard from you yet.`,
      `Your link is in that email, which has the subject “${refereeSubject(organisation)}”. It works until ${lastDay}. If you cannot give a reference, you can say so on the page it opens.`,
      `If you cannot find the email, ask ${organisation} to send you a new link. We will not remind you again about this one.`,
    ].join('\n\n'),
  };
}

/** Those still waited for whose link stops within the week, and who have not been reminded of it. */
const due = (tx: Tx) =>
  referenceDb(tx)
    .selectFrom('grants.reference as r')
    .innerJoin('grants.application as a', 'a.id', 'r.application_id')
    .leftJoin('grants.decision as d', (join) =>
      join
        .onRef('d.application_id', '=', 'a.id')
        .on('d.outcome', '=', 'declined')
        .on('d.released_at', 'is not', null),
    )
    .where('r.status', '=', 'asked')
    .where('r.reminded_at', 'is', null)
    .where((eb) => eb('r.expires_at', '>', eb.fn<Date>('now', [])))
    .where((eb) =>
      eb(
        'r.expires_at',
        '<=',
        eb.fn<Date>('date_add', [
          eb.fn<Date>('now', []),
          eb.fn<string>('make_interval', [
            ...[0, 0, 0, REFEREE_REMINDER_DAYS].map((n) => eb.cast<number>(eb.val(n), 'integer')),
          ]),
        ]),
      ),
    )
    // Nobody can answer about an application that is over, or an applicant who was erased.
    .where('a.status', '=', 'submitted')
    .where('d.id', 'is', null)
    .where((eb) =>
      eb.not(
        eb.fn<boolean>('party.is_erased', [
          eb.fn('app.current_tenant_id', []),
          eb.ref('a.applicant_person_id'),
        ]),
      ),
    );

/** The references whose referees are to be reminded now. */
export async function refereesToRemind(tx: Tx): Promise<string[]> {
  const grants = await tx
    .$extendTables<{ 'app.tenant_module': { module: string; enabled: boolean } }>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  // A module that is off keeps its data and sends nothing (ADR 0024).
  if (grants?.enabled !== true) return [];
  return (await due(tx).select('r.id').orderBy('r.id').execute()).map(({ id }) => id);
}

export interface RefereeReminderDependencies {
  readonly sender: MailSender;
}

/** `done` where there is nothing more to do, sent or not; `retry` where the mail server was not reached. */
export async function remindReferee(
  { sender }: RefereeReminderDependencies,
  tx: Tx,
  job: { readonly referenceId: string; readonly requestId: string },
  record: (event: {
    readonly action: GrantsAuditAction;
    readonly entityId: string;
    readonly subjectPartyId: string;
  }) => Promise<void>,
): Promise<'done' | 'retry'> {
  const db = referenceDb(tx);
  // Read again as it is sent: they may have answered since the scan, or been sent a new link.
  const asked = await due(tx)
    .select(['r.id', 'r.name', 'r.email', 'r.asked_at', 'r.expires_at', 'a.applicant_person_id'])
    .where('r.id', '=', job.referenceId)
    .forUpdate('r')
    .executeTakeFirst();
  if (asked === undefined) return 'done';
  const { name: organisation, timezone } = await db
    .selectFrom('app.tenant')
    .select(['name', 'timezone'])
    .executeTakeFirstOrThrow();
  const formats = await funderFormats(tx);
  const day = (at: Date) => momentWords(at, timezone, formats).day;
  const result = await sender.send({
    to: asked.email,
    ...refereeReminderEmail({
      organisation,
      referee: asked.name,
      askedDay: day(asked.asked_at),
      lastDay: day(asked.expires_at),
    }),
    requestId: job.requestId,
  });
  if (!result.sent && TRANSIENT.has(result.code)) return 'retry';
  await db
    .updateTable('grants.reference')
    // One that was refused is kept as tried, or the next scan would send it again.
    .set((eb) => ({ reminded_at: eb.fn<Date>('now', []), reminder_failed: !result.sent }))
    .where('id', '=', asked.id)
    .execute();
  if (result.sent) {
    await record({
      action: 'grants.reference.reminded',
      entityId: asked.id,
      subjectPartyId: asked.applicant_person_id,
    });
  }
  return 'done';
}
