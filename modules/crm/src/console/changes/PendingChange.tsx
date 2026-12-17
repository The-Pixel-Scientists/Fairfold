// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On an organisation's record: a change its applicant asked for that waits
// for a decision. Nothing shows when none waits.

import { organisationChangeFields } from '@pixel-scientists/party/contracts';
import { Link, useLoad } from '@pixel-scientists/ui';

import { changePath, loadChanges } from './api.ts';

const loadPending = (organisation: string) =>
  loadChanges({ state: 'pending', organisation }).catch(() => null);

export function PendingChange({ organisationId }: { organisationId: string }) {
  const { state } = useLoad(loadPending, organisationId);
  if (state.status !== 'ready' || state.value === null) return null;
  const [waiting] = state.value.requests;
  if (waiting === undefined) return null;
  return (
    <p className="rounded-md border border-divider bg-accent-soft p-4 text-body text-ink">
      The applicant asked to change{' '}
      {waiting.changedFields
        .map((field) => organisationChangeFields[field].toLowerCase())
        .join(', ')}
      . <Link to={changePath(waiting.id)}>Review the change</Link>
    </p>
  );
}
