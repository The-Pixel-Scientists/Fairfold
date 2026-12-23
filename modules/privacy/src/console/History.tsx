// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { RecordHistory } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { getLegalHoldHistory, getRightsRequestHistory } from '../contracts/index.ts';

/** Who changed what on a request, and when, from the audit log. */
export function RequestHistory({ requestId }: { requestId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getRightsRequestHistory, { params: { requestId }, query }),
    [requestId],
  );
  return <RecordHistory load={load} what="this request" />;
}

/** Who placed, changed and lifted a legal hold, and when. */
export function HoldHistory({ holdId }: { holdId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getLegalHoldHistory, { params: { holdId }, query }),
    [holdId],
  );
  return <RecordHistory load={load} what="this hold" />;
}
