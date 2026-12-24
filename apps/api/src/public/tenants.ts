// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the portal reads before anyone signs in (ADR 0019): a tenant's name,
// theme tokens, stylesheet and logo, by its slug. The routes need no session
// and set no tenant; they reach the data only through the two public
// functions, which answer for an active tenant alone. An unknown, suspended
// or malformed slug, and a tenant with no logo, all answer the same 404.
// The stylesheet is built from the tenant's own tokens when it has them, and
// from its preset look when it has none or they no longer pass the checks. Its
// own CSS (ADR 0046) is cleaned each time, whatever was let in when it was saved.

import { defaultTheme, formatCountryOf, type TokenSet } from '@pixel-scientists/domain/platform';
import {
  themeCss,
  type getLogo,
  type getPublicPortalCss,
  type getPublicPortalCssDraft,
  type getPublicTenant,
  type getThemeCss,
} from '@pixel-scientists/domain/platform/settings';

import type { PublicTenantRow } from '@pixel-scientists/db';

import type { PublicTenants } from '../database.ts';
import type { OpenToAll } from '../modules/types.ts';
import { cleanPortalCss } from '../platform/settings/portal-css/clean.ts';
import { ApiError } from '../problems.ts';
import type { Handler } from '../routes/register.ts';

const notFound = (): Error => new ApiError(404, undefined, { reason: 'not_found' });

/** Where a stylesheet problem is logged, as a code and never the tokens. */
export interface PublicLog {
  warn(object: { code: string; client?: string }, message: string): void;
}

/**
 * The stylesheet for the tenant's tokens, or for its preset look if it has
 * none or they no longer pass (a rule changed since they were saved), or the
 * default look if the stored colour fails contrast too.
 */
function stylesheet(found: PublicTenantRow, log: PublicLog | undefined): string {
  if (found.tokens !== null) {
    try {
      // themeCss() parses and checks the tokens itself before writing any value.
      return themeCss({ tokens: found.tokens as TokenSet });
    } catch {
      log?.warn({ code: 'theme_tokens_invalid' }, 'Stored theme tokens failed the checks');
    }
  }
  try {
    return themeCss(found.theme);
  } catch {
    return themeCss(defaultTheme);
  }
}

/** How many cleaned stylesheets to keep, so a busy portal's is not read afresh for each visitor. */
const KEPT_SHEETS = 50;

/** Cleans a funder's CSS on every answer, keeping the last few results by the text they came from. */
function portalCssCleaner() {
  const kept = new Map<string, string>();
  return (source: string): string => {
    const css = kept.get(source) ?? cleanPortalCss(source).css;
    kept.delete(source);
    kept.set(source, css);
    const [oldest] = kept.keys();
    if (kept.size > KEPT_SHEETS && oldest !== undefined) kept.delete(oldest);
    return css;
  };
}

/**
 * `portalCss` is whether the operator lets funders use their own CSS (ADR
 * 0046), and `demo` whether this is a hosted demo (ADR 0051).
 */
export function publicHandlers(
  tenants: PublicTenants,
  log?: PublicLog,
  openToAll: readonly OpenToAll[] = [],
  portalCss = true,
  demo = false,
) {
  const clean = portalCssCleaner();
  const getPublicTenantHandler: Handler<typeof getPublicTenant> = async ({ input }) => {
    const found = await tenants.tenant(input.params.slug);
    if (found === undefined) throw notFound();
    const { slug } = input.params;
    const grants: OpenToAll = {
      module: 'grants',
      open: async () => (await tenants.rounds(slug)).length > 0,
    };
    const open = await Promise.all(
      [grants, ...openToAll].map(async (tool) => ((await tool.open(slug)) ? [tool.module] : [])),
    );
    return {
      name: found.name,
      theme: found.theme,
      portalCss: portalCss && found.hasPortalCss,
      formats: formatCountryOf(found.formats),
      open: open.flat(),
      ...(demo ? { demo } : {}),
    };
  };

  const getThemeCssHandler: Handler<typeof getThemeCss> = async ({ input }) => {
    const found = await tenants.tenant(input.params.slug);
    if (found === undefined) throw notFound();
    return { type: 'text/css', body: stylesheet(found, log) };
  };

  const getLogoHandler: Handler<typeof getLogo> = async ({ input }) => {
    const found = await tenants.logo(input.params.slug);
    if (found === undefined) throw notFound();
    return {
      type: found.logoType,
      body: found.logo,
      headers: { 'content-disposition': 'inline' },
    };
  };

  const ownCss = async (slug: string, draftId: string | null) => {
    const source = portalCss ? await tenants.portalCss(slug, draftId) : undefined;
    if (source === undefined) throw notFound();
    return { type: 'text/css' as const, body: clean(source) };
  };

  const getPublicPortalCssHandler: Handler<typeof getPublicPortalCss> = ({ input }) =>
    ownCss(input.params.slug, null);

  const getPublicPortalCssDraftHandler: Handler<typeof getPublicPortalCssDraft> = ({ input }) =>
    ownCss(input.params.slug, input.params.draftId);

  return {
    getPublicPortalCssHandler,
    getPublicPortalCssDraftHandler,
    getPublicTenantHandler,
    getThemeCssHandler,
    getLogoHandler,
  };
}
