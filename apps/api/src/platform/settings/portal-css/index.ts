// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own CSS for its portal (ADR 0046). An upload is a draft, which
// only its preview link shows. Publishing it takes the funder's word that it
// now answers for the portal's accessibility, and that is what the audit
// event records. The version and the audit event name a stylesheet by its
// SHA-256 digest, never its text.

import { createHash, randomUUID } from 'node:crypto';

import type { AppPortalCss } from '@pixel-scientists/db/generated/app';
import { messages } from '@pixel-scientists/domain/platform';
import {
  getPortalCss,
  portalCssPreviewLink,
  publishPortalCss,
  removePortalCss,
  removePortalCssDraft,
  savePortalCssDraft,
  type PortalCssSettings,
} from '@pixel-scientists/domain/platform/settings';

import type { TenantTransaction } from '../../../database.ts';
import { ApiError } from '../../../problems.ts';
import { settingsChange } from '../../../modules/last-changes.ts';
import { route, type Handler, type Route } from '../../../routes/register.ts';
import { memberNames } from '../../members/names.ts';
import { cleanPortalCss } from './clean.ts';

const tables = (tx: TenantTransaction) =>
  tx.$extendTables<{ 'app.portal_css': AppPortalCss; 'app.tenant': { slug: string } }>();

const digest = (css: string | null): string | null =>
  css === null ? null : createHash('sha256').update(css).digest('hex');

const readRow = (tx: TenantTransaction) =>
  tables(tx)
    .selectFrom('app.portal_css')
    .select(['id', 'css', 'published_at', 'published_by', 'updated_at'])
    .select(['draft', 'draft_id', 'drafted_at', 'drafted_by']);

type Row = NonNullable<Awaited<ReturnType<ReturnType<typeof readRow>['executeTakeFirst']>>>;

interface Options {
  /** Whether this install lets funders use their own CSS. */
  readonly allowed: boolean;
  /** The portal's address, for the preview link. */
  readonly portalOrigin: string;
}

async function settings(
  tx: TenantTransaction,
  { allowed, portalOrigin }: Options,
  row: Row | undefined,
): Promise<PortalCssSettings> {
  const { slug } = await tables(tx)
    .selectFrom('app.tenant')
    .select('slug')
    .executeTakeFirstOrThrow();
  const names = await memberNames(
    tx,
    [row?.published_by, row?.drafted_by].filter((id) => typeof id === 'string'),
  );
  const sheet = (css: string, at: Date | string | null, by: string | null) => ({
    css,
    report: cleanPortalCss(css).report,
    at: new Date(at ?? 0).toISOString(),
    by: by === null ? null : (names.get(by) ?? null),
  });
  return {
    allowed,
    live:
      row === undefined || row.css === null
        ? null
        : sheet(row.css, row.published_at, row.published_by),
    draft:
      row === undefined || row.draft === null || row.draft_id === null
        ? null
        : {
            ...sheet(row.draft, row.drafted_at, row.drafted_by),
            id: row.draft_id,
            preview: portalCssPreviewLink(portalOrigin, slug, row.draft_id),
          },
    updatedAt: row === undefined ? null : new Date(row.updated_at).toISOString(),
  };
}

const conflict = (detail: string, reason: string) => new ApiError(409, detail, { reason });

export function portalCssRoutes(options: Options): readonly Route[] {
  const read = async (tx: TenantTransaction) =>
    settings(tx, options, await readRow(tx).executeTakeFirst());

  const mustAllow = () => {
    if (!options.allowed) throw conflict(messages.portalCssOff, 'portal_css_off');
  };

  const get: Handler<typeof getPortalCss> = ({ tx }) => read(tx);

  const save: Handler<typeof savePortalCssDraft> = async ({ tx, context, input }) => {
    mustAllow();
    const before = await readRow(tx).forUpdate().executeTakeFirst();
    const { css } = input.body;
    const set = {
      draft: css,
      draft_id: randomUUID(),
      drafted_at: new Date(),
      drafted_by: context.membership.id,
    };
    const saved = await tables(tx)
      .insertInto('app.portal_css')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...set }))
      .onConflict((conflicting) => conflicting.column('tenant_id').doUpdateSet(set))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'platform.portal_css.drafted',
      entityId: saved.id,
      changes: {
        'app.portal_css.draft': { before: digest(before?.draft ?? null), after: digest(css) },
      },
    });
    return read(tx);
  };

  const removeDraft: Handler<typeof removePortalCssDraft> = async ({ tx, context }) => {
    const before = await readRow(tx).forUpdate().executeTakeFirst();
    if (before !== undefined && before.draft !== null) {
      await tables(tx)
        .updateTable('app.portal_css')
        .set({ draft: null, draft_id: null, drafted_at: null, drafted_by: null })
        .where('id', '=', before.id)
        .execute();
      await context.audit.record({
        action: 'platform.portal_css.draft_removed',
        entityId: before.id,
        changes: { 'app.portal_css.draft': { before: digest(before.draft), after: null } },
      });
    }
    return read(tx);
  };

  /** Records what the portal uses now, as a version and an audit event. */
  const changed = async (
    context: Parameters<Handler<typeof publishPortalCss>>[0]['context'],
    action: 'platform.portal_css.published' | 'platform.portal_css.removed',
    row: Row,
    after: string | null,
  ) => {
    const from = digest(row.css);
    const to = digest(after);
    if (from !== to) {
      await context.config.record('platform.portal_css', row.id, [{ field: 'css', from, to }]);
    }
    await context.audit.record({
      action,
      entityId: row.id,
      changes: { 'app.portal_css.css': { before: from, after: to } },
    });
  };

  const publish: Handler<typeof publishPortalCss> = async ({ tx, context, input }) => {
    mustAllow();
    const row = await readRow(tx).forUpdate().executeTakeFirst();
    if (row === undefined || row.draft === null || row.draft_id !== input.body.draft) {
      throw conflict(messages.portalCssChanged, 'portal_css_draft_changed');
    }
    if (cleanPortalCss(row.draft).css === '') {
      throw conflict(messages.portalCssNothing, 'portal_css_nothing_left');
    }
    await tables(tx)
      .updateTable('app.portal_css')
      .set({
        css: row.draft,
        published_at: new Date(),
        published_by: context.membership.id,
        draft: null,
        draft_id: null,
        drafted_at: null,
        drafted_by: null,
      })
      .where('id', '=', row.id)
      .execute();
    await changed(context, 'platform.portal_css.published', row, row.draft);
    return read(tx);
  };

  const remove: Handler<typeof removePortalCss> = async ({ tx, context }) => {
    const row = await readRow(tx).forUpdate().executeTakeFirst();
    if (row !== undefined && row.css !== null) {
      await tables(tx)
        .updateTable('app.portal_css')
        .set({ css: null, published_at: null, published_by: null })
        .where('id', '=', row.id)
        .execute();
      await changed(context, 'platform.portal_css.removed', row, null);
    }
    return read(tx);
  };

  return [
    route(getPortalCss, get),
    route(savePortalCssDraft, save, settingsChange('app.portal_css')),
    route(removePortalCssDraft, removeDraft),
    route(publishPortalCss, publish),
    route(removePortalCss, remove),
  ];
}
