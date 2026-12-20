// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Link,
  Meter,
  Notice,
  PageHeader,
  Stats,
  useLoad,
  useSession,
  useWording,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

import { isCurrency, minorDigitsOf, moduleOn } from '@pixel-scientists/domain/platform';
import type { SwitchableModuleId } from '@pixel-scientists/domain/platform';

import { groupedItems } from '../shell/navigation.ts';
import type { NavigationSession } from '../shell/navigation.ts';
import { loadHome } from './home.ts';
import type { Home, Task } from './home.ts';

/** Whole units of the base currency, such as £187,500 (#144). */
const pounds = (minor: number, currency: string) =>
  new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: isCurrency(currency) ? currency : 'GBP',
    maximumFractionDigits: 0,
  }).format(minor / 10 ** (isCurrency(currency) ? minorDigitsOf(currency) : 2));

const percent = (part: number, whole: number) =>
  whole === 0 ? 0 : Math.round((part / whole) * 100);

function Tasks({ tasks }: { tasks: readonly Task[] }) {
  return (
    <section aria-labelledby="home-tasks" className="flex flex-col gap-3">
      <h2 id="home-tasks" className="text-lg font-semibold tracking-tight text-ink">
        Waiting for you
      </h2>
      {tasks.length === 0 ? (
        <Notice tone="success" title="Nothing is waiting for you">
          No reviews, approvals, late reports or payments need you today.
        </Notice>
      ) : (
        <ul className="flex flex-col gap-2">
          {tasks.map((task) => (
            <li key={task.key}>
              <Notice
                tone={task.tone}
                title={`${task.count.toLocaleString('en-GB')} ${task.count === 1 ? task.one : task.other}`}
                action={<Link to={task.to}>{task.action}</Link>}
              >
                {task.detail}
              </Notice>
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
            value: totals.live.toLocaleString('en-GB'),
            detail: `${totals.grants.toLocaleString('en-GB')} awarded in all`,
          },
          { label: 'Awarded', value: pounds(totals.awardedMinor, home.currency) },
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
            value: totals.reportsLate.toLocaleString('en-GB'),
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
    </section>
  );
}

/** Every page the member can open, by section, for the part of the home below the figures. */
function Places({ session }: { session: SessionData }) {
  const groups = groupedItems(session);
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="home-places" className="flex flex-col gap-3">
      <h2 id="home-places" className="text-lg font-semibold tracking-tight text-ink">
        Go to
      </h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4">
        {groups.map((group) => (
          <div
            key={group.key}
            className="flex flex-col gap-2 rounded-lg border border-divider bg-surface p-4"
          >
            <h3 className="text-sm font-semibold tracking-wide text-muted uppercase">
              {group.name}
            </h3>
            <ul className="flex flex-col gap-1">
              {group.items.map((item) => (
                <li key={item.to}>
                  <Link to={item.to}>{item.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * What the member may do, as one string, so the home is read again only when
 * that changes: their permissions, then the tools switched on.
 */
const accessKey = (session: SessionData) =>
  `${session.permissions.join(',')}|${(session as NavigationSession).modules?.join(',') ?? '-'}`;

/** Reads the home for the access a key names. Defined once, so a render never reads it again. */
function loadFor(key: string) {
  const [permissions = '', modules = '-'] = key.split('|');
  const held = new Set(permissions.split(','));
  const on = modules === '-' ? undefined : modules.split(',');
  return loadHome({
    can: (permission) => held.has(permission),
    on: (module: SwitchableModuleId) => moduleOn(module, on?.includes(module)),
  });
}

function HomeFor({ session }: { session: SessionData }) {
  const { state, retry } = useLoad(loadFor, accessKey(session));
  const funder = session.activeMembership?.tenant.name ?? 'your funder';
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Home"
        description={`What is waiting for you at ${funder}, and how your grants stand.`}
      />
      <WhenLoaded state={state} label="Loading what is waiting for you" retry={retry}>
        {(home) => (
          <>
            <Tasks tasks={home.tasks} />
            <Grants home={home} />
          </>
        )}
      </WhenLoaded>
      <Places session={session} />
    </div>
  );
}

/** The console's first page: what needs the member, the funder's grants, and where to go. */
export default function HomePage() {
  const { state } = useSession();
  return state.status === 'ready' ? <HomeFor session={state.session} /> : null;
}
