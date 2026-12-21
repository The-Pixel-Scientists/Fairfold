// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { Button, saveText } from '@pixel-scientists/ui';
import { useState } from 'react';

import { MAX_EXPORT_ROWS } from '../contracts/index.ts';
import type { CsvExport } from '../contracts/index.ts';

/**
 * A button that asks the server for a CSV file and offers it to save (#296).
 * The server builds the file, so it holds every row the filters match, not
 * only the rows on screen. Says so when the file stopped short, and in plain
 * words when it could not be made.
 */
export function DownloadButton({ label, make }: { label: string; make: () => Promise<CsvExport> }) {
  const [pending, setPending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  async function download() {
    if (pending) return;
    setPending(true);
    setSaid(null);
    try {
      const file = await make();
      saveText(file.filename, file.csv, 'text/csv;charset=utf-8');
      if (file.truncated) {
        setSaid(
          `The file holds the latest ${MAX_EXPORT_ROWS.toLocaleString('en-GB')} results. Choose one indicator to take the rest.`,
        );
      }
    } catch (error) {
      setSaid(
        error instanceof ProblemError ? error.detail : 'We could not make the file. Try again.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        aria-disabled={pending || undefined}
        onClick={() => {
          void download();
        }}
      >
        {label}
      </Button>
      <p role="status" className="text-sm text-muted empty:hidden">
        {said}
      </p>
    </div>
  );
}
