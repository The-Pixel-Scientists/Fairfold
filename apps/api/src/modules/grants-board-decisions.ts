// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Board decisions as a programme's case names them (#208): read through
// Governance's own server, never its tables, and offered only where the
// tenant has Governance on. A case that already names one still shows it.

import { moduleOn } from '@pixel-scientists/domain/platform';
import { decisionLabels } from '@pixel-scientists/governance/server';
import type { BoardDecisions } from '@pixel-scientists/grants/server';

type SwitchTables = { 'app.tenant_module': { module: string; enabled: boolean } };

export const programmeBoardDecisions: BoardDecisions = {
  async choices(tx) {
    const stored = await tx
      .$extendTables<SwitchTables>()
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'governance')
      .executeTakeFirst();
    if (!moduleOn('governance', stored?.enabled)) return [];
    return decisionLabels(tx);
  },
  byIds: (tx, ids) => decisionLabels(tx, ids),
};
