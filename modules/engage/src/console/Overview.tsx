// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What needs doing in Communications, over the list of mailings: each thing
// links to the list it is on, and shows only to a member who can do it. The
// figures under it are the emails that went out month by month.

import {
  ChartPanel,
  DataTable,
  Link,
  MonthColumns,
  Panel,
  Stats,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

import type { EngageOverview } from '../contracts/index.ts';
import { loadOverview } from './loaders.ts';
import {
  ENGAGE_PATH,
  EVENTS_PATH,
  MAILING_SERVICE_PATH,
  PUBLIC_PAGE_PATH,
  STORIES_PATH,
} from './paths.ts';
import { monthName, shortMonth } from './words.ts';

const count = (value: number) => formatNumber(value);
const counted = (value: number, one: string, other: string) =>
  `${count(value)} ${value === 1 ? one : other}`;

/** What the member can do about each part. */
export interface Able {
  readonly write: boolean;
  readonly send: boolean;
  readonly link: boolean;
  readonly stories: boolean;
  readonly events: boolean;
  readonly page: boolean;
}

/** What needs doing, the most pressing first. */
export function needsDoing(
  { mailings, stories, events, page, mailingService }: EngageOverview,
  can: Able,
): { words: string; to: string }[] {
  return [
    ...((can.send || can.link) && mailingService !== null
      ? [
          {
            words:
              mailingService === 'stopped'
                ? 'Put the link to your mailing service right: it has stopped, so unsubscribes are not crossing'
                : 'Check the link to your mailing service: it has not been up to date for some hours',
            to: MAILING_SERVICE_PATH,
          },
        ]
      : []),
    ...(can.send && mailings.toRetry > 0
      ? [
          {
            words: `Try again: ${counted(mailings.toRetry, 'mailing has', 'mailings have')} emails that did not go out`,
            to: `${ENGAGE_PATH}?status=sent`,
          },
        ]
      : []),
    ...(can.events && events.toRecord > 0
      ? [
          {
            words: `Record who came to ${counted(events.toRecord, 'event', 'events')}`,
            to: EVENTS_PATH,
          },
        ]
      : []),
    ...(can.stories && stories.ready > 0
      ? [
          {
            words: `Publish ${counted(stories.ready, 'story', 'stories')} everyone has agreed to`,
            to: `${STORIES_PATH}?status=draft`,
          },
        ]
      : []),
    ...(can.write && mailings.drafts > 0
      ? [
          {
            words: `Finish ${counted(mailings.drafts, 'mailing', 'mailings')} still in draft`,
            to: `${ENGAGE_PATH}?status=draft`,
          },
        ]
      : []),
    ...(can.page && page === 'off'
      ? [{ words: 'Set up your public page of what you fund', to: PUBLIC_PAGE_PATH }]
      : []),
  ];
}

function EmailsByMonth({ months }: { months: EngageOverview['months'] }) {
  const sent = months.reduce((total, month) => total + month.sent, 0);
  const notSent = months.reduce((total, month) => total + month.notSent, 0);
  if (sent + notSent === 0) return null;
  return (
    <ChartPanel
      title="Emails by month"
      takeaway={`${counted(sent, 'email', 'emails')} went out in the last twelve months, and ${counted(notSent, 'person was', 'people were')} left out or could not be reached.`}
      numbers={
        <DataTable
          caption="Emails by month"
          captionHidden
          columns={[
            {
              key: 'month',
              header: 'Month',
              rowHeader: true,
              cell: (row: EngageOverview['months'][number]) => monthName(row.month),
            },
            { key: 'sent', header: 'Sent', align: 'end', cell: (row) => count(row.sent) },
            { key: 'notSent', header: 'Not sent', align: 'end', cell: (row) => count(row.notSent) },
          ]}
          rows={months}
          rowKey={(row) => row.month}
        />
      }
    >
      <MonthColumns
        title="Emails"
        series={[
          { key: 'sent', label: 'Sent', tone: 'success' },
          { key: 'notSent', label: 'Not sent', tone: 'muted' },
        ]}
        columns={months.map(({ month, sent: went, notSent: stayed }) => ({
          month,
          values: { sent: went, notSent: stayed },
        }))}
        format={(value) => count(Math.round(value * 10) / 10)}
        formatMonth={shortMonth}
        nameMonth={monthName}
      />
    </ChartPanel>
  );
}

/** Nothing at all until it has loaded, and nothing if it can't be read: the list is what the page is for. */
export function Overview() {
  const { state } = useLoad(loadOverview);
  const can: Able = {
    write: useCan('engage.mailings.manage'),
    send: useCan('engage.mailings.send'),
    link: useCan('engage.service.manage'),
    stories: useCan('engage.stories.manage'),
    events: useCan('engage.events.manage'),
    page: useCan('engage.page.manage'),
  };
  if (state.status !== 'ready' || state.value === null) return null;
  const overview = state.value;
  const needs = needsDoing(overview, can);
  return (
    <>
      <Stats
        label="Communications now"
        items={[
          { label: 'Mailings waiting to go out', value: count(overview.mailings.waiting) },
          { label: 'Stories published', value: count(overview.stories.published) },
          { label: 'Events coming up', value: count(overview.events.upcoming) },
          {
            label: 'Public page',
            value: overview.page === 'published' ? 'Published' : 'Not published',
          },
        ]}
      />
      {needs.length > 0 && (
        <Panel title="What needs doing">
          <ul role="list" className="flex flex-col gap-2">
            {needs.map(({ words, to }) => (
              <li key={words}>
                <Link to={to}>{words}</Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <EmailsByMonth months={overview.months} />
    </>
  );
}
