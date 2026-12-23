// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A five by five grid of likelihood against impact, each cell holding how
// many live risks sit there, shaded by band. Every cell keeps its band's
// colour, and one with risks in it has a border too, so the grid reads as a
// grid with nothing in it. The same numbers are a table to a screen reader,
// so nothing is shown only by colour. On the register a
// cell with risks in it opens the register filtered to them (#317).

import { cx, Link } from '@pixel-scientists/ui';

import { riskBand, riskScales } from '../../contracts/index.ts';
import type { RiskBand } from '../../contracts/index.ts';

const cellTones: Record<RiskBand, string> = {
  low: 'bg-success-soft text-success',
  medium: 'bg-info-soft text-info',
  high: 'bg-warning-soft text-warning',
  severe: 'bg-danger-soft text-danger',
};

const scale = [5, 4, 3, 2, 1] as const;

/** A cell's place, as the register's filter keeps it in the address: likelihood, then impact. */
export const placeOf = (likelihood: number, impact: number): string =>
  `${String(likelihood)}-${String(impact)}`;

/** A cell in words, such as "possible likelihood and severe impact". */
export function placeWords(likelihood: number, impact: number): string {
  const said = (word: string | undefined) => (word ?? '').toLowerCase();
  return `${said(riskScales.likelihood[likelihood - 1])} likelihood and ${said(riskScales.impact[impact - 1])} impact`;
}

export interface RiskMatrixProps {
  /** Each live risk's likelihood and impact. */
  risks: readonly { likelihood: number; impact: number }[];
  caption?: string;
  /** Where a cell with risks in it leads, when the grid opens them; none on a grant's own panel. */
  hrefFor?: (place: string) => string;
  /** The cell the list below is showing, marked in the grid. */
  current?: string;
}

export function RiskMatrix({
  risks,
  caption = 'Live risks by likelihood and impact',
  hrefFor,
  current,
}: RiskMatrixProps) {
  const count = (likelihood: number, impact: number) =>
    risks.filter((risk) => risk.likelihood === likelihood && risk.impact === impact).length;
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <table className="border-separate border-spacing-1 text-sm">
        <caption className="mb-2 text-left text-sm font-medium text-muted">{caption}</caption>
        <thead>
          <tr>
            <td />
            {[1, 2, 3, 4, 5].map((impact) => (
              <th
                key={impact}
                scope="col"
                className="w-14 px-1 pb-1 text-center text-xs font-medium whitespace-normal text-muted"
              >
                {riskScales.impact[impact - 1]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {scale.map((likelihood) => (
            <tr key={likelihood}>
              <th
                scope="row"
                className="pr-2 text-right text-xs font-medium whitespace-nowrap text-muted"
              >
                {riskScales.likelihood[likelihood - 1]}
              </th>
              {[1, 2, 3, 4, 5].map((impact) => {
                const here = count(likelihood, impact);
                const place = placeOf(likelihood, impact);
                const shown = current === place;
                return (
                  <td
                    key={impact}
                    className={cx(
                      'h-10 w-14 rounded border text-center align-middle font-semibold tabular-nums',
                      cellTones[riskBand(likelihood * impact)],
                      here === 0 ? 'border-divider' : 'border-current',
                      shown && 'outline-2 outline-offset-1 outline-current',
                    )}
                  >
                    {here === 0 ? (
                      <span className="sr-only">0</span>
                    ) : hrefFor === undefined ? (
                      here
                    ) : (
                      <Link
                        to={hrefFor(place)}
                        aria-label={`${String(here)} ${here === 1 ? 'risk' : 'risks'} with ${placeWords(likelihood, impact)}${shown ? ', shown below' : ''}`}
                        aria-current={shown ? 'true' : undefined}
                        className="flex h-10 w-full items-center justify-center rounded text-current underline"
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
