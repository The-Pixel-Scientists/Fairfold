// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party each connect audit event is about (ADR 0027). A change an agent
// proposed is about whoever its record is, read from the proposal in the
// request's transaction. The rest are about none: a client is a program, a
// webhook is an address and a delivery is an event's id, and the member who
// acted is the event's actor, not its subject.

import type { ConnectAuditAction } from '../contracts/index.ts';
import { connectDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const none: SubjectRule = { none: 'An API client, a webhook and a delivery name no person.' };

const proposal: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await connectDb(tx)
        .selectFrom('connect.agent_proposal')
        .select('subject_party_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.subject_party_id ?? null,
};

export const connectSubjectRules: Readonly<Record<ConnectAuditAction, SubjectRule>> = {
  'connect.api_client.created': none,
  'connect.api_client.changed': none,
  'connect.api_client.approved': none,
  'connect.api_client.revoked': none,
  'connect.api_client_secret.created': none,
  'connect.api_client_secret.revoked': none,
  'connect.webhook.created': none,
  'connect.webhook.changed': none,
  'connect.webhook.removed': none,
  'connect.webhook.secret_rotated': none,
  'connect.webhook.disabled': none,
  'connect.webhook_delivery.resent': none,
  'connect.agent_access.changed': none,
  'connect.agent_tool.enabled': none,
  'connect.agent_tool.disabled': none,
  'connect.agent_client.created': none,
  'connect.agent_client.changed': none,
  'connect.agent_client.removed': none,
  'connect.agent_connection.created': none,
  'connect.agent_connection.revoked': none,
  'connect.agent_call.made': none,
  'connect.agent_draft.settled': none,
  'connect.agent_proposal.created': proposal,
  'connect.agent_proposal.viewed': proposal,
  'connect.agent_proposal.settled': proposal,
  'connect.agent_proposal_settings.changed': none,
};
