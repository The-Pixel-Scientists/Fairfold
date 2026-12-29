// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The check queue (issue 186): every saved checklist across applications,
// by how far it has got and how old it is, with the ones that have run out
// or soon will at the top. A check runs out when the funder's rules say a
// finished one stays good for so many months; saving its answers again
// renews it.

import { csvDay } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Stats,
  Tag,
  WhenLoaded,
  useLoad,
  useListView,
  useLocation,
  useTenantTimeZone,
  useWording,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { checkStatuses } from '../../contracts/index.ts';
import type { CheckQueue, CheckStatus } from '../../contracts/index.ts';
import { Gate } from '../Gate.tsx';
import { loadCheckQueue } from '../loaders.ts';
import { applicationPath, organisationLookupsPath } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import { age, checkStatusWords, formatDay, ratingTones } from '../words.ts';

type Check = CheckQueue['checks'][number];

const load = () => loadCheckQueue();

/**
 * The checks at one stage, asked of the server: the queue it answers holds
 * only the first few hundred, so the rest of a stage are not in the rows
 * the page has. Nothing where no stage is asked for.
 */
const loadStage = (status: CheckStatus | ''): Promise<CheckQueue | null> =>
  status === '' ? Promise.resolve(null) : loadCheckQueue(status);

/** The stage chosen in "Where it stands", which the list keeps in the address. */
function stageIn(search: string): CheckStatus | '' {
  const value = new URLSearchParams(search).get('status');
  return checkStatuses.find((status) => status === value) ?? '';
}

function Queue({ queue }: { queue: CheckQueue }) {
  const words = useWording();
  const { counts } = queue;
  // A whole queue is narrowed here; one cut short is asked again for the stage chosen.
  const stage = stageIn(useLocation().search);
  const asked = queue.truncated ? stage : '';
  const { state: narrowed } = useLoad(loadStage, asked);
  const listed =
    asked !== '' && narrowed.status === 'ready' && narrowed.value !== null ? narrowed.value : queue;
  const columns: readonly Column<Check>[] = [
    {
      key: 'organisation',
      header: 'Organisation',
      rowHeader: true,
      sortable: true,
      cell: (check) => (
        <span className="flex flex-col gap-1">
          <Link to={organisationLookupsPath(check.organisationId)}>{check.organisationName}</Link>
          {check.rating !== null && (
            <span>
              <Tag tone={ratingTones[check.rating]}>{words(`risk.${check.rating}`)}</Tag>
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'checklist',
      header: 'Checklist',
      sortable: true,
      cell: (check) => <Link to={applicationPath(check.applicationId)}>{check.checklistName}</Link>,
    },
    {
      key: 'status',
      header: 'Where it stands',
      cell: (check) => (
        <Tag tone={checkStatusWords[check.status].tone}>{checkStatusWords[check.status].text}</Tag>
      ),
    },
    {
      key: 'saved',
      header: 'Last saved',
      sortable: true,
      cell: (check) => {
        const ago = age(check.savedAt);
        return ago === 'Today' ? 'Today' : `${ago} ago`;
      },
    },
    {
      key: 'expires',
      header: 'Runs out',
      sortable: true,
      cell: (check) =>
        check.expiresOn === null ? (
          <span className="text-muted">
            {check.completedAt === null ? 'Not finished' : 'Never'}
          </span>
        ) : (
          formatDay(check.expiresOn)
        ),
    },
  ];

  const timeZone = useTenantTimeZone();
  const view = useListView({
    list: 'due_diligence_checks',
    noun: { one: 'check', other: 'checks' },
    fileName: 'due-diligence-checks',
    rows: listed.checks,
    search: {
      label: 'Organisation or checklist',
      text: (check) => `${check.organisationName} ${check.checklistName}`,
    },
    filters: [
      {
        key: 'status',
        label: 'Where it stands',
        all: 'Any',
        options: (['expired', 'expiring', 'in_progress', 'complete'] as const).map((value) => ({
          value,
          label: checkStatusWords[value].text,
        })),
        matches: (check, value) => check.status === value,
      },
      {
        key: 'rating',
        label: 'Rating',
        all: 'Any rating',
        options: [
          ...(['high', 'medium', 'low'] as const).map((value) => ({
            value,
            label: words(`risk.${value}`),
          })),
          { value: 'none', label: 'Not rated' },
        ],
        matches: (check, value) => (check.rating ?? 'none') === value,
      },
    ],
    sorts: {
      organisation: (check) => check.organisationName,
      checklist: (check) => check.checklistName,
      saved: (check) => check.savedAt,
      expires: (check) => check.expiresOn ?? '9999-12-31',
    },
    csv: [
      { header: 'Organisation', value: (check) => check.organisationName },
      { header: 'Checklist', value: (check) => check.checklistName },
      { header: 'Where it stands', value: (check) => checkStatusWords[check.status].text },
      { header: 'Last saved', value: (check) => csvDay(check.savedAt, timeZone) },
      { header: 'Runs out', value: (check) => check.expiresOn ?? '' },
      {
        header: 'Rating',
        value: (check) => (check.rating === null ? '' : words(`risk.${check.rating}`)),
      },
    ],
  });

  const next = queue.checks.find(({ status }) => status === 'expired' || status === 'expiring');

  return (
    <div className="flex flex-col gap-stack">
      <Stats
        label="Checks by where they stand"
        items={[
          {
            label: 'Run out',
            value: String(counts.expired),
            detail: counts.expired === 0 ? 'Nothing to renew.' : 'Renew these first.',
          },
          { label: 'Run out soon', value: String(counts.expiring) },
          { label: 'In progress', value: String(counts.in_progress) },
          { label: 'Complete', value: String(counts.complete) },
        ]}
      />
      {next !== undefined && (
        <p className="text-body text-ink">
          Next: renew the {next.checklistName} check for{' '}
          <Link to={applicationPath(next.applicationId)}>{next.organisationName}</Link>
          {next.expiresOn === null ? '.' : `, which runs out on ${formatDay(next.expiresOn)}.`}
        </p>
      )}
      {listed.truncated && (
        <p className="text-body text-muted">
          {listed === queue
            ? `Showing the first ${String(queue.checks.length)} checks. Choose one under “Where it stands” to see the rest of those.`
            : `Showing the first ${String(listed.checks.length)} of these checks, those running out first.`}
        </p>
      )}
      <section className="flex flex-col gap-3">
        {queue.checks.length > 0 && view.toolbar}
        <DataTable
          caption="Due diligence checks, those running out first"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={(check) => `${check.applicationId}-${check.checklistId}`}
          sort={view.sort}
          onSortChange={view.onSortChange}
          empty={
            queue.checks.length === 0 ? (
              <EmptyState title="No checks yet" headingLevel="h2">
                <p>
                  Once a colleague saves answers to a checklist on an application, it shows here.
                </p>
              </EmptyState>
            ) : (
              <p className="text-body text-muted">No checks match.</p>
            )
          }
        />
        {view.pager}
      </section>
    </div>
  );
}

function Loaded() {
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading the checks" retry={retry}>
      {(queue) => <Queue queue={queue} />}
    </WhenLoaded>
  );
}

/** Every saved check across applications. */
export default function ChecksPage() {
  return (
    <Gate permission="assure.checklists.complete">
      <PageHeader
        title="Checks"
        description="Every checklist your team has started on an application, with those that have run out or soon will first."
      >
        <SectionNav />
      </PageHeader>
      <Loaded />
    </Gate>
  );
}
