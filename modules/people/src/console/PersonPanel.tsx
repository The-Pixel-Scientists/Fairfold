// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a person's page in CRM: the jobs they have applied for, to staff who may
// see candidates. Shown only once they have applied.

import { Link, Panel, Tag, useLoad, useTenantTimeZone } from '@pixel-scientists/ui';

import { formatInstantDay } from '../contracts/index.ts';
import { loadPerson } from './loaders.ts';
import { candidatePath } from './paths.ts';
import { stageTones } from './words.ts';

export function PersonRecruitmentPanel({ personId }: { personId: string }) {
  const timeZone = useTenantTimeZone();
  const { state } = useLoad(loadPerson, personId);
  if (state.status !== 'ready') return null;
  const { candidates, heldBack } = state.value;
  if (candidates.length === 0 && !heldBack) return null;
  return (
    <Panel title="Recruitment">
      <div className="flex flex-col gap-3">
        {candidates.length > 0 && (
          <ul className="flex flex-col divide-y divide-divider">
            {candidates.map((candidate) => (
              <li
                key={candidate.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-body"
              >
                <span className="flex flex-col">
                  <Link to={candidatePath(candidate.id)}>{candidate.vacancy.name}</Link>
                  <span className="text-sm text-muted">
                    {`Applied ${formatInstantDay(candidate.appliedAt, timeZone)}`}
                  </span>
                </span>
                <Tag tone={stageTones[candidate.stage.kind]}>{candidate.stage.name}</Tag>
              </li>
            ))}
          </ul>
        )}
        {heldBack && (
          <p className="text-sm text-muted">
            You are shortlisting for a job without being told who applied, so this list may leave
            something out.
          </p>
        )}
      </div>
    </Panel>
  );
}
