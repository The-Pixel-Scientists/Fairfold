// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Open risks by likelihood against impact, in the organisation's own words
// and shaded by its own bands. It is a table to a screen reader, and a
// square with risks in it opens the list on them.

import { cx, Link } from '@pixel-scientists/ui';

import { LEVELS, riskBand } from '../../contracts/index.ts';
import type { RegisterSettings, RiskBand, RiskList } from '../../contracts/index.ts';
import { plural } from './parts.tsx';

const tones: Readonly<Record<RiskBand, string>> = {
  low: 'bg-success-soft text-success',
  medium: 'bg-warning-soft text-warning',
  high: 'bg-danger-soft text-danger',
};

export function RiskGrid({
  settings,
  grid,
  hrefFor,
  current,
}: {
  settings: RegisterSettings;
  grid: RiskList['grid'];
  hrefFor: (place: string) => string;
  current: string | undefined;
}) {
  const caption = 'Open risks by likelihood and impact';
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <table className="border-separate border-spacing-1 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <td />
            {LEVELS.map((impact) => (
              <th
                key={impact}
                scope="col"
                className="w-16 px-1 pb-1 text-center text-xs font-medium whitespace-normal text-muted"
              >
                {settings.impactWords[impact - 1]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LEVELS.toReversed().map((likelihood) => (
            <tr key={likelihood}>
              <th
                scope="row"
                className="max-w-28 pr-2 text-right text-xs font-medium wrap-anywhere whitespace-normal text-muted"
              >
                {settings.likelihoodWords[likelihood - 1]}
              </th>
              {LEVELS.map((impact) => {
                const here =
                  grid.find((cell) => cell.likelihood === likelihood && cell.impact === impact)
                    ?.count ?? 0;
                const place = `${String(likelihood)}-${String(impact)}`;
                const shown = current === place;
                return (
                  <td
                    key={impact}
                    className={cx(
                      'h-11 w-16 rounded text-center align-middle font-semibold tabular-nums',
                      tones[riskBand(likelihood * impact, settings)],
                      here === 0 && 'opacity-40',
                      shown && 'outline-2 outline-offset-1 outline-current',
                    )}
                  >
                    {here === 0 ? (
                      <span className="sr-only">0</span>
                    ) : (
                      <Link
                        to={hrefFor(shown ? '' : place)}
                        aria-label={`${plural(here, 'risk')} with likelihood ${settings.likelihoodWords[likelihood - 1] ?? ''} and impact ${settings.impactWords[impact - 1] ?? ''}${shown ? ', shown below. Show every risk' : ''}`}
                        aria-current={shown ? 'true' : undefined}
                        className="flex h-11 w-full items-center justify-center rounded text-current underline"
                      >
                        {here}
                      </Link>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">Likelihood down the side, impact along the top.</p>
    </div>
  );
}
