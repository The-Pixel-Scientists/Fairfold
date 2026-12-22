// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's audit action codes (architecture rule 4). Events hold ids,
// codes, dates and amounts: never a note, a letter, or a name or address on
// a declaration.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const fundraisingAuditActions = defineAuditActions('fundraising', [
  'fundraising.settings.changed',
  'fundraising.campaign.created',
  'fundraising.campaign.changed',
  'fundraising.campaign.closed',
  'fundraising.campaign.reopened',
  'fundraising.ask.created',
  'fundraising.ask.changed',
  'fundraising.ask.moved',
  'fundraising.promise.created',
  'fundraising.promise.changed',
  'fundraising.promise.stopped',
  'fundraising.promise.resumed',
  'fundraising.promise.waived',
  'fundraising.legacy.created',
  'fundraising.legacy.changed',
  'fundraising.gift.recorded',
  'fundraising.gift.changed',
  'fundraising.gift.voided',
  'fundraising.gift.thanked',
  'fundraising.gifts.imported',
  'fundraising.declaration.recorded',
  'fundraising.declaration.changed',
  'fundraising.declaration.ended',
  'fundraising.claim.started',
  'fundraising.claim.changed',
  'fundraising.claim.deleted',
  'fundraising.claim.downloaded',
  'fundraising.claim.sent',
  'fundraising.claim.settled',
  'fundraising.claim.stepped_back',
  'fundraising.letter.written',
  'fundraising.letter.sent',
  'fundraising.letter.not_sent',
]);

export type FundraisingAuditAction = (typeof fundraisingAuditActions)[number];
