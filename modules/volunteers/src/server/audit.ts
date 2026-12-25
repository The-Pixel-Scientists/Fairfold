// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each of the module's audit events is about (ADR 0027). Settings,
// roles and shifts are the organisation's own. Everything else is about one
// volunteer: the event names its own row, and the rule walks from there to
// the volunteer's person in the request's transaction, never from the
// request. A row that is about to go is audited first, so the walk finds it.

import type { VolunteersAuditAction } from '../contracts/index.ts';
import { volunteersDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const structure: SubjectRule = { none: 'How the organisation runs volunteering.' };
const rota: SubjectRule = { none: 'A shift as a whole, not anyone on it.' };

const volunteer: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await volunteersDb(tx)
        .selectFrom('volunteers.volunteer')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

/** The volunteer a row names in its volunteer_id column. */
const through = (
  table:
    | 'volunteers.involvement'
    | 'volunteers.evidence'
    | 'volunteers.thanks'
    | 'volunteers.booking'
    | 'volunteers.hours'
    | 'volunteers.expense_claim',
): SubjectRule => ({
  subject: async (tx, { entityId }) =>
    (
      await volunteersDb(tx)
        .selectFrom('volunteers.volunteer as v')
        .select('v.person_id')
        .where('v.id', 'in', (eb) =>
          eb
            // Every table here has these two columns, which is all that is read.
            .selectFrom(`${table as 'volunteers.booking'} as entry`)
            .select('entry.volunteer_id')
            .where('entry.id', '=', entityId),
        )
        .executeTakeFirst()
    )?.person_id ?? null,
});

const involvement = through('volunteers.involvement');
const evidence = through('volunteers.evidence');
const thanks = through('volunteers.thanks');
const booking = through('volunteers.booking');
const hours = through('volunteers.hours');
const claim = through('volunteers.expense_claim');

/** A receipt names its claim, which names the volunteer. */
const receipt: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await volunteersDb(tx)
        .selectFrom('volunteers.receipt as r')
        .innerJoin('volunteers.expense_claim as c', 'c.id', 'r.claim_id')
        .innerJoin('volunteers.volunteer as v', 'v.id', 'c.volunteer_id')
        .select('v.person_id')
        .where('r.id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

export const volunteersSubjectRules: Readonly<Record<VolunteersAuditAction, SubjectRule>> = {
  'volunteers.setting.set_up': structure,
  'volunteers.setting.changed': structure,
  'volunteers.role.created': structure,
  'volunteers.role.changed': structure,
  'volunteers.role.opened': structure,
  'volunteers.role.closed': structure,
  'volunteers.role.removed': structure,
  'volunteers.volunteer.added': volunteer,
  'volunteers.volunteer.changed': volunteer,
  'volunteers.volunteer.left': volunteer,
  'volunteers.volunteer.returned': volunteer,
  'volunteers.involvement.applied': involvement,
  'volunteers.involvement.added': involvement,
  'volunteers.involvement.moved': involvement,
  'volunteers.involvement.withdrawn': involvement,
  'volunteers.evidence.recorded': evidence,
  'volunteers.evidence.changed': evidence,
  'volunteers.evidence.removed': evidence,
  'volunteers.thanks.given': thanks,
  'volunteers.thanks.removed': thanks,
  'volunteers.shift.created': rota,
  'volunteers.shift.changed': rota,
  'volunteers.shift.cancelled': rota,
  'volunteers.booking.made': booking,
  'volunteers.booking.changed': booking,
  'volunteers.hours.logged': hours,
  'volunteers.hours.changed': hours,
  'volunteers.hours.confirmed': hours,
  'volunteers.hours.returned': hours,
  'volunteers.hours.removed': hours,
  'volunteers.expense_claim.made': claim,
  'volunteers.expense_claim.changed': claim,
  'volunteers.receipt.added': receipt,
  'volunteers.receipt.removed': receipt,
  'volunteers.expense_claim.returned': claim,
  'volunteers.expense_claim.withdrawn': claim,
  'volunteers.expense_claim.checked': claim,
  'volunteers.expense_claim.approved': claim,
  'volunteers.expense_claim.refused': claim,
  'volunteers.expense_claim.paid': claim,
};
