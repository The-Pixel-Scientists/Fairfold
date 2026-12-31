// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a module gives the approval engine for each workflow it ships (ADR
// 0038, ADR 0016): the definition, and the way to reach its subjects. A
// request names no subject, so the module's own link table is the only
// way from a request to a record, and its scope rule (ADR 0037) the only
// judge of who may reach it.

import type { GovernedAction, WorkflowDefinition } from '@pixel-scientists/domain/workflow';
import { BANK_DETAILS_WORKFLOW, PAYMENT_RUN_WORKFLOW } from '@pixel-scientists/finance/contracts';
import { financeApprovalKinds } from '@pixel-scientists/finance/server';
import { finderApprovalKinds } from '@pixel-scientists/finder/server';
import { dcaApprovalKinds } from '@pixel-scientists/dca/server';
import { fundsApprovalKinds } from '@pixel-scientists/funds/server';
import { AWARD_WORKFLOW, VARIATION_WORKFLOW } from '@pixel-scientists/grants/contracts';
import { grantsApprovalKinds } from '@pixel-scientists/grants/server';
import { membershipApprovalKinds } from '@pixel-scientists/membership/server';
import { peopleApprovalKinds } from '@pixel-scientists/people/server';
import { volunteersApprovalKinds } from '@pixel-scientists/volunteers/server';

import type { TenantTransaction } from '../../database.ts';

/** The caller, from the session. */
export interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

export interface ApprovalSubjects {
  /**
   * The subject of each of `requestIds` that the reader reaches through the
   * module's link table and scope rule, without break-glass: request id to
   * subject id. A request with no link, or one the reader does not reach,
   * is left out, and reads as a missing one.
   */
  reach(
    tx: TenantTransaction,
    reader: Reader,
    requestIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
  /** The party a subject is about, for the audit event (ADR 0027), where it is about one. */
  partyId?(tx: TenantTransaction, subjectId: string): Promise<string | null>;
  /**
   * Whether the subject pays `partyId`, where it is about many people, such
   * as a payment run. Nobody decides a request that pays them.
   */
  pays?(tx: TenantTransaction, subjectId: string, partyId: string): Promise<boolean>;
}

export interface ApprovalKind {
  /** As shipped, at version 1. A tenant's stored versions may only raise approver counts. */
  readonly definition: WorkflowDefinition;
  readonly subjects: ApprovalSubjects;
  /**
   * True where the module does its own part when a request is decided (a
   * check each approver records, a move it makes), so its own route must
   * decide. The platform's decide route then refuses the request, which
   * would otherwise record the decision alone.
   */
  readonly decidedInTool?: boolean;
  /** The action its requests name, where the organisation's delegated authority can decide them. */
  readonly governs?: GovernedAction | undefined;
}

/** The workflows whose requests are `governed` (#329), for the settings page to say so. */
const governs: Readonly<Record<string, GovernedAction>> = {
  [AWARD_WORKFLOW]: 'award',
  [VARIATION_WORKFLOW]: 'variation',
  [PAYMENT_RUN_WORKFLOW]: 'payment',
  [BANK_DETAILS_WORKFLOW]: 'payment_details',
};

/** Every module's workflows, one line each, once its link table and scope rule exist. */
const shippedKinds: readonly ApprovalKind[] = [
  ...grantsApprovalKinds,
  ...financeApprovalKinds,
  ...fundsApprovalKinds,
  ...volunteersApprovalKinds,
  ...peopleApprovalKinds,
  ...membershipApprovalKinds,
  ...finderApprovalKinds,
  ...dcaApprovalKinds,
];

export const approvalKinds: readonly ApprovalKind[] = shippedKinds.map((kind) => ({
  ...kind,
  governs: governs[kind.definition.key],
}));
