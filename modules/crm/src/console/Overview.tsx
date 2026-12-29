// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, Stats, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useCallback, useId } from 'react';
import type { ReactNode } from 'react';
import { numberFormatOf } from '@pixel-scientists/domain/platform';

import type { CrmOverview } from '../contracts/index.ts';
import { CHANGES_PATH } from './changes/api.ts';
import { loadOverview } from './loaders.ts';
import {
  LISTS_PATH,
  listPath,
  organisationPath,
  personPath,
  SEGMENTS_PATH,
  segmentPath,
} from './paths.ts';
import { formatMoment, kindWords } from './words.ts';

const count = numberFormatOf();

function Panel({
  title,
  more,
  empty,
  children,
}: {
  title: string;
  more?: ReactNode;
  empty: string;
  children: readonly ReactNode[];
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-divider bg-surface p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="text-lg font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {more}
      </div>
      {children.length === 0 ? (
        <p className="text-body text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">{children}</ul>
      )}
    </section>
  );
}

function Row({ to, name, detail }: { to: string; name: string; detail: string }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
      <Link to={to} className="min-w-0 break-words font-medium">
        {name}
      </Link>
      <span className="text-sm text-muted">{detail}</span>
    </li>
  );
}

function Figures({ overview, pending }: { overview: CrmOverview; pending: number | null }) {
  return (
    <Stats
      label="Records at a glance"
      items={[
        {
          label: 'Organisations',
          value: count.format(overview.organisations),
          detail: 'Active records',
        },
        { label: 'People', value: count.format(overview.people), detail: 'Active records' },
        ...(pending === null
          ? []
          : [
              {
                label: 'Organisation changes waiting',
                value: count.format(pending),
                detail:
                  pending === 0 ? (
                    'Nothing to review'
                  ) : (
                    <Link to={CHANGES_PATH}>Review the changes</Link>
                  ),
              },
            ]),
      ]}
    />
  );
}

/** What CRM shows before anyone searches (#243): figures, recent records, and the member's own lists and segments. */
export function Overview() {
  const changes = useCan('party.records.read');
  const { state, retry } = useLoad(useCallback(() => loadOverview(changes), [changes]));
  return (
    <WhenLoaded state={state} label="Loading your records" retry={retry}>
      {({ overview, pending }) => (
        <div className="flex flex-col gap-stack">
          <Figures overview={overview} pending={pending} />
          <div className="grid gap-4 md:grid-cols-2">
            <Panel title="You opened recently" empty="The records you open will show here.">
              {overview.recentlyOpened.map((record) => (
                <Row
                  key={record.id}
                  to={
                    record.kind === 'organisation'
                      ? organisationPath(record.id)
                      : personPath(record.id)
                  }
                  name={record.label}
                  detail={kindWords[record.kind]}
                />
              ))}
            </Panel>
            <Panel
              title="Organisations changed recently"
              empty="No organisation has been changed yet."
            >
              {overview.recentlyChanged.map((organisation) => (
                <Row
                  key={organisation.id}
                  to={organisationPath(organisation.id)}
                  name={organisation.name}
                  detail={formatMoment(organisation.changedAt)}
                />
              ))}
            </Panel>
            <Panel
              title="Your lists"
              more={<Link to={LISTS_PATH}>All lists</Link>}
              empty="Lists you make will show here."
            >
              {overview.myLists.map((list) => (
                <Row
                  key={list.id}
                  to={listPath(list.id)}
                  name={list.name}
                  detail={`Changed ${formatMoment(list.updatedAt)}`}
                />
              ))}
            </Panel>
            <Panel
              title="Your segments"
              more={<Link to={SEGMENTS_PATH}>All segments</Link>}
              empty="Segments you make will show here."
            >
              {overview.mySegments.map((segment) => (
                <Row
                  key={segment.id}
                  to={segmentPath(segment.id)}
                  name={segment.name}
                  detail={`Changed ${formatMoment(segment.updatedAt)}`}
                />
              ))}
            </Panel>
          </div>
        </div>
      )}
    </WhenLoaded>
  );
}
