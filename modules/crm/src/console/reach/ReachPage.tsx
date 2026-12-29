// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who the funder knows: when it last spoke to each group of organisations,
// how much contact is recorded each month, how organisations are linked, and
// those it never funded that a grantee could introduce. Every figure opens
// the organisations behind it, and nobody is named.

import { call } from '@pixel-scientists/domain/api';
import {
  ChartPanel,
  DataTable,
  EmptyState,
  HeatTable,
  Link,
  MonthColumns,
  PageHeader,
  Panel,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, HeatCell } from '@pixel-scientists/ui';
import { count, counted, longMonth, shortMonth } from '@pixel-scientists/ui/tool';

import { getReach, spokenBands, spokenKeys, standings } from '../../contracts/index.ts';
import type { Reach } from '../../contracts/index.ts';
import { Gate } from '../Gate.tsx';
import { organisationPath } from '../paths.ts';
import { SectionNav } from '../SectionNav.tsx';
import {
  linksTakeaway,
  monthsTakeaway,
  organisationsBehind,
  share,
  spokenLately,
  spokenTakeaway,
  total,
} from './words.ts';

const load = () => call(getReach, {});

type Group = Reach['groups'][number];
type Month = Reach['months'][number];
type Kind = Reach['links'][number];
type Introduction = Reach['introductions']['first'][number];

function Figure({ n, to, what }: { n: number; to: string; what: string }) {
  return n === 0 ? (
    <>0</>
  ) : (
    <Link to={to}>
      {count(n)} <span className="sr-only">{what}</span>
    </Link>
  );
}

function Headline({ reach: { groups, grants, introductions } }: { reach: Reach }) {
  const known = total(groups, (group) => group.organisations);
  const lately = total(groups, spokenLately);
  const live = groups.find(({ standing }) => standing === 'live');
  const unfunded = total(
    groups.filter(({ standing }) => standing === 'applied' || standing === 'never'),
    (group) => group.organisations,
  );
  return (
    <Stats
      label="Your relationships at a glance"
      items={[
        {
          label: 'Organisations you know',
          value: <Figure n={known} to={organisationsBehind({})} what="organisations" />,
          detail: 'Active records',
        },
        {
          label: 'Spoken to in the last 12 months',
          value: (
            <Figure
              n={lately}
              to={organisationsBehind({ spoken: 'recent' })}
              what="organisations spoken to"
            />
          ),
          detail: `${share(lately, known)} of those you know`,
        },
        ...(grants && live !== undefined
          ? [
              {
                label: 'Live grant, no contact in 12 months',
                value: (
                  <Figure
                    n={live.organisations - spokenLately(live)}
                    to={organisationsBehind({ standing: 'live', spoken: 'quiet' })}
                    what="organisations with a live grant and no contact"
                  />
                ),
                detail: `Of ${count(live.organisations)} with a live grant`,
              },
              {
                label: 'Never awarded a grant',
                value: (
                  <Figure
                    n={unfunded}
                    to={organisationsBehind({ standing: 'unfunded' })}
                    what="organisations never awarded a grant"
                  />
                ),
                detail: `${count(introductions.organisations)} linked to one you have funded`,
              },
            ]
          : []),
      ]}
    />
  );
}

/** The share of a group that is as strong as the colour gets. */
const STRONGEST = 0.5;

function cells(group: Group): HeatCell[] {
  const who = group.standing === null ? 'every organisation' : standings[group.standing].label;
  return spokenKeys.map((band) => {
    const n = group.spoken[band];
    if (n === 0) return { value: null, text: '0' };
    const text = count(n);
    return {
      value: n / group.organisations,
      text,
      name: `${text}, ${spokenBands[band].label}, ${who}`,
      detail: share(n, group.organisations),
      to: organisationsBehind({
        ...(group.standing !== null && { standing: group.standing }),
        spoken: band,
      }),
    };
  });
}

function SpokenPanel({ reach }: { reach: Reach }) {
  const groups = reach.groups.filter(({ organisations }) => organisations > 0);
  return (
    <Panel title="When you last spoke">
      <p className="-mt-2 max-w-prose text-body text-ink">{spokenTakeaway(reach)}</p>
      <HeatTable
        caption="Organisations by when somebody last spoke to them"
        rowsAre="Organisations"
        columns={spokenKeys.map((band) => ({ key: band, label: spokenBands[band].label }))}
        rows={groups.map((group) => ({
          key: group.standing ?? 'all',
          label: group.standing === null ? 'Every organisation' : standings[group.standing].label,
          detail: counted(group.organisations, 'organisation', 'organisations'),
          cells: cells(group),
        }))}
        scale={{ kind: 'one', min: 0, max: STRONGEST }}
        words={{ low: 'Few of the row', high: 'Half or more' }}
      />
      <p className="text-sm text-muted">
        This counts calls, meetings and emails recorded in CRM, with the organisation or with
        somebody linked to it today. Notes and messages about a grant are not counted.
      </p>
    </Panel>
  );
}

