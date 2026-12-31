// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Due diligence on an organisation's record in CRM (issue 177): each check
// this funder keeps on it, what it found and how old it is, so a stale or
// missing check shows before anyone relies on it. Register lookups, the
// newest sanctions screening, possible matches still to decide and the latest
// monitoring visit each show only to a member who may read them. Nothing here
// says a match is a sanction: a member decides on the match's own page. A
// member who may run screening can start it here; the worker screens and the
// panel shows the run as under way until it is done.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  Link,
  Panel,
  Tag,
  asProblem,
  useCan,
  useLoad,
  useWording,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { useState, type ReactNode } from 'react';

import { listScreeningRuns, startScreeningRun } from '../contracts/index.ts';
import type { RiskRating, ScreeningRun } from '../contracts/index.ts';
import { loadLookups, loadMatches, loadOrganisationRisk, loadVisits } from './loaders.ts';
import { MATCHES_PATH, organisationLookupsPath, visitPath } from './paths.ts';
import {
  age,
  isStale,
  ratingTones,
  registryWords,
  statusTone,
  statusWords,
  visitTypeWords,
} from './words.ts';

export interface OrganisationChecksProps {
  organisationId: string;
}

/** Which reads the member may make, as a key, so the panel reads again only when that changes. */
interface Reads {
  organisationId: string;
  lookups: boolean;
  screening: boolean;
  visits: boolean;
  risk: boolean;
}

interface Row {
  key: string;
  check: string;
  result: ReactNode;
  /** How long ago, or null when it has never been done. */
  age: string | null;
  to?: string;
}

const optional = <T,>(allowed: boolean, read: () => Promise<T>): Promise<T | null> =>
  allowed ? read().catch(() => null) : Promise.resolve(null);

const runWords: Readonly<Record<ScreeningRun['status'], { text: string; tone: TagTone }>> = {
  queued: { text: 'Under way', tone: 'info' },
  completed: { text: 'Done', tone: 'success' },
  stale_list: { text: 'List out of date', tone: 'warning' },
  no_list: { text: 'No list loaded', tone: 'warning' },
  failed: { text: 'Failed', tone: 'danger' },
};

