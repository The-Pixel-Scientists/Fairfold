// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saved views on the submissions list (E7): choose one to filter the list as
// it was saved, save the list's filters as a new view, and export the chosen
// view as CSV. A view is shared by the whole funder. The address keeps only
// the list's own filters and order, so the chosen view is held here; once the filters
// differ from the view's, the export says it uses the saved version. Whoever
// saved a view may rename it and give it the filters the list shows now; they
// may delete it, and so may anyone who manages programmes. A view saved through the API with an owner or label filter exports with it,
// though the list here cannot show that filter.

import {
  Button,
  Checkbox,
  Dialog,
  ErrorSummary,
  FormField,
  Input,
  Select,
  useCan,
  useLoad,
  useSession,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useRef, useState } from 'react';

import { submissionSorts } from '../../../contracts/index.ts';
import type {
  SavedView,
  SubmissionQuery,
  SubmissionSort,
  ViewColumn,
  ViewSort,
} from '../../../contracts/index.ts';
import { ExportCsv } from '../../export/ExportCsv.tsx';
import { sortOf, withSort } from '../query.ts';
import { addView, changeView, loadViews, removeView } from './loaders.ts';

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

/** The list's sorts and what a view calls each. */
const VIEW_SORTS = {
  organisation: 'organisation',
  round: 'round',
  stage: 'stage',
  submitted: 'submittedAt',
} as const satisfies Record<SubmissionSort, ViewSort['by']>;

/** The order the list shows, as a view keeps it. */
export function viewSortOf(query: SubmissionQuery): ViewSort {
  const { direction } = sortOf(query);
  return {
    by: VIEW_SORTS[query.sort ?? 'submitted'],
    direction: direction === 'ascending' ? 'asc' : 'desc',
  };
}

/**
 * The list's query for a view: its own filters and order, a stored flag back
 * as address text. An order the list has no heading for leaves the usual one.
 */
