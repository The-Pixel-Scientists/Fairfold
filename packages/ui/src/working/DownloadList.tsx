// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The CSV of a register the server pages (issue 174). Every row the filters
// found is read again in one go, and the download is recorded before the
// file is saved, so the audit log says who took which list.

import { call } from '@pixel-scientists/domain/api';
import {
  csvDay,
  csvText,
  formatNumber,
  MAX_LIST_DOWNLOAD_ROWS,
  recordedFilter,
  recordListDownload,
  type CsvCell,
} from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import { Button } from '../Button.tsx';
import { saveText } from '../data/list/useListView.tsx';
import { useCan, useTenantTimeZone } from '../session/SessionProvider.tsx';

export interface ListCsv {
  readonly heading: readonly string[];
  readonly rows: readonly (readonly CsvCell[])[];
}

export function DownloadList({
  list,
  noun,
  total,
  max = MAX_LIST_DOWNLOAD_ROWS,
  filters,
  searched,
  read,
}: {
  /** Names the register in the audit log and the file, such as `funding_agreements`. */
  list: string;
  /** What the rows are, for a screen reader, such as "gifts". */
  noun: string;
  total: number;
  /** The most rows the server gives at once. */
  max?: number;
  /** The filters chosen, by name. The search words are never recorded. */
  filters: Readonly<Record<string, string>>;
  searched: boolean;
  /** Reads every row found, and lays them out. */
  read: () => Promise<ListCsv>;
}) {
  const allowed = useCan('platform.lists.download');
  const timeZone = useTenantTimeZone();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  if (!allowed || total === 0) return null;
  if (total > max) {
    return (
      <p className="pb-2 text-body text-muted">
        Narrow this to {formatNumber(max)} {noun} or fewer to download it.
      </p>
    );
  }
  const download = async () => {
    setState('busy');
    try {
      await call(recordListDownload, {
        body: {
          list,
          rows: total,
          filters: Object.entries(filters).flatMap(([name, value]) =>
            value === '' ? [] : [recordedFilter(name, value)],
          ),
          searched,
        },
      });
      const { heading, rows } = await read();
      const stamp = csvDay(new Date(), timeZone);
      const name = `${list.replaceAll('_', '-')}-${stamp}.csv`;
      saveText(name, csvText(heading, rows), 'text/csv;charset=utf-8');
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <>
      <Button
        aria-disabled={state === 'busy' || undefined}
        onClick={() => {
          if (state !== 'busy') void download();
        }}
      >
        Download CSV{' '}
        <span className="sr-only">
          {/* The noun is a plural, such as "gifts": one of them is a row, as on every other list. */}
          of {formatNumber(total)} {total === 1 ? 'row' : noun}
        </span>
      </Button>
      {state === 'failed' && (
        <p role="alert" className="w-full text-body text-danger">
          The download did not work, so no file was made. Try again.
        </p>
      )}
    </>
  );
}
