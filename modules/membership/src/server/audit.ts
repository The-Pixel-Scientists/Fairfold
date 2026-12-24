// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each of the module's audit events is about (ADR 0027). Settings,
// events and reviews are the organisation's own. Everything else is about
// one member: the event names its own row, and the rule walks from there to
// the member's person or organisation in the request's transaction, never
// from the request. A row that is about to go is audited first, so the walk
// finds it.

import type { MembershipAuditAction } from '../contracts/index.ts';
import { membershipDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const structure: SubjectRule = { none: 'How the organisation runs its membership.' };
const event: SubjectRule = { none: 'An event as a whole, not anyone with a place at it.' };
const review: SubjectRule = { none: 'A review as a whole, not anyone it picked.' };

const member: SubjectRule = {
  subject: async (tx, { entityId }) => {
    const row = await membershipDb(tx)
      .selectFrom('membership.member')
      .select(['person_id', 'organisation_id'])
      .where('id', '=', entityId)
      .executeTakeFirst();
    return row?.person_id ?? row?.organisation_id ?? null;
  },
};

/** The member a row names in its member_id column. */
const through = (
  table:
    | 'membership.activity'
    | 'membership.application'
    | 'membership.booking'
    | 'membership.charge'
    | 'membership.directory_entry'
    | 'membership.evidence'
    | 'membership.goal'
    | 'membership.plan'
    | 'membership.review_member'
    | 'membership.term',
): SubjectRule => ({
  subject: async (tx, { entityId }) => {
    const row = await membershipDb(tx)
      .selectFrom('membership.member as m')
      .select(['m.person_id', 'm.organisation_id'])
      .where('m.id', 'in', (eb) =>
        eb
          // Every table here has these two columns, which is all that is read.
          .selectFrom(`${table as 'membership.term'} as entry`)
          .select('entry.member_id')
          .where('entry.id', '=', entityId),
      )
      .executeTakeFirst();
    return row?.person_id ?? row?.organisation_id ?? null;
  },
});

/** Someone with a place is who the event is about, whichever membership it was booked through. */
const booking: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await membershipDb(tx)
        .selectFrom('membership.booking')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

const activity = through('membership.activity');
const application = through('membership.application');
const charge = through('membership.charge');
const entry = through('membership.directory_entry');
const evidence = through('membership.evidence');
const goal = through('membership.goal');
const plan = through('membership.plan');
const picked = through('membership.review_member');
const term = through('membership.term');

export const membershipSubjectRules: Readonly<Record<MembershipAuditAction, SubjectRule>> = {
  'membership.setting.set_up': structure,
  'membership.setting.changed': structure,
  'membership.member.added': member,
  'membership.member.changed': member,
  'membership.member.grade_changed': member,
  'membership.member.lapsed': member,
  'membership.member.left': member,
  'membership.member.read': member,
  'membership.application.sent': application,
  'membership.application.added': application,
  'membership.application.withdrawn': application,
  'membership.application.asked': application,
  'membership.application.taken_back': application,
  'membership.application.accepted': application,
  'membership.application.refused': application,
  'membership.term.started': term,
  'membership.charge.asked': charge,
  'membership.charge.changed': charge,
  'membership.charge.paid': charge,
  'membership.charge.reopened': charge,
  'membership.charge.written_off': charge,
  'membership.charge.cancelled': charge,
  // A payment's event names the amount it was towards.
  'membership.payment.recorded': charge,
  'membership.payment.refunded': charge,
  'membership.payment.corrected': charge,
  'membership.event.created': event,
  'membership.event.changed': event,
  'membership.event.cancelled': event,
  'membership.booking.made': booking,
  'membership.booking.cancelled': booking,
  'membership.booking.attended': booking,
  'membership.plan.changed': plan,
  'membership.goal.added': goal,
  'membership.goal.changed': goal,
  'membership.goal.removed': goal,
  'membership.activity.logged': activity,
  'membership.activity.changed': activity,
  'membership.activity.removed': activity,
  'membership.evidence.added': evidence,
  'membership.evidence.removed': evidence,
  'membership.development.read': member,
  'membership.review.drawn': review,
  'membership.review.closed': review,
  'membership.review_member.sent': picked,
  'membership.review_member.decided': picked,
  'membership.directory_entry.changed': entry,
};
