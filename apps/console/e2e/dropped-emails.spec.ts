// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dropping an email onto a record and onto a conversation, in a real browser
// and under the production content security policy, with the API stubbed and
// synthetic data only. The browser makes the drop's files here; what each
// mail program hands over is in ADR 0110.

/// <reference lib="dom" />

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import type { Handler, SentRequest } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { submission } from './grants-adjustments-api.ts';
import { conversationId, message, stubNotesAndMessages } from './submission-notes-messages-api.ts';

/** Each page loads its code when first opened, which a busy machine can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sam = uuid(2);
const trust = uuid(1);
const filedId = uuid(7001);
const ok = (body: unknown): Handler => ({ status: 200, body });

const from = { name: 'Sam Patel', address: 'sam@example.org' };
const sentAt = '2026-12-01T09:30:00.000Z';
const words = 'Hello,\n\nThe hall floods when it rains, so we need to start in March.\n\nSam';

const summary = {
  id: filedId,
  subject: 'Starting later',
  sentAt,
  direction: 'received',
  from,
  attachments: 1,
  erased: false,
};

const preview = {
  subject: summary.subject,
  sentAt,
  direction: 'received',
  from,
  to: ['priya@northfield.example.org'],
  cc: [],
  body: words,
  bodyCut: false,
  files: [{ name: 'Builder’s letter.pdf', bytes: 48_213 }],
  parties: [
    { id: sam, kind: 'person', name: 'Sam Patel', role: 'from', about: true },
    {
      id: trust,
      kind: 'organisation',
      name: 'Riverside Trust',
      role: 'organisation',
      about: true,
    },
  ],
  grants: [{ applicationId: submission.id, label: 'Riverside Hall roof', matchedBy: 'only_grant' }],
  notInRecords: ['builder@example.net'],
  filedAs: null,
};

const person = {
  state: 'current',
  status: 'active',
  person: {
    id: sam,
    givenName: 'Sam',
    familyName: 'Patel',
    email: from.address,
    phone: null,
    organisations: [{ id: trust, name: 'Riverside Trust' }],
    updatedAt: '2026-10-01T09:00:00.000Z',
    consents: [],
  },
  lists: [],
  externalReferences: [],
  timeline: { interactions: 0, latestAt: null },
};

async function openPerson(page: Page): Promise<SentRequest[]> {
  let filed = false;
  const sent = await stubSignedIn(
    page,
    { permissions: ['crm.records.read', 'crm.records.manage'], modules: ['grants', 'crm'] },
    {
      [`GET /console/crm/people/${sam}`]: ok(person),
      [`GET /console/crm/parties/${sam}/timeline`]: ok({ interactions: [], nextCursor: null }),
      [`GET /console/crm/parties/${sam}/emails`]: () => ({
        status: 200,
        body: { emails: filed ? [summary] : [], nextCursor: null },
      }),
      'POST /console/crm/read-email-files': ok(preview),
      'POST /console/crm/email-files': () => {
        filed = true;
        return {
          status: 201,
          body: {
            ...summary,
            to: preview.to,
            cc: [],
            body: words,
            bodyCut: false,
            source: 'dropped',
            loggedBy: { id: uuid(12), name: 'Priya Shah' },
            loggedAt: '2026-12-02T10:00:00.000Z',
            files: [{ position: 0, name: preview.files[0]?.name, fileId: uuid(90), refusal: null }],
            parties: preview.parties.map(({ id, kind, name, role }) => ({ id, kind, name, role })),
            grants: [],
            grantsUpdatedAt: '2026-12-02T10:00:00.000Z',
          },
        };
      },
    },
  );
  await page.goto(`/northfield/crm/people/${sam}`);
  await expect(page.getByText('Add an email')).toBeVisible();
  return sent;
}

/** The conversation with one message, and what is asked of it when an email is added. */
async function openConversation(page: Page): Promise<string[]> {
  const asked: string[] = [];
  const stub = await stubNotesAndMessages(page, { messages: [message(1)] });
  const base = `/api/console/submissions/${submission.id}`;
  await page.route(`**${base}/read-email-files`, (route) =>
    route.fulfill({
      json: {
        subject: summary.subject,
        sentAt,
        fromName: from.name,
        fromAddress: from.address,
        fromTeam: false,
        body: words,
        whole: null,
        files: preview.files,
        personId: null,
        alreadyIn: null,
      },
    }),
  );
  await page.route(`**${base}/conversations/${conversationId}/email-files*`, (route) => {
    asked.push(new URL(route.request().url()).search);
    stub.messages = [...stub.messages, message(2, { body: words })];
    return route.fulfill({
      status: 201,
      json: {
        id: conversationId,
        subject: 'Your accounts',
        about: null,
        startedAt: '2026-10-22T09:00:00.000Z',
        lastMessageAt: '2026-12-02T10:00:00.000Z',
        messageCount: 2,
        unreadCount: 0,
        with: null,
        heldCount: 0,
        messages: stub.messages,
        held: [],
        currency: 'GBP',
      },
    });
  });
  await page.goto(`/northfield/submissions/${submission.id}/conversations/${conversationId}`);
  await expect(page.getByRole('heading', { name: 'Did they email you instead?' })).toBeVisible();
  return asked;
}

