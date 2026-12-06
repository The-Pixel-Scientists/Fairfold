// SPDX-License-Identifier: AGPL-3.0-or-later
//
// governance's audit action codes (architecture rule 4). Events hold ids,
// codes, counts and amounts: never minutes, an agenda item's notes or a
// decision's wording. No governance table names a party, so none has a
// subject party id.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const governanceAuditActions = defineAuditActions('governance', [
  'governance.board.created',
  'governance.board.changed',
  'governance.board.archived',
  'governance.meeting.planned',
  'governance.meeting.changed',
  'governance.meeting.minutes_approved',
  'governance.decision_record.recorded',
  // A correction keeps the decision's id; the event names the fields changed.
  'governance.decision_record.corrected',
  'governance.decision_record.removed',
  'governance.delegation_rule.set',
  'governance.delegation_rule.changed',
  'governance.delegation_rule.removed',
]);

export type GovernanceAuditAction = (typeof governanceAuditActions)[number];
