// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's audit action codes (architecture rule 4). Events hold
// ids, codes, days and counts: never a name, a score, a comment, a message
// or an equality answer.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const peopleAuditActions = defineAuditActions('people', [
  'people.setting.set_up',
  'people.setting.changed',
  'people.vacancy.created',
  'people.vacancy.changed',
  'people.vacancy.removed',
  // The approval engine records each decision; these say what became of the vacancy.
  'people.vacancy.asked',
  'people.vacancy.taken_back',
  'people.vacancy.approved',
  'people.vacancy.refused',
  'people.vacancy.opened',
  'people.vacancy.closed',
  'people.vacancy.cancelled',
  'people.vacancy.sift_finished',
  'people.vacancy.sift_reopened',
  // The rest are about a person, except an interview time nobody has.
  'people.candidate.applied',
  'people.candidate.added',
  'people.candidate.changed',
  'people.candidate.moved',
  'people.candidate.withdrawn',
  'people.candidate.cleared',
  // Someone read a candidate's page, which holds what they sent.
  'people.candidate.read',
  'people.document.added',
  'people.document.removed',
  'people.sheet.sent',
  'people.sheet.returned',
  'people.slot.created',
  'people.slot.changed',
  'people.slot.removed',
  'people.slot.booked',
  'people.slot.given_up',
  'people.slot.attended',
  'people.offer.made',
  'people.offer.answered',
  'people.offer.withdrawn',
  'people.offer_check.recorded',
  // The candidate naming a referee, or taking one out.
  'people.named_referee.added',
  'people.named_referee.removed',
  'people.reference.asked',
  'people.reference.asked_again',
  // The referee did these two, who has no account to name.
  'people.reference.given',
  'people.reference.declined',
  'people.reference.removed',
  // The person's own equality answers (ADR 0032), with ids alone.
  'people.monitoring.saved',
  'people.monitoring.read',
  'people.monitoring.withdrawn',
]);

export type PeopleAuditAction = (typeof peopleAuditActions)[number];
