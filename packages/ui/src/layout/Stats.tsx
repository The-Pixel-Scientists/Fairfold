// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from 'react';

export interface StatItem {
  /** What is counted, such as "Applications received". */
  label: string;
  value: ReactNode;
  /** Context for the number, such as "12 since Monday". */
  detail?: ReactNode;
}

export interface StatsProps {
  /** Names the group for screen readers, such as "Round summary". It is not shown. */
  label: string;
  items: readonly StatItem[];
}

/**
 * Key numbers as tiles that wrap to fit, each with a large value and an
 * optional detail. Two sit side by side on a phone 390 pixels wide, with a
 * little less padding and type, and one to a row at 320. Six go in threes,
 * and seven or eight in fours, so none is left on a row of its own. A label or
 * a detail with a long unbroken word (a name, an address) breaks inside its
 * tile; the value never breaks mid-word, so a sum of money is not split.
 */
export function Stats({ label, items }: StatsProps) {
  return (
    <div data-part="figures" role="group" aria-label={label}>
      <dl
        className={
          items.length === 6
            ? 'grid gap-3 min-[24rem]:grid-cols-2 lg:grid-cols-3'
            : items.length === 7 || items.length === 8
              ? 'grid gap-3 min-[24rem]:grid-cols-2 lg:grid-cols-4'
              : 'grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3'
        }
      >
        {items.map((item, index) => (
          <div
            key={index}
            className="flex min-w-0 flex-col gap-1 rounded-lg border border-divider bg-surface p-3 sm:p-4"
          >
            <dt className="text-sm font-medium wrap-anywhere text-muted">{item.label}</dt>
            <dd className="text-xl font-semibold sm:text-2xl tracking-tight text-ink tabular-nums">
              {item.value}
            </dd>
            {item.detail !== undefined && item.detail !== null && (
              <dd className="text-sm wrap-anywhere text-muted">{item.detail}</dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}
