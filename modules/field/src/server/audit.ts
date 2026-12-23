// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each of the Field App's audit events is about (ADR 0027), read
// from the row in the request's transaction and never from the request.
// Settings and phones are about no party. See the party module's audit.ts
// for the rules the platform applies.

import type { FieldAuditAction } from '../contracts/index.ts';
import { fieldDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const phone: SubjectRule = { none: "A member's own phone or the rules for all of them." };

const about = (table: 'field.packet' | 'field.submission'): SubjectRule => ({
  subject: async (tx, { entityId }) =>
    (
      await fieldDb(tx)
        .selectFrom(table)
        .select('subject_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.subject_party_id ?? null,
});

const packet = about('field.packet');
const submission = about('field.submission');

export const fieldSubjectRules: Readonly<Record<FieldAuditAction, SubjectRule>> = {
  'field.settings.changed': phone,
  'field.device.set_up': phone,
  'field.device.stopped': phone,
  'field.packet.taken_out': packet,
  'field.packet.removed': packet,
  'field.submission.received': submission,
  'field.submission.viewed': submission,
  'field.submission.settled': submission,
  'field.submission.discarded': submission,
};
