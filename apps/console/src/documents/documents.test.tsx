// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { heading, manager, ok } from '../programme/fixtures.ts';
import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const IMPORT = '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b';
const MEMBER = '4f5a6b7c-8d9e-4f0a-9b1c-3d4e5f6a7b8c';

const summary = (counts = { unmatched: 0, waiting: 0, stored: 0, refused: 0 }) => ({
  id: IMPORT,
  title: 'Files from our old grants system',
  matchOn: 'organisation',
  createdAt: '2026-12-14T10:00:00.000Z',
  createdBy: { membershipId: MEMBER, name: 'Priya Shah' },
  rows: counts.unmatched + counts.waiting + counts.stored + counts.refused,
  counts,
});

describe('documents', () => {
  it('lists the imports with how far each has got, and saves the hosts links may use', async () => {
    const sent = stubApi({
      ...manager(),
      'GET /console/historic-imports': ok({
        imports: [summary({ unmatched: 2, waiting: 10, stored: 1200, refused: 3 })],
      }),
      'GET /console/document-hosts': ok({ hosts: [] }),
      'PUT /console/document-hosts': ok({ hosts: ['contoso.sharepoint.com'] }),
    });
    openConsole('/northfield/documents');
    await heading('Documents');

    const figures = await screen.findByRole('group', { name: 'Historic files' });
    expect(within(figures).getByText('1,200')).toBeTruthy();
    const table = screen.getByRole('table', {
      name: 'Historic file imports, one row for each import',
    });
    expect(
      within(table)
        .getByRole('link', { name: 'Files from our old grants system' })
        .getAttribute('href'),
    ).toBe(`/northfield/documents/imports/${IMPORT}`);

    await userEvent.type(
      await screen.findByLabelText('Hosts links may point to', { exact: false }),
      'Contoso.SharePoint.com',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save the hosts' }));
    await screen.findByText('Saved. Links may point to contoso.sharepoint.com.');
    expect(sent.find(({ key }) => key === 'PUT /console/document-hosts')?.body).toEqual({
      hosts: ['contoso.sharepoint.com'],
    });
  });

  it('says so when there are more imports than the list holds', async () => {
    stubApi({
      ...manager(),
      'GET /console/historic-imports': ok({
        imports: [summary({ unmatched: 0, waiting: 0, stored: 5, refused: 0 })],
        truncated: true,
      }),
      'GET /console/document-hosts': ok({ hosts: [] }),
    });
    openConsole('/northfield/documents');
    await heading('Documents');
    await screen.findByText('The list of imports is cut short');
    await screen.findByText(/Only the 500 newest imports are listed/);
  });

  it('names every row left out, the rest opening when asked for', async () => {
    stubApi({
      ...manager(),
      [`GET /console/historic-imports/${IMPORT}/rows`]: ok({
        import: summary(),
        rows: [],
        next: null,
      }),
    });
    openConsole(`/northfield/documents/imports/${IMPORT}`);
    await heading('Files from our old grants system');

    const lines = Array.from({ length: 12 }, (_, index) => `folder/${String(index)}.pdf,OLD-1`);
    const manifest = new File([`File,Reference\n${lines.join('\n')}\n`], 'manifest.csv', {
      type: 'text/csv',
    });
    await userEvent.upload(screen.getByLabelText('Manifest'), manifest);
    await screen.findByText(/has 0 rows to send and 12 with a problem/);
    expect(screen.getByRole('list', { name: 'Rows left out' }).textContent).toContain('Row 11');
    await userEvent.click(screen.getByText('and 2 more'));
    const rest = screen.getByRole('list', { name: 'More rows left out' });
    expect(rest.textContent).toContain('Row 12');
    expect(rest.textContent).toContain('Row 13');
  });

  it('reads a manifest in the browser and sends its good rows, listing the lines left out', async () => {
    const rows = `POST /console/historic-imports/${IMPORT}/rows`;
    const sent = stubApi({
      ...manager(),
      [`GET /console/historic-imports/${IMPORT}/rows`]: ok({
        import: summary(),
        rows: [],
        next: null,
      }),
      [rows]: ok(summary({ unmatched: 0, waiting: 1, stored: 0, refused: 0 })),
    });
    openConsole(`/northfield/documents/imports/${IMPORT}`);
    await heading('Files from our old grants system');

    const manifest = new File(
      ['File,Reference,Date\nreport.pdf,GB-CHC-1234567,30/06/2019\nfolder/x.pdf,GB-CHC-1,\n'],
      'manifest.csv',
      { type: 'text/csv' },
    );
    await userEvent.upload(screen.getByLabelText('Manifest'), manifest);
    await screen.findByText(/has 1 row to send and 1 with a problem/);
    expect(screen.getByRole('list', { name: 'Rows left out' }).textContent).toContain('Row 3');
    await userEvent.click(screen.getByRole('button', { name: 'Send 1 row' }));
    await screen.findByText('1 of 1');
    expect(sent.find(({ key }) => key === rows)?.body).toEqual({
      rows: [
        {
          row: 2,
          fileName: 'report.pdf',
          reference: 'GB-CHC-1234567',
          label: null,
          documentOn: '2019-06-30',
        },
      ],
    });
  });
});
