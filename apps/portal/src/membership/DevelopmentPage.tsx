// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's professional development for one year: how far on they are, a
// review that is waiting for them, what they did, and their plan. An event
// they were at can be logged from here, by its id in the address.

import {
  formatAmount,
  formatDay,
  formatDevelopmentYear,
  getMyDevelopment,
  getMyMemberships,
  listMyEvents,
  sendMyReview,
} from '@pixel-scientists/membership/contracts';
import type { MyDevelopment, MyMemberships } from '@pixel-scientists/membership/contracts';
import { Button, Link, Meter, cx, useSearch } from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { Block, Paragraphs } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { AskFirst, OwnScreen, Said, useChange } from '../own/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { MY_MEMBERSHIP_PATH, memberDevelopmentPath } from '../paths.ts';
import { ActivityCard, ActivityForm } from './ActivityPart.tsx';
import type { ChangeRecord, FromEvent } from './ActivityPart.tsx';
import { PlanPart } from './PlanPart.tsx';
import { MemberPage, highlighted } from './parts.tsx';

/** How many activities show at a time. */
const STEP = 20;

interface Loaded {
  record: MyDevelopment;
  review: MyMemberships['review'];
}

interface Asked {
  year: number | null;
  /** The event to log. */
  event: string | null;
}

const askedSchema: SearchSchema<Asked> = {
  safeParse(input) {
    const { year, event } = input as Record<string, string | string[] | undefined>;
    return {
      success: true,
      data: {
        year: typeof year === 'string' && /^20\d\d$/.test(year) ? Number(year) : null,
        event: typeof event === 'string' ? event : null,
      },
    };
  },
};

