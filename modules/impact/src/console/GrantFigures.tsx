// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a grant's page in Grants: what its grantee reported against the funder's
// outcomes (#275), latest period first, each with the framework it counts
// towards and whether staff have accepted it. Shown only once the grantee has
// reported something; accepting or asking about a figure stays on the
// framework's page.

import { call } from '@pixel-scientists/domain/api';
import { DataTable, Link, Panel, Tag, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { listGrantFigures } from '../contracts/index.ts';
import type { GrantFigures, ReportedState } from '../contracts/index.ts';
import { frameworkPath } from './paths.ts';
import { formatFigure, formatPeriod } from './words.ts';

type Figure = GrantFigures['figures'][number];

const stateTags = {
  submitted: { tone: 'info', words: 'Waiting for you' },
  queried: { tone: 'warning', words: 'Asked the grantee' },
  accepted: { tone: 'success', words: 'Accepted' },
} as const satisfies Record<ReportedState, { tone: string; words: string }>;

const loadGrantFigures = (applicationId: string) =>
  call(listGrantFigures, { query: { applicationId } });

const columns: readonly Column<Figure>[] = [
  {
    key: 'indicator',
    header: 'Indicator',
    rowHeader: true,
    // The period and framework sit under the name, so the table fits the panel's width.
    cell: (figure) => (
      <span className="block min-w-40 whitespace-normal">
        {figure.indicator.name}
        <span className="block text-sm text-muted">
          {formatPeriod(figure.periodStart, figure.periodEnd)}
          {figure.report !== null && `, in ${figure.report}`}
        </span>
        <span className="block text-sm">
          <Link to={frameworkPath(figure.framework.id)}>{figure.framework.name}</Link>
        </span>
      </span>
    ),
  },
  {
    key: 'figure',
    header: 'Figure',
    align: 'end',
    cell: (figure) => formatFigure(figure.indicator, figure.value),
  },
  {
    key: 'state',
    header: 'State',
    cell: (figure) => {
      const { tone, words } = stateTags[figure.state];
      return <Tag tone={tone}>{words}</Tag>;
    },
  },
];

/** What the grant's grantee reported to Impact, shown only once they have reported something. */
export function GrantFiguresPanel({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadGrantFigures, submissionId);
  if (state.status !== 'ready' || state.value.figures.length === 0) return null;
  const { figures } = state.value;
  const waiting = figures.filter(({ state: stage }) => stage === 'submitted').length;
  return (
    <Panel title="Figures reported">
      <p className="mb-4 text-body text-muted">
        What the grantee reported against your outcomes.{' '}
        {waiting === 0
          ? 'None is waiting for you.'
          : `${String(waiting)} ${waiting === 1 ? 'is' : 'are'} waiting for you on the framework's page.`}
      </p>
      <DataTable
        caption="Figures the grantee reported"
        captionHidden
        columns={columns}
        rows={figures}
        rowKey={(figure) => figure.id}
      />
    </Panel>
  );
}
