// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the pages about the link to the accounts package share.

import { DataTable, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useEffect } from 'react';

import type { AccountsLine } from '../contracts/index.ts';
import { None } from './owed-parts.tsx';
import { pounds } from './words.ts';

const EVERY_MS = 3000;
/** A minute and a half. After that the page is read again by hand. */
const MOST_TIMES = 30;

/**
 * While something is on its way, reads it again every few seconds until it
 * settles, so nobody has to reload the page to see it.
 */
export function useWatch(waiting: boolean, read: () => Promise<unknown>): void {
  useEffect(() => {
    if (!waiting) return;
    let times = 0;
    const timer = setInterval(() => {
      times += 1;
      if (times >= MOST_TIMES) clearInterval(timer);
      // A read that fails is tried again on the next turn.
      read().catch(() => undefined);
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [waiting, read]);
}

/** The same in a few words, for a row of a list. */
export function LineList({
  lines,
  currency,
  journal,
}: {
  lines: readonly AccountsLine[];
  currency: string;
  journal: boolean;
}) {
  return (
    <ul className="flex flex-col gap-1 pb-2 text-sm">
      {lines.map((line, at) => (
        <li key={at} className="max-w-80 whitespace-normal">
          {line.accountName ?? line.account}: {pounds(Math.abs(line.amountMinor), currency)}
          {journal && (line.amountMinor > 0 ? ' debit' : ' credit')}
          {line.options.length > 0 && (
            <span className="text-muted">, {line.options.join(', ')}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Where each part of a record goes in the accounts. A journal shows debits and credits. */
export function LineTable({
  lines,
  currency,
  journal,
}: {
  lines: readonly AccountsLine[];
  currency: string;
  journal: boolean;
}) {
  const amount = (
    key: string,
    header: string,
    read: (line: AccountsLine) => number | null,
  ): Column<AccountsLine> => ({
    key,
    header,
    align: 'end',
    cell: (line) => {
      const minor = read(line);
      return minor === null ? <None /> : pounds(minor, currency);
    },
  });
  const columns: readonly Column<AccountsLine>[] = [
    {
      key: 'account',
      header: 'Account',
      rowHeader: true,
      cell: (line) => (
        <span className="block min-w-40 whitespace-normal">
          {line.accountName ?? 'Account no longer there'}{' '}
          {line.bank && <Tag tone="neutral">Bank</Tag>}
          {/* A bank account is named by an id of the package's own, which tells nobody anything. */}
          {!line.bank && (
            <span className="block text-sm font-normal text-muted">{line.account}</span>
          )}
        </span>
      ),
    },
    {
      key: 'about',
      header: 'For',
      cell: (line) => (
        <span className="block min-w-40 whitespace-normal">
          {line.about}
          {line.options.length > 0 && (
            <span className="block text-sm text-muted">{line.options.join(', ')}</span>
          )}
        </span>
      ),
    },
    ...(journal
      ? [
          amount('debit', 'Debit', (line) => (line.amountMinor > 0 ? line.amountMinor : null)),
          amount('credit', 'Credit', (line) => (line.amountMinor < 0 ? -line.amountMinor : null)),
        ]
      : [amount('amount', 'Amount', (line) => line.amountMinor)]),
  ];
  return (
    <DataTable
      caption="Where each part goes in your accounts"
      captionHidden
      columns={columns}
      rows={lines.map((line, at) => ({ ...line, at }))}
      rowKey={(line) => String((line as AccountsLine & { at: number }).at)}
    />
  );
}
