// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A list someone edits whole before it is saved, as a tool's settings are:
// its entries, in order, each to change, move or take out.

import { plainNumber } from '@pixel-scientists/domain/platform';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '../index.ts';
import type { UseSubmit } from '../index.ts';

/** One entry in a list being edited: `key` tells it apart on the page and is never sent. */
export type Kept<T> = T & { readonly key: string };

export const keep = <T,>(item: T): Kept<T> => ({ ...item, key: crypto.randomUUID() });

/** `item` without the fields the API does not take back, such as the counts it shows beside each. */
export function send<T extends object, K extends keyof T>(
  item: T,
  ...left: (K & string)[]
): Omit<T, K> {
  const kept = Object.entries(item).filter(([key]) => !(left as readonly string[]).includes(key));
  return Object.fromEntries(kept) as Omit<T, K>;
}

/** `items` with the one at `from` moved to `to`. */
export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/**
 * One entry of a list, with buttons to move it or take it out. An entry of
 * several boxes says what it holds on one line, `summary`, until someone
 * asks to change it; one box or two show at once, beside the buttons.
 */
export function Entry({
  name,
  index,
  last,
  summary,
  startOpen = false,
  wrong = false,
  onMove,
  onRemove,
  children,
}: {
  /** What the buttons say it is, such as "Applied". */
  name: string;
  index: number;
  last: boolean;
  summary?: string;
  /** Open from the start, as one just added is. */
  startOpen?: boolean;
  /** One of its boxes has an error, so it is open whatever anyone pressed. */
  wrong?: boolean;
  onMove: (to: number) => void;
  /** Left out where the entry has to stay, such as one that records already use. */
  onRemove?: (() => void) | undefined;
  children: ReactNode;
}) {
  const [asked, setAsked] = useState(startOpen);
  const said = name.trim() === '' ? `entry ${String(index + 1)}` : name;
  const open = summary === undefined || asked || wrong;
  const buttons = (
    <div className="flex flex-wrap items-center gap-2">
      {summary !== undefined && (
        <Button
          aria-expanded={open}
          onClick={() => {
            setAsked(!open);
          }}
        >
          {open ? 'Done' : 'Change'} <span className="sr-only">{said}</span>
        </Button>
      )}
      {index > 0 && (
        <Button
          onClick={() => {
            onMove(index - 1);
          }}
        >
          Move up <span className="sr-only">{said}</span>
        </Button>
      )}
      {!last && (
        <Button
          onClick={() => {
            onMove(index + 1);
          }}
        >
          Move down <span className="sr-only">{said}</span>
        </Button>
      )}
      {onRemove !== undefined && (
        <Button onClick={onRemove}>
          Take out <span className="sr-only">{said}</span>
        </Button>
      )}
    </div>
  );
  if (summary === undefined) {
    return (
      <li className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 py-4">
        {children}
        {buttons}
      </li>
    );
  }
  return (
    <li className="flex flex-col gap-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="flex min-w-0 flex-col">
          <span className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {name.trim() === '' ? 'New, with no name yet' : name}
          </span>
          <span className="text-sm text-muted">{summary}</span>
        </span>
        {buttons}
      </div>
      {open && <div className="flex flex-col gap-4 rounded-lg bg-sunken/60 p-4">{children}</div>}
    </li>
  );
}

/** Whether a box in the entry whose boxes start with `prefix` was refused. */
export const wrongIn = (form: Pick<UseSubmit, 'errors'>, prefix: string): boolean =>
  form.errors.some(({ fieldId }) => fieldId.startsWith(prefix));

/** `items` without the one at `index`. */
export const without = <T,>(items: readonly T[], index: number): T[] =>
  items.filter((_, at) => at !== index);

/** What was typed as a number, in the country's way, for the API to check: empty and words are refused there. */
export const typedNumber = (text: string): number => Number(plainNumber(text) ?? Number.NaN);
