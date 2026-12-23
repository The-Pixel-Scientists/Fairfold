// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Integrations tool's own warehouse table (ADR 0016, ADR 0082): each
// change an agent proposed and what became of it, so Reporting can say how
// often people take an agent's suggestion and how long they leave it. Which
// record it was about, what it said, who decided and why all stay behind.

import { column, nullable, type WarehouseTable } from './model.ts';

export const connectTables = {
  agent_proposal: {
    module: 'connect',
    rows: 'Each change an agent proposed, whatever became of it, without the record or its words.',
    key: 'id',
    columns: {
      id: column('uuid', 'connect.agent_proposal.id'),
      // The kind of change, such as crm_propose_interaction.
      tool: column('text', 'connect.agent_proposal.tool'),
      // waiting, made, declined, withdrawn or expired.
      state: column('text', 'connect.agent_proposal.state'),
      created_at: column('timestamptz', 'connect.agent_proposal.created_at'),
      expires_at: column('timestamptz', 'connect.agent_proposal.expires_at'),
      settled_at: nullable('timestamptz', 'connect.agent_proposal.settled_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
