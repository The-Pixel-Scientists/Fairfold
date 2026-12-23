// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the settings specs: a funder that keeps what is
// saved, so a spec can change something and see it afterwards, and answers
// for the stylesheet and logo that the console loads by address. Answers are
// plain JSON in the shape of the contracts in packages/domain/src/platform/settings;
// the console checks each one against its contract.

import { themeCss as buildThemeCss } from '@pixel-scientists/domain/platform/settings';
import type { PortalCssSettings } from '@pixel-scientists/domain/platform/settings';
import type { Page } from '@playwright/test';

import { consoleSession, stubSignedIn } from './auth-api.ts';
import type { Handler, SentRequest } from './auth-api.ts';
import { solidPng } from './png.ts';

export interface Funder {
  name: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  brandColour: string;
  preset: 'standard' | 'rounded' | 'square';
  hasLogo: boolean;
  grants: boolean;
}

export const standard: Funder = {
  name: 'Northfield Foundation',
  timeZone: 'Europe/London',
  fiscalYearStartMonth: 4,
  brandColour: '#1f4bb8',
  preset: 'standard',
  hasLogo: false,
  grants: true,
};

/** A saved custom look, for the specs that check the console in it. */
export const custom: Funder = {
  ...standard,
  brandColour: '#0b5d3b',
  preset: 'rounded',
  hasLogo: true,
};

/**
 * Setting up programmes is here so the funder's home page opens for them,
 * with no programmes yet: without it they would be sent on to Team.
 */
const administrator = [
  'grants.programmes.manage',
  'platform.settings.manage',
  'platform.members.manage',
  'platform.audit.read',
  'platform.warehouse.export',
  'grants.data.export',
];

/** The stylesheet the API serves for a look, from the function it uses. */
export function themeCss({ brandColour, preset }: Pick<Funder, 'brandColour' | 'preset'>): string {
  return buildThemeCss({ brandColour, preset });
}

const tokens = (funder: Funder) => ({
  brandColour: funder.brandColour,
  preset: funder.preset,
  hasLogo: funder.hasLogo,
});

const found = { removed: [], removedCount: 0, advice: [], adviceCount: 0 };

/** What the Look page reads of the portal's own stylesheets: one in use, and a draft with findings of each kind. */
export const portalStylesheets: PortalCssSettings = {
  allowed: true,
  live: {
    css: "[data-part='header'] { border-block-end: 4px solid var(--color-accent); }",
    report: found,
    at: '2027-01-05T09:00:00Z',
    by: 'Priya Shah',
  },
  draft: {
    css: '@import "fonts.css";',
    report: {
      removed: [
        { line: 1, text: '@import "fonts.css"', reason: 'import' },
        { line: 12, text: 'background: url(https://example.org/pattern.png)', reason: 'address' },
      ],
      removedCount: 2,
      advice: [{ line: 20, text: '.rounded-lg', reason: 'class' }],
      adviceCount: 1,
    },
    at: '2027-01-06T14:30:00Z',
    by: 'Priya Shah',
    id: '00000000-0000-4000-8000-0000000000d1',
    preview: 'http://portal.localhost/northfield/?draft-look=00000000-0000-4000-8000-0000000000d1',
  },
};

export interface SettingsStub {
  /** What is saved. A spec may change it between steps. */
  funder: Funder;
  sent: SentRequest[];
}

/**
 * A signed-in administrator of a funder that keeps what is saved. `more`
 * adds or replaces answers, keyed like `GET /console/settings`.
 */
export async function stubSettings(
  page: Page,
  start: Funder = standard,
  more: Record<string, Handler> = {},
  permissions: string[] = administrator,
): Promise<SettingsStub> {
  const funder = { ...start };
  const ok = (body: unknown) => ({ status: 200, body });
  const sent = await stubSignedIn(
    page,
    {},
    {
      // With Grants off the session drops its permissions and no longer lists the tool.
      'GET /auth/session': () =>
        ok(
          consoleSession({
            modules: funder.grants ? ['grants'] : [],
            permissions: permissions.filter(
              (permission) => funder.grants || !permission.startsWith('grants.'),
            ),
          }),
        ),
      'GET /public/tenants/northfield': () => ok({ name: funder.name, theme: tokens(funder) }),
      'GET /console/programmes': () => ok({ programmes: [] }),
      'GET /console/settings': () =>
        ok({
          name: funder.name,
          timeZone: funder.timeZone,
          fiscalYearStartMonth: funder.fiscalYearStartMonth,
        }),
      'PUT /console/settings': (body) => {
        Object.assign(funder, body);
        return ok(body);
      },
      'GET /console/settings/days-off': () => ok({ dates: [] }),
      'GET /console/settings/theme': () => ok(tokens(funder)),
      'PUT /console/settings/theme': (body) => {
        Object.assign(funder, body);
        return ok(tokens(funder));
      },
      // A portal stylesheet in use and a newer one waiting, with something found in each kind.
      'GET /console/settings/portal-css': () => ok(portalStylesheets),
      'PUT /console/settings/theme/logo': () => {
        funder.hasLogo = true;
        return ok(tokens(funder));
      },
      'DELETE /console/settings/theme/logo': () => {
        funder.hasLogo = false;
        return ok(tokens(funder));
      },
      // A funder with one word and two stages of its own; a save is answered with what was sent.
      'GET /console/settings/wording': () =>
        ok({
          words: [{ key: 'role.programme_manager', text: 'Grants officer' }],
          defaultStages: ['Sift', 'Panel'],
        }),
      'PUT /console/settings/wording': (body) => ok(body),
      // One website listed; a new one is answered as added.
      'GET /console/settings/embed-origins': () =>
        ok({
          served: true,
          origins: [
            {
              id: '00000000-0000-4000-8000-0000000000e1',
              origin: 'https://www.northfield.example',
              createdAt: '2027-01-05T09:00:00Z',
            },
          ],
        }),
      'GET /console/settings/modules': () =>
        ok({ modules: [{ module: 'grants', enabled: funder.grants }] }),
      'PATCH /console/settings/modules': (body) => {
        funder.grants = (body as { enabled: boolean }).enabled;
        return ok({ modules: [{ module: 'grants', enabled: funder.grants }] });
      },
      ...more,
    },
  );

  // Routes added later answer first, so these take the stylesheet and logo from the JSON catch-all.
  await page.route('**/api/public/tenants/northfield/theme.css', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: themeCss(funder) }),
  );
  await page.route('**/api/public/tenants/northfield/logo', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: solidPng(240, 80, [11, 93, 59]),
    }),
  );
  return { funder, sent };
}
