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
  useAnnounce,
  useCan,
  useTenantTimeZone,
  useWording,
} from '@pixel-scientists/ui';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import type { Column } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { formKinds, listForms } from '../../contracts/index.ts';
import type { FormKind, formViews } from '../../contracts/index.ts';
import { formatMoment } from '../format.ts';
import { FormsPage, LinkButton, FormsSections } from '../Page.tsx';
import { usePages, useRemembered } from '../pages.ts';
import { ShowMore } from '../ShowMore.tsx';
import { formPath, NEW_FORM_PATH, responsesPath, TEMPLATES_PATH } from '../paths.ts';
import { RetentionList } from '../retention/RetentionListPage.tsx';
import { kindKeys, respondentWords, standingOf, standingTones, standingWords } from '../words.ts';

type Row = Awaited<ReturnType<typeof readForms>>['items'][number];

type Filter = '' | (typeof formViews)[number];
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

const columnsIn = (zone: string, word: ReturnType<typeof useWording>): readonly Column<Row>[] => [
  {
    key: 'title',
    header: 'Form',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 max-w-96 wrap-anywhere whitespace-normal">
        <Link to={formPath(row.id)}>{row.title}</Link>
      </span>
    ),
  },
  {
    key: 'kind',
    header: 'For',
    cell: (row) => <Wraps>{word(kindKeys[row.kind])}</Wraps>,
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => {
      const standing = standingOf(row, row.placesTaken);
      return <Tag tone={standingTones[standing]}>{standingWords[standing]}</Tag>;
    },
  },
  {
    key: 'who',
    header: 'Who answers',
    cell: (row) => <Wraps>{respondentWords[row.respondents]}</Wraps>,
  },
  {
    key: 'opens',
    header: 'Opens',
    cell: (row) => (row.opensAt === null ? none : <Wraps>{formatMoment(row.opensAt, zone)}</Wraps>),
  },
  {
    key: 'closes',
    header: 'Closes',
    cell: (row) =>
      row.closesAt === null ? none : <Wraps>{formatMoment(row.closesAt, zone)}</Wraps>,
  },
  {
    key: 'responses',
    header: 'Responses',
    align: 'end',
    cell: (row) => (
      <>
        {row.responses === 0 ? (
          '0'
        ) : (
          <Link to={responsesPath(row.id)} aria-label={responsesLabel(row)}>
            {formatNumber(row.responses)}
          </Link>
        )}
        {row.responseLimit !== null && (
          <span className="block text-sm whitespace-nowrap text-muted">
            {row.placesTaken === row.responses
              ? `of ${formatNumber(row.responseLimit)} places`
              : `${formatNumber(row.placesTaken)} of ${formatNumber(row.responseLimit)} places`}
          </span>
        )}
        {row.waiting > 0 && (
          <span className="block text-sm whitespace-nowrap text-muted">
            {`${formatNumber(row.waiting)} waiting`}
          </span>
        )}
      </>
    ),
  },
  {
    key: 'followUp',
    header: 'To follow up',
    align: 'end',
    cell: (row) => (row.toFollowUp === null ? none : formatNumber(row.toFollowUp)),
  },
];

/** A cell whose words may wrap, so the list fits a laptop screen without scrolling sideways. */
function Wraps({ children }: { children: ReactNode }) {
  return (
    <span className="block min-w-24 max-w-40 wrap-anywhere whitespace-normal">{children}</span>
  );
}

/** The first filter, where focus goes when the filters are cleared. */
const SHOW_ID = 'forms-show';

const responsesLabel = (row: Row) =>
  `${formatNumber(row.responses)} ${row.responses === 1 ? 'response' : 'responses'} to ${row.title}`;

const create = (
  <>
    <LinkButton to={NEW_FORM_PATH} variant="primary">
      Create form
    </LinkButton>
    <LinkButton to={TEMPLATES_PATH}>Start from a template</LinkButton>
  </>
);

function FormsTable({
  status,
  kind,
  onClear,
}: {
  status: Filter;
  kind: KindFilter;
  /** Takes both filters off, from a list they have emptied. */
  onClear: () => void;
}) {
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
      // The filters are remembered, so the way back to the whole list is here too.
      <EmptyState title="No forms match" action={<Button onClick={onClear}>Clear filters</Button>}>
        <p>
          {status === 'archived' && kind === ''
            ? 'No form has been archived. You can archive one in its settings when you have finished with it.'
            : 'Choose another status or kind to see more forms, or clear the filters to see them all.'}
        </p>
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
  const announce = useAnnounce();
  return (
    <FormsPage>
      <PageHeader
        title="Forms"
        description="Surveys, feedback, sign-ups and enquiries that stand on their own. Build one, publish it and read the responses. Application and progress report forms are made with their round, in Programmes."
        actions={
          <LinkButton to={NEW_FORM_PATH} variant="primary">
            Create form
          </LinkButton>
        }
      >
        <FormsSections />
      </PageHeader>
      <div className="flex flex-wrap gap-4">
        <FormField label="Show" id={SHOW_ID} className="max-w-56">
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as Filter);
            }}
          >
            <option value="">All but archived</option>
            <option value="draft">Drafts</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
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
      <FormsTable
        key={`${status}:${kind}`}
        status={status}
        kind={kind}
        onClear={() => {
          setStatus('');
          setKind('');
          announce('Filters cleared.');
          // The button goes with the empty list, so focus moves to the first filter.
          document.getElementById(SHOW_ID)?.focus();
        }}
      />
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
