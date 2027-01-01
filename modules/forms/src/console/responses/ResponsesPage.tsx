// SPDX-License-Identifier: AGPL-3.0-or-later

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Link,
  LoadingState,
  Notice,
  NotFoundPage,
  PageHeader,
  Select,
  Tag,
  useCan,
  useLoad,
  useTenantTimeZone,
  useWording,
  WhenLoaded,
  ClearList,
  useAnnounceFound,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import {
  followUpStates,
  getForm,
  getResponseTotals,
  listFormVersions,
  listResponses,
  placeStates,
  responseViews,
  responseRoutes,
} from '../../contracts/index.ts';
import type { ResponseSummary } from '../../contracts/index.ts';
import { useResponsesExtensions } from '../extensions.tsx';
import { formatMoment } from '../format.ts';
import { FormsPage, orMissing, useParam } from '../Page.tsx';
import { usePages, useRemembered } from '../pages.ts';
import { ShowMore } from '../ShowMore.tsx';
import { FORMS_PATH, formPath, responsePath } from '../paths.ts';
import {
  followUpKeys,
  followUpTones,
  nameOf,
  placeTones,
  placeWords,
  routeWords,
  spamWords,
} from '../words.ts';
import { noFilters, queryOf } from './filters.ts';
import type { Filters } from './filters.ts';
import { Answers } from './Answers.tsx';
import { freeFor } from './places.ts';
import { DownloadResponses } from './Download.tsx';
import { Totals } from './Totals.tsx';
import { Trend } from './Trend.tsx';
import { Watch } from './Watch.tsx';

const viewWords: Record<Filters['view'], string> = {
  received: 'Received',
  without_check: 'Sent without the browser check',
  spam: 'Marked as spam',
};

/** Reading a form's title and versions takes the permission to manage forms, which someone who only reads responses may lack. */
function ifAllowed<T>(read: Promise<T>): Promise<T | undefined> {
  return read.catch((error: unknown) => {
    if (error instanceof ProblemError && error.status === 403) return undefined;
    throw error;
  });
}

async function load(formId: string) {
  const form = await orMissing(ifAllowed(call(getForm, { params: { formId } })));
  if (form === null) return null;
  const [listed, totals] = await Promise.all([
    ifAllowed(call(listFormVersions, { params: { formId } })),
    call(getResponseTotals, { params: { formId }, query: {} }),
  ]);
  return {
    title: form?.title ?? 'Form',
    versions: listed?.versions ?? [],
    followedUp: totals.followUp !== null,
    limit: totals.responseLimit,
    places: totals.places,
  };
}

function StateTag({ response }: { response: ResponseSummary }) {
  if (response.spamReason !== null) {
    return <Tag tone="danger">{`Spam: ${spamWords[response.spamReason]}`}</Tag>;
  }
  return response.sentWithoutCheck ? (
    <Tag tone="warning">Sent without the browser check</Tag>
  ) : (
    <Tag tone="neutral">Received</Tag>
  );
}

const followedUpColumns = (
  word: ReturnType<typeof useWording>,
): readonly Column<ResponseSummary>[] => [
  {
    key: 'followUp',
    header: 'Follow-up',
    cell: (row) => <Tag tone={followUpTones[row.followUp]}>{word(followUpKeys[row.followUp])}</Tag>,
  },
  {
    key: 'assignedTo',
    header: 'Who has it',
    cell: (row) => (row.assignedTo === null ? 'Nobody' : nameOf(row.assignedTo.name)),
  },
];