const monthColumns: readonly Column<Month>[] = [
  { key: 'month', header: 'Month', rowHeader: true, cell: ({ month }) => longMonth(month) },
  { key: 'call', header: 'Calls', align: 'end', cell: (month) => count(month.call) },
  { key: 'meeting', header: 'Meetings', align: 'end', cell: (month) => count(month.meeting) },
  { key: 'email', header: 'Emails', align: 'end', cell: (month) => count(month.email) },
];

function MonthsPanel({ months }: { months: Reach['months'] }) {
  return (
    <ChartPanel
      title="Contact recorded, month by month"
      takeaway={monthsTakeaway(months)}
      footnote="Everybody in CRM counts here, linked to an organisation or not. An email kept with several records counts once."
      numbers={
        <DataTable
          caption="Calls, meetings and emails recorded each month"
          captionHidden
          columns={monthColumns}
          rows={months}
          rowKey={({ month }) => month}
        />
      }
    >
      <MonthColumns
        title="Calls, meetings and emails"
        series={[
          { key: 'call', label: 'Calls', tone: 'info' },
          { key: 'meeting', label: 'Meetings', tone: 'success' },
          { key: 'email', label: 'Emails', tone: 'muted' },
        ]}
        columns={months.map(({ month, ...values }) => ({ month, values }))}
        format={count}
        whole
        formatMonth={shortMonth}
        nameMonth={longMonth}
      />
    </ChartPanel>
  );
}

const kindColumns: readonly Column<Kind>[] = [
  { key: 'label', header: 'Kind of link', rowHeader: true, cell: ({ label }) => label },
  {
    key: 'from',
    header: 'Between',
    cell: ({ from }) => (from === 'person' ? 'A person and an organisation' : 'Two organisations'),
  },
  { key: 'links', header: 'Links', align: 'end', cell: ({ links }) => count(links) },
  {
    key: 'organisations',
    header: 'Organisations',
    align: 'end',
    cell: ({ organisations }) => count(organisations),
  },
];

function LinksPanel({ reach }: { reach: Reach }) {
  return (
    <Panel title="How organisations are linked">
      <p className="-mt-2 max-w-prose text-body text-ink">
        {linksTakeaway(reach)}{' '}
        {reach.linked > 0 && <Link to={organisationsBehind({ linked: 'any' })}>See them</Link>}
      </p>
      {reach.links.length > 0 && (
        <DataTable
          caption="Links open today, by kind"
          captionHidden
          columns={kindColumns}
          rows={reach.links}
          rowKey={({ from, label }) => `${from} ${label}`}
        />
      )}
      <p className="text-sm text-muted">
        Add a link from an organisation’s or a person’s own record. A person’s contact organisations
        are not counted here.
      </p>
    </Panel>
  );
}

const introductionColumns: readonly Column<Introduction>[] = [
  {
    key: 'name',
    header: 'Organisation',
    rowHeader: true,
    cell: ({ id, name }) => <Link to={organisationPath(id)}>{name}</Link>,
  },
  { key: 'standing', header: 'With you', cell: ({ standing }) => standings[standing].label },
  {
    key: 'through',
    header: 'Linked to, and awarded a grant',
    cell: ({ through }) => (
      <span className="block min-w-40 whitespace-normal">
        {through.map(({ id, name }) => (
          <span key={id} className="block">
            <Link to={organisationPath(id)}>{name}</Link>
          </span>
        ))}
      </span>
    ),
  },
];

function IntroductionsPanel({ introductions }: { introductions: Reach['introductions'] }) {
  const { organisations, first } = introductions;
  return (
    <Panel
      title="Never funded, but linked to somebody you have"
      actions={
        organisations > first.length ? (
          <Link to={organisationsBehind({ linked: 'funded' })}>All {count(organisations)}</Link>
        ) : undefined
      }
    >
      {first.length === 0 ? (
        <p className="text-body text-muted">
          None yet. An organisation shows here when it has never been awarded a grant and is linked
          to one that has.
        </p>
      ) : (
        <DataTable
          caption="Organisations never awarded a grant that are linked to one that was"
          captionHidden
          columns={introductionColumns}
          rows={first}
          rowKey={({ id }) => id}
        />
      )}
    </Panel>
  );
}

function Loaded({ reach }: { reach: Reach }) {
  if (total(reach.groups, (group) => group.organisations) === 0) {
    return (
      <EmptyState title="No organisations yet" headingLevel="h2">
        <p>Add or import organisations, and who you speak to will show here.</p>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <Headline reach={reach} />
      <SpokenPanel reach={reach} />
      <MonthsPanel months={reach.months} />
      <LinksPanel reach={reach} />
      {reach.grants && <IntroductionsPanel introductions={reach.introductions} />}
    </div>
  );
}

function Relationships() {
  const { state, retry } = useLoad(load);
  return (
    <>
      <PageHeader
        title="Relationships"
        description="Who you speak to and who you haven’t, how organisations are linked, and who you know but have never funded."
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading your relationships" retry={retry}>
        {(reach) => <Loaded reach={reach} />}
      </WhenLoaded>
    </>
  );
}

export default function ReachPage() {
  return (
    <Gate>
      <Relationships />
    </Gate>
  );
}
