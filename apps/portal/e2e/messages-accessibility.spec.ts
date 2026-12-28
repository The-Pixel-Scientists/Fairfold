// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the conversations and one of them: none yet, with new
// messages, one that came by email with its files, a new one, and with a
// refused reply, at desktop width, at 320 px wide and at 200% zoom
// (ADR 0006), and at desktop width in the dark scheme, with the API stubbed. In
// portal-production they run under the production Content Security Policy,
// which the test fixture holds every page to.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { APPLICATION_ID, sent, stubApply } from './apply-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';
import { CONVERSATION_ID, message, stubMessages } from './messages-api.ts';
import type { MessagesStub } from './messages-api.ts';

const path = `/northfield/applications/${APPLICATION_ID}/messages`;
const conversation = `${path}/${CONVERSATION_ID}`;

interface State {
  name: string;
  thread: () => MessagesStub;
  open: (page: Page) => Promise<void>;
}

/**
 * The same conversation, with its new messages staying new however often the page
 * reads it. Opening the page marks it read, and Firefox can be sent the
 * first navigation twice (see the fixtures), so the second read would find
 * nothing new and the state under test would be gone.
 */
function keepingNew(stub: MessagesStub): MessagesStub {
  return {
    ...stub,
    handlers: {
      ...stub.handlers,
      [`POST /portal/applications/${APPLICATION_ID}/conversations/${CONVERSATION_ID}/read`]:
        () => ({ status: 204 }),
    },
  };
}

const twoNew = () =>
  keepingNew(
    stubMessages(
      APPLICATION_ID,
      message({ side: 'applicant', body: 'Can we change the start date?' }),
      message({ body: 'Yes, that is fine.', unread: true }),
      message({ body: 'Please send a bank letter.', unread: true }),
    ),
  );

const states: State[] = [
  {
    name: 'conversations, none yet',
    thread: () => stubMessages(APPLICATION_ID),
    open: async (page) => {
      await page.goto(path);
      await expect(page.getByText('There are no messages yet.')).toBeVisible();
    },
  },
  {
    name: 'conversations, with new messages',
    thread: twoNew,
    open: async (page) => {
      await page.goto(path);
      await expect(page.getByText('You have 2 new messages.')).toBeVisible();
    },
  },
  {
    name: 'a conversation with new messages',
    thread: twoNew,
    open: async (page) => {
      await page.goto(conversation);
      await expect(page.getByText('New', { exact: true })).toHaveCount(2);
    },
  },
  {
    name: 'a conversation with an email and a file that was not kept',
    thread: () =>
      stubMessages(
        APPLICATION_ID,
        message({
          side: 'applicant',
          body: 'Attached.',
          byEmail: true,
          files: [{ name: 'a-long-name-that-has-to-wrap.exe', file: null, refusal: 'infected' }],
        }),
      ),
    open: async (page) => {
      await page.goto(conversation);
      await expect(page.getByText('could not be kept')).toBeVisible();
    },
  },
  {
    name: 'a new conversation, refused',
    thread: () => stubMessages(APPLICATION_ID),
    open: async (page) => {
      await page.goto(`${path}/new`);
      await page.getByRole('button', { name: 'Send message' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeFocused();
    },
  },
  {
    name: 'a refused reply',
    thread: () => stubMessages(APPLICATION_ID, message()),
    open: async (page) => {
      await page.goto(conversation);
      await page.getByRole('button', { name: 'Send message' }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeFocused();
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
    test.describe.configure({ mode: 'parallel', timeout: 90_000 });

    for (const state of states) {
      test(`@a11y ${state.name} has no axe violations`, async ({ page }) => {
        await stubApply(page, {
          applications: [sent({ id: APPLICATION_ID })],
          more: state.thread().handlers,
        });
        await state.open(page);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
