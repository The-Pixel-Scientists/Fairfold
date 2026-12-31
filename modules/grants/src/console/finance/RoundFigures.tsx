// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import { Stats, useCan, useLoad } from '@pixel-scientists/ui';

import type { RoundDashboard } from '../../contracts/index.ts';
import { budgetsBeside, loadRoundDashboard, ONE_PLACE, percent } from './dashboards.ts';
import { pounds } from './drafts.ts';
import { FiguresToCome } from './FiguresToCome.tsx';

/** "1 grant", "3 grants". */
const counted = (count: number, one: string, other: string) =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;
const grantCount = (count: number) => counted(count, 'grant', 'grants');

/** A round's headline figures: what came in, what it asks for and where the deciding is. */
export function RoundFigures({ dashboard }: { dashboard: RoundDashboard }) {
  const { figures, round } = dashboard;
  const budget = round.budgetMinor;
  return (
    <Stats
      label="Round summary"
      items={[
        {
          label: 'Sent',
          value: figures.submitted,
          detail: `of ${String(figures.started)} started${figures.withdrawn > 0 ? `, ${String(figures.withdrawn)} withdrawn` : ''}`,
        },
        ...(figures.asksEligibility === false
          ? []
          : [
              {
                label: 'Eligible',
                value: figures.eligible,
                detail: `${percent(figures.eligible, figures.submitted)} of those sent`,
              },
            ]),
        {
          label: 'Asked for',
          value: pounds(figures.askedMinor, dashboard.currency),
          detail:
            budget > 0 && figures.askedMinor > 0
              ? `${formatNumber(figures.askedMinor / budget, ONE_PLACE)} times the ${pounds(budget, dashboard.currency)} budget, from ${counted(figures.asking, 'application', 'applications')}${budgetsBeside(dashboard)}`
              : `${counted(figures.asking, 'application', 'applications')} gave an amount${budgetsBeside(dashboard)}`,
        },
        {
          label: 'Awarded',
          value: pounds(figures.awardedMinor, dashboard.currency),
          detail:
            budget > 0
              ? `${percent(figures.awardedMinor, budget)} of the budget, ${grantCount(figures.awarded)}`
              : grantCount(figures.awarded),
        },
        {
          label: 'Decided',
          value: figures.decided,
          detail: `${String(Math.max(0, figures.submitted - figures.withdrawn - figures.decided))} still to decide`,
        },
      ]}
    />
  );
}

function Loaded({ roundId }: { roundId: string }) {
  const { state } = useLoad(loadRoundDashboard, roundId);
  if (state.status === 'failed') return null;
  if (state.status !== 'ready') {
    return <FiguresToCome labels={['Sent', 'Eligible', 'Asked for', 'Awarded', 'Decided']} />;
  }
  return <RoundFigures dashboard={state.value} />;
}

/**
 * The same figures at the top of the round's own page (#420), for a member
 * who may read applications. The page has its own work to do, so figures
 * that do not load are left out rather than stop it.
 */
export function RoundAtAGlance({ roundId }: { roundId: string }) {
  return useCan('grants.applications.read') ? <Loaded roundId={roundId} /> : null;
}
