// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a grant's page: the audit samples it was picked for, and what each
// audit found. Nothing shows for a grant never picked.

import { Link, Panel, Tag, useLoad, useTenantDay } from '@pixel-scientists/ui';

import { auditOutcomes } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { auditPath, loadGrantAudits, outcomeTones } from './words.ts';

/** The audits of one grant, where it was picked for any. */
export function GrantAuditsPanel({ submissionId }: { submissionId: string }) {
  const tenantDay = useTenantDay();
  const { state } = useLoad(loadGrantAudits, submissionId);
  if (state.status !== 'ready' || state.value.audits.length === 0) return null;
  return (
    <Panel title="Audits">
      <ul className="flex flex-col gap-3">
        {state.value.audits.map((audit) => (
          <li key={audit.sampleId} className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <Link to={auditPath(audit.sampleId)}>{audit.title}</Link>
              <Tag tone={outcomeTones[audit.outcome]}>{auditOutcomes[audit.outcome]}</Tag>
            </span>
            {audit.note !== '' && <span className="text-body">{audit.note}</span>}
            <span className="text-sm text-muted">
              Picked {formatDate(tenantDay(audit.drawnAt))}
              {audit.recordedAt !== null &&
                `, last recorded ${formatDate(tenantDay(audit.recordedAt))}`}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
