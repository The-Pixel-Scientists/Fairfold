// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the pages about the link to the accounts package share.

import { DataTable, EmptyState, Link, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useEffect } from 'react';

import { recordStatuses } from '../contracts/index.ts';
import type { AccountsLine, AccountsRecord } from '../contracts/index.ts';
import { None } from './owed-parts.tsx';
import { ACCOUNTS_PATH } from './paths.ts';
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

/** Where a record stands. One in a file is on its way only once somebody imports it. */
export function statusWords({ status, file }: Pick<AccountsRecord, 'status' | 'file'>): string {
  if (file !== null && status === 'waiting') return 'In a file';
  if (file !== null && status === 'sent') return 'Imported';
  return recordStatuses[status];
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
          {line.accountName ?? line.account}:{' '}
          {pounds(journal ? Math.abs(line.amountMinor) : line.amountMinor, currency)}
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
  codes = true,
}: {
  lines: readonly AccountsLine[];
  currency: string;
  journal: boolean;
  /** Whether people know the accounts by their codes. */
  codes?: boolean;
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
          {/* An id of the package's own, as a bank account has, tells nobody anything. */}
          {codes && !line.bank && (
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

/** For the pages that are only about a file, where there is no link or it is to a package itself. */
export function NoFile() {
  return (
    <EmptyState title="Your accounts are not linked by a file">
      <p>
        This is for an accounts package you import a file into.{' '}
        <Link to={ACCOUNTS_PATH}>See how yours is linked</Link>.
      </p>
    </EmptyState>
  );
}

interface FileRow {
  readonly at: number;
  readonly cells: readonly string[];
}

/** Some lines of a file, as it is laid out. A column may have no heading of its own. */
export function FileRows({
  caption,
  headings,
  rows,
}: {
  caption: string;
  headings: readonly string[];
  rows: readonly (readonly string[])[];
}) {
  return (
    <DataTable
      caption={caption}
      captionHidden
      columns={[
        {
          key: 'line',
          header: 'Line',
          rowHeader: true,
          cell: ({ at }: FileRow) => <span className="font-normal text-muted">{at + 1}</span>,
        },
        ...headings.map((heading, column) => ({
          key: String(column),
          header: heading === '' ? `Column ${String(column + 1)}` : heading,
          cell: ({ cells }: FileRow) =>
            (cells[column] ?? '') === '' ? <None words="Empty" /> : cells[column],
        })),
      ]}
      rows={rows.map((cells, at) => ({ at, cells }))}
      rowKey={({ at }) => String(at)}
    />
  );
}
