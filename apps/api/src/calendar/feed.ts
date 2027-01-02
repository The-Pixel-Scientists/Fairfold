// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a calendar app reads from a member's own link (ADR 0093). The key
// says who is asking and nothing more: every date is read as that member,
// under the permission, module switch and scope of the page that shows it,
// each time. So a link gives what they could see today, and gives nothing
// once their membership ends or their account loses its access.
//
// A key that is unknown, stopped or ended reads as a missing page. A tool
// the member may not use adds nothing. Any other failure fails the whole
// read, because a calendar that is given fewer dates takes the rest away.

import { calendarFile } from '@pixel-scientists/domain/platform';
import type { App, CalendarEntry } from '@pixel-scientists/domain/platform';
import type { readCalendar } from '@pixel-scientists/domain/calendar';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import type { AuditFor, RequestSession } from '../context.ts';
import type { InTenant, TenantTransaction } from '../database.ts';
import { openTo } from '../membership-status.ts';
import { readCredential } from '../modules/connect-secrets.ts';
import type { CalendarSource } from '../modules/types.ts';
import { asMember, withTenantScope, type ScopeResolvers } from '../policy/index.ts';
import { ApiError } from '../problems.ts';
import { withoutServices, type Handler } from '../routes/register.ts';

type FeedTables = {
  'app.calendar_feed': {
    id: string;
    membership_id: string;
    app: App;
    token_hash: Buffer;
    created_at: Date;
    last_read_at: Date | null;
  };
  'app.membership': { id: string; user_id: string; roles: string[]; status: string };
  'app.tenant': { id: string; slug: string; name: string; status: string; timezone: string };
};

export interface FeedDependencies {
  readonly inTenant: InTenant;
  readonly sources: readonly CalendarSource[];
  readonly resolvers: ScopeResolvers;
  readonly audit: AuditFor;
  /** Whether an account lost its access to the link's app after `since`; the auth module answers. */
  readonly accessLostSince: (
    userId: string,
    tenantId: string,
    since: Date,
    app: App,
  ) => Promise<boolean>;
  /** Each app's address, which a page's path follows under the organisation's own. */
  readonly bases: Readonly<Record<App, string>>;
}

const HOUR_MS = 3_600_000;
/** How often a calendar is asked to look again. Each app takes it as a suggestion. */
const EVERY_HOURS = 1;

/** What a source answers for a member who may not see its page. */
const NOT_THEIRS: ReadonlySet<number> = new Set([403, 404, 409]);

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

export function calendarFeed(deps: FeedDependencies): Handler<typeof readCalendar> {
  /** Whose link it is, or undefined for a key that does not count. */
  async function readLink(tenant: ReturnType<typeof trustedTenantId>, hash: Buffer) {
    // The key's tenant is a claim, and the transaction there looks its own hash up and nothing else.
    const link = await deps.inTenant(tenant, (tx) =>
      tx
        .$extendTables<FeedTables>()
        .selectFrom('app.calendar_feed as f')
        .innerJoin('app.membership as m', 'm.id', 'f.membership_id')
        .innerJoin('app.tenant as t', (join) => join.on('t.status', '=', 'active'))
        .select([
          'f.id',
          'f.app',
          'f.created_at',
          'f.last_read_at',
          'm.user_id',
          't.slug',
          't.name',
          't.timezone',
        ])
        .where('f.token_hash', '=', hash)
        .where((eb) =>
          eb.or([
            eb('m.status', '=', 'active'),
            eb.and([eb('f.app', '=', 'portal'), openTo('portal', 'm')(eb)]),
          ]),
        )
        .executeTakeFirst(),
    );
    return link === undefined ||
      (await deps.accessLostSince(link.user_id, tenant, link.created_at, link.app))
      ? undefined
      : link;
  }

  /** So that the member can see a calendar still reads it. Not at every read, which may come often. */
  const noteRead = (tx: TenantTransaction, id: string) =>
    tx
      .$extendTables<FeedTables>()
      .updateTable('app.calendar_feed')
      .set((eb) => ({ last_read_at: eb.fn<Date>('now', []) }))
      .where('id', '=', id)
      .execute();

  return async ({ context: { requestId }, input }) => {
    const key = readCredential('calendar', input.query.key);
    if (key === null) throw notFound();
    const tenant = trustedTenantId(key.tenantId);
    const link = await readLink(tenant, key.hash);
    if (link === undefined) throw notFound();

    const session: RequestSession = {
      userId: link.user_id,
      app: link.app,
      tenant,
      // They were signed in fully when they made the link, and no source needs them to confirm again.
      mfa: 'complete',
      recentAuthAt: null,
      email: () => Promise.reject(new Error('A calendar link reads no email address.')),
    };
    const { bases } = deps;
    const base = bases[link.app];
    const entries: CalendarEntry[] = [];
    // One after another: a calendar can wait, and the pool is for people.
    for (const { like, entries: read } of deps.sources) {
      if (like.audience !== link.app) continue;
      try {
        const found = await asMember(
          deps.inTenant,
          {
            route: like,
            context: { requestId, app: link.app, session },
            input: { params: {}, query: {}, body: undefined },
            resolvers: withTenantScope(deps.resolvers),
            audit: deps.audit,
          },
          (tx, member) => read({ tx, context: withoutServices(member) }),
        );
        entries.push(
          ...found.map(({ to, ...entry }) => ({ ...entry, url: `${base}/${link.slug}${to}` })),
        );
      } catch (error) {
        if (!(error instanceof ApiError) || !NOT_THEIRS.has(error.status)) throw error;
      }
    }

    if (link.last_read_at === null || Date.now() - link.last_read_at.getTime() > HOUR_MS) {
      await deps.inTenant(tenant, (tx) => noteRead(tx, link.id));
    }
    return {
      type: 'text/calendar',
      body: calendarFile(entries, {
        host: new URL(base).host,
        feed: { name: link.name, everyHours: EVERY_HOURS, timeZone: link.timezone },
      }),
      headers: { 'content-disposition': 'inline; filename="calendar.ics"' },
    };
  };
}
