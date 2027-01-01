// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One programme's scorecard (ADR 0127): its rated figures beside the
// thresholds they go by, its grants by rating, what the checks find, and the
// grants to look at first.

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  EmptyState,
  HorizontalBars,
  Link,
  PageHeader,
  Panel,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { ratingChecks, scorecardMeasures } from '../../contracts/index.ts';
import type { ScorecardRow } from '../../contracts/index.ts';
import { useParam } from '../programme/Page.tsx';
import { programmePath, PROGRAMMES_PATH } from '../programme/paths.ts';
import { ProgrammeSections } from '../programme/ProgrammeSections.tsx';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { loadScorecard, type LoadedScorecard } from './loaders.ts';
import { MeasureCell } from './MeasureCell.tsx';
import { Headline, LookFirst, MonthsPanel } from './parts.tsx';
import { grantsBehind } from './paths.ts';
import { RatingKey, RatingTag } from './RatingTag.tsx';
import { checksTakeaway, measureRule } from './words.ts';

function MeasuresPanel({ row, rules }: { row: ScorecardRow; rules: LoadedScorecard['rules'] }) {
  if (row.measures.length === 0) return null;
  return (
    <Panel title="How it is running" actions={<RatingTag rating={row.rating} />}>
      <div className="-mt-2 flex flex-col gap-2">
        <p className="max-w-prose text-body text-ink">
          The programme is as red as its reddest figure here. Open a figure to see the grants behind
          it. An earlier figure is worked out from your records as they are today.
        </p>
        <RatingKey />
      </div>
      <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
        {row.measures.map((result) => (
          <div key={result.measure} className="flex flex-col gap-1 border-t border-divider pt-3">
            <dt className="text-sm font-medium text-ink">
              {scorecardMeasures[result.measure].label}
            </dt>
            <dd>
              <MeasureCell result={result} programmeId={row.id} programme={row.title} large />
            </dd>
            <dd className="mt-auto pt-1 text-sm text-muted">
              {measureRule(result.measure, rules.measures[result.measure])}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function ChecksPanel({ row }: { row: ScorecardRow }) {
  const checks = row.checks.filter(({ checked }) => checked > 0);
  return (
    <Panel title="Where grants are off track">
      <p className="-mt-2 max-w-prose text-body text-ink">{checksTakeaway(row)}</p>
      {checks.length > 0 && (
        <>
          <HorizontalBars
            series={[{ name: 'Red or amber', fill: 'fill-accent' }]}
            max={1}
            rows={checks.map(({ check, checked, amber, red }) => {
              const found = amber + red;
              const { label } = ratingChecks[check];
              return {
                key: check,
                label:
                  found === 0 ? (
                    label
                  ) : (
                    <Link to={grantsBehind({ status: 'live', check }, row.id)}>{label}</Link>
                  ),
                values: [
                  {
                    value: found / checked,
                    text: `${formatNumber(found)} of ${formatNumber(checked)}`,
                  },
                ],
              };
            })}
          />
          <p className="text-sm text-muted">
            Grants red or amber on each check, of those with something to check. A grant can be in
            more than one line.
          </p>
        </>
      )}
    </Panel>
  );
}

function Loaded({ scorecard, rules }: LoadedScorecard) {
  const [row] = scorecard.programmes;
  if (row === undefined) {
    return (
      <EmptyState title="No grants are live in this programme" headingLevel="h2">
        <p>
          Its scorecard starts once a grant is live: its decision is sent, and its agreement is
          accepted if it has one.
        </p>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <Headline scorecard={{ ...scorecard, all: row }} />
      <MeasuresPanel row={row} rules={rules} />
      <LookFirst row={row} />
      <ChecksPanel row={row} />
      <MonthsPanel months={scorecard.months} />
    </div>
  );
}

function ProgrammeScorecard({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadScorecard, programmeId);
  const title = state.status === 'ready' ? state.value.scorecard.programmes[0]?.title : undefined;
  const manages = useCan('grants.programmes.manage');
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Programmes', ...(manages && { to: PROGRAMMES_PATH }) },
          { label: title ?? 'Programme', ...(manages && { to: programmePath(programmeId) }) },
          { label: 'Scorecard' },
        ]}
        title={title === undefined ? 'Programme scorecard' : `${title}: scorecard`}
        description="How the programme and its live grants are doing today, rated from their own records."
      >
        <ProgrammeSections programmeId={programmeId} />
      </PageHeader>
      <WhenLoaded state={state} label="Loading the scorecard" retry={retry}>
        {(loaded) => <Loaded {...loaded} />}
      </WhenLoaded>
    </>
  );
}

export default function ProgrammeScorecardPage() {
  const programmeId = useParam('programmeId');
  return (
    // It reads the programme's grants as well as its scorecard.
    <ReadPage title="Programme scorecard">
      <ReadPage title="Programme scorecard" permission="grants.progress.read">
        <ProgrammeScorecard programmeId={programmeId} />
      </ReadPage>
    </ReadPage>
  );
}
