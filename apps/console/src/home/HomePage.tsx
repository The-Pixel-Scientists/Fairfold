// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Link,
  Meter,
  Notice,
  NoticeMark,
  PageHeader,
  Stats,
  useLoad,
  useSession,
  useWording,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

import {
  formatMoney,
  formatNumber,
  isCurrency,
  LANGUAGE,
  moduleOn,
} from '@pixel-scientists/domain/platform';
import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';
import { AwardedPaidYears } from '@pixel-scientists/grants/console';

import { AskForName } from '../account/preferences/OwnName.tsx';
import type { NavigationSession } from '../shell/navigation.ts';
import { HOME_DASHBOARDS, HOME_REPORTS, loadHome } from './home.ts';
import type { Figures, Home } from './home.ts';

/**
 * An amount in the base currency (#144), written as the Grants register
 * writes it: £187,500, with pence only where there are some. Rounding them
 * away here made Home's totals a pound out from the register's.
 */
const pounds = (minor: number, currency: string) =>
  formatMoney({ amountMinor: minor, currency: isCurrency(currency) ? currency : 'GBP' });

const percent = (part: number, whole: number) =>
  whole === 0 ? 0 : Math.round((part / whole) * 100);

const names = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });

/** The most parts named in full. When the whole service is busy, a few examples say enough. */
const NAMED = 5;

const unreadWords = (unread: readonly string[]) =>
  unread.length > NAMED
    ? `We could not load ${formatNumber(unread.length)} parts of this page, such as ${names.format(unread.slice(0, 3))}.`
    : `We could not load ${names.format(unread)}.`;

/** Says which parts of the page did not load, so what is missing is not taken for nothing to do. */
function Unread({ home, retry }: { home: Home; retry: () => void }) {
  return (
    <Notice
      tone="warning"
      title={
        home.mayWait
          ? 'We could not check everything that may be waiting for you'
          : 'Some of this page did not load'
      }
      action={<Button onClick={retry}>Try again</Button>}
    >
      {unreadWords(home.unread)}
    </Notice>
  );
}

