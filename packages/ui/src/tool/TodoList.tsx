// SPDX-License-Identifier: AGPL-3.0-or-later

import { Disclosure, Link, NoticeMark, Panel } from '../index.ts';
import type { NoticeTone } from '../index.ts';

export interface TodoItem {
  /** The list or record that shows them. */
  to: string;
  tone: NoticeTone;
  /** How many of what: "2 campaigns are past their last day". */
  title: string;
  /** What to do about it. */
  detail: string;
}

/** How many show before the rest are folded away, so the page's own content is never screens down. */
const SHOWN = 4;

function Rows({ items }: { items: readonly TodoItem[] }) {
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {items.map(({ to, tone, title, detail }) => (
        <li key={`${to} ${title}`} className="flex gap-2.5 py-2.5 first:pt-0 last:pb-0">
          <NoticeMark tone={tone} className="mt-1" />
          <span className="min-w-0 text-body">
            <Link to={to} className="font-medium">
              {title}
            </Link>
            <span className="block text-sm text-muted">{detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * What a tool's first page says someone should look at, the most pressing
 * first. Nothing shows when there is nothing. For plain counts with no
 * advice beside them, use WaitingList.
 */
export function TodoList({ items }: { items: readonly TodoItem[] }) {
  if (items.length === 0) return null;
  // Folding away a single one would save no room.
  const shown = items.length === SHOWN + 1 ? items : items.slice(0, SHOWN);
  const rest = items.slice(shown.length);
  return (
    <Panel title="What needs doing">
      <Rows items={shown} />
      {rest.length > 0 && (
        <Disclosure label={`${String(rest.length)} more to look at`}>
          <div className="pt-3">
            <Rows items={rest} />
          </div>
        </Disclosure>
      )}
    </Panel>
  );
}
