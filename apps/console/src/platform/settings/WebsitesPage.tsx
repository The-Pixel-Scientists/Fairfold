// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The websites allowed to show the funder's forms in a frame (ADR 0035). The
// browser refuses the form on any other website, and an empty list means no
// website may show one.

import {
  addEmbedOrigin,
  listEmbedOrigins,
  MAX_EMBED_ORIGINS,
  removeEmbedOrigin,
  type EmbedOriginList,
  type EmbedOriginRow,
} from '@pixel-scientists/domain/platform/settings';
import { dateFormatOf } from '@pixel-scientists/domain/platform';
import {
  asProblem,
  Button,
  DataTable,
  ErrorSummary,
  FormField,
  Input,
  Notice,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';
import { websiteOrigin } from './website.ts';

const load = () => callApi(listEmbedOrigins, {});

const FIELDS = ['origin'] as const;

function Websites({ initial }: { initial: EmbedOriginList }) {
  const zone = useTenantTimeZone();
  const [rows, setRows] = useState<readonly EmbedOriginRow[]>(initial.origins);
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const full = rows.length >= MAX_EMBED_ORIGINS;

  const form = useSubmit(FIELDS, async () => {
    setStatus('');
    setFailed(null);
    const added = await callApi(addEmbedOrigin, { body: { origin: websiteOrigin(typed) } });
    setRows((current) => [...current, added]);
    setTyped('');
    setStatus(`${added.origin} can show your forms.`);
  });

  async function remove(row: EmbedOriginRow) {
    if (removing) return;
    setRemoving(true);
    setStatus('');
    setFailed(null);
    try {
      await callApi(removeEmbedOrigin, { params: { originId: row.id } });
      setRows((current) => current.filter(({ id }) => id !== row.id));
      setStatus(`${row.origin} can no longer show your forms. It can take a minute to stop.`);
    } catch (error) {
      setFailed(asProblem(error)?.detail ?? 'The website was not removed. Try again.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <SettingsCard title="Websites that can show your forms">
      {!initial.served && (
        <Notice tone="info" title="This service does not show forms on other websites yet">
          <p>
            Whoever runs it for you can turn that on. You can list your websites now, and they take
            effect when it is on.
          </p>
        </Notice>
      )}
      <p className="max-w-prose text-body text-muted">
        A form that anyone can answer can appear inside a page of your own website. Browsers show it
        on the websites listed here and refuse it everywhere else. The code to paste is under Share
        on each form.
      </p>
      <DataTable
        caption="Listed websites"
        captionHidden
        rows={rows}
        rowKey={({ id }) => id}
        columns={[
          {
            key: 'origin',
            header: 'Website',
            rowHeader: true,
            cell: ({ origin }) => <span className="break-all">{origin}</span>,
          },
          {
            key: 'added',
            header: 'Added',
            cell: ({ createdAt }) =>
              dateFormatOf({ dateStyle: 'long', timeZone: zone }).format(new Date(createdAt)),
          },
          {
            key: 'remove',
            header: 'Actions',
            cell: (row) => (
              <Button
                aria-label={`Remove ${row.origin}`}
                aria-disabled={removing || undefined}
                onClick={() => {
                  void remove(row);
                }}
              >
                Remove
              </Button>
            ),
          },
        ]}
        empty={<p className="text-body text-muted">No website can show your forms.</p>}
      />
      {failed !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {failed}
        </p>
      )}
      {full ? (
        <p className="text-body text-muted">
          The list holds up to {MAX_EMBED_ORIGINS} websites. Remove one before you add another.
        </p>
      ) : (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <FormField
            id="origin"
            label="Website address"
            hint="Like https://www.example.org. Each address counts by itself, so list example.org and www.example.org if you use both."
            error={form.errorFor('origin')}
          >
            <Input
              name="origin"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
              }}
            />
          </FormField>
          <div>
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Add website
            </Button>
          </div>
        </form>
      )}
      <p role="status" className="text-body font-medium text-success">
        {status}
      </p>
    </SettingsCard>
  );
}

function Loader() {
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading the websites" retry={retry}>
      {(list) => <Websites initial={list} />}
    </WhenLoaded>
  );
}

export default function WebsitesPage() {
  return (
    <SettingsFrame title="Websites">
      <Loader />
    </SettingsFrame>
  );
}
