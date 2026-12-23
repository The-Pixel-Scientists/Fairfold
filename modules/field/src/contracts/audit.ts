// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's audit action codes (architecture rule 4, ADR 0080). Events
// hold ids, codes and counts: never an answer, a note or a photo. Taking a
// record out and sending it back also write the owning tool's own events,
// since the tool's own read and save do the work.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const fieldAuditActions = defineAuditActions('field', [
  'field.settings.changed',
  'field.device.set_up',
  'field.device.stopped',
  // A record was put on a phone, and so left the server.
  'field.packet.taken_out',
  // The phone said it no longer holds the record.
  'field.packet.removed',
  'field.submission.received',
  // The phone's waiting answers were shown to a member beside the record's.
  'field.submission.viewed',
  'field.submission.settled',
  'field.submission.discarded',
]);

export type FieldAuditAction = (typeof fieldAuditActions)[number];