export function queryOf(view: Pick<SavedView, 'filter' | 'sort'>): SubmissionQuery {
  const { programmeId, roundId, stageId, status, eligibility, late } = view.filter;
  const filters = {
    ...(programmeId !== undefined && { programmeId }),
    ...(roundId !== undefined && { roundId }),
    ...(stageId !== undefined && { stageId }),
    ...(status !== undefined && { status }),
    ...(eligibility !== undefined && { eligibility }),
    ...(late !== undefined && { late }),
  };
  const key = submissionSorts.find((sort) => VIEW_SORTS[sort] === view.sort.by);
  return key === undefined
    ? filters
    : withSort(filters, {
        key,
        direction: view.sort.direction === 'asc' ? 'ascending' : 'descending',
      });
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
export function showsView(
  query: SubmissionQuery,
  view: Pick<SavedView, 'filter' | 'sort'>,
): boolean {
  const saved = queryOf(view);
  return KEYS.every((key) => query[key] === saved[key]);
}

/** The filters of a view that the list has none of its own for. */
const without = (filter: SavedView['filter']): SavedView['filter'] =>
  Object.fromEntries(
    Object.entries(filter).filter(([key]) => !(KEYS as readonly string[]).includes(key)),
  );

interface SaveFormProps {
  query: SubmissionQuery;
  onSaved: (view: SavedView) => void;
  onCancel: () => void;
}

function SaveForm({ query, onSaved, onCancel }: SaveFormProps) {
  const form = useSubmit(['name'], async (data) => {
    const name = data.get('name');
    onSaved(
      await addView({
        name: typeof name === 'string' ? name : '',
        filter: filterOf(query),
        sort: viewSortOf(query),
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
        hint="Everyone at your organisation sees it. Do not put a person's name in it."
        error={form.errorFor('name')}
      >
        <Input name="name" autoComplete="off" />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save view
        </Button>
      </div>
    </form>
  );
}

interface ChangeFormProps extends SaveFormProps {
  view: SavedView;
}

function ChangeForm({ query, view, onSaved, onCancel }: ChangeFormProps) {
  const [relist, setRelist] = useState(false);
  const opened = useOpened(view);
  const form = useSubmit(['name'], async (data) => {
    const name = data.get('name');
    const next = {
      name: typeof name === 'string' ? name : '',
      // An owner or label filter came through the API, and the list cannot show it, so it stays.
      filter: relist ? { ...without(view.filter), ...filterOf(query) } : view.filter,
      sort: relist ? viewSortOf(query) : view.sort,
      columns: view.columns,
    };
    onSaved(await opened((options) => changeView(view.id, next, options)));
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="name"
        label="Name"
        hint="Everyone at your organisation sees it. Do not put a person's name in it."
        error={form.errorFor('name')}
      >
        <Input name="name" autoComplete="off" defaultValue={view.name} />
      </FormField>
      <Checkbox
        label="Use the filters and the order the list shows now"
        checked={relist}
        onCheckedChange={setRelist}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save changes
        </Button>
      </div>
    </form>
  );
}

interface DeleteFormProps {
  view: SavedView;
  onDeleted: () => void;
  onCancel: () => void;
}

function DeleteForm({ view, onDeleted, onCancel }: DeleteFormProps) {
  const form = useSubmit([], async () => {
    await removeView(view.id);
    onDeleted();
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="danger" aria-disabled={form.pending || undefined}>
          Delete view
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
  // What was saved, changed (by id) or deleted (null) here since the views were read.
  const [here, setHere] = useState<Readonly<Record<string, SavedView | null>>>({});
  const [chosenId, setChosenId] = useState('');
  const [doing, setDoing] = useState<'save' | 'change' | 'delete' | null>(null);
  const [notice, setNotice] = useState({ text: '', count: 0 });
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice.count > 0) status.current?.focus();
  }, [notice.count]);

  const loaded = state.status === 'ready' ? state.value.views : [];
  const views = Object.values({
    ...Object.fromEntries(loaded.map((view) => [view.id, view])),
    ...here,
  }).filter((view) => view !== null);
  const chosen = views.find(({ id }) => id === chosenId) ?? null;

  const session = useSession().state;
  const manages = useCan('grants.programmes.manage');
  const mine =
    chosen !== null &&
    session.status === 'ready' &&
    session.session.activeMembership?.id === chosen.createdBy.membershipId;

  const keep = (view: SavedView, text: string) => {
    setHere((now) => ({ ...now, [view.id]: view }));
    setChosenId(view.id);
    setDoing(null);
    setNotice(({ count }) => ({ text, count: count + 1 }));
  };
  const close = () => {
    setDoing(null);
  };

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
            setDoing('save');
          }}
        >
          Save this list as a view
        </Button>
        {mine && (
          <Button
            onClick={() => {
              setDoing('change');
            }}
          >
            Change this view
          </Button>
        )}
        {chosen !== null && (mine || manages) && (
          <Button
            onClick={() => {
              setDoing('delete');
            }}
          >
            Delete this view
          </Button>
        )}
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
        open={doing === 'save'}
        onOpenChange={close}
        title="Save view"
        description="Saves the filters and the order the list shows now, with every column, so anyone at your organisation can open them again."
      >
        {doing === 'save' && (
          <SaveForm
            query={query}
            onCancel={close}
            onSaved={(view) => {
              keep(view, 'View saved.');
            }}
          />
        )}
      </Dialog>
      <Dialog
        open={doing === 'change' && chosen !== null}
        onOpenChange={close}
        title="Change view"
        description="Everyone who opens this view gets the change."
      >
        {doing === 'change' && chosen !== null && (
          <ChangeForm
            query={query}
            view={chosen}
            onCancel={close}
            onSaved={(view) => {
              keep(view, 'View changed.');
            }}
          />
        )}
      </Dialog>
      <Dialog
        open={doing === 'delete' && chosen !== null}
        onOpenChange={close}
        title="Delete view"
        description={`"${chosen?.name ?? ''}" goes for everyone at your organisation. No application changes.`}
      >
        {doing === 'delete' && chosen !== null && (
          <DeleteForm
            view={chosen}
            onCancel={close}
            onDeleted={() => {
              setHere((now) => ({ ...now, [chosen.id]: null }));
              setChosenId('');
              setDoing(null);
              setNotice(({ count }) => ({ text: 'View deleted.', count: count + 1 }));
            }}
          />
        )}
      </Dialog>
    </section>
  );
}