/** Drags something over the page, and lets go of it unless told to hold on. */
async function drag(
  page: Page,
  what: { files?: readonly string[]; data?: Readonly<Record<string, string>> },
  { drop = true } = {},
) {
  await page.evaluate(
    ({ files, data, drop }) => {
      const dataTransfer = new DataTransfer();
      for (const name of files) {
        dataTransfer.items.add(new File(['Subject: Starting later\r\n\r\nHello'], name));
      }
      for (const [type, value] of Object.entries(data)) dataTransfer.setData(type, value);
      const target = document.querySelector('h1') ?? document.body;
      for (const type of drop ? ['dragenter', 'dragover', 'drop'] : ['dragenter', 'dragover']) {
        target.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
        );
      }
    },
    { files: what.files ?? [], data: what.data ?? {}, drop },
  );
}

const filing = (page: Page) => page.getByRole('dialog', { name: 'File this email' });
const adding = (page: Page) => page.getByRole('dialog', { name: 'Add this email' });

test('files an email dropped anywhere on a person’s page', async ({ page }) => {
  const sent = await openPerson(page);

  await drag(page, { files: ['Starting later.eml'] }, { drop: false });
  await expect(page.getByText('Drop the email to file it here')).toBeVisible();
  await drag(page, { files: ['Starting later.eml'] });

  await expect(filing(page)).toContainText('The hall floods when it rains');
  await expect(filing(page)).toContainText('Builder’s letter.pdf');
  // Read once, as each reading counts towards the member's uploads, and not kept yet. React's
  // strict mode, which only the development server has, runs each effect a second time.
  const readings = test.info().project.name === 'console' ? 2 : 1;
  expect(sent.map(({ key }) => key).filter((key) => key.endsWith('email-files'))).toEqual(
    Array.from({ length: readings }, () => 'POST /console/crm/read-email-files'),
  );
  await filing(page).getByRole('button', { name: 'File it' }).click();

  await expect(filing(page)).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Email filed.' })).toContainText(
    'Starting later',
  );
  await expect(page.getByRole('table', { name: 'Emails logged here' })).toContainText(
    'Starting later',
  );
});

test('says how to save an email that new Outlook does not hand over', async ({ page }) => {
  await openPerson(page);
  await drag(page, { data: { multimaillistmessagerows: '{}' } });
  await expect(page.getByRole('alert')).toContainText('Save as or Download');
  await expect(filing(page)).toBeHidden();
});

test('adds an email to a conversation once somebody says who wrote it', async ({ page }) => {
  const asked = await openConversation(page);
  await drag(page, { files: ['Starting later.msg'] });

  await adding(page).getByRole('button', { name: 'Add it' }).click();
  await expect(adding(page).getByRole('alert')).toContainText('Choose who wrote it.');
  await adding(page).getByRole('radio', { name: 'Amara Okafor' }).check();
  await adding(page).getByRole('button', { name: 'Add it' }).click();

  await expect(adding(page)).toBeHidden();
  await expect(page.getByRole('list', { name: 'Messages, oldest first' })).toContainText(
    'The hall floods when it rains',
  );
  expect(asked).toEqual([`?personId=${uuid(8401)}&words=new`]);
});

const states: { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'an email to file',
    open: async (page) => {
      await openPerson(page);
      await drag(page, { files: ['one.eml', 'two.eml'] });
      const dialog = page.getByRole('dialog', { name: 'File email 1 of 2' });
      await expect(dialog.getByRole('button', { name: 'File it' })).toBeVisible();
    },
  },
  {
    name: 'an email held over the page',
    open: async (page) => {
      await openPerson(page);
      await drag(page, { files: ['one.eml'] }, { drop: false });
      await expect(page.getByText('Drop the email to file it here')).toBeVisible();
    },
  },
  {
    name: 'an email that did not come through, with the help open',
    open: async (page) => {
      await openPerson(page);
      await drag(page, { data: { 'text/uri-list': 'message:%3Cone@example.org%3E' } });
      await expect(page.getByRole('alert')).toBeVisible();
      await page.getByText('If your mail program will not let you drop it').click();
      await expect(page.getByText('Gmail', { exact: true })).toBeVisible();
    },
  },
  {
    name: 'an email to paste',
    open: async (page) => {
      await openPerson(page);
      await page.getByRole('button', { name: 'Paste one instead' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
  {
    name: 'an email to add to a conversation, refused',
    open: async (page) => {
      await openConversation(page);
      await drag(page, { files: ['one.eml'] });
      await adding(page).getByRole('button', { name: 'Add it' }).click();
      await expect(adding(page).getByRole('alert')).toBeVisible();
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
