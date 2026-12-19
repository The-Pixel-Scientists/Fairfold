// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who changed what, and when (#193), on a payee and on a payment run: the
// audit log's events, closed until asked for. A payee's history is every
// Payments event about it, so its bank details and payments are there too.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { RecordHistory } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { financeRoutes } from '../contracts/index.ts';

export function PayeeHistory({ partyId }: { partyId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) =>
      call(financeRoutes.getPayeeHistory, { params: { partyId }, query }),
    [partyId],
  );
  return <RecordHistory load={load} what="this payee" />;
}

export function RunHistory({ runId }: { runId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) =>
      call(financeRoutes.getPaymentRunHistory, { params: { runId }, query }),
    [runId],
  );
  return <RecordHistory load={load} what="this payment run" />;
}
