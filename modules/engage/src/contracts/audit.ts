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
  // A member asked a sent mailing to try its failed emails again.
  'engage.mailing.retried',
  'engage.mailing_template.created',
  'engage.mailing_template.changed',
  'engage.mailing_template.removed',
  'engage.story.created',
  'engage.story.changed',
  'engage.story.removed',
  'engage.story.published',
  // Taken down by a member, or because a consent was withdrawn.
  'engage.story.withdrawn',
  // A consent's events are about its person.
  'engage.story_consent.recorded',
  'engage.story_consent.removed',
  'engage.story_consent.withdrawn',
  'engage.event.created',
  'engage.event.changed',
  'engage.event.removed',
  'engage.event.cancelled',
  // An attendee's events are about its person.
  'engage.event_attendee.added',
  'engage.event_attendee.changed',
  'engage.event_attendee.removed',
]);

export type EngageAuditAction = (typeof engageAuditActions)[number];
