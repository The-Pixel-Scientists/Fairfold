// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Funding Map screens and dialogs, at desktop width, at
// 320 px wide and at 200% zoom (ADR 0006), and at desktop width in the dark
// scheme, with the API's answers stubbed (atlas-api.ts).

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { nothing } from '../src/atlas/funding-fixtures.ts';
import { ids, stubAtlas } from './atlas-api.ts';
import type { AtlasOptions } from './atlas-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const ok = (body: unknown) => ({ status: 200, body });

async function go(page: Page, path: string, shows: string, options?: AtlasOptions) {
  await stubAtlas(page, options);
  await page.goto(`/northfield/funding-map${path}`);
  await expect(page.getByRole('heading', { name: shows, exact: true }).first()).toBeVisible();
}

const table = async (page: Page, name: string | RegExp) => {
  await expect(page.getByRole('table', { name }).first()).toBeVisible();
};

/** Opens a page, then the dialog one of its buttons opens. */
async function dialog(page: Page, path: string, shows: string, button: string, title: string) {
  await go(page, path, shows);
  await page.getByRole('button', { name: button }).first().click();
  const opened = page.getByRole('dialog', { name: title });
  await expect(opened).toBeVisible();
  return opened;
}

const states: readonly { name: string; open: (page: Page) => Promise<unknown> }[] = [
  { name: 'the overview', open: (page) => go(page, '', 'What needs doing') },
  {
    name: 'the overview before anything is set up',
    open: (page) => go(page, '', 'Set up themes and stages', { empty: true }),
  },
  { name: 'the map', open: (page) => go(page, '/map', 'The same facts as a table') },
  {
    name: 'the map with a place chosen',
    open: (page) => go(page, '/map?place=E12000001', 'The same facts as a table'),
  },
  {
    name: 'the map by funder',
    open: async (page) => {
      await go(page, '/map?by=funder', 'The same facts as a table', { by: 'funder' });
      await expect(page.getByRole('rowheader', { name: 'Merrowdale Trust' })).toBeVisible();
    },
  },
  {
    name: 'the map by year',
    open: async (page) => {
      await go(page, '/map?by=year', 'The same facts as a table', { by: 'year' });
      await expect(page.getByRole('rowheader', { name: '2023/24' })).toBeVisible();
    },
  },
  {
    name: 'the save a view dialog with its problem',
    open: async (page) => {
      const opened = await dialog(page, '/map', 'Map', 'Save this view', 'Save this view');
      await opened.getByRole('button', { name: 'Save view' }).click();
      await expect(opened.getByRole('alert').first()).toBeVisible();
    },
  },
  {
    name: 'places and causes',
    open: async (page) => {
      await go(page, '/places-and-causes', 'Places and causes');
      await table(page, /grants for each theme in each place/);
    },
  },
  {
    name: 'the note a gap dialog',
    open: (page) =>
      dialog(page, '/places-and-causes', 'Places and causes', 'Note it', 'Note a gap'),
  },
  {
    name: 'the gaps',
    open: async (page) => {
      await go(page, '/gaps', 'Gaps');
      await table(page, /./);
    },
  },
  { name: 'a gap', open: (page) => go(page, `/gaps/${ids.gap}`, 'Then and now') },
  {
    name: 'the change a gap dialog',
    open: (page) =>
      dialog(page, `/gaps/${ids.gap}`, 'Then and now', 'Change or move on', 'Change this gap'),
  },
  {
    name: 'the funders',
    open: async (page) => {
      await go(page, '/funders', 'Funders');
      await table(page, /./);
    },
  },
  { name: 'a funder', open: (page) => go(page, `/funders/${ids.funder}`, 'Newest grants') },
  {
    name: 'the grants',
    open: async (page) => {
      await go(page, '/grants', 'Grants');
      await table(page, /./);
    },
  },
  { name: 'a grant', open: (page) => go(page, `/grants/${ids.grant}`, 'Laptops to borrow') },
  {
    name: 'where the data comes from',
    open: (page) => go(page, '/sources', 'Our own grants'),
  },
  {
    name: 'the themes',
    open: async (page) => {
      await go(page, '/themes', 'Themes');
      await table(page, /./);
    },
  },
  {
    name: 'the add a theme dialog',
    open: (page) => dialog(page, '/themes', 'Themes', 'Add a theme', 'Add a theme'),
  },
  { name: 'the settings', open: (page) => go(page, '/settings', 'Stages a gap moves through') },
  {
    name: 'the add a stage dialog',
    open: (page) =>
      dialog(page, '/settings', 'Stages a gap moves through', 'Add a stage', 'Add a stage'),
  },
  {
    name: 'who else funds an organisation, with a name to settle',
    open: async (page) => {
      await go(page, `/organisations/${ids.organisation}`, 'Published under the same name');
      await table(page, /./);
    },
  },
  {
    name: 'an organisation nobody has published a grant to',
    open: (page) =>
      go(page, `/organisations/${ids.organisation}`, 'Who else funds Riverside Trust', {
        more: { [`GET /console/funding-map/organisations/${ids.organisation}`]: ok(nothing) },
      }),
  },
  {
    name: "who else funds them, on an organisation's page in CRM",
    open: async (page) => {
      await stubAtlas(page);
      await page.goto(`/northfield/crm/organisations/${ids.organisation}`);
      await expect(page.getByRole('region', { name: 'Who else funds them' })).toBeVisible();
    },
  },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const state of states) {
      test(`@a11y ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
