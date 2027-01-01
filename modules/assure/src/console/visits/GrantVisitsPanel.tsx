// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The visits made for one grant, on the grant's own page, so what a visit
// left to do is seen where the grant is run and closed (#1167). Findings may
// name people, so they stay on the visit, whose read is recorded.

import { Link, Panel, Tag, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadVisits } from '../loaders.ts';
import { visitPath } from '../paths.ts';
import { followUpWords, formatDay, visitTypeWords } from '../words.ts';

const load = (applicationId: string) => loadVisits({ applicationId });

export function GrantVisitsPanel({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(load, submissionId);
  // Most grants have no visit, and need no empty panel to say so.
  if (state.status === 'ready' && state.value.visits.length === 0) return null;
  return (
    <Panel title="Visits">
      <WhenLoaded state={state} label="Loading the visits" retry={retry}>
        {({ visits }) => (
          <ul className="flex flex-col gap-3">
            {visits.map((visit) => (
              <li key={visit.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-body text-ink">
                  <Link to={visitPath(visit.id)}>{formatDay(visit.visitedOn)}</Link>
                  {`, ${visitTypeWords[visit.type].toLowerCase()}`}
                </span>
                {visit.planned ? (
                  <Tag tone="info">Planned</Tag>
                ) : (
                  <Tag tone={visit.openFollowUps === 0 ? 'neutral' : 'warning'}>
                    {followUpWords(visit.openFollowUps)}
                  </Tag>
                )}
              </li>
            ))}
          </ul>
        )}
      </WhenLoaded>
    </Panel>
  );
}
