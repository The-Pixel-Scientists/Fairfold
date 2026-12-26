// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation's due diligence (issue 336): whose it is, its risk, its
// sanctions screening, the checks kept on its applications, its monitoring
// visits and what the registers say. Each part shows only to a member who may read it; a member
// who may read the registers and nothing else sees those under the page's
// own title, as the registers do not name the organisation.

import {
  DataTable,
  Link,
  NotFoundPage,
  PageHeader,
  Panel,
  Tag,
  WhenLoaded,
  buttonClassName,
  useCan,
  useLoad,
  useRecordTitle,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { todayIn } from '@pixel-scientists/domain/platform';
import { useMemo } from 'react';

import type { CheckQueue } from '../contracts/index.ts';
import { Gate, useParam } from './Gate.tsx';
import { loadOrganisationRecord } from './loaders.ts';
import { ScreeningPanel } from './OrganisationChecks.tsx';
import { applicationPath, NEW_VISIT_PATH, visitPath, ASSURE_PATH } from './paths.ts';
import { RegistryPanel } from './RegistryPanel.tsx';
import { OrganisationRiskPanel } from './risk/RiskPanel.tsx';
import { age, checkStatusWords, formatDay, untilWords, visitTypeWords } from './words.ts';

type Loaded = Exclude<Awaited<ReturnType<typeof loadOrganisationRecord>>, { state: 'not_found' }>;
type Check = CheckQueue['checks'][number];
type Visit = NonNullable<Loaded['visits']>['visits'][number];

/** The page's title for a member who may read the registers and nothing else. */
const UNNAMED = 'Registry details';

const checkColumns: readonly Column<Check>[] = [
  {
    key: 'checklist',
    header: 'Checklist',
    rowHeader: true,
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
    cell: (check) => {
      const ago = age(check.savedAt);
      return ago === 'Today' ? 'Today' : `${ago} ago`;
    },
  },
  {
    key: 'expires',
    header: 'Runs out',
    cell: (check) =>
      check.expiresOn === null ? (
        <span className="text-muted">{check.completedAt === null ? 'Not finished' : 'Never'}</span>
      ) : (
        formatDay(check.expiresOn)
      ),
  },
];

function ChecksPanel({ queue }: { queue: CheckQueue }) {
  const { counts } = queue;
  const due = counts.expired + counts.expiring;
  return (
    <Panel title="Checks">
      <div className="flex flex-col gap-3">
        <p className="text-body text-muted">
          {queue.checks.length === 0
            ? 'No checks saved on its applications yet.'
            : due === 0
              ? 'Every check here is in date or still in progress.'
              : `${String(due)} ${due === 1 ? 'check has' : 'checks have'} run out or soon will. Renew ${due === 1 ? 'it' : 'them'} first.`}
        </p>
        {queue.checks.length > 0 && (
          <DataTable
            caption="This organisation's checks, those running out first"
            captionHidden
            columns={checkColumns}
            rows={queue.checks}
            rowKey={(check) => `${check.applicationId}-${check.checklistId}`}
          />
        )}
      </div>
    </Panel>
  );
}

function VisitItem({ visit, today }: { visit: Visit; today: string }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-divider p-3">
      <span className="flex min-w-0 flex-col gap-1">
        <Link to={visitPath(visit.id)} className="font-medium">
          {formatDay(visit.visitedOn)}
        </Link>
        <span className="text-sm text-muted">{visitTypeWords[visit.type]}</span>
      </span>
      {visit.planned ? (
        <span className="flex flex-wrap items-baseline gap-2">
          <Tag tone="info">Planned</Tag>
          <span className="text-muted">{untilWords(today, visit.visitedOn)}</span>
        </span>
      ) : (
        <span className="text-muted">
          {visit.openFollowUps === 0
            ? 'No open follow-ups'
            : `${String(visit.openFollowUps)} open ${visit.openFollowUps === 1 ? 'follow-up' : 'follow-ups'}`}
        </span>
      )}
    </li>
  );
}

function VisitsPanel({ page }: { page: NonNullable<Loaded['visits']> }) {
  const today = todayIn(useTenantTimeZone());
  // Booked visits lead, soonest first; the ones made follow, newest first as the list reads.
  const planned = page.visits.filter((visit) => visit.planned).toReversed();
  const made = page.visits.filter((visit) => !visit.planned);
  return (
    <Panel title="Visits">
      <div className="flex flex-col gap-3">
        {page.visits.length === 0 ? (
          <p className="text-body text-muted">No monitoring visits recorded yet.</p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="Visits, those booked first">
            {[...planned, ...made].map((visit) => (
              <VisitItem key={visit.id} visit={visit} today={today} />
            ))}
          </ul>
        )}
        {page.nextCursor !== null && (
          <p className="text-body text-muted">
            {`Showing the latest ${String(page.visits.length)} visits.`}
          </p>
        )}
        <div>
          <Link to={NEW_VISIT_PATH} className={buttonClassName('secondary')}>
            Record a visit
          </Link>
        </div>
      </div>
    </Panel>
  );
}

function nameOf(record: Loaded): string | null {
  return (
    record.risk?.organisationName ??
    record.checks?.checks[0]?.organisationName ??
    record.visits?.visits[0]?.organisationName ??
    null
  );
}

function Record({ organisationId, record }: { organisationId: string; record: Loaded }) {
  const lookups = useCan('assure.lookup.read');
  const name = nameOf(record);
  useRecordTitle(name);
  return (
    <>
      <PageHeader
        title={name ?? UNNAMED}
        breadcrumbs={[{ label: 'Due diligence', to: ASSURE_PATH }, { label: name ?? UNNAMED }]}
        description={
          name === null
            ? 'What the charity and company registers say about this organisation.'
            : 'Due diligence on this organisation: its risk, screening, checks, visits and what the registers say.'
        }
      />
      {record.risk !== null && (
        <OrganisationRiskPanel organisationId={organisationId} read={record.risk} />
      )}
      <ScreeningPanel organisationId={organisationId} />
      {record.checks !== null && <ChecksPanel queue={record.checks} />}
      {record.visits !== null && <VisitsPanel page={record.visits} />}
      {lookups && <RegistryPanel organisationId={organisationId} />}
    </>
  );
}

function Screen({ organisationId }: { organisationId: string }) {
  const checks = useCan('assure.checklists.complete');
  const visits = useCan('assure.visits.manage');
  const load = useMemo(
    () => () => loadOrganisationRecord(organisationId, { checks, visits }),
    [organisationId, checks, visits],
  );
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading the organisation" retry={retry}>
      {(record) =>
        'state' in record ? (
          <NotFoundPage />
        ) : (
          <Record organisationId={organisationId} record={record} />
        )
      }
    </WhenLoaded>
  );
}

export default function OrganisationLookupsPage() {
  const organisationId = useParam('organisationId');
  return (
    <Gate permission={['assure.lookup.read', 'assure.checklists.complete']}>
      <Screen organisationId={organisationId} />
    </Gate>
  );
}