function Tasks({ home, grants, retry }: { home: Home; grants: boolean; retry: () => void }) {
  const { tasks, unread, mayWait } = home;
  return (
    <section aria-labelledby="home-tasks" className="flex flex-col gap-3">
      <h2 id="home-tasks" className="text-lg font-semibold tracking-tight text-ink">
        Waiting for you
      </h2>
      {unread.length > 0 && <Unread home={home} retry={retry} />}
      {tasks.length === 0 ? (
        !mayWait && (
          <Notice tone="success" title="Nothing is waiting for you">
            {grants
              ? 'No reviews, approvals, late reports or payments need you today.'
              : 'Nothing in the tools you use needs you today.'}
          </Notice>
        )
      ) : (
        // One line each, so the figures below are still on the first screen (#420).
        <ul className="divide-y divide-divider rounded-lg border border-divider bg-surface">
          {tasks.map((task) => (
            <li key={task.key} className="flex items-start gap-3 px-3 py-2 sm:px-4">
              <NoticeMark tone={task.tone} />
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-body">
                <p className="font-semibold text-ink">
                  {`${formatNumber(task.count)} ${task.count === 1 ? task.one : task.other}`}
                </p>
                <p className="min-w-0 text-muted max-sm:basis-full lg:flex-1">{task.detail}</p>
                <Link to={task.to} className="max-sm:basis-full lg:text-right">
                  {task.action}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Grants({ home }: { home: Home }) {
  const word = useWording();
  const totals = home.grants;
  if (totals === null) return null;
  return (
    <section aria-labelledby="home-grants" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="home-grants" className="text-lg font-semibold tracking-tight text-ink">
          Your grants
        </h2>
        <Link to="/grants">See every grant</Link>
      </div>
      <Stats
        label="Grants at a glance"
        items={[
          {
            label: 'Live grants',
            value: formatNumber(totals.live),
            detail: `${formatNumber(totals.grants)} awarded in all`,
          },
          {
            label: 'Awarded',
            value: pounds(totals.awardedMinor, home.currency),
            detail:
              totals.unreleasedMinor === 0
                ? undefined
                : `Including ${pounds(totals.unreleasedMinor, home.currency)} not yet released`,
          },
          {
            label: 'Paid',
            value: pounds(totals.paidMinor, home.currency),
            detail: `${String(percent(totals.paidMinor, totals.awardedMinor))}% of the total awarded`,
          },
          {
            label: 'Still to pay',
            value: pounds(totals.remainingMinor, home.currency),
            detail: `${pounds(totals.dueSoonMinor, home.currency)} due in the next 90 days`,
          },
          {
            label: 'Late reports',
            value: formatNumber(totals.reportsLate),
            detail: totals.reportsLate === 0 ? 'Every report is in on time' : 'Across every grant',
          },
        ]}
      />
      {totals.awardedMinor > 0 && (
        <Meter
          label="Paid so far"
          value={totals.paidMinor}
          max={totals.awardedMinor}
          valueText={`${pounds(totals.paidMinor, home.currency)} of ${pounds(totals.awardedMinor, home.currency)}`}
          tone="success"
        />
      )}
      {home.mine !== null && (
        <p className="text-body text-muted">
          As {word('grant_role.case_officer')}, you look after{' '}
          <Link to="/grants?officer=me&status=live">
            {home.mine.grants} live grant{home.mine.grants === 1 ? '' : 's'}
          </Link>
          {home.mine.late > 0 && (
            <>
              , and{' '}
              <Link to="/grants?officer=me&status=live&late=yes">
                {home.mine.late} {home.mine.late === 1 ? 'has' : 'have'} a late report
              </Link>
            </>
          )}
          .
        </p>
      )}
      {home.years !== null && home.years.length > 1 && (
        <AwardedPaidYears
          title="Awarded and paid in recent years"
          headingLevel="h3"
          years={home.years}
          money={(minor) => pounds(minor, home.currency)}
          who="you"
        />
      )}
    </section>
  );
}

/** A few figures from one tool the member works in, with the way to the page behind them (#412). */
function ToolFigures({ figures }: { figures: Figures }) {
  const id = `home-${figures.key}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="text-lg font-semibold tracking-tight text-ink">
          {figures.title}
        </h2>
        <Link to={figures.to}>{figures.action}</Link>
      </div>
      <Stats label={`${figures.title} at a glance`} items={[...figures.items]} />
    </section>
  );
}

/** The reports that changed most lately, so someone who builds reports picks up where they left off. */
function Reports({ home }: { home: Home }) {
  const reports = home.reports;
  if (reports === null || reports.length === 0) return null;
  const shown = reports.slice(0, HOME_REPORTS);
  return (
    <section aria-labelledby="home-reports" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="home-reports" className="text-lg font-semibold tracking-tight text-ink">
          Reports changed lately
        </h2>
        <Link to="/insight?view=reports">
          {reports.length > shown.length
            ? `See all ${formatNumber(reports.length)} reports`
            : 'See the reports'}
        </Link>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {shown.map((report) => (
          <li
            key={report.id}
            className="flex min-w-0 flex-col gap-1 rounded-lg border border-divider bg-surface p-3 sm:p-4"
          >
            <Link to={`/insight?view=report&id=${report.id}`} className="font-semibold">
              {report.name}
            </Link>
            {report.description !== null && (
              <p className="text-sm text-muted">{report.description}</p>
            )}
            <p className="text-sm text-muted">Changed on {report.changed}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The dashboards the member may open, so someone who reads reports starts from one. */
function Dashboards({ home }: { home: Home }) {
  const dashboards = home.dashboards;
  if (dashboards === null || dashboards.length === 0) return null;
  const shown = dashboards.slice(0, HOME_DASHBOARDS);
  return (
    <section aria-labelledby="home-dashboards" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="home-dashboards" className="text-lg font-semibold tracking-tight text-ink">
          Dashboards
        </h2>
        {dashboards.length > shown.length && (
          <Link to="/insight?view=dashboards">
            {`See all ${formatNumber(dashboards.length)} dashboards`}
          </Link>
        )}
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {shown.map((dashboard) => (
          <li
            key={dashboard.id}
            className="flex min-w-0 flex-col gap-1 rounded-lg border border-divider bg-surface p-3 sm:p-4"
          >
            <Link to={`/insight?view=dashboard&id=${dashboard.id}`} className="font-semibold">
              {dashboard.name}
            </Link>
            {dashboard.description !== null && (
              <p className="text-sm text-muted">{dashboard.description}</p>
            )}
            <p className="text-sm text-muted">
              {dashboard.tiles === 1 ? '1 report' : `${String(dashboard.tiles)} reports`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What the member may do, as one string, so the home is read again only when
 * that changes: their permissions, the tools switched on, the organisation's day, then the word
 * for the regulator.
 */
const accessKey = (session: SessionData, today: string, regulator: string) =>
  `${session.permissions.join(',')}|${(session as NavigationSession).modules?.join(',') ?? '-'}|${today}|${regulator}`;

/** Reads the home for the access a key names. Defined once, so a render never reads it again. */
function loadFor(key: string) {
  const [permissions = '', modules = '-', today = '', ...regulator] = key.split('|');
  const held = new Set(permissions.split(','));
  const on = modules === '-' ? undefined : modules.split(',');
  return loadHome({
    can: (permission) => held.has(permission),
    on: (module: SwitchableModuleId) => moduleOn(module, on?.includes(module)),
    regulator: regulator.join('|'),
    today,
  });
}

function HomeFor({ session }: { session: SessionData }) {
  const { state, retry } = useLoad(
    loadFor,
    accessKey(session, useTenantToday(), useWording()('regulator.short')),
  );
  const funder = session.activeMembership?.tenant.name ?? 'your organisation';
  // Only a member who may read applications sees how the grants stand.
  const grants = session.permissions.includes('grants.applications.read');
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Home"
        description={
          grants
            ? `What is waiting for you at ${funder}, and how your grants stand.`
            : `What is waiting for you at ${funder}.`
        }
      />
      <AskForName />
      <WhenLoaded state={state} label="Loading what is waiting for you" retry={retry}>
        {(home) => (
          <>
            <Tasks home={home} grants={grants} retry={retry} />
            <Grants home={home} />
            {home.figures.map((figures) => (
              <ToolFigures key={figures.key} figures={figures} />
            ))}
            <Dashboards home={home} />
            <Reports home={home} />
          </>
        )}
      </WhenLoaded>
    </div>
  );
}

/** The console's first page: what needs the member, the funder's grants, and where to go. */
export default function HomePage() {
  const { state } = useSession();
  return state.status === 'ready' ? <HomeFor session={state.session} /> : null;
}
