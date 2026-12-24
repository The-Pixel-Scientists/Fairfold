// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's audit action codes (architecture rule 4). Events hold ids, codes,
// dates and amounts, and name the fields that changed: never what a bid, an
// answer, a note or a funder's feedback says.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const finderAuditActions = defineAuditActions('finder', [
  'finder.setting.changed',
  'finder.stage.added',
  'finder.stage.changed',
  'finder.choice.added',
  'finder.choice.changed',
  'finder.fit_question.added',
  'finder.fit_question.changed',
  'finder.funder.added',
  'finder.funder.changed',
  'finder.funder_contact.added',
  'finder.funder_contact.changed',
  'finder.funder_contact.removed',
  'finder.fund.added',
  'finder.fund.changed',
  'finder.fund.checked',
  'finder.answer.added',
  'finder.answer.changed',
  'finder.bid.added',
  'finder.bid.changed',
  'finder.bid.moved',
  'finder.bid.result_changed',
  'finder.bid.questions_changed',
  'finder.bid.budget_changed',
  'finder.bid.sign_off_asked',
  'finder.bid.sign_off_withdrawn',
  'finder.bid.signed_off',
  'finder.bid.turned_back',
  'finder.bid.note_added',
  'finder.bid.file_added',
  'finder.bid.file_removed',
  'finder.bid_report.added',
  'finder.bid_report.changed',
  'finder.bid_report.removed',
]);

export type FinderAuditAction = (typeof finderAuditActions)[number];
