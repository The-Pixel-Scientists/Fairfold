// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '../index.ts';
import { count } from './words.ts';

export interface WaitingItem {
  /** The list the number counts. */
  to: string;
  label: string;
  n: number;
}

/** What is waiting for someone, each linked to the list it counts. Whatever there is none of is left out. */
export function WaitingList({ items }: { items: readonly WaitingItem[] }) {
  const due = items.filter(({ n }) => n > 0);
  if (due.length === 0) {
    return <p className="text-body text-muted">Nothing is waiting for anyone.</p>;
  }
  return (
    <ul className="grid gap-x-8 sm:grid-cols-2">
      {due.map(({ to, label, n }) => (
        <li
          key={to}
          className="flex items-baseline justify-between gap-4 border-b border-divider py-2.5 text-body"
        >
          <Link to={to}>{label}</Link>
          <span className="font-semibold text-ink tabular-nums">{count(n)}</span>
        </li>
      ))}
    </ul>
  );
}
