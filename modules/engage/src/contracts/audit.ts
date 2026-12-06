// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's audit action codes (architecture rule 4). Events hold ids, codes
// and counts: never a subject line, a message's words or an address. A
// mailing is the funder's own message, so its events have no subject party;
// who it went to is each delivery row, which the person's subject access
// reads.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const engageAuditActions = defineAuditActions('engage', [
  'engage.mailing.created',
  'engage.mailing.changed',
  'engage.mailing.removed',
  // A member asked for the mailing to go to its audience.
  'engage.mailing.queued',
  'engage.mailing.cancelled',
]);

export type EngageAuditAction = (typeof engageAuditActions)[number];
