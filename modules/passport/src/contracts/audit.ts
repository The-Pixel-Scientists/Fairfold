// SPDX-License-Identifier: AGPL-3.0-or-later
//
// passport's audit action codes (architecture rule 4). Events hold ids,
// codes, counts and dates, and name the fields that changed: never what a
// profile says. An event about somebody in the profile has them as its
// subject. The others are about the organisation.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const passportAuditActions = defineAuditActions('passport', [
  'passport.profile.started',
  'passport.profile.changed',
  'passport.profile.confirmed',
  'passport.extra_detail.added',
  'passport.extra_detail.changed',
  'passport.extra_detail.removed',
  'passport.profile_person.added',
  'passport.profile_person.changed',
  'passport.profile_person.removed',
  'passport.document_kind.added',
  'passport.document_kind.changed',
  'passport.document.added',
  'passport.document.changed',
  'passport.document.version_added',
  'passport.document.expiry_changed',
  'passport.profile_year.added',
  'passport.profile_year.changed',
  'passport.profile_year.removed',
  'passport.bank_evidence.added',
  'passport.bank_evidence.changed',
  'passport.bank_evidence.removed',
  // The charity's side of a share.
  'passport.share.opened',
  'passport.share.changed',
  'passport.share.approved',
  'passport.share.refused',
  'passport.funder_connection.stopped',
  'passport.funder_connection.allowed',
  // The funder's side.
  'passport.profile_request.made',
  'passport.profile_request.code_made',
  'passport.profile_request.cancelled',
  'passport.profile_request.asked_again',
  'passport.request_template.added',
  'passport.request_template.changed',
  'passport.request_template.removed',
  // A read of a profile somebody else shared.
  'passport.received_profile.viewed',
  'passport.received_person.linked',
]);

export type PassportAuditAction = (typeof passportAuditActions)[number];
