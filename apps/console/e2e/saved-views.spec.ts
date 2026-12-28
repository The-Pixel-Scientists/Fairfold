// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saved views on the submissions list, and the CSV export of one (E7,
// S12-49), against a stubbed API. Choosing a view shows its filters, saving
// sends the list's filters with every column, and exporting sends the view's
// id alone, then links the file once the job has made it. Someone without
// the export permission sees no export.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoViolations } from './auth-axe.ts';
import type { Handler } from './auth-api.ts';
import { ids, stubSubmissions } from './submissions-api.ts';
import { submissionRows } from './submissions-steps.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VIEW = uuid(9101);
const SAVED = uuid(9102);
const REQUEST = uuid(9103);
const FILE = uuid(9104);

const columns = [
  'organisation',
  'programme',
  'round',
  'stage',
  'status',
  'submittedAt',
  'late',
  'eligibility',
  'owner',
  'labels',
].map((id) => ({ kind: 'column', id }));

const view = (id: string, name: string, filter: Record<string, unknown>) => ({
  id,
  name,
  filter,
  sort: { by: 'submittedAt', direction: 'desc' },
  columns,
  createdBy: { membershipId: uuid(9001), name: 'Ada Lovelace' },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
});

const withdrawn = view(VIEW, 'Withdrawn this round', { roundId: ids.round, status: 'withdrawn' });

const exporter = [
  'party.records.read',
  'grants.programmes.manage',
  'grants.applications.read',
  'grants.applications.triage',
  'grants.applications.export',
];

interface Sent {
  key: string;
  body: unknown;
}

/** The saved views, a save that answers the view, and an export that is ready at once. */
function views(sent: Sent[]): Record<string, Handler> {
  return {
    'GET /console/saved-views': { status: 200, body: { views: [withdrawn] } },
    'POST /console/saved-views': (body) => {
      sent.push({ key: 'POST /console/saved-views', body });
      const { name, filter } = body as { name: string; filter: Record<string, unknown> };
      return { status: 201, body: view(SAVED, name, filter) };
    },
    'POST /console/csv-exports': (body) => {
      sent.push({ key: 'POST /console/csv-exports', body });
      return { status: 202, body: { requestId: REQUEST } };
    },
    [`GET /console/csv-exports/${REQUEST}`]: {
      status: 200,
      body: {
        id: REQUEST,
        requestedAt: '2026-12-06T10:00:00.000Z',
        status: 'ready',
        fileId: FILE,
        expiresAt: '2026-12-13T10:00:00.000Z',
      },
    },
  };
}

async function open(page: Page, permissions?: string[]): Promise<Sent[]> {
  const sent: Sent[] = [];
  await stubSubmissions(page, undefined, views(sent), permissions);
  await page.goto('/northfield/submissions');
  await expect(submissionRows(page).first()).toBeVisible();
  return sent;
}

const chooser = (page: Page) => page.getByRole('combobox', { name: 'View', exact: true });

test.describe('saved views on the submissions list', () => {
  test("choosing a view shows the list with the view's filters", async ({ page }) => {
    await open(page);
    await chooser(page).selectOption({ label: 'Withdrawn this round' });
    await expect(page).toHaveURL(/status=withdrawn/);
    await expect(page).toHaveURL(new RegExp(`roundId=${ids.round}`));
  });

  test("saving sends the list's filters with every column, and chooses the new view", async ({
    page,
  }) => {
    const sent = await open(page);
    await page.getByRole('combobox', { name: 'Status' }).selectOption({ label: 'Submitted' });
    await expect(page).toHaveURL(/status=submitted/);
    await page.getByRole('button', { name: 'Save this list as a view' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save view' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Submitted, all rounds');
    await dialog.getByRole('button', { name: 'Save view' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('main').getByRole('status').filter({ hasText: 'View saved.' }),
    ).toBeVisible();
    await expect(chooser(page)).toHaveValue(SAVED);
    expect(sent).toEqual([
      {
        key: 'POST /console/saved-views',
        body: {
          name: 'Submitted, all rounds',
          filter: { status: 'submitted' },
          sort: { by: 'submittedAt', direction: 'desc' },
          columns,
        },
      },
    ]);
  });

  test("exporting sends the view's id alone and links the file once it is made", async ({
    page,
  }) => {
    const sent = await open(page, exporter);
    await expect(page.getByText('Save the view first, then export it as CSV.')).toBeVisible();
    await chooser(page).selectOption({ label: 'Withdrawn this round' });
    await page.getByRole('button', { name: 'Export as CSV' }).click();
    const link = page.getByRole('link', { name: 'Download CSV export' });
    await expect(link).toHaveAttribute('href', `/api/console/files/${FILE}`);
    expect(sent).toEqual([{ key: 'POST /console/csv-exports', body: { viewId: VIEW } }]);
    await expectNoViolations(page);
  });

  test('says the export uses the saved view once the filters change', async ({ page }) => {
    await open(page, exporter);
    await chooser(page).selectOption({ label: 'Withdrawn this round' });
    await expect(page).toHaveURL(/status=withdrawn/);
    await page.getByRole('combobox', { name: 'Status' }).selectOption({ label: 'Submitted' });
    await expect(
      page.getByText(
        'The export uses the saved version of this view, not the changes you have made.',
      ),
    ).toBeVisible();
  });

  test('whoever manages programmes can delete a view', async ({ page }) => {
    const sent = await open(page, exporter);
    await page.route(`**/api/console/saved-views/${VIEW}`, async (route) => {
      sent.push({ key: `${route.request().method()} /console/saved-views/:id`, body: null });
      await route.fulfill({ status: 204 });
    });
    await chooser(page).selectOption({ label: 'Withdrawn this round' });
    await page.getByRole('button', { name: 'Delete this view' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete view' });
    await expect(dialog).toContainText('goes for everyone at your organisation');
    await expectNoViolations(page);
    await dialog.getByRole('button', { name: 'Delete view' }).click();
    await expect(
      page.getByRole('main').getByRole('status').filter({ hasText: 'View deleted.' }),
    ).toBeVisible();
    await expect(chooser(page).getByRole('option', { name: 'Withdrawn this round' })).toHaveCount(
      0,
    );
    expect(sent).toEqual([{ key: 'DELETE /console/saved-views/:id', body: null }]);
  });

  test('offers no export to someone without the export permission', async ({ page }) => {
    await open(page);
    await chooser(page).selectOption({ label: 'Withdrawn this round' });
    await expect(page).toHaveURL(/status=withdrawn/);
    await expect(page.getByRole('button', { name: 'Export as CSV' })).toHaveCount(0);
  });
});
