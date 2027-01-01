// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own number and date formats at the active tenant (ADR 0064).
// It changes how figures look on their screens and nothing else: emails and
// documents, which many people read, keep the organisation's. So it needs no
// step-up, and the session it answers with is the one the request holds.

import { withTenant } from '@pixel-scientists/db';
import { chooseFormats } from '@pixel-scientists/domain/auth';

import { recordAudit } from '../audit/writer.ts';
import { openTo } from '../membership-status.ts';
import { ApiError } from '../problems.ts';
import { route, type Route } from '../routes/register.ts';
import { sessionBody, sessionOf, type RouteDependencies } from './routes.ts';
import { detailsOf } from './sessions.ts';
import type { TenantTables } from './tables.ts';

export function formatRoutes(deps: RouteDependencies): Route[] {
  return [
    route(chooseFormats, async ({ context, input }) => {
      const session = sessionOf(context);
      const after = input.body.formats;
      await withTenant(deps.api, session.tenant, async (tx) => {
        const db = tx.$extendTables<TenantTables>();
        const member = await db
          .selectFrom('app.membership')
          .select(['id', 'formats'])
          .where('user_id', '=', session.userId)
          .where(openTo(session.app))
          .forUpdate()
          .executeTakeFirst();
        if (member === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
        if (member.formats === after) return;
        await db
          .updateTable('app.membership')
          .set({ formats: after })
          .where('id', '=', member.id)
          .execute();
        await recordAudit(
          tx,
          { kind: 'user', membershipId: member.id, requestId: context.requestId },
          {
            action: 'platform.membership.formats_changed',
            entityId: member.id,
            changes: { 'app.membership.formats': { before: member.formats, after } },
          },
        );
      });
      const { expiresAt, reauthenticatedAt, tokenHash } = detailsOf(session);
      return sessionBody(deps.api, {
        ...session,
        email: await session.email(),
        expiresAt,
        reauthenticatedAt,
        tokenHash,
      });
    }),
  ];
}
