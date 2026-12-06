// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saved views on the submissions list (E7): choose one to filter the list as
// it was saved, save the list's filters as a new view, and export the chosen
// view as CSV. A view is shared by the whole funder. The address keeps only
// the list's own filters, so the chosen view is held here; once the filters
// differ from the view's, the export says it uses the saved version. A
// view saved through the API with an owner or label filter exports with it,
// though the list here cannot show that filter.

import {
  Button,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  Select,
  useLoad,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import type { SavedView, SubmissionQuery, ViewColumn } from '../../../contracts/index.ts';
import { ExportCsv } from '../../export/ExportCsv.tsx';
import { addView, loadViews } from './loaders.ts';

/** The columns a view saved here shows: every one of the list's own, in its order. */
export const DEFAULT_COLUMNS: ViewColumn[] = [
  'organisation',
  'programme',
  'round',
  'stage',
  'status',
  'submittedAt',
  'late',
  'eligibility',
  'owner',
  'labels',
].map((id) => ({ kind: 'column', id }) as ViewColumn);

/** The list's query for a view: its own filters, a stored flag back as address text. */
export function queryOf(view: Pick<SavedView, 'filter'>): SubmissionQuery {
  const { programmeId, roundId, stageId, status, eligibility, late } = view.filter;
  return {
    ...(programmeId !== undefined && { programmeId }),
    ...(roundId !== undefined && { roundId }),
    ...(stageId !== undefined && { stageId }),
    ...(status !== undefined && { status }),
    ...(eligibility !== undefined && { eligibility }),
    ...(late !== undefined && { late }),
  };
}

/** The view's filters for the list's query: the page is not a filter. */
export function filterOf(query: SubmissionQuery): SavedView['filter'] {
  const { programmeId, roundId, stageId, status, eligibility, late } = query;
  return {
    ...(programmeId !== undefined && { programmeId }),
    ...(roundId !== undefined && { roundId }),
    ...(stageId !== undefined && { stageId }),
    ...(status !== undefined && { status }),
    ...(eligibility !== undefined && { eligibility }),
    ...(late !== undefined && { late }),
  };
}

const KEYS = ['programmeId', 'roundId', 'stageId', 'status', 'eligibility', 'late'] as const;

/** True when the list shows the view's own filters. */
export function showsView(query: SubmissionQuery, view: Pick<SavedView, 'filter'>): boolean {
  const saved = queryOf(view);
  return KEYS.every((key) => query[key] === saved[key]);
}

interface SaveFormProps {
  query: SubmissionQuery;
  onSaved: (view: SavedView) => void;
}

function SaveForm({ query, onSaved }: SaveFormProps) {
  const form = useSubmit(['name'], async (data) => {
    const name = data.get('name');
    onSaved(
      await addView({
        name: typeof name === 'string' ? name : '',
        filter: filterOf(query),
        sort: { by: 'submittedAt', direction: 'desc' },
        columns: DEFAULT_COLUMNS,
      }),
    );
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="name"
        label="Name"
        hint="Everyone at your funder sees it. Do not put a person's name in it."
        error={form.errorFor('name')}
      >
        <Input name="name" autoComplete="off" />
      </FormField>
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save view
        </Button>
      </div>
    </form>
  );
}

export interface SavedViewsProps {
  query: SubmissionQuery;
  /** Shows the list with these filters. */
  onOpen: (query: SubmissionQuery) => void;
}

export function SavedViews({ query, onOpen }: SavedViewsProps) {
  const { state, retry } = useLoad(loadViews);
  const [added, setAdded] = useState<SavedView[]>([]);
  const [chosenId, setChosenId] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState({ text: '', count: 0 });
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice.count > 0) status.current?.focus();
  }, [notice.count]);

  const loaded = state.status === 'ready' ? state.value.views : [];
  const views = [...loaded, ...added.filter(({ id }) => !loaded.some((view) => view.id === id))];
  const chosen = views.find(({ id }) => id === chosenId) ?? null;

  return (
    <section aria-labelledby="saved-views" className="flex flex-col gap-3">
      <h2 id="saved-views" className="text-heading-sm font-semibold text-ink">
        Saved views
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="View">
          <Select
            value={chosenId}
            disabled={state.status === 'loading'}
            onChange={(event) => {
              const id = event.currentTarget.value;
              setChosenId(id);
              const view = views.find((candidate) => candidate.id === id);
              if (view !== undefined) onOpen(queryOf(view));
            }}
          >
            <option value="">
              {state.status === 'loading'
                ? 'Loading views'
                : views.length === 0
                  ? 'No saved views yet'
                  : 'None chosen'}
            </option>
            {views.map((view) => (
              <option key={view.id} value={view.id}>
                {view.name}
              </option>
            ))}
          </Select>
        </FormField>
        <Button
          onClick={() => {
            setSaving(true);
          }}
        >
          Save these filters as a view
        </Button>
        {state.status === 'failed' && <Button onClick={retry}>Load saved views again</Button>}
      </div>
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className="rounded-md border border-divider bg-success-soft px-3 py-2 text-body text-ink empty:hidden"
      >
        {notice.text}
      </p>
      <ExportCsv
        viewId={chosen?.id ?? null}
        unsaved={chosen !== null && !showsView(query, chosen)}
      />
      <Dialog
        open={saving}
        onOpenChange={setSaving}
        title="Save view"
        description="Saves the filters the list shows now, with every column, so anyone at your funder can open them again."
      >
        {saving && (
          <SaveForm
            query={query}
            onSaved={(view) => {
              setAdded((current) => [...current, view]);
              setChosenId(view.id);
              setSaving(false);
              setNotice((current) => ({ text: 'View saved.', count: current.count + 1 }));
            }}
          />
        )}
      </Dialog>
    </section>
  );
}
