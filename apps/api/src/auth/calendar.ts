// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own calendar link at the active tenant (ADR 0093): whether they
// have one, making one and stopping it. It is theirs alone, for the app they
// are signed in to, and gives no more than their own pages show, so it needs
// no step-up. Its address is answered once and only its hash is kept. What a
// calendar reads from it is ../calendar/feed.ts.

import { withTenant } from '@pixel-scientists/db';
import type { TenantId, Transaction } from '@pixel-scientists/db';
import { apiBasePath } from '@pixel-scientists/domain/api';
import { getCalendarLink, makeCalendarLink, stopCalendarLink } from '@pixel-scientists/domain/auth';
import { readCalendar } from '@pixel-scientists/domain/calendar';

import { recordAudit } from '../audit/writer.ts';
import type { RequestContext, RequestSession } from '../context.ts';
import { openTo } from '../membership-status.ts';
import { makeCredential } from '../modules/connect-secrets.ts';
import { ApiError } from '../problems.ts';
import { route, type Route } from '../routes/register.ts';
import type { Auth } from './index.ts';
import { sessionOf, type RouteDependencies } from './routes.ts';
import type { TenantTables } from './tables.ts';

export interface CalendarDependencies extends RouteDependencies {
  /** Whether the account lost its access after a time (./index.ts), which ends a link made before. */
  readonly accessLostSince: Auth['accessLostSince'];
}

const iso = (time: Date) => time.toISOString();

export function calendarRoutes(deps: CalendarDependencies): Route[] {
  /** Runs in the caller's tenant with their membership, held so that two requests take turns. */
  const asOwn = <T>(
    context: RequestContext,
    work: (
      tx: Transaction<unknown>,
      own: { readonly membershipId: string; readonly session: RequestSession },
    ) => Promise<T>,
  ): Promise<T> => {
    const session = sessionOf(context);
    return withTenant(deps.api, session.tenant, async (tx) => {
      const member = await tx
        .$extendTables<TenantTables>()
        .selectFrom('app.membership')
        .select('id')
        .where('user_id', '=', session.userId)
        .where(openTo(session.app))
        .forUpdate()
        .executeTakeFirst();
      if (member === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
      return work(tx, { membershipId: member.id, session });
    });
  };

  /** Takes the caller's link away, answering with its id if there was one. */
  const removed = (
    tx: Transaction<unknown>,
    { membershipId, session }: { membershipId: string; session: RequestSession },
  ) =>
    tx
      .$extendTables<TenantTables>()
      .deleteFrom('app.calendar_feed')
      .where('membership_id', '=', membershipId)
      .where('app', '=', session.app)
      .returning('id')
      .executeTakeFirst();

  const record = (
    tx: Transaction<unknown>,
    context: RequestContext,
    membershipId: string,
    action: 'platform.calendar_feed.made' | 'platform.calendar_feed.stopped',
    entityId: string,
  ) =>
    recordAudit(
      tx,
      { kind: 'user', membershipId, requestId: context.requestId },
      { action, entityId },
    );

  const addressOf = (session: RequestSession, key: string): string => {
    const { origins, consolePathPrefix = '' } = deps.settings;
    const base =
      session.app === 'console' ? `${origins.console}${consolePathPrefix}` : origins.portal;
    return `${base}${apiBasePath}${readCalendar.path}?key=${key}`;
  };

  return [
    route(getCalendarLink, async ({ context }) => {
      const { userId, tenant, app } = sessionOf(context);
      const found = await asOwn(context, (tx, { membershipId }) =>
        tx
          .$extendTables<TenantTables>()
          .selectFrom('app.calendar_feed')
          .select(['created_at', 'last_read_at'])
          .where('membership_id', '=', membershipId)
          .where('app', '=', app)
          .executeTakeFirst(),
      );
      // One that no longer works is none, so the page offers to make another.
      if (
        found === undefined ||
        (await deps.accessLostSince(userId, tenant, found.created_at, app))
      ) {
        return { link: null };
      }
      const { created_at: madeAt, last_read_at: readAt } = found;
      return { link: { madeAt: iso(madeAt), readAt: readAt === null ? null : iso(readAt) } };
    }),

    route(makeCalendarLink, ({ context }) =>
      asOwn(context, async (tx, own) => {
        const { membershipId, session } = own;
        const { value, hash } = makeCredential('calendar', session.tenant satisfies TenantId);
        await removed(tx, own);
        const made = await tx
          .$extendTables<TenantTables>()
          .insertInto('app.calendar_feed')
          .values({
            tenant_id: session.tenant,
            membership_id: membershipId,
            app: session.app,
            token_hash: hash,
          })
          .returning(['id', 'created_at'])
          .executeTakeFirstOrThrow();
        await record(tx, context, membershipId, 'platform.calendar_feed.made', made.id);
        return {
          address: addressOf(session, value),
          link: { madeAt: iso(made.created_at), readAt: null },
        };
      }),
    ),

    route(stopCalendarLink, ({ context }) =>
      asOwn(context, async (tx, own) => {
        const gone = await removed(tx, own);
        if (gone !== undefined) {
          await record(tx, context, own.membershipId, 'platform.calendar_feed.stopped', gone.id);
        }
        return undefined;
      }),
    ),
  ];
}
