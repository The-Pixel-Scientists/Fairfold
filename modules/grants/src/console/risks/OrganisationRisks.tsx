// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risks on an organisation's applications and grants, for its record in
// CRM (#198): the live ones, highest rated first, each linking to the
// record it is on. Nothing shows when there are none or they cannot be read.

import { DataTable, Link, Panel, Tag, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { riskBand, riskStatuses } from '../../contracts/index.ts';
import type { RiskRow } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import {
  bandTones,
  loadRiskRegister,
  ratingText,
  riskRecordPath,
  RISKS_PATH,
  statusTones,
  useRiskCategoryWord,
} from './words.ts';

const loadLive = (organisation: string) =>
  loadRiskRegister({ organisation, status: 'live' }).catch(() => null);

/** "2 open, 1 being managed." leaving out what is none, so a panel never says "0 open". */
function summaryOf(totals: { open: number; managed: number; serious: number }): string {
  const parts = [
    totals.open > 0 ? `${String(totals.open)} open` : null,
    totals.managed > 0 ? `${String(totals.managed)} being managed` : null,
    totals.serious > 0 ? `${String(totals.serious)} rated high or severe` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? 'No live risks.' : `${parts.join(', ')}.`;
}

export function OrganisationRisksPanel({ organisationId }: { organisationId: string }) {
  const categoryWord = useRiskCategoryWord();
  const { state } = useLoad(loadLive, organisationId);
  if (state.status !== 'ready' || state.value === null || state.value.risks.length === 0) {
    return null;
  }
  const { risks, totals } = state.value;
  const columns: readonly Column<RiskRow>[] = [
    {
      key: 'risk',
      header: 'Risk',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-32 max-w-64 wrap-anywhere whitespace-normal">
          <span className="block text-xs font-medium tracking-wide text-muted uppercase">
            {categoryWord(row.category)}
          </span>
          <Link to={riskRecordPath(row)}>{row.title}</Link>
        </span>
      ),
    },
    {
      key: 'on',
      header: 'On',
      cell: (row) => (
        <span className="block min-w-28 whitespace-normal">
          {row.submission.programme.title}, {row.submission.round.title}
        </span>
      ),
    },
    {
      key: 'rating',
      header: 'Rating',
      cell: (row) => <Tag tone={bandTones[riskBand(row.rating)]}>{ratingText(row.rating)}</Tag>,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => <Tag tone={statusTones[row.status]}>{riskStatuses[row.status]}</Tag>,
    },
    {
      key: 'review',
      header: 'Next review',
      cell: (row) => (row.reviewOn === null ? 'Not set' : formatDate(row.reviewOn)),
    },
  ];
  return (
    <Panel title="Risks" actions={<Link to={RISKS_PATH}>Open the risk register</Link>}>
      <p className="text-body text-muted">{summaryOf(totals)}</p>
      <DataTable
        caption="Live risks on this organisation's applications and grants"
        captionHidden
        columns={columns}
        rows={risks.slice(0, 10)}
        rowKey={(row) => row.id}
      />
    </Panel>
  );
}
