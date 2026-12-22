// SPDX-License-Identifier: AGPL-3.0-or-later

import { HIDDEN_FIGURE } from '../../contracts/index.ts';
import type { MonitoringCell } from '../../contracts/index.ts';
import { shareOf, shareText } from './suppressed.ts';

export interface BreakdownPanel {
  /** The outcome or stage. */
  readonly name: string;
  /** Each answer, and everyone together last, with its people here and in all. */
  readonly rows: readonly {
    readonly label: string;
    readonly cell: MonitoringCell;
    readonly total: MonitoringCell;
  }[];
}

/**
 * One panel for each outcome or stage, with a bar for the share of each
 * answer's people who are in it, so groups of different sizes can be set
 * side by side. Every panel runs from 0 to 100%. The table holds the same
 * figures, so the chart is hidden from assistive technology.
 */
export function BreakdownChart({
  caption,
  panels,
}: {
  caption: string;
  panels: readonly BreakdownPanel[];
}) {
  return (
    <figure aria-hidden="true" className="flex flex-col gap-3">
      <figcaption className="text-body font-medium text-ink">{caption}</figcaption>
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
        {panels.map(({ name, rows }) => (
          <div key={name} className="flex min-w-0 flex-col gap-2">
            <p className="text-body font-semibold text-ink">{name}</p>
            <ul className="flex flex-col gap-2">
              {rows.map(({ label, cell, total }) => {
                const share = shareOf(cell, total);
                return (
                  <li
                    key={label}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)_4rem]"
                  >
                    <span className="text-body text-ink sm:truncate">{label}</span>
                    <span className="text-end text-body text-ink tabular-nums sm:order-3">
                      {share === null ? HIDDEN_FIGURE : shareText(share)}
                    </span>
                    <span className="col-span-2 sm:col-span-1">
                      {share !== null && (
                        <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="h-3 w-full">
                          <rect width="100" height="10" className="fill-sunken" />
                          <rect width={share} height="10" className="fill-accent" />
                        </svg>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </figure>
  );
}
