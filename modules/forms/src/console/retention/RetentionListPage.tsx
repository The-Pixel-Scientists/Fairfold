// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  Link,
  LoadingState,
  PageHeader,
  Tag,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { listFormRetention } from '../../contracts/index.ts';
import type { FormRetention } from '../../contracts/index.ts';
import { FormsPage, FormsSections } from '../Page.tsx';
import { usePages } from '../pages.ts';
import { ShowMore } from '../ShowMore.tsx';
import { FORMS_PATH, formRetentionPath } from '../paths.ts';
import { monthsWords, respondentWords, statusWords } from '../words.ts';

async function readForms(cursor: string | null) {
  const { forms, nextCursor } = await call(listFormRetention, {
    query: cursor === null ? {} : { cursor },
  });
  return { items: forms, next: nextCursor };
}

const columns: readonly Column<FormRetention>[] = [
  {
    key: 'title',
    header: 'Form',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">{row.title}</span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => (
      <Tag tone={row.status === 'published' ? 'success' : 'neutral'}>{statusWords[row.status]}</Tag>
    ),
  },
  { key: 'who', header: 'Who can answer', cell: (row) => respondentWords[row.respondents] },
  { key: 'kept', header: 'Responses kept for', cell: (row) => monthsWords(row.retentionMonths) },
  {
    key: 'change',
    header: <span className="sr-only">Change</span>,
    align: 'end',
    cell: (row) => (
      <Link to={formRetentionPath(row.id)}>
        Change<span className="sr-only"> how long {row.title} keeps responses</span>
      </Link>
    ),
  },
];

function FormsTable() {
  const { state, retry, more } = usePages('forms:retention', readForms);

  if (state.status === 'loading') return <LoadingState label="Loading forms" />;
  if (state.status === 'failed') {
    return (
      <EmptyState
        title="We could not load the forms"
        action={<Button onClick={retry}>Try again</Button>}
      >
        <p>{state.message}</p>
      </EmptyState>
    );
  }
  if (state.items.length === 0) {
    return (
      <EmptyState title="No forms yet">
        <p>When your team builds a form, it appears here with how long its responses are kept.</p>
      </EmptyState>
    );
  }
  return (
    <>
      <DataTable
        caption="Forms and how long each keeps its responses, the most recently changed first"
        captionHidden
        columns={columns}
        rows={state.items}
        rowKey={(row) => row.id}
      />
      <ShowMore noun="forms" state={state} onClick={more} />
    </>
  );
}

/** Every form with how long it keeps its responses, for someone who sets that and may not build forms. */
export function RetentionList({ withinForms }: { withinForms: boolean }) {
  return (
    <>
      <PageHeader
        {...(withinForms
          ? { breadcrumbs: [{ label: 'Forms', to: FORMS_PATH }, { label: 'Retention' }] }
          : {})}
        title="How long responses are kept"
        description="Each form keeps its responses for a number of months, then deletes them. A shorter period deletes older responses at the next nightly clean-up."
      >
        <FormsSections />
      </PageHeader>
      <FormsTable />
    </>
  );
}

export default function RetentionListPage() {
  return (
    <FormsPage permission="forms.retention.manage">
      <RetentionList withinForms />
    </FormsPage>
  );
}
