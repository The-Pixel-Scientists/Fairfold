// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import { Notice, Stats, useCan, useLoad } from '@pixel-scientists/ui';

import type { ProgrammeDashboard } from '../../contracts/index.ts';
import { loadProgrammeDashboard, percent } from './dashboards.ts';
import { pounds } from './drafts.ts';
import { FiguresToCome } from './FiguresToCome.tsx';

/** A programme's headline figures across its rounds, with a word when some amounts are left out. */
export function ProgrammeFigures({ dashboard }: { dashboard: ProgrammeDashboard }) {
  const total = (pick: (row: ProgrammeDashboard['rounds'][number]) => number) =>
    dashboard.rounds.reduce((sum, row) => sum + pick(row), 0);
  const sent = total((row) => row.submitted);
  const awarded = total((row) => row.awarded);
  const paid = dashboard.years.reduce((sum, row) => sum + row.paidMinor, 0);
  const awardedMinor = total((row) => row.awardedMinor);
  return (
    <>
      {dashboard.missingRates.length > 0 && (
        <Notice tone="warning" title="Some rounds are left out of these amounts">
          No exchange rate is recorded yet for {dashboard.missingRates.join(', ')}, so rounds in{' '}
          {dashboard.missingRates.length === 1 ? 'it' : 'them'} are not counted in the{' '}
          {dashboard.currency} amounts. Record a rate in Settings, Currencies.
        </Notice>
      )}
      <Stats
        label="Programme summary"
        items={[
          { label: 'Rounds', value: dashboard.rounds.length },
          { label: 'Applications sent', value: formatNumber(sent) },
          {
            label: 'Grants made',
            value: formatNumber(awarded),
            detail: `${percent(awarded, sent)} of those sent`,
          },
          { label: 'Awarded', value: pounds(awardedMinor, dashboard.currency) },
          {
            label: 'Paid',
            value: pounds(paid, dashboard.currency),
            detail: `${percent(paid, awardedMinor)} of what was awarded`,
          },
        ]}
      />
    </>
  );
}

function Loaded({ programmeId }: { programmeId: string }) {
  const { state } = useLoad(loadProgrammeDashboard, programmeId);
  if (state.status === 'failed') return null;
  if (state.status !== 'ready') {
    return (
      <FiguresToCome labels={['Rounds', 'Applications sent', 'Grants made', 'Awarded', 'Paid']} />
    );
  }
  return state.value.rounds.length === 0 ? null : <ProgrammeFigures dashboard={state.value} />;
}

/** The same figures at the top of the programme's own page (#420): see RoundAtAGlance. */
export function ProgrammeAtAGlance({ programmeId }: { programmeId: string }) {
  return useCan('grants.applications.read') ? <Loaded programmeId={programmeId} /> : null;
}
