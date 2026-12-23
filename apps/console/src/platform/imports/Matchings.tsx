// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The matchings saved for the next file: which heading holds which field,
// and what a system's own words mean. One is saved, or saved over, while a
// file is being matched; here it is looked over and removed.

import {
  dateFormatOf,
  importKinds,
  importRoutes,
  type ImportKind,
  type ImportMatching,
} from '@pixel-scientists/domain/platform';
import { asProblem, Button, DataTable, Panel, useTenantTimeZone } from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';

export function Matchings({
  matchings,
  kinds,
  onChange,
}: {
  matchings: readonly ImportMatching[];
  /** The kinds of file the member may bring in, whose matchings they may remove. */
  kinds: readonly ImportKind[];
  onChange: (next: ImportMatching[]) => void;
}) {
  const zone = useTenantTimeZone();
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const day = dateFormatOf({ dateStyle: 'medium', timeZone: zone });

  async function remove(matching: ImportMatching) {
    if (removing) return;
    setRemoving(true);
    setStatus('');
    setFailed(null);
    try {
      await callApi(importRoutes.removeImportMatching, { params: { matchingId: matching.id } });
      onChange(matchings.filter(({ id }) => id !== matching.id));
      setStatus(`${matching.name} removed.`);
    } catch (error) {
      setFailed(asProblem(error)?.detail ?? 'The matching was not removed. Try again.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Panel title="Saved matchings">
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-body text-muted">
          How a file&apos;s columns matched last time. The next file with the same headings is
          matched for you. To change one, match a file and save it under the same name.
        </p>
        <DataTable
          caption="Matchings to use again"
          captionHidden
          rows={matchings}
          rowKey={({ id }) => id}
          empty={<p className="text-body text-muted">No matching is saved yet.</p>}
          columns={[
            {
              key: 'name',
              header: 'Name',
              rowHeader: true,
              cell: ({ name, columns }) => (
                <span className="block min-w-48 whitespace-normal">
                  {name}
                  <span className="block text-sm text-muted">
                    {columns.map(({ heading }) => heading).join(', ')}
                  </span>
                </span>
              ),
            },
            { key: 'kind', header: 'For', cell: ({ kind }) => importKinds[kind].label },
            { key: 'source', header: 'System', cell: ({ source }) => source?.name ?? 'Not named' },
            {
              key: 'saved',
              header: 'Saved',
              cell: ({ savedAt, savedBy }) =>
                `${day.format(new Date(savedAt))}${savedBy === null ? '' : ` by ${savedBy}`}`,
            },
            {
              key: 'actions',
              header: 'Actions',
              cell: (matching) =>
                kinds.includes(matching.kind) ? (
                  <Button
                    aria-label={`Remove ${matching.name}`}
                    aria-disabled={removing || undefined}
                    onClick={() => void remove(matching)}
                  >
                    Remove
                  </Button>
                ) : (
                  <span className="text-muted">Not yours to change</span>
                ),
            },
          ]}
        />
        {failed !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {failed}
          </p>
        )}
        <p role="status" className="text-body font-medium text-success">
          {status}
        </p>
      </div>
    </Panel>
  );
}
