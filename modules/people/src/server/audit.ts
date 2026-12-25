// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each of the module's audit events is about (ADR 0027). Settings,
// vacancies and interview times are the organisation's own. Everything else
// is about one candidate: the event names its own row, and the rule walks
// from there to the candidate's person in the request's transaction, never
// from the request. A row that is about to go is audited first, so the walk
// finds it. A cleared candidate points at nobody, and so do their events.

import type { PeopleAuditAction } from '../contracts/index.ts';
import { peopleDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const structure: SubjectRule = { none: 'How the organisation recruits.' };
const vacancy: SubjectRule = { none: 'A vacancy as a whole, not anyone who applied for it.' };
const time: SubjectRule = { none: 'An interview time that nobody has.' };

const candidate: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await peopleDb(tx)
        .selectFrom('people.candidate')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

/** The candidate a row names in its candidate_id column. */
const through = (
  table:
    | 'people.document'
    | 'people.sheet'
    | 'people.slot'
    | 'people.offer'
    | 'people.offer_check'
    | 'people.named_referee'
    | 'people.reference',
): SubjectRule => ({
  subject: async (tx, { entityId }) =>
    (
      await peopleDb(tx)
        .selectFrom('people.candidate as c')
        .select('c.person_id')
        .where('c.id', 'in', (eb) =>
          eb
            // Every table here has these two columns, which is all that is read.
            .selectFrom(`${table as 'people.sheet'} as entry`)
            .select('entry.candidate_id')
            .where('entry.id', '=', entityId),
        )
        .executeTakeFirst()
    )?.person_id ?? null,
});

const document = through('people.document');
const sheet = through('people.sheet');
const slot = through('people.slot');
const offer = through('people.offer');
const check = through('people.offer_check');
const referee = through('people.named_referee');
const reference = through('people.reference');

export const peopleSubjectRules: Readonly<Record<PeopleAuditAction, SubjectRule>> = {
  'people.setting.set_up': structure,
  'people.setting.changed': structure,
  'people.vacancy.created': vacancy,
  'people.vacancy.changed': vacancy,
  'people.vacancy.removed': vacancy,
  'people.vacancy.asked': vacancy,
  'people.vacancy.taken_back': vacancy,
  'people.vacancy.approved': vacancy,
  'people.vacancy.refused': vacancy,
  'people.vacancy.opened': vacancy,
  'people.vacancy.closed': vacancy,
  'people.vacancy.cancelled': vacancy,
  'people.vacancy.sift_finished': vacancy,
  'people.vacancy.sift_reopened': vacancy,
  'people.candidate.applied': candidate,
  'people.candidate.added': candidate,
  'people.candidate.changed': candidate,
  'people.candidate.moved': candidate,
  'people.candidate.withdrawn': candidate,
  'people.candidate.cleared': {
    none: 'The record was deleted on schedule, so it points at nobody.',
  },
  'people.candidate.read': candidate,
  'people.document.added': document,
  'people.document.removed': document,
  'people.sheet.sent': sheet,
  'people.sheet.returned': sheet,
  'people.slot.created': time,
  'people.slot.changed': time,
  'people.slot.removed': time,
  'people.slot.booked': slot,
  'people.slot.given_up': slot,
  'people.slot.attended': slot,
  'people.offer.made': offer,
  'people.offer.answered': offer,
  'people.offer.withdrawn': offer,
  'people.offer_check.recorded': check,
  'people.named_referee.added': referee,
  'people.named_referee.removed': referee,
  'people.reference.asked': reference,
  'people.reference.asked_again': reference,
  'people.reference.given': reference,
  'people.reference.declined': reference,
  'people.reference.removed': reference,
  'people.monitoring.saved': candidate,
  'people.monitoring.read': candidate,
  'people.monitoring.withdrawn': candidate,
};
