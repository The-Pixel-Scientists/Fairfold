// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A five by five grid of likelihood against impact, each cell holding how
// many live risks sit there, shaded by band. The same numbers are a table to
// a screen reader, so nothing is shown only by colour.

import { cx } from '@pixel-scientists/ui';

import { riskBand, riskScales } from '../../contracts/index.ts';
import type { RiskBand } from '../../contracts/index.ts';

const cellTones: Record<RiskBand, string> = {
  low: 'bg-success-soft text-success',
  medium: 'bg-info-soft text-info',
  high: 'bg-warning-soft text-warning',
  severe: 'bg-danger-soft text-danger',
};

const scale = [5, 4, 3, 2, 1] as const;

export interface RiskMatrixProps {
  /** Each live risk's likelihood and impact. */
  risks: readonly { likelihood: number; impact: number }[];
  caption?: string;
}

export function RiskMatrix({
  risks,
  caption = 'Live risks by likelihood and impact',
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
                return (
                  <td
                    key={impact}
                    className={cx(
                      'h-10 w-14 rounded text-center align-middle font-semibold tabular-nums',
                      cellTones[riskBand(likelihood * impact)],
                      here === 0 && 'opacity-40',
                    )}
                  >
                    {here === 0 ? <span className="sr-only">0</span> : here}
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
