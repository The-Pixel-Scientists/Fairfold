// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027). Most are about
// the organisation, which is the workspace itself and no party. An event
// about somebody in the profile is about them, read from the row in the
// request's transaction and never taken from the request. See the party
// module's audit.ts for the rules the platform applies.

import type { PassportAuditAction } from '../contracts/index.ts';
import { passportDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const profile: SubjectRule = { none: "The workspace's own organisation, not a person." };
const share: SubjectRule = {
  none: 'What one organisation gives another; who is in it is each person row, with its own events.',
};
const request: SubjectRule = { none: 'A request to an organisation, not a person.' };

/** The person the entry names. A removal is recorded before the row goes. */
const person: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await passportDb(tx)
        .selectFrom('passport.profile_person')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

export const passportSubjectRules: Readonly<Record<PassportAuditAction, SubjectRule>> = {
  'passport.profile.started': profile,
  'passport.profile.changed': profile,
  'passport.profile.confirmed': profile,
  'passport.extra_detail.added': profile,
  'passport.extra_detail.changed': profile,
  'passport.extra_detail.removed': profile,
  'passport.profile_person.added': person,
  'passport.profile_person.changed': person,
  'passport.profile_person.removed': person,
  'passport.document_kind.added': profile,
  'passport.document_kind.changed': profile,
  'passport.document.added': profile,
  'passport.document.changed': profile,
  'passport.document.version_added': profile,
  'passport.document.expiry_changed': profile,
  'passport.profile_year.added': profile,
  'passport.profile_year.changed': profile,
  'passport.profile_year.removed': profile,
  'passport.bank_evidence.added': profile,
  'passport.bank_evidence.changed': profile,
  'passport.bank_evidence.removed': profile,
  'passport.share.opened': share,
  'passport.share.changed': share,
  'passport.share.approved': share,
  'passport.share.refused': share,
  'passport.funder_connection.stopped': share,
  'passport.funder_connection.allowed': share,
  'passport.profile_request.made': request,
  'passport.profile_request.code_made': request,
  'passport.profile_request.cancelled': request,
  'passport.profile_request.asked_again': request,
  'passport.request_template.added': request,
  'passport.request_template.changed': request,
  'passport.request_template.removed': request,
  'passport.received_profile.viewed': request,
  'passport.received_person.linked': request,
};
