// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who made, changed and archived a framework, and when (#193): the audit
// log's events on it, closed until asked for.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { RecordHistory } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { getFrameworkHistory } from '../contracts/index.ts';

export function FrameworkHistory({ frameworkId }: { frameworkId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getFrameworkHistory, { params: { frameworkId }, query }),
    [frameworkId],
  );
  return <RecordHistory load={load} what="this framework" />;
}