/** The years that can be read, as links, with the one shown marked. */
function Years({ record }: { record: MyDevelopment }) {
  const { years, yearNow, year } = record;
  if (years.length < 2) return null;
  const shown = Number(year.startsOn.slice(0, 4));
  const wholeYears = year.startsOn.slice(5) === '01-01';
  return (
    <nav aria-label="Years">
      <ul role="list" className="flex flex-wrap gap-x-5">
        {years.map((start) => (
          <li key={start}>
            <Link
              to={memberDevelopmentPath(start === yearNow ? undefined : start)}
              className={cx(
                standaloneLink,
                start === shown && 'font-semibold text-ink no-underline',
              )}
              {...(start === shown ? { 'aria-current': 'page' as const } : {})}
            >
              {wholeYears ? String(start) : `${String(start)} to ${String(start + 1)}`}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function SoFar({ record }: { record: MyDevelopment }) {
  const { done, target, unit, byKind, startsOn, endsOn } = record.year;
  return (
    <Block title={formatDevelopmentYear(startsOn, endsOn)}>
      <p className="text-body text-muted">{`${formatDay(startsOn)} to ${formatDay(endsOn)}`}</p>
      {target === null ? (
        <p className="text-lg font-semibold text-ink">{`${formatAmount(done, unit)} so far`}</p>
      ) : (
        <Meter
          label="Logged so far"
          value={Math.min(done, target)}
          max={target}
          valueText={`${formatAmount(done, '')} of ${formatAmount(target, unit)}`}
          tone={done >= target ? 'success' : 'accent'}
        />
      )}
      {byKind.length > 0 && (
        <dl className="flex flex-col gap-1">
          {byKind.map(({ kind, amount }) => (
            <div key={kind} className="flex justify-between gap-4 text-body">
              <dt className="min-w-0 text-ink [overflow-wrap:anywhere]">{kind}</dt>
              <dd className="shrink-0 text-ink tabular-nums">{formatAmount(amount, unit)}</dd>
            </div>
          ))}
        </dl>
      )}
    </Block>
  );
}

function Development({ first, event }: { first: Loaded; event: FromEvent | null }) {
  const change = useChange(first);
  const { record, review } = change.data;
  const { year, open, yearNow } = record;
  const [writing, setWriting] = useState<string | null>(event === null ? null : 'new');
  const [limit, setLimit] = useState(STEP);
  const run: ChangeRecord = (next, done) =>
    change.run(async () => ({ ...change.data, record: await next() }), done);
  const saved = (next: MyDevelopment, done: string) => {
    setWriting(null);
    void run(() => Promise.resolve(next), done);
  };
  const cancel = () => {
    setWriting(null);
  };
  const start = Number(year.startsOn.slice(0, 4));
  const ours = review !== null && review.year === start && review.status !== 'excused';
  const asked = ours && (review.status === 'asked' || review.status === 'returned');
  const { activities } = year;
  return (
    <>
      <Said said={change.said} />
      <Years record={record} />
      {ours && (
        <Block title={review.title} {...(asked ? { className: highlighted } : {})}>
          {asked ? (
            <>
              <p className="max-w-prose text-body text-ink">
                {`We are looking at the records of some of our members, and yours is one. Check it, then send it by ${formatDay(review.replyBy)}.`}
              </p>
              {review.words !== '' && <Paragraphs text={review.words} />}
              {review.answer !== '' && <Paragraphs text={review.answer} />}
              <div>
                <AskFirst
                  label="Send my record"
                  about=""
                  title="Send your record?"
                  description="We will read what you logged and planned this year, with your evidence. You cannot change it while we do."
                  confirm="Send my record"
                  keep="Not yet"
                  tone="primary"
                  pending={change.pending}
                  action={() =>
                    change.run(async () => {
                      const mine = await callApi(sendMyReview, {
                        params: { reviewId: review.id },
                      });
                      return { record: { ...record, open: false }, review: mine.review };
                    }, 'Your record is sent.')
                  }
                />
              </div>
            </>
          ) : (
            <>
              <p className="max-w-prose text-body text-ink">
                {review.status === 'sent'
                  ? 'You have sent this record. We will tell you once we have looked at it.'
                  : review.status === 'met'
                    ? 'We have looked at this record, and it is all in order.'
                    : 'We have looked at this record, and it does not meet what we ask for.'}
              </p>
              {review.answer !== '' && <Paragraphs text={review.answer} />}
            </>
          )}
        </Block>
      )}
      <SoFar record={record} />
      {!open && !ours && (
        <p className="max-w-prose text-body text-muted">This year&apos;s record is closed.</p>
      )}
      <Block title="What you did">
        {writing === 'new' ? (
          <ActivityForm
            record={record}
            activity={null}
            event={event}
            onSaved={saved}
            onCancel={cancel}
          />
        ) : (
          open && (
            <div>
              <Button
                variant="primary"
                className="w-full sm:w-auto"
                onClick={() => {
                  setWriting('new');
                }}
              >
                Log something you did
              </Button>
            </div>
          )
        )}
        {activities.length === 0 ? (
          writing !== 'new' && (
            <p className="max-w-prose text-body text-ink">
              {start === yearNow
                ? 'You have logged nothing yet this year. Courses, reading, events and learning at work can all go in.'
                : 'You logged nothing in this year.'}
            </p>
          )
        ) : (
          <ul role="list" className="flex flex-col gap-4">
            {activities.slice(0, limit).map((activity) =>
              writing === activity.id ? (
                <li
                  key={activity.id}
                  className="rounded-lg border border-divider bg-surface p-5 sm:p-6"
                >
                  <ActivityForm
                    record={record}
                    activity={activity}
                    onSaved={saved}
                    onCancel={cancel}
                  />
                </li>
              ) : (
                <ActivityCard
                  key={activity.id}
                  activity={activity}
                  record={record}
                  pending={change.pending}
                  run={run}
                  onChange={() => {
                    setWriting(activity.id);
                  }}
                />
              ),
            )}
          </ul>
        )}
        {activities.length > limit && (
          <div className="flex flex-col items-start gap-3">
            <p role="status" className="text-body text-muted">
              {`Showing ${String(limit)} of ${String(activities.length)}`}
            </p>
            <Button
              className="w-full sm:w-auto"
              onClick={() => {
                setLimit(limit + STEP);
              }}
            >
              Show more
            </Button>
          </div>
        )}
      </Block>
      <PlanPart record={record} pending={change.pending} run={run} />
    </>
  );
}

function YourDevelopment() {
  const search = useSearch(askedSchema);
  const { year, event } = search.success ? search.data : { year: null, event: null };
  const readRecord = useCallback(async () => {
    const [record, mine, events] = await Promise.all([
      callApi(getMyDevelopment, { query: year === null ? {} : { year } }),
      callApi(getMyMemberships, {}),
      event === null ? null : callApi(listMyEvents, {}),
    ]);
    const from = events?.past.find(({ id }) => id === event);
    const place = from?.mine;
    return {
      first: { record, review: mine.review },
      event:
        from === undefined || place?.canLog !== true
          ? null
          : { bookingId: place.bookingId, title: from.title, doneOn: from.startsOn },
    };
  }, [year, event]);
  const { read, retry } = useRead(readRecord);
  return (
    <MemberPage
      title="Professional development"
      read={read}
      retry={retry}
      missing={{
        text: 'You can record your professional development once you are a member.',
        to: MY_MEMBERSHIP_PATH,
        link: 'See your membership',
      }}
    >
      {({ first, event: from }) => (
        // Another year is another record, so nothing typed for one stays for the next.
        <Development key={first.record.year.startsOn} first={first} event={from} />
      )}
    </MemberPage>
  );
}

export default function DevelopmentPage() {
  return (
    <OwnScreen>
      <YourDevelopment />
    </OwnScreen>
  );
}
