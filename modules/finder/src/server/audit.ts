// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each of the module's audit events is about (ADR 0027): the
// person, for somebody at a funder, and nobody for the rest. See the party
// module's audit.ts for the rules the platform applies.

import type { FinderAuditAction } from '../contracts/index.ts';
import { finderDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const setup: SubjectRule = { none: 'How the organisation works with bids, not a person.' };
const funder: SubjectRule = { none: 'A funder or a fund it runs, not a person.' };
const answer: SubjectRule = { none: "The organisation's own words about its work, not a person." };
const bid: SubjectRule = { none: "The organisation's own bid to a funder, not a person." };

/** The person the entry names. A removal is recorded before the row goes. */
const contact: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await finderDb(tx)
        .selectFrom('finder.funder_contact')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

export const finderSubjectRules: Readonly<Record<FinderAuditAction, SubjectRule>> = {
  'finder.setting.changed': setup,
  'finder.stage.added': setup,
  'finder.stage.changed': setup,
  'finder.choice.added': setup,
  'finder.choice.changed': setup,
  'finder.fit_question.added': setup,
  'finder.fit_question.changed': setup,
  'finder.funder.added': funder,
  'finder.funder.changed': funder,
  'finder.funder_contact.added': contact,
  'finder.funder_contact.changed': contact,
  'finder.funder_contact.removed': contact,
  'finder.fund.added': funder,
  'finder.fund.changed': funder,
  'finder.fund.checked': funder,
  'finder.answer.added': answer,
  'finder.answer.changed': answer,
  'finder.bid.added': bid,
  'finder.bid.changed': bid,
  'finder.bid.moved': bid,
  'finder.bid.result_changed': bid,
  'finder.bid.questions_changed': bid,
  'finder.bid.budget_changed': bid,
  'finder.bid.sign_off_asked': bid,
  'finder.bid.sign_off_withdrawn': bid,
  'finder.bid.signed_off': bid,
  'finder.bid.turned_back': bid,
  'finder.bid.note_added': bid,
  'finder.bid.file_added': bid,
  'finder.bid.file_removed': bid,
  'finder.bid_report.added': bid,
  'finder.bid_report.changed': bid,
  'finder.bid_report.removed': bid,
};
