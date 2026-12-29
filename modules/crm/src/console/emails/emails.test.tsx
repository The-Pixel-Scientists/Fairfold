// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { id, open, session, stubFetch } from '../harness.test.tsx';

const EMAIL = id(70);
const GRANT = id(71);

const grant = { applicationId: GRANT, label: 'Digital skills for all', matchedBy: 'link' };

const email = {
  id: EMAIL,
  subject: 'Your grant',
  sentAt: '2026-12-01T10:00:00.000Z',
  direction: 'sent',
  from: { name: 'Mia Hart', address: 'mia@example.org' },
  attachments: 0,
  erased: false,
  to: ['ada@example.org'],
  cc: [],
  body: 'Thank you.',
  bodyCut: false,
  source: 'copied',
  loggedBy: { id: id(60), name: 'Mia Hart' },
  loggedAt: '2026-12-01T10:05:00.000Z',
  files: [],
  parties: [],
  grants: [grant],
};

describe('the grants on a logged email', () => {
  it('can be taken off, and put back after a slip', async () => {
    const user = userEvent.setup();
    let saves = 0;
    const sent = stubFetch({
      [`GET /console/crm/emails/${EMAIL}`]: { status: 200, body: email },
      [`PUT /console/crm/emails/${EMAIL}/grants`]: () => {
        saves += 1;
        const grants = saves === 1 ? [] : [{ ...grant, matchedBy: 'staff' }];
        return { status: 200, body: { ...email, grants } };
      },
    });
    open(`/crm/emails/${EMAIL}`, session(['crm.records.read', 'crm.records.manage']));

    const table = await screen.findByRole('table', {
      name: 'The grants this email is attached to',
    });
    await user.click(await within(table).findByRole('button', { name: /^Take off/ }));
    expect(
      await screen.findByText(/Digital skills for all is no longer on this email/),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Put it back' }));
    expect(await screen.findByRole('link', { name: 'Digital skills for all' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Put it back' })).toBeNull();
    expect(sent.filter(({ key }) => key.startsWith('PUT')).map(({ body }) => body)).toEqual([
      { applicationIds: [] },
      { applicationIds: [GRANT] },
    ]);
  });
});