async function loadChecks(key: string): Promise<readonly Row[]> {
  const { names: ratingNames, ...reads } = JSON.parse(key) as Reads & {
    names: Record<RiskRating, string>;
  };
  const { organisationId } = reads;
  const [lookups, runs, matches, visits] = await Promise.all([
    optional(reads.lookups, () => loadLookups(organisationId)),
    optional(reads.screening, () =>
      call(listScreeningRuns, { params: { partyId: organisationId } }),
    ),
    optional(reads.screening, () => loadMatches({ status: 'open', partyId: organisationId })),
    optional(reads.visits, () => loadVisits({ organisationId })),
  ]);
  const risk = await optional(reads.risk, () => loadOrganisationRisk(organisationId));
  const rows: Row[] = [];

  if (risk !== null) {
    const flagged = new Set([
      ...risk.signals.filter(({ raised }) => raised).map(({ kind }) => kind),
      ...risk.applications.flatMap(({ raised }) => raised),
    ]).size;
    rows.push({
      key: 'risk',
      check: 'Risk rating',
      result: (
        <span className="flex flex-wrap items-center gap-2">
          {risk.rating === null ? (
            <Tag tone="warning">Not rated</Tag>
          ) : (
            <Tag tone={ratingTones[risk.rating.rating]}>{ratingNames[risk.rating.rating]}</Tag>
          )}
          <span className="text-sm text-muted">
            {flagged === 0
              ? 'No signals flagged'
              : `${String(flagged)} ${flagged === 1 ? 'signal' : 'signals'} flagged`}
          </span>
        </span>
      ),
      age: risk.rating === null ? null : age(risk.rating.ratedAt),
      to: organisationLookupsPath(organisationId),
    });
  }

  for (const snapshot of lookups?.snapshots ?? []) {
    const status = snapshot.details?.status;
    const stale = isStale(snapshot.fetchedAt);
    rows.push({
      key: `lookup-${snapshot.id}`,
      check: `${registryWords[snapshot.registry]} ${snapshot.identifier}`,
      result:
        snapshot.outcome === 'not_found' ? (
          <Tag tone="danger">Not on the register</Tag>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <Tag tone={statusTone(status)}>
              {status === undefined ? 'Found' : statusWords[status]}
            </Tag>
            {snapshot.details?.accountsOverdue === true && (
              <Tag tone="warning">Accounts overdue</Tag>
            )}
            {stale && <Tag tone="warning">Out of date</Tag>}
          </span>
        ),
      age: age(snapshot.fetchedAt),
      to: organisationLookupsPath(organisationId),
    });
  }
  if (lookups !== null && lookups.snapshots.length === 0) {
    rows.push({
      key: 'lookup-none',
      check: 'Register lookup',
      result: <Tag tone="warning">Never looked up</Tag>,
      age: null,
      to: organisationLookupsPath(organisationId),
    });
  }

  if (runs !== null) {
    const [newest] = runs.runs;
    if (newest === undefined) {
      rows.push({
        key: 'screening-none',
        check: 'Sanctions screening',
        result: <Tag tone="warning">Never screened</Tag>,
        age: null,
      });
    } else {
      const { open, needsInformation, confirmed, cleared } = runs.matches;
      const ran = runWords[newest.status];
      // What a person decided counts for more than the run: a finished one is not good news here.
      const words =
        confirmed > 0 && ran.tone === 'success' ? ({ ...ran, tone: 'neutral' } as const) : ran;
      const found = [
        ...(open === 0 ? [] : [`${String(open)} possible ${open === 1 ? 'match' : 'matches'}`]),
        ...(cleared === 0
          ? []
          : [`${String(cleared)} ${cleared === 1 ? 'match' : 'matches'} cleared`]),
      ];
      rows.push({
        key: `screening-${newest.id}`,
        check: 'Sanctions screening',
        result: (
          <span className="flex flex-wrap items-center gap-2">
            <Tag tone={words.tone}>{words.text}</Tag>
            {confirmed > 0 && (
              <Tag tone="danger">
                {`${String(confirmed)} confirmed ${confirmed === 1 ? 'match' : 'matches'}`}
              </Tag>
            )}
            {needsInformation > 0 && (
              <Tag tone="warning">
                {`${String(needsInformation)} ${needsInformation === 1 ? 'match needs' : 'matches need'} more information`}
              </Tag>
            )}
            {newest.status === 'completed' && (
              <span className="text-sm text-muted">
                {[
                  `${String(newest.namesScreened)} ${newest.namesScreened === 1 ? 'name' : 'names'}`,
                  ...(found.length === 0 && confirmed + needsInformation === 0
                    ? ['no possible matches']
                    : found),
                ].join(', ')}
              </span>
            )}
            {isStale(newest.startedAt) && <Tag tone="warning">Out of date</Tag>}
          </span>
        ),
        age: age(newest.completedAt ?? newest.startedAt),
        ...(confirmed + needsInformation + cleared === 0 ? {} : { to: MATCHES_PATH }),
      });
    }
  }

  if (matches !== null && matches.matches.length > 0) {
    const open = matches.matches.length;
    const oldest = matches.matches[0];
    rows.push({
      key: 'matches-open',
      check: 'Possible matches',
      result: (
        <Tag tone="danger">
          {`${matches.nextCursor === null ? String(open) : `${String(open)}+`} to decide`}
        </Tag>
      ),
      age: oldest === undefined ? null : age(oldest.raisedAt),
      to: MATCHES_PATH,
    });
  }

  if (visits !== null) {
    const [latest] = visits.visits;
    rows.push(
      latest === undefined
        ? {
            key: 'visit-none',
            check: 'Monitoring visit',
            result: <span className="text-muted">None recorded</span>,
            age: null,
          }
        : {
            key: `visit-${latest.id}`,
            check: 'Monitoring visit',
            result: (
              <span className="flex flex-wrap items-center gap-2">
                <span>{visitTypeWords[latest.type]}</span>
                {latest.openFollowUps > 0 && (
                  <Tag tone="warning">{`${String(latest.openFollowUps)} follow-up${latest.openFollowUps === 1 ? '' : 's'} open`}</Tag>
                )}
              </span>
            ),
            age: age(`${latest.visitedOn}T12:00:00Z`),
            to: visitPath(latest.id),
          },
    );
  }
  return rows;
}

