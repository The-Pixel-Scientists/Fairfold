// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for bringing data in (ADR 0067): the page that lists every
// import, matching a file's columns and words, and starting a grants history
// file from a saved matching, at desktop width, at 320 px wide, at 200% zoom
// and in the dark scheme, with the API's answers stubbed.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import type { Handler } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a busy machine can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (body: unknown): Handler => ({ status: 200, body });

const source = { id: uuid(1), name: 'Old grants database', used: true };

const matching = {
  id: uuid(3),
  name: 'Accounts export',
  source: { id: source.id, name: source.name },
  kind: 'organisations',
  columns: [
    { field: 'reference', heading: 'Account ref' },
    { field: 'name', heading: 'Account' },
    { field: 'legal_form', heading: 'Kind' },
    { field: 'own.region', heading: 'Region' },
  ],
  choices: [{ field: 'legal_form', value: 'CIO', means: 'charitable_incorporated_organisation' }],
  dates: 'day_first',
  savedAt: '2026-11-19T10:00:00.000Z',
  savedBy: 'Ada Testfield',
};

const past = {
  id: uuid(4),
  kind: 'organisations',
  title: null,
  source: source.name,
  stage: 'done',
  startedAt: '2026-11-19T10:00:00.000Z',
  startedBy: 'Ada Testfield',
  rows: 1200,
  added: 1100,
  changed: 60,
  refused: 40,
};

const list = {
  kinds: ['organisations', 'people', 'applications', 'payments'],
  imports: [
    past,
    { ...past, id: uuid(5), kind: 'payments', title: 'Payments to 2020', stage: 'part_done' },
    { ...past, id: uuid(6), kind: 'people', stage: 'failed', source: null },
  ],
  nextCursor: 'next-page',
  sources: [source, { id: uuid(2), name: 'Events tool', used: false }],
  matchings: [matching],
};

const ownFields = [
  {
    key: 'region',
    label: 'Region served',
    help: '',
    type: 'choice',
    records: ['organisation'],
    classification: 'internal',
    options: [
      { key: 'north', label: 'North' },
      { key: 'south', label: 'South' },
    ],
  },
  {
    key: 'founded',
    label: 'Founded on',
    help: '',
    type: 'date',
    records: ['organisation'],
    classification: 'internal',
    options: [],
  },
];

const permissions = [
  'platform.imports.use',
  'platform.settings.manage',
  'crm.records.read',
  'crm.imports.run',
  'grants.history.load',
];

const stub = (page: Page, kind: 'organisations' | 'applications') =>
  stubSignedIn(
    page,
    { permissions, modules: ['grants', 'crm'] },
    {
      'GET /console/imports': ok(list),
      // The stub matches by path alone; each state opens one kind of file.
      'GET /console/import-setup': ok({
        sources: list.sources,
        matchings: kind === 'organisations' ? list.matchings : [],
        fields: kind === 'organisations' ? ownFields : [],
      }),
      'GET /console/history-imports': ok({
        imports: [],
        programmes: [{ id: uuid(20), title: 'Community Spaces', rounds: [] }],
      }),
    },
  );

const csv = (...lines: string[]) => ({
  name: 'export.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(lines.join('\n')),
});

interface State {
  name: string;
  kind?: 'applications';
  open: (page: Page) => Promise<void>;
}

const states: State[] = [
  {
    name: 'the page that brings data in',
    open: async (page) => {
      await page.goto('/northfield/imports');
      await expect(page.getByRole('row', { name: /^Payments to 2020/ })).toBeVisible();
      await expect(page.getByRole('link', { name: 'People', exact: true }).first()).toBeVisible();
    },
  },
  {
    name: 'a system being renamed',
    open: async (page) => {
      await page.goto('/northfield/imports');
      await page.getByRole('button', { name: 'Rename Events tool' }).click();
      await expect(page.getByRole('textbox', { name: 'New name for Events tool' })).toBeFocused();
    },
  },
  {
    name: "a file matched from a saved matching, with the file's own words",
    open: async (page) => {
      await page.goto('/northfield/crm/import');
      await expect(
        page.getByRole('combobox', { name: 'Which system did the file come from?' }),
      ).toBeVisible();
      await page
        .getByLabel('CSV file')
        .setInputFiles(
          csv(
            'Account ref,Account,Kind,Region,Founded on',
            'A-1,Mill Lane Trust,CIO,North,03/04/1998',
            'A-2,Hill Farm Club,Club,Upland,',
          ),
        );
      await expect(page.getByRole('group', { name: /mean by each legal form/ })).toBeVisible();
      await expect(page.getByRole('group', { name: /mean by each Region served/ })).toBeVisible();
      await page.getByRole('combobox', { name: /^Founded on/ }).selectOption('5');
      await expect(page.getByRole('group', { name: /How does the file write/ })).toBeVisible();
      await page.getByRole('checkbox', { name: /Save this matching/ }).check();
      await expect(page.getByRole('textbox', { name: 'Name of the matching' })).toHaveValue(
        'Accounts export',
      );
    },
  },
  {
    name: 'a grants history file being matched',
    kind: 'applications',
    open: async (page) => {
      await page.goto('/northfield/history?kind=applications');
      await page
        .getByLabel('CSV file')
        .setInputFiles(csv('Application ID,Received,Status', 'OLD-1,03/04/2019,Won'));
      await expect(page.getByRole('group', { name: /mean by each outcome/ })).toBeVisible();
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
        await stub(page, state.kind ?? 'organisations');
        await state.open(page);
        await expect(page.locator('h1')).toHaveCount(1);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
