// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance module's server entry point (ADR 0016).
// `governanceHandlers` is for apps/api/src/modules.ts alone, which registers
// the routes. `governanceSubjectRules` is for the platform's audit writer
// alone. `delegationFor` is what the API hands to the platform's approvals,
// which ask who may approve an amount, with `boardNames` for their screens. `governanceSubjectData` serves
// subject access, `governanceErasure` erasure, and `governanceRepoint`
// is governance's entry in the party re-point registry.
// `governanceWarehouse` feeds the warehouse.

import { boardHandlers } from './boards.ts';
import { meetingCommentHandlers } from './comments.ts';
import type { GovernanceDependencies } from './context.ts';
import { decisionHandlers } from './decisions.ts';
import { delegationHandlers } from './delegations.ts';
import { incidentHandlers } from './incidents.ts';
import { interestHandlers } from './interests.ts';
import { meetingHandlers } from './meetings.ts';
import { memberHandlers } from './members.ts';
import { oversightHandlers } from './oversight.ts';
import { ownInterestHandlers } from './own-interests.ts';
import { packHandlers } from './pack.ts';
import { policyHandlers } from './policies.ts';
import { riskHandlers } from './risks.ts';
import { proposalHandlers } from './proposals.ts';
import { choiceHandlers, settingsHandlers } from './settings.ts';
import { trusteeProposalHandlers } from './trustee-proposals.ts';
import { trusteePageHandlers } from './trustee-pages.ts';
import { trusteeAccessHandlers } from './trustees.ts';

export type {
  FilesContext,
  GovernanceContext,
  GovernanceDependencies,
  MemberLabel,
  PersonalContext,
  PersonLabel,
  CommentedRecord,
  CommentReader,
  ProposalEmailKind,
  TeamName,
  TrusteeAccounts,
} from './context.ts';
export { sendCommentEmail } from './comment-emails.ts';
export { sendProposalEmail, type ProposalEmailDependencies } from './proposal-emails.ts';
export { isTrustee } from './trustees.ts';
export { governanceSubjectRules } from './audit.ts';
export { decisionLabels, type DecisionLabel } from './decisions.ts';
export { boardNames, delegationFor } from './delegations.ts';
export { governanceErasure } from './erasure.ts';
export { governanceRepoint } from './repoint.ts';
export { governanceSubjectData } from './subject-data.ts';
export { governanceWarehouse } from './warehouse.ts';
export { packDay, type MeetingPack, type PackBlock, type PackSection } from './pack.ts';

export function governanceHandlers(deps: GovernanceDependencies) {
  return {
    ...boardHandlers(deps),
    ...meetingHandlers(deps),
    ...meetingCommentHandlers(deps),
    ...decisionHandlers(deps),
    ...delegationHandlers(deps),
    ...memberHandlers(deps),
    ...interestHandlers(deps),
    ...packHandlers(deps),
    ...oversightHandlers(deps),
    ...settingsHandlers(),
    ...choiceHandlers(deps),
    ...riskHandlers(deps),
    ...policyHandlers(deps),
    ...incidentHandlers(deps),
    ...ownInterestHandlers(deps),
    ...trusteeAccessHandlers(deps),
    ...trusteePageHandlers(deps),
    ...proposalHandlers(deps),
    ...trusteeProposalHandlers(deps),
  };
}
export { incidentTasks, meetingTasks, riskTasks } from './tasks.ts';
export { reviewConflicts, type ReviewConflicts } from './own-interests.ts';
