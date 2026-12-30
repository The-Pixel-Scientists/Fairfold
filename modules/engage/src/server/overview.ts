// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The section's first page (#400): what needs doing in mailings, stories and
// events, and how many emails went out in each of the last twelve months of
// the tenant's own time zone. Counts only, never a name.

import type { EngageOverview } from '../contracts/index.ts';
import { retryableFailures, RETRY_WINDOW_DAYS } from '../contracts/index.ts';
import { engageDb, type Args, type EngageDependencies, type Tx } from './context.ts';
import { agreedStories, storyPeople } from './live.ts';

const MONTHS = 12;
/** The mailing service is brought up to date hourly, so this many hours late is a fault. */
const BEHIND_MS = 6 * 3_600_000;

/** `count` months ending with the one `today` is in, oldest first, as YYYY-MM. */
function monthsTo(today: string, count: number): string[] {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(year, month - count + index, 1)).toISOString().slice(0, 7),
  );
}

export function overviewHandlers(deps: EngageDependencies) {
  async function mailings(tx: Tx): Promise<EngageOverview['mailings']> {
    const db = engageDb(tx);
    const states = await db
      .selectFrom('engage.mailing')
      .select((eb) => ['state', eb.fn.countAll<string>().as('mailings')])
      .groupBy('state')
      .execute();
    const inState = (...wanted: string[]): number =>
      states.reduce(
        (total, row) => total + (wanted.includes(row.state) ? Number(row.mailings) : 0),
        0,
      );
    const since = new Date(
      (deps.now?.() ?? new Date()).getTime() - RETRY_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    );
    const { mailings: toRetry } = await db
      .selectFrom('engage.mailing as m')
      .select((eb) => eb.fn.countAll<string>().as('mailings'))
      .where('m.state', '=', 'sent')
      .where('m.completed_at', '>=', since)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('engage.delivery as d')
            .select('d.id')
            .whereRef('d.mailing_id', '=', 'm.id')
            .where('d.state', '=', 'failed')
            .where('d.code', 'in', [...retryableFailures]),
        ),
      )
      .executeTakeFirstOrThrow();
    return {
      drafts: inState('draft'),
      waiting: inState('queued', 'sending'),
      toRetry: Number(toRetry),
    };
  }

  async function events(tx: Tx, today: string): Promise<EngageOverview['events']> {
    const db = engageDb(tx);
    const open = db.selectFrom('engage.event as e').where('e.cancelled_at', 'is', null);
    const upcoming = await open
      .select((eb) => eb.fn.countAll<string>().as('events'))
      .where((eb) =>
        eb(eb.fn.coalesce('e.ends_on', 'e.starts_on'), '>=', eb.cast<Date>(eb.val(today), 'date')),
      )
      .executeTakeFirstOrThrow();
    const toRecord = await open
      .select((eb) => eb.fn.countAll<string>().as('events'))
      .where((eb) =>
        eb(eb.fn.coalesce('e.ends_on', 'e.starts_on'), '<', eb.cast<Date>(eb.val(today), 'date')),
      )
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('engage.event_attendee as a')
            .select('a.id')
            .whereRef('a.event_id', '=', 'e.id')
            .where('a.status', '=', 'registered'),
        ),
      )
      .executeTakeFirstOrThrow();
    return { upcoming: Number(upcoming.events), toRecord: Number(toRecord.events) };
  }

  async function sentByMonth(
    tx: Tx,
    today: string,
    timeZone: string,
  ): Promise<EngageOverview['months']> {
    const wanted = monthsTo(today, MONTHS);
    const rows = await engageDb(tx)
      .selectFrom('engage.delivery')
      .select((eb) => {
        const month = eb.fn<string>('to_char', [
          eb.fn('timezone', [eb.val(timeZone), eb.ref('attempted_at')]),
          eb.val('YYYY-MM'),
        ]);
        return [
          month.as('month'),
          eb.fn.countAll<string>().filterWhere('state', '=', 'sent').as('sent'),
          eb.fn.countAll<string>().filterWhere('state', '<>', 'sent').as('not_sent'),
        ];
      })
      // A day over, so no time zone loses the start of the first month.
      .where(
        'attempted_at',
        '>=',
        new Date(Date.parse(`${wanted[0] ?? today}-01T00:00:00Z`) - 24 * 60 * 60 * 1000),
      )
      .groupBy('month')
      .execute();
    const byMonth = new Map(rows.map((row) => [row.month, row]));
    return wanted.map((month) => ({
      month,
      sent: Number(byMonth.get(month)?.sent ?? 0),
      notSent: Number(byMonth.get(month)?.not_sent ?? 0),
    }));
  }

  /** Nobody looks at a link that has worked for months, so one that is not working is said here. */
  async function mailingService(tx: Tx): Promise<EngageOverview['mailingService']> {
    const link = await engageDb(tx)
      .selectFrom('engage.service_link')
      .select(['status', 'audience_id', 'synced_at'])
      .where('status', '<>', 'ended')
      .executeTakeFirst();
    if (link === undefined) return null;
    if (link.status === 'stopped') return 'stopped';
    const since = (deps.now?.() ?? new Date()).getTime() - BEHIND_MS;
    const behind = link.synced_at !== null && link.synced_at.getTime() < since;
    return behind && link.audience_id !== null ? 'behind' : null;
  }

  async function getEngageOverview({ tx }: Args<unknown>): Promise<EngageOverview> {
    const timeZone = await deps.timeZone(tx);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(deps.now?.() ?? new Date());
    const stories = await storyPeople(tx);
    const ready = await agreedStories(tx, deps, 'draft');
    const page = await engageDb(tx)
      .selectFrom('engage.public_page')
      .select('published')
      .executeTakeFirst();
    return {
      mailings: await mailings(tx),
      stories: {
        drafts: stories.filter((story) => story.state === 'draft').length,
        ready: ready.length,
        published: stories.filter((story) => story.state === 'published').length,
      },
      events: await events(tx, today),
      page: page?.published === true ? 'published' : 'off',
      mailingService: await mailingService(tx),
      months: await sentByMonth(tx, today, timeZone),
    };
  }

  return { getEngageOverview };
}
