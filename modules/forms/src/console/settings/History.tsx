// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who made, changed and published a form, and when (#193): the audit log's
// events on the form and on each of its versions, closed until asked for.
// Responses are not in it; each one has its own page.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { RecordHistory } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { getFormHistory } from '../../contracts/index.ts';

export function FormHistory({ formId }: { formId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getFormHistory, { params: { formId }, query }),
    [formId],
  );
  return <RecordHistory load={load} what="this form" />;
}
