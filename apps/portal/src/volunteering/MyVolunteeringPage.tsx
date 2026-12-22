// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A volunteer's own page: what needs doing, their next shifts, the time they
// have given, where they stand in each role, and the thanks they were sent.

import {
  formatDay,
  formatShift,
  getMyVolunteering,
  hoursText,
  withdrawMyRole,
} from '@pixel-scientists/volunteers/contracts';
import type { MyVolunteering } from '@pixel-scientists/volunteers/contracts';
import { EmptyState, Link, Tag, buttonClassName } from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';

import { callApi } from '../api.ts';
import { Block, Paragraphs } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { SavedNotice } from '../party/Saved.tsx';
import { useRead } from '../party/useRead.ts';
import {
  VOLUNTEER_EXPENSES_PATH,
  VOLUNTEER_HOURS_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_SHIFTS_PATH,
} from '../paths.ts';
import { AskFirst, Card, Said, VolunteerPage, VolunteerScreen, useChange } from './parts.tsx';
import type { Change } from './parts.tsx';

const readMine = () => callApi(getMyVolunteering, {});

type Asked = MyVolunteering['asked'][number];
type Role = MyVolunteering['roles'][number];

/** How many shifts and thank-yous show before the rest. */
const NEXT = 3;

const roleTone: Record<Role['kind'], TagTone> = {
  applying: 'info',
  active: 'success',
  paused: 'warning',
  ended: 'neutral',
};

function standingOf(asked: Asked): { tone: TagTone; words: string } {
  if (!asked.met) return { tone: 'warning', words: 'Still needed' };
  if (asked.lapsesOn !== null) {
    return { tone: 'success', words: `Good until ${formatDay(asked.lapsesOn)}` };
  }
  return { tone: 'success', words: 'Done' };
}