function ResponseTable({
  formId,
  filters,
  followedUp,
  limited,
  onFound,
}: {
  formId: string;
  filters: Filters;
  followedUp: boolean;
  limited: boolean;
  /** Told what is listed, each time it is read. */
  onFound: (responses: readonly ResponseSummary[]) => void;
}) {
  const word = useWording();
  const zone = useTenantTimeZone();
  const { state, retry, more } = usePages(
    `responses:${formId}:${zone}:${JSON.stringify(filters)}`,
    async (cursor) => {
      const { responses, nextCursor } = await call(listResponses, {
        params: { formId },
        query: {
          view: filters.view,
          ...queryOf(filters, zone),
          ...(filters.place === '' ? {} : { place: filters.place }),
          ...(filters.followUp === '' ? {} : { followUp: filters.followUp }),
          ...(filters.assigned === '' ? {} : { assigned: filters.assigned }),
          ...(cursor === null ? {} : { cursor }),
        },
      });
      return { items: responses, next: nextCursor };
    },
  );
  useEffect(() => {
    if (state.status === 'ready') onFound(state.items);
  }, [state, onFound]);

  const columns: readonly Column<ResponseSummary>[] = [
    {
      key: 'received',
      header: 'Received',
      rowHeader: true,
      cell: (row) => (
        <Link to={responsePath(formId, row.id)}>{formatMoment(row.submittedAt, zone)}</Link>
      ),
    },
    { key: 'version', header: 'Version', align: 'end', cell: (row) => String(row.version) },
    { key: 'route', header: 'How sent', cell: (row) => routeWords[row.route] },
    { key: 'state', header: 'State', cell: (row) => <StateTag response={row} /> },
    ...(limited
      ? [
          {
            key: 'place',
            header: 'Place',
            cell: (row: ResponseSummary) => (
              <Tag tone={placeTones[row.place]}>{placeWords[row.place]}</Tag>
            ),
          },
        ]
      : []),
    ...(followedUp ? followedUpColumns(word) : []),
  ];

  if (state.status === 'loading') return <LoadingState label="Loading responses" />;
  if (state.status === 'failed') {
    return (
      <EmptyState
        title="We could not load the responses"
        action={<Button onClick={retry}>Try again</Button>}
      >
        <p>{state.message}</p>
      </EmptyState>
    );
  }
  if (state.items.length === 0) {
    return (
      <EmptyState title="No responses to show">
        <p>
          Nothing matches these filters. Clear them to see every response, or publish the form and
          share it so people can answer.
        </p>
      </EmptyState>
    );
  }
  return (
    <>
      <DataTable
        caption={
          filters.place === 'waiting'
            ? 'The waiting list, the longest wait first'
            : 'Responses, the newest first'
        }
        captionHidden
        columns={columns}
        rows={state.items}
        rowKey={(row) => row.id}
      />
      <ShowMore noun="responses" state={state} onClick={more} />
    </>
  );
}