const columns: readonly Column<Row>[] = [
  {
    key: 'check',
    header: 'Check',
    rowHeader: true,
    cell: (row) => (row.to === undefined ? row.check : <Link to={row.to}>{row.check}</Link>),
  },
  { key: 'result', header: 'Result', cell: (row) => row.result },
  {
    key: 'age',
    header: 'How old',
    cell: (row) =>
      row.age === null ? (
        <span className="text-muted">Never</span>
      ) : row.age === 'Today' ? (
        'Today'
      ) : (
        `${row.age} ago`
      ),
  },
];

/** The due diligence this funder keeps on an organisation, with each check's age. */
export function OrganisationChecksPanel({ organisationId }: OrganisationChecksProps) {
  const reads: Reads = {
    organisationId,
    lookups: useCan('assure.lookup.read'),
    screening: useCan('assure.screening.read'),
    visits: useCan('assure.visits.manage'),
    risk: useCan('assure.checklists.complete'),
  };
  return <CheckRows title="Due diligence" reads={reads} />;
}

/**
 * The organisation's sanctions screening alone, for its own Due Diligence
 * page: a member who may screen may not be able to open its CRM record.
 */
export function ScreeningPanel({ organisationId }: OrganisationChecksProps) {
  const reads: Reads = {
    organisationId,
    lookups: false,
    screening: useCan('assure.screening.read'),
    visits: false,
    risk: false,
  };
  return <CheckRows title="Sanctions screening" reads={reads} />;
}

function CheckRows({ title, reads }: { title: string; reads: Reads }) {
  const { organisationId } = reads;
  const words = useWording();
  const names = { low: words('risk.low'), medium: words('risk.medium'), high: words('risk.high') };
  const canScreen = useCan('assure.screening.run') && reads.screening;
  const [screening, setScreening] = useState<'idle' | 'busy' | 'started'>('idle');
  const [failed, setFailed] = useState<string | null>(null);
  const { state, retry } = useLoad(loadChecks, JSON.stringify({ ...reads, names }));
  if (state.status !== 'ready' || state.value.length === 0) return null;

  function screenNow() {
    setScreening('busy');
    setFailed(null);
    call(startScreeningRun, { params: { partyId: organisationId } }).then(
      () => {
        setScreening('started');
        retry();
      },
      (error: unknown) => {
        setScreening('idle');
        setFailed(asProblem(error)?.detail ?? 'Screening could not be started. Try again.');
      },
    );
  }

  return (
    <Panel
      title={title}
      actions={
        reads.lookups || canScreen ? (
          <span className="flex flex-wrap items-center gap-3">
            {canScreen && (
              <Button onClick={screenNow} disabled={screening === 'busy'}>
                {screening === 'busy' ? 'Starting screening' : 'Screen now'}
              </Button>
            )}
            {reads.lookups && (
              <Link to={organisationLookupsPath(organisationId)}>Registry details</Link>
            )}
          </span>
        ) : undefined
      }
    >
      <p role="status" className={screening === 'started' ? 'text-body text-muted' : 'sr-only'}>
        {screening === 'started'
          ? 'Screening has started. The result shows here once it has finished; check back in a minute.'
          : ''}
      </p>
      {failed !== null && (
        <p role="alert" className="text-danger">
          {failed}
        </p>
      )}
      <DataTable
        caption={`${title} checks on this organisation`}
        captionHidden
        columns={columns}
        rows={state.value}
        rowKey={(row) => row.key}
      />
    </Panel>
  );
}
