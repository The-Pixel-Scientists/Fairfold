// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { id, open, organisationRecord, session, stubFetch, stubUploads } from '../harness.test.tsx';

const ORGANISATION = id(1);
const ADA = id(2);
const BO = id(3);
const GRANT = id(71);
const OTHER = id(4);
const EMAIL = id(70);
const PAGE = `/crm/organisations/${ORGANISATION}`;
const EMAILS = `GET /console/crm/parties/${ORGANISATION}/emails`;

const preview = {
  subject: 'The roof',
  sentAt: '2026-12-01T10:00:00.000Z',
  direction: 'received',
  from: { name: 'Ada Lovelace', address: 'ada@example.org' },
  to: ['grants@example.org'],
  cc: ['bo@example.org'],
  body: 'On Friday.',
  bodyCut: false,
  files: [
    { name: 'Survey.pdf', bytes: 2048 },
    { name: 'Plans.zip', bytes: 4096 },
  ],
  parties: [
    { id: ADA, kind: 'person', name: 'Ada Lovelace', role: 'from', about: true },
    { id: BO, kind: 'person', name: 'Bo Reed', role: 'cc', about: false },
    {
      id: ORGANISATION,
      kind: 'organisation',
      name: 'Mill Lane Trust',
      role: 'organisation',
      about: true,
    },
    {
      id: OTHER,
      kind: 'organisation',
      name: 'Hill Farm Trust',
      role: 'organisation',
      about: false,
    },
  ],
  grants: [{ applicationId: GRANT, label: 'Digital skills for all', matchedBy: 'link' }],
  notInRecords: ['stranger@example.org'],
  filedAs: null,
};

const filed = {
  id: EMAIL,
  subject: 'The roof',
  sentAt: preview.sentAt,
  direction: 'received',
  from: preview.from,
  attachments: 1,
  erased: false,
  to: preview.to,
  cc: [],
  body: preview.body,
  bodyCut: false,
  source: 'dropped',
  loggedBy: { id: id(60), name: 'Mia Hart' },
  loggedAt: '2026-12-02T10:05:00.000Z',
  files: [],
  parties: [],
  grants: [],
  grantsUpdatedAt: '2026-12-02T10:05:00.000Z',
};

const summary = {
  id: EMAIL,
  subject: filed.subject,
  sentAt: filed.sentAt,
  direction: filed.direction,
  from: filed.from,
  attachments: filed.attachments,
  erased: filed.erased,
};

/** The organisation's page, whose list has the email once it is filed. */
function openPage(permissions: string[] = ['crm.records.manage']) {
  let asked = 0;
  let timelines = 0;
  stubFetch({
    [`GET /console/crm/organisations/${ORGANISATION}`]: {
      status: 200,
      body: organisationRecord('Mill Lane Trust'),
    },
    [`GET /console/crm/parties/${ORGANISATION}/timeline`]: () => {
      timelines += 1;
      return { status: 200, body: { interactions: [], nextCursor: null } };
    },
    [EMAILS]: () => {
      asked += 1;
      return { status: 200, body: { emails: asked === 1 ? [] : [summary], nextCursor: null } };
    },
  });
  open(PAGE, session(permissions));
  return { timelinesRead: () => timelines };
}

const drop = () =>
  fireEvent.drop(document.body, {
    dataTransfer: {
      files: [new File(['From: ada@example.org'], 'The roof.eml')],
      types: ['Files'],
      getData: () => '',
    },
  });

describe('an email dropped on a record', () => {
  it('is shown with who it is about, and filed on what stays ticked', async () => {
    const user = userEvent.setup();
    const uploads = stubUploads((url) =>
      url.includes('/read-email-files')
        ? { status: 200, body: preview }
        : { status: 201, body: filed },
    );
    const page = openPage();
    await screen.findByLabelText('Add an email');
    drop();

    const dialog = await screen.findByRole('dialog', { name: 'File this email' });
    expect(await within(dialog).findByText('Ada Lovelace <ada@example.org>')).toBeTruthy();
    expect(within(dialog).getByText('bo@example.org')).toBeTruthy();
    expect(within(dialog).getByText('Survey.pdf (2 KB)')).toBeTruthy();
    expect(within(dialog).getByText(/^Plans\.zip \(4 KB\)\. Fairfold keeps PDFs/)).toBeTruthy();
    expect(within(dialog).getByText(/Not in your records: stranger@example.org/)).toBeTruthy();
    // The page's own record is always one of them, so it is not offered.
    expect(within(dialog).queryByRole('checkbox', { name: /Mill Lane Trust/ })).toBeNull();
    // Who is in it is said, not asked; what comes with somebody only copied in is not ticked.
    expect(within(dialog).queryByRole('checkbox', { name: /Ada Lovelace|Bo Reed/ })).toBeNull();
    expect(
      within(dialog).getByText(
        /Ada Lovelace wrote it, so it goes on their timeline too\. Also in the email: Bo Reed\./,
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole('checkbox', { name: /Hill Farm Trust/ })).toHaveProperty(
      'checked',
      false,
    );
    const grant = within(dialog).getByRole('checkbox', { name: /Digital skills for all/ });
    expect(grant).toHaveProperty('checked', true);
    await user.click(grant);
    await user.click(within(dialog).getByRole('button', { name: 'File it' }));

    expect(await screen.findByText('Email filed.')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByRole('link', { name: 'The roof' })).toHaveLength(2);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    // It is on the timeline too, which was read before it was filed.
    await waitFor(() => {
      expect(page.timelinesRead()).toBe(2);
    });
    expect(uploads.map(({ url }) => url)).toEqual([
      '/api/console/crm/read-email-files',
      `/api/console/crm/email-files?partyIds=${ORGANISATION}`,
    ]);
    expect(uploads.map(({ file }) => file.name)).toEqual(['email.eml', 'email.eml']);
  });

  it('says when it is filed already, and why a file could not be read', async () => {
    const user = userEvent.setup();
    let reads = 0;
    stubUploads(() => {
      reads += 1;
      return reads === 1
        ? {
            status: 400,
            body: {
              type: 'about:blank',
              title: 'Bad Request',
              status: 400,
              detail: 'This file could not be read as an email.',
              requestId: 'req_test',
            },
          }
        : { status: 200, body: { ...preview, filedAs: EMAIL } };
    });
    openPage();
    await screen.findByLabelText('Add an email');
    drop();
    expect(await screen.findByText('This file could not be read as an email.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('link', { name: 'This email is filed already.' }),
    ).toHaveProperty('pathname', `/crm/emails/${EMAIL}`);
  });

  it('is not offered to somebody who only reads records', async () => {
    openPage([]);
    expect(await screen.findByText(/No emails here yet/)).toBeTruthy();
    expect(screen.queryByLabelText('Add an email')).toBeNull();
  });
});