function WhatWeNeed({ asked }: { asked: readonly Asked[] }) {
  // What is missing comes first.
  const inOrder = [...asked].sort((a, b) => Number(a.met) - Number(b.met));
  return (
    <Block title="What your roles ask for">
      <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
        {inOrder.map((need) => {
          const { tone, words } = standingOf(need);
          return (
            <li key={need.requirementId} className="flex flex-col items-start gap-1 py-4">
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
                  {need.name}
                </h3>
                <Tag tone={tone}>{words}</Tag>
              </div>
              {need.needed > 1 && (
                <p className="text-body text-muted">
                  {`We have ${String(need.good)} of ${String(need.needed)}.`}
                </p>
              )}
              {!need.met && need.guidance !== '' && (
                <p className="max-w-prose whitespace-pre-line text-body text-ink">
                  {need.guidance}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Block>
  );
}

function NextShifts({ mine }: { mine: MyVolunteering }) {
  const next = mine.shifts.filter(({ cancelled }) => !cancelled).slice(0, NEXT);
  return (
    <Block title="Your next shifts">
      {next.length === 0 ? (
        <p className="text-body text-ink">You have no shifts to come.</p>
      ) : (
        <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
          {next.map((shift) => (
            <li key={shift.id} className="flex flex-col gap-0.5 py-4">
              <p className="text-body font-semibold text-ink">
                {formatShift(shift, mine.timeZone)}
              </p>
              <p className="text-body text-muted [overflow-wrap:anywhere]">
                {[shift.role.title, shift.place].filter((text) => text !== '').join(', ')}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Link to={VOLUNTEER_SHIFTS_PATH} className={standaloneLink}>
        {mine.shiftsOpen === 0
          ? 'See your shifts'
          : `See your shifts, and ${String(mine.shiftsOpen)} more you could take`}
      </Link>
    </Block>
  );
}

function Time({ mine }: { mine: MyVolunteering }) {
  const facts = [
    { term: 'Time you have given', words: hoursText(mine.minutes) },
    { term: 'In the last 12 months', words: hoursText(mine.minutesLastYear) },
    ...(mine.minutesWaiting > 0
      ? [{ term: 'Waiting to be confirmed', words: hoursText(mine.minutesWaiting) }]
      : []),
  ];
  return (
    <Block title="Your time">
      <dl className="grid gap-4 sm:grid-cols-3">
        {facts.map(({ term, words }) => (
          <div
            key={term}
            className="flex flex-col gap-1 rounded-lg border border-divider bg-surface p-4"
          >
            <dt className="text-sm font-medium text-muted">{term}</dt>
            <dd className="text-lg font-semibold text-ink tabular-nums">{words}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col">
        <Link to={VOLUNTEER_HOURS_PATH} className={standaloneLink}>
          Log your hours
        </Link>
        {mine.takesExpenses && (
          <Link to={VOLUNTEER_EXPENSES_PATH} className={standaloneLink}>
            Claim expenses
          </Link>
        )}
      </div>
    </Block>
  );
}

function RoleCard({ role, change }: { role: Role; change: Change<MyVolunteering> }) {
  const applying = role.kind === 'applying';
  const dates = [
    `Applied ${formatDay(role.appliedOn)}`,
    ...(role.startedOn === null ? [] : [`started ${formatDay(role.startedOn)}`]),
    ...(role.endedOn === null ? [] : [`ended ${formatDay(role.endedOn)}`]),
  ].join(', ');
  return (
    <Card>
      <div className="flex flex-col items-start gap-2">
        <h3 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {role.role.title}
        </h3>
        <Tag tone={roleTone[role.kind]}>{role.standing}</Tag>
        <p className="text-body text-muted">{dates}.</p>
      </div>
      {role.endedOn === null && (
        <div>
          <AskFirst
            label={applying ? 'Withdraw application' : 'Stop volunteering'}
            about={applying ? `for ${role.role.title}` : `as ${role.role.title}`}
            title={applying ? 'Withdraw this application?' : 'Stop volunteering in this role?'}
            description={
              applying
                ? `We will stop looking at your application for ${role.role.title}. You can apply again while the role is open.`
                : `You will give up any shifts you have as ${role.role.title}. We keep the hours you gave.`
            }
            confirm={applying ? 'Withdraw application' : 'Stop volunteering'}
            keep={applying ? 'Keep my application' : 'Keep my role'}
            pending={change.pending}
            action={() =>
              change.run(
                () => callApi(withdrawMyRole, { params: { involvementId: role.id } }),
                applying
                  ? `Your application for ${role.role.title} is withdrawn.`
                  : `You have stopped volunteering as ${role.role.title}. Thank you for your time.`,
              )
            }
          />
        </div>
      )}
    </Card>
  );
}

function Thanks({ thanks }: { thanks: MyVolunteering['thanks'] }) {
  return (
    <Block title="Thank you">
      <ul role="list" className="flex flex-col gap-4">
        {thanks.map((entry) => (
          <li
            key={entry.id}
            className="flex flex-col gap-2 rounded-lg border border-divider bg-accent-soft p-5"
          >
            <h3 className="text-body font-semibold text-ink">{entry.kind}</h3>
            <Paragraphs text={entry.message} />
            <p className="text-sm text-muted">{formatDay(entry.givenOn)}</p>
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Mine({ first }: { first: MyVolunteering }) {
  const change = useChange(first);
  const mine = change.data;
  const open = mine.roles.filter(({ endedOn }) => endedOn === null);
  const helping = open.some(({ kind }) => kind === 'active' || kind === 'paused');
  const asks = open.length > 0 && mine.asked.length > 0;
  // Anything they still have to do comes first. Once it is all done, their shifts do.
  const missing = mine.asked.some(({ met }) => !met);
  const past = mine.minutes + mine.minutesWaiting > 0;
  return (
    <>
      <Said said={change.said} />
      {mine.roles.length === 0 ? (
        <EmptyState
          title="You have not applied for a role yet"
          action={
            <Link
              to={VOLUNTEER_ROLES_PATH}
              className={buttonClassName('primary', 'w-full sm:w-auto')}
            >
              See open roles
            </Link>
          }
        >
          <p>Once you apply, this page shows where you stand, your shifts and your hours.</p>
        </EmptyState>
      ) : (
        <>
          {asks && missing && <WhatWeNeed asked={mine.asked} />}
          {(helping || mine.shifts.length > 0) && <NextShifts mine={mine} />}
          {(helping || past) && <Time mine={mine} />}
          {asks && !missing && <WhatWeNeed asked={mine.asked} />}
          <Block title="Your roles">
            <ul role="list" className="flex flex-col gap-4">
              {mine.roles.map((role) => (
                <RoleCard key={role.id} role={role} change={change} />
              ))}
            </ul>
            <Link to={VOLUNTEER_ROLES_PATH} className={standaloneLink}>
              See other open roles
            </Link>
          </Block>
        </>
      )}
      {mine.thanks.length > 0 && <Thanks thanks={mine.thanks} />}
    </>
  );
}

function Volunteering() {
  const { read, retry } = useRead(readMine);
  return (
    <VolunteerPage top title="Volunteering" intro={<SavedNotice />} read={read} retry={retry}>
      {(mine) => <Mine first={mine} />}
    </VolunteerPage>
  );
}

export default function MyVolunteeringPage() {
  return (
    <VolunteerScreen>
      <Volunteering />
    </VolunteerScreen>
  );
}
