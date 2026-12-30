// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { heading, manager, ok, programme, reads } from '../programme/fixtures.ts';
import { problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const LINK = '5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c';
const link = {
  id: LINK,
  url: 'https://files.example.org/board-paper',
  host: 'files.example.org',
  label: 'Board paper, March 2025',
  addedBy: { membershipId: '4f5a6b7c-8d9e-4f0a-9b1c-3d4e5f6a7b8c', name: 'Priya Shah' },
  addedAt: '2026-12-14T10:00:00.000Z',
};
const LIST = `GET /console/documents?programme=${programme.id}`;
const ADD = 'POST /console/documents/links';
const REMOVE = `DELETE /console/documents/links/${LINK}`;

const open = async () => {
  openConsole(`/northfield/programmes/${programme.id}`);
  await heading('Community Spaces Fund');
  return screen.findByRole('button', { name: 'Link a document' });
};

describe('the documents linked to a record', () => {
  it('asks before a link is removed, then says it has gone', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...manager(),
      ...reads,
      [LIST]: ok({ links: [link], files: [], hosts: [] }),
      [REMOVE]: { status: 204 },
    });
    await open();
    expect(
      screen.getByRole('link', { name: 'Board paper, March 2025 (opens in a new tab)' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^Remove ?the link Board paper/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Remove the link to Board paper, March 2025?',
    });
    expect(sent.some(({ key }) => key === REMOVE)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Remove the link' }));

    expect(await screen.findByText('The link to Board paper, March 2025 is removed.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Linked documents' })).toBeNull();
  });

  it('says a link was added, and puts the keyboard on an address that is refused', async () => {
    const user = userEvent.setup();
    const answers = {
      ...manager(),
      ...reads,
      [LIST]: ok({ links: [], files: [], hosts: ['files.example.org'] }),
      [ADD]: problem(422, 'Check the answers.', [
        { field: 'body.url', message: 'Use a link on files.example.org.' },
      ]),
    };
    stubApi(answers);
    await user.click(await open());
    const dialog = await screen.findByRole('dialog', { name: 'Link a document' });
    await user.type(within(dialog).getByLabelText('What the document is'), link.label);
    await user.type(within(dialog).getByLabelText('Address'), 'https://elsewhere.example');
    await user.click(within(dialog).getByRole('button', { name: 'Add the link' }));
    const fault = await within(dialog).findByRole('link', {
      name: /Use a link on files\.example\.org\.$/,
    });
    await user.click(fault);
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Address'));

    stubApi({ ...answers, [ADD]: ok({ links: [link], files: [], hosts: [] }) });
    await user.click(within(dialog).getByRole('button', { name: 'Add the link' }));
    expect(await screen.findByText('Board paper, March 2025 is linked.')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