function Responses({ formId }: { formId: string }) {
  const { state, retry } = useLoad(load, formId);
  const [filters, setFilters] = useRemembered<Filters>(`responses:${formId}`, noFilters);
  const word = useWording();
  const canDownload = useCan('forms.responses.export');
  const extensions = useResponsesExtensions();
  // The table starts again with each filter, so what it found is said from here.
  const [found, setFound] = useState<readonly ResponseSummary[] | null>(null);
  useAnnounceFound(
    found,
    JSON.stringify(filters),
    found &&
      (found.length === 0
        ? 'No responses to show'
        : `${formatNumber(found.length)} ${found.length === 1 ? 'response' : 'responses'} shown`),
  );
  const set = (change: Partial<Filters>) => {
    setFilters({ ...filters, ...change });
  };

  // The view, the places, and who follows up what, narrow the list only: the counts are of every response received.
  const counted: Filters = { ...filters, view: 'received', place: '', followUp: '', assigned: '' };

  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Responses" />}
      <WhenLoaded state={state} label="Loading responses" retry={retry}>
        {(loaded) =>
          loaded === null ? (
            <NotFoundPage />
          ) : (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Forms', to: FORMS_PATH },
                  { label: loaded.title, to: formPath(formId) },
                  { label: 'Responses' },
                ]}
                title="Responses"
                description="Staff see only the answers the form allows them to read. Marking a response as spam keeps it but leaves it out of lists, exports and reports."
                actions={
                  canDownload && (
                    <DownloadResponses
                      formId={formId}
                      title={loaded.title}
                      filters={filters}
                      followedUp={loaded.followedUp}
                      limited={loaded.places !== null}
                    />
                  )
                }
              />
              {freeFor(loaded) > 0 && (
                <Notice
                  tone="info"
                  title={`${formatNumber(freeFor(loaded))} ${freeFor(loaded) === 1 ? 'place is' : 'places are'} free for people on the waiting list`}
                >
                  <p>Open a response to give that person a place. We email them.</p>
                  <div className="mt-2">
                    <Button
                      onClick={() => {
                        setFilters({ ...noFilters, place: 'waiting' });
                      }}
                    >
                      Show the waiting list
                    </Button>
                  </div>
                </Notice>
              )}
              <Watch formId={formId} />
              <form
                aria-label="Filter responses"
                className="flex flex-wrap items-end gap-x-4 gap-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                }}
              >
                <FormField label="Show">
                  <Select
                    value={filters.view}
                    onChange={(event) => {
                      set({ view: event.target.value as Filters['view'] });
                    }}
                  >
                    {responseViews.map((view) => (
                      <option key={view} value={view}>
                        {viewWords[view]}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="How sent">
                  <Select
                    value={filters.route}
                    onChange={(event) => {
                      set({ route: event.target.value as Filters['route'] });
                    }}
                  >
                    <option value="">Either way</option>
                    {responseRoutes.map((route) => (
                      <option key={route} value={route}>
                        {routeWords[route]}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Version">
                  <Select
                    value={filters.versionId}
                    onChange={(event) => {
                      set({ versionId: event.target.value });
                    }}
                  >
                    <option value="">Every version</option>
                    {loaded.versions.map(({ id, version }) => (
                      <option key={id} value={id}>
                        {`Version ${String(version)}`}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="From">
                  <Input
                    type="date"
                    value={filters.from}
                    onChange={(event) => {
                      set({ from: event.target.value });
                    }}
                  />
                </FormField>
                <FormField label="To">
                  <Input
                    type="date"
                    value={filters.to}
                    onChange={(event) => {
                      set({ to: event.target.value });
                    }}
                  />
                </FormField>
                {loaded.places !== null && (
                  <FormField label="Place">
                    <Select
                      value={filters.place}
                      onChange={(event) => {
                        set({ place: event.target.value as Filters['place'] });
                      }}
                    >
                      <option value="">Any</option>
                      {placeStates.map((place) => (
                        <option key={place} value={place}>
                          {placeWords[place]}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                )}
                {loaded.followedUp && (
                  <>
                    <FormField label="Follow-up">
                      <Select
                        value={filters.followUp}
                        onChange={(event) => {
                          set({ followUp: event.target.value as Filters['followUp'] });
                        }}
                      >
                        <option value="">Any</option>
                        {followUpStates.map((state) => (
                          <option key={state} value={state}>
                            {word(followUpKeys[state])}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField label="Who has it">
                      <Select
                        value={filters.assigned}
                        onChange={(event) => {
                          set({ assigned: event.target.value as Filters['assigned'] });
                        }}
                      >
                        <option value="">Anyone or nobody</option>
                        <option value="me">Me</option>
                        <option value="nobody">Nobody</option>
                      </Select>
                    </FormField>
                  </>
                )}
                <ClearList
                  onClear={() => {
                    setFilters(noFilters);
                  }}
                />
              </form>
              <Totals formId={formId} filters={counted} />
              <Trend formId={formId} filters={counted} />
              <Answers formId={formId} filters={counted} />
              {extensions.map(({ key, Panels }) => (
                <Panels key={key} formId={formId} />
              ))}
              <h2 className="text-lg font-semibold text-ink">Each response</h2>
              <ResponseTable
                key={JSON.stringify(filters)}
                formId={formId}
                filters={filters}
                followedUp={loaded.followedUp}
                limited={loaded.places !== null}
                onFound={setFound}
              />
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function ResponsesPage() {
  return (
    <FormsPage permission="forms.responses.read">
      <Responses formId={useParam('formId')} />
    </FormsPage>
  );
}
