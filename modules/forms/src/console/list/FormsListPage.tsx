// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Link,
  LoadingState,
  PageHeader,
  Select,
  Tag,
  useCan,
  useTenantTimeZone,
  useWording,
} from '@pixel-scientists/ui';
import { useMemo } from 'react';
import type { Column } from '@pixel-scientists/ui';

import { formKinds, listForms } from '../../contracts/index.ts';
import type { Form, FormKind } from '../../contracts/index.ts';
import { formatMoment } from '../format.ts';
import { FormsPage, LinkButton } from '../Page.tsx';
import { usePages, useRemembered } from '../pages.ts';
import { ShowMore } from '../ShowMore.tsx';
import { formPath, NEW_FORM_PATH, RETENTION_PATH, TEMPLATES_PATH } from '../paths.ts';
import { RetentionList } from '../retention/RetentionListPage.tsx';
import { kindKeys, respondentWords, statusWords } from '../words.ts';

type Row = Awaited<ReturnType<typeof readForms>>['items'][number];

type Filter = '' | Form['status'];
type KindFilter = '' | FormKind;

async function readForms(status: Filter, kind: KindFilter, cursor: string | null) {
  const { forms, nextCursor } = await call(listForms, {
    query: {
      ...(status === '' ? {} : { status }),
      ...(kind === '' ? {} : { kind }),
      ...(cursor === null ? {} : { cursor }),
    },
  });
  return { items: forms, next: nextCursor };
}

const none = (
  <>
    <span aria-hidden="true">–</span>
    <span className="sr-only">None</span>
  </>
);

/** A date and time that may wrap after the date, so the list fits a laptop screen. */
const When = ({ at, zone }: { at: string; zone: string }) => (
  <span className="block min-w-32 whitespace-normal">{formatMoment(at, zone)}</span>
);

const columnsIn = (zone: string, word: ReturnType<typeof useWording>): readonly Column<Row>[] => [
  {
    key: 'title',
    header: 'Form',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 whitespace-normal">
        <Link to={formPath(row.id)}>{row.title}</Link>
      </span>
    ),
  },
  { key: 'kind', header: 'For', cell: (row) => word(kindKeys[row.kind]) },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => (
      <Tag tone={row.status === 'published' ? 'success' : 'neutral'}>{statusWords[row.status]}</Tag>
    ),
  },
  { key: 'who', header: 'Who can answer', cell: (row) => respondentWords[row.respondents] },
  {
    key: 'opens',
    header: 'Opens',
    cell: (row) => (row.opensAt === null ? none : <When at={row.opensAt} zone={zone} />),
  },
  {
    key: 'closes',
    header: 'Closes',
    cell: (row) => (row.closesAt === null ? none : <When at={row.closesAt} zone={zone} />),
  },
  {
    key: 'version',
    header: 'Version',
    align: 'end',
    cell: (row) => (row.latestVersion === null ? none : String(row.latestVersion)),
  },
];

const create = (
  <>
    <LinkButton to={NEW_FORM_PATH} variant="primary">
      Create form
    </LinkButton>
    <LinkButton to={TEMPLATES_PATH}>Start from a template</LinkButton>
  </>
);

function FormsTable({ status, kind }: { status: Filter; kind: KindFilter }) {
  const { state, retry, more } = usePages(`forms:${status}:${kind}`, (cursor) =>
    readForms(status, kind, cursor),
  );
  const zone = useTenantTimeZone();
  const word = useWording();
  const columns = useMemo(() => columnsIn(zone, word), [zone, word]);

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
    return status === '' && kind === '' ? (
      <EmptyState title="No forms yet" action={<div className="flex gap-2">{create}</div>}>
        <p>
          Create a form from scratch, or start from a template for feedback from the people you
          support.
        </p>
      </EmptyState>
    ) : (
      <EmptyState title="No forms match">
        <p>Choose another status or kind to see more forms.</p>
      </EmptyState>
    );
  }
  return (
    <>
      <DataTable
        caption="Forms, the most recently changed first"
        captionHidden
        columns={columns}
        rows={state.items}
        rowKey={(row) => row.id}
      />
      <ShowMore noun="forms" state={state} onClick={more} />
    </>
  );
}

function FormsList() {
  const [status, setStatus] = useRemembered<Filter>('forms:filter', '');
  const [kind, setKind] = useRemembered<KindFilter>('forms:kind', '');
  const word = useWording();
  const setsRetention = useCan('forms.retention.manage');
  return (
    <FormsPage>
      <PageHeader
        title="Forms"
        description="Surveys, feedback, sign-ups and enquiries that stand on their own. Build one, publish it and read the responses. Application and progress report forms are made with their round, in Programmes."
        actions={
          <>
            {create}
            {setsRetention && <LinkButton to={RETENTION_PATH}>Retention</LinkButton>}
          </>
        }
      />
      <div className="flex flex-wrap gap-4">
        <FormField label="Show" className="max-w-56">
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as Filter);
            }}
          >
            <option value="">All forms</option>
            <option value="draft">Drafts</option>
            <option value="published">Published</option>
          </Select>
        </FormField>
        <FormField label="For" className="max-w-64">
          <Select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as KindFilter);
            }}
          >
            <option value="">Every kind</option>
            {formKinds.map((value) => (
              <option key={value} value={value}>
                {word(kindKeys[value])}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <FormsTable key={`${status}:${kind}`} status={status} kind={kind} />
    </FormsPage>
  );
}

/**
 * The funder's forms, the most recently changed first. Someone who sets how
 * long responses are kept but does not build forms gets that list instead,
 * so the tool's link never opens a page that is not there.
 */
export default function FormsListPage() {
  const builds = useCan('forms.forms.manage');
  const setsRetention = useCan('forms.retention.manage');
  if (!builds && setsRetention) {
    return (
      <FormsPage permission="forms.retention.manage">
        <RetentionList withinForms={false} />
      </FormsPage>
    );
  }
  return <FormsList />;
}
