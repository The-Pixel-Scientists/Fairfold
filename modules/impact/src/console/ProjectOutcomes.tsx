// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a project's page in Activities (ADR 0074): what the project achieved
// against each framework chosen for it, with a way to record more. Shown
// only once a framework is chosen; correcting or removing a result stays on
// the framework's page.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { Button, DataTable, Link, Panel, Tag, useCan, useLoad } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { getProjectOutcomes } from '../contracts/index.ts';
import type { Framework, ProjectOutcomes } from '../contracts/index.ts';
import { loadFramework } from './loaders.ts';
import { None } from './Page.tsx';
import { frameworkPath } from './paths.ts';
import { ResultDialog } from './ResultsSection.tsx';
import { formatDay, formatFigure, formatPeriod } from './words.ts';

type ShownFramework = ProjectOutcomes['frameworks'][number];
type Indicator = ShownFramework['indicators'][number];
type ShownResult = ProjectOutcomes['results'][number];

/** The key is the project and how many results were recorded here, joined by a space, so each is read again. */
const loadOutcomes = (key: string) =>
  call(getProjectOutcomes, { query: { projectId: key.split(' ')[0] ?? '' } });

const indicatorColumns: readonly Column<Indicator>[] = [
  {
    key: 'indicator',
    header: 'Indicator',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        {row.name}
        <span className="block text-sm font-normal text-muted">{row.outcome}</span>
      </span>
    ),
  },
  {
    key: 'value',
    header: 'So far',
    align: 'end',
    cell: (row) => (row.value === null ? <None /> : formatFigure(row, row.value)),
  },
  { key: 'count', header: 'Results', align: 'end', cell: (row) => row.resultCount },
  {
    key: 'latest',
    header: 'Latest result to',
    cell: (row) => (row.latestPeriodEnd === null ? <None /> : formatDay(row.latestPeriodEnd)),
  },
];

/** What the project achieved, shown only once it reports against a framework. */
export function ProjectOutcomesPanel({ projectId }: { projectId: string }) {
  const [recorded, setRecorded] = useState(0);
  const { state } = useLoad(loadOutcomes, `${projectId} ${String(recorded)}`);
  const canRecord = useCan('impact.results.manage');
  const [adding, setAdding] = useState<Framework | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (state.status !== 'ready' || state.value.frameworks.length === 0) return null;
  const { name, frameworks, results, more } = state.value;

  const indicatorOf = (row: ShownResult) =>
    frameworks
      .find(({ id }) => id === row.frameworkId)
      ?.indicators.find(({ id }) => id === row.indicatorId);
  const resultColumns: readonly Column<ShownResult>[] = [
    {
      key: 'indicator',
      header: 'Indicator',
      rowHeader: true,
      cell: (row) => (
        <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
          {indicatorOf(row)?.name ?? 'An indicator'}
        </span>
      ),
    },
    {
      key: 'period',
      header: 'Period',
      cell: (row) => formatPeriod(row.periodStart, row.periodEnd),
    },
    {
      key: 'value',
      header: 'Result',
      align: 'end',
      cell: (row) => {
        const indicator = indicatorOf(row);
        return indicator === undefined ? row.value : formatFigure(indicator, row.value);
      },
    },
    { key: 'evidence', header: 'Evidence files', align: 'end', cell: (row) => row.evidenceCount },
  ];

  const open = (frameworkId: string) => {
    setProblem(null);
    loadFramework(frameworkId).then(setAdding, (error: unknown) => {
      setProblem(error instanceof ProblemError ? error.detail : 'Something went wrong. Try again.');
    });
  };

  return (
    <Panel title="Outcomes">
      <p className="text-body text-muted">
        What this project achieved, measured against the same frameworks as your grants.
      </p>
      <p role="status" className="text-sm text-muted empty:hidden">
        {recorded > 0 && 'The result is recorded.'}
      </p>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {frameworks.map((framework) => (
        <div key={framework.id} className="mt-4 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="flex flex-wrap items-center gap-2 font-semibold text-ink">
              <Link to={frameworkPath(framework.id)}>{framework.name}</Link>
              {framework.archived && <Tag>Archived</Tag>}
            </h3>
            {canRecord && !framework.archived && framework.indicators.length > 0 && (
              <Button
                onClick={() => {
                  open(framework.id);
                }}
              >
                Record a result<span className="sr-only"> for {framework.name}</span>
              </Button>
            )}
          </div>
          <DataTable
            caption={`This project's results for ${framework.name}`}
            captionHidden
            columns={indicatorColumns}
            rows={framework.indicators}
            rowKey={(row) => row.id}
            empty={<p>This framework has no indicators yet.</p>}
          />
        </div>
      ))}
      {results.length > 0 && (
        <div className="mt-4 flex flex-col gap-2">
          <h3 className="font-semibold text-ink">Results recorded</h3>
          <DataTable
            caption="This project's results, latest first"
            captionHidden
            columns={resultColumns}
            rows={results}
            rowKey={(row) => row.id}
          />
          {more > 0 && (
            <p className="text-sm text-muted">
              And {more} earlier {more === 1 ? 'result' : 'results'}, on the framework&rsquo;s page.
            </p>
          )}
        </div>
      )}
      {adding !== null && (
        <ResultDialog
          framework={adding}
          programmes={[]}
          project={{ id: projectId, name }}
          onClose={() => {
            setAdding(null);
          }}
          onSaved={() => {
            setAdding(null);
            setRecorded((count) => count + 1);
          }}
        />
      )}
    </Panel>
  );
}
