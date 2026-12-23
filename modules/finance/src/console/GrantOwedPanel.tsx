// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a grant's page in Grants: money owed back on it, with a way to record
// more. Someone who can do neither sees nothing.

import { Link, Panel, Tag, useCan, useLoad } from '@pixel-scientists/ui';

import { owedStates } from '../contracts/index.ts';
import { loadOwedOnGrant } from './loaders.ts';
import { NEW_OWED_PATH, owedPath } from './paths.ts';
import { formatDate, owedTones, pounds } from './words.ts';

export function GrantOwedPanel({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadOwedOnGrant, submissionId);
  const canManage = useCan('finance.owed.manage');
  if (state.status !== 'ready') return null;
  const { owed } = state.value;
  if (owed.length === 0 && !canManage) return null;
  return (
    <Panel
      title="Owed back"
      actions={
        canManage && <Link to={`${NEW_OWED_PATH}?grant=${submissionId}`}>Record money owed</Link>
      }
    >
      {owed.length === 0 ? (
        <p className="text-body text-muted">Nothing is owed back on this grant.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-body text-ink">
          {owed.map((each) => (
            <li key={each.id} className="flex flex-wrap items-center gap-2">
              <Link to={owedPath(each.id)}>{each.reference}</Link>
              <Tag tone={owedTones[each.state]}>{owedStates[each.state]}</Tag>
              <span className="text-muted">
                {pounds(each.leftMinor, each.currency)} of {pounds(each.amountMinor, each.currency)}{' '}
                left
                {each.nextDueOn === null ? '' : `, next due ${formatDate(each.nextDueOn)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
