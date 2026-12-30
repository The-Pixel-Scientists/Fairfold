// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How many applications each open round has started and not sent. They are
// counts and no more: what is in an application, and who is writing it, is
// the applicant's own until they send it, and the page says so.

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  buttonClassName,
  DataTable,
  EmptyState,
  HorizontalBars,
  Link,
  PageHeader,
  Panel,
  Stats,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { ENOUGH_TO_COUNT, ENOUGH_UNSENT } from '../../contracts/index.ts';
import type { ApplicationsUnderWay } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { SUBMISSIONS_PATH } from '../submissions/paths.ts';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { dayIn, percent } from './dashboards.ts';
import { dashboardPath } from './paths.ts';
import {
  closesWords,
  daysLeft,
  countedWords,
  latelyIn,
  latelyWords,
  loadUnderWay,
  nearestWords,
  type RoundUnderWay,
} from './under-way.ts';

const wrap = 'block min-w-40 max-w-72 whitespace-normal wrap-anywhere';

const columns: readonly Column<RoundUnderWay>[] = [
  {
    key: 'round',
    header: 'Round',
    rowHeader: true,
    cell: (round) => (
      <span className={wrap}>
        <Link to={dashboardPath(round.id)}>{round.title}</Link>
        <span className="block text-sm text-muted">{round.programme.title}</span>
      </span>
    ),
  },
  {
    key: 'closes',
    header: 'Closes',
    cell: (round) => (
      <span className="block whitespace-nowrap">
        {formatDate(dayIn(new Date(round.closesAt), round.timezone))}
        <span className="block text-sm text-muted">{closesWords(daysLeft(round, new Date()))}</span>
      </span>
    ),
  },
  {
    key: 'unsent',
    header: 'Being written',
    align: 'end',
    cell: (round) => formatNumber(round.unsent),
  },
  {
    key: 'started',
    header: 'Started this week',
    align: 'end',
    cell: (round) => latelyWords(round.startedLately),
  },
  {
    key: 'changed',
    header: 'Changed this week',
    align: 'end',
    cell: (round) => latelyWords(round.changedLately),
  },
  {
    key: 'sent',
    header: 'Sent',
    align: 'end',
    cell: (round) => formatNumber(round.sent),
  },
  {
    key: 'sentLately',
    header: 'Sent this week',
    align: 'end',
    cell: (round) => formatNumber(round.sentLately),
  },
];

function UnderWayView({ rounds }: ApplicationsUnderWay) {
  if (rounds.length === 0) {
    return (
      <EmptyState title="No round is open" headingLevel="h2">
        <p>Counts appear here while a round is open to applicants.</p>
      </EmptyState>
    );
  }
  const total = (pick: (round: RoundUnderWay) => number) =>
    rounds.reduce((sum, round) => sum + pick(round), 0);
  const unsent = total((round) => round.unsent);
  const lately = latelyIn(rounds);
  const sent = total((round) => round.sent);
  return (
    <div className="flex flex-col gap-6">
      <Stats
        label="Applications in open rounds"
        items={[
          { label: 'Open rounds', value: formatNumber(rounds.length) },
          {
            label: 'Being written',
            value: formatNumber(unsent),
            detail:
              lately === null
                ? undefined
                : `${formatNumber(lately.started)} started this week${countedWords(rounds)}`,
          },
          {
            label: 'Changed this week',
            value: lately === null ? '–' : formatNumber(lately.changed),
            detail:
              unsent === 0
                ? 'Nothing waiting'
                : lately === null
                  ? 'Too few to say'
                  : `${percent(lately.changed, lately.unsent)} of ${formatNumber(lately.unsent)} being written${countedWords(rounds)}`,
          },
          {
            label: 'Sent',
            value: formatNumber(sent),
            detail: `${formatNumber(total((round) => round.sentLately))} this week`,
          },
        ]}
      />
      <Panel title="Each open round">
        <p className="-mt-2 max-w-prose text-body text-ink">{nearestWords(rounds, new Date())}</p>
        <div aria-hidden="true">
          <HorizontalBars
            series={[
              { name: 'Sent', fill: 'fill-accent' },
              { name: 'Being written', fill: 'fill-edge' },
            ]}
            max={Math.max(1, ...rounds.map((round) => Math.max(round.sent, round.unsent)))}
            rows={rounds.map((round) => ({
              key: round.id,
              label: (
                <>
                  <span className="font-medium">{round.title}</span>
                  <span className="block text-sm text-muted">{round.programme.title}</span>
                </>
              ),
              values: [
                { value: round.sent, text: formatNumber(round.sent) },
                { value: round.unsent, text: formatNumber(round.unsent) },
              ],
            }))}
          />
        </div>
        <DataTable
          caption="Applications in each open round"
          captionHidden
          columns={columns}
          rows={rounds}
          rowKey={(round) => round.id}
        />
      </Panel>
      <p className="max-w-prose text-sm text-muted">
        This week means the last seven days. You see how many applications are being written, and
        never what is in one or who is writing it: an application belongs to the applicant until
        they send it. This week&rsquo;s figures could give away who is behind in a small round, so
        one with fewer than {ENOUGH_TO_COUNT} being written shows a word in place of each number,
        and one with fewer than {ENOUGH_UNSENT} shows nothing for the week.
      </p>
    </div>
  );
}

function UnderWay() {
  const { state, retry } = useLoad(loadUnderWay);
  return (
    <>
      <PageHeader
        title="Applications under way"
        description="How many applications people have started in each open round, and how many they have sent."
        actions={
          <Link to={SUBMISSIONS_PATH} className={buttonClassName()}>
            Submissions
          </Link>
        }
      />
      <WhenLoaded state={state} label="Counting the applications" retry={retry}>
        {(counts) => <UnderWayView {...counts} />}
      </WhenLoaded>
    </>
  );
}

/** Applications under way in open rounds, for anyone who can read submissions. */
export default function UnderWayPage() {
  return (
    <ReadPage title="Applications under way">
      <UnderWay />
    </ReadPage>
  );
}
