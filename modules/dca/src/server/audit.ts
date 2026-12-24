// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each of the module's audit events is about (ADR 0027). An
// event of a contract is about its supplier, and one of help given about
// the grantee, read from the row itself. An event of a project or a
// purchase is about a party only where it adds or takes out one, and the
// handler that writes it names them then.

import type { DcaAuditAction } from '../contracts/index.ts';
import { dcaDb, type Tx } from './context.ts';

/** The party module's SubjectRule, in the shape this module needs. */
type SubjectRule =
  | { readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null> }
  | { readonly none: string };

const supplier: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await dcaDb(tx)
        .selectFrom('dca.contract')
        .select('supplier_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.supplier_party_id ?? null,
};

const grantee: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await dcaDb(tx)
        .selectFrom('dca.support')
        .select('grantee_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.grantee_party_id ?? null,
};

const work: SubjectRule = { none: "The organisation's own work, about no party." };
const named: SubjectRule = { none: 'The event itself names the party it adds or takes out.' };
const settings: SubjectRule = { none: "The organisation's settings." };

export const dcaSubjectRules: Readonly<Record<DcaAuditAction, SubjectRule>> = {
  'dca.settings.changed': settings,
  'dca.project.created': work,
  'dca.project.changed': work,
  'dca.project.closed': work,
  'dca.project.reopened': work,
  'dca.project.budget_set': work,
  'dca.project.milestone_added': work,
  'dca.project.milestone_changed': work,
  'dca.project.milestone_removed': work,
  'dca.project.member_added': work,
  'dca.project.member_removed': work,
  'dca.project.partner_added': named,
  'dca.project.partner_removed': named,
  'dca.project.cost_recorded': work,
  'dca.project.cost_voided': work,
  'dca.purchase.created': work,
  'dca.purchase.changed': work,
  'dca.purchase.cancelled': work,
  'dca.purchase.quote_added': named,
  'dca.purchase.quote_removed': named,
  'dca.purchase.approval_requested': named,
  'dca.purchase.approved': named,
  'dca.purchase.rejected': named,
  'dca.purchase.withdrawn': named,
  'dca.contract.created': supplier,
  'dca.contract.changed': supplier,
  'dca.contract.ended': supplier,
  'dca.contract.payment_planned': supplier,
  'dca.contract.payment_changed': supplier,
  'dca.contract.payment_removed': supplier,
  'dca.contract.payment_asked': supplier,
  'dca.contract.payment_recalled': supplier,
  'dca.contract.payment_recorded': supplier,
  'dca.document.added': work,
  'dca.document.removed': work,
  'dca.support.recorded': grantee,
  'dca.support.changed': grantee,
  'dca.support.removed': grantee,
  'dca.shared_cost.added': work,
  'dca.shared_cost.changed': work,
  'dca.shared_cost.removed': work,
};
