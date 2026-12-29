// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Staff notes and the conversations with the applicant on a submission, in a real
// browser. The journeys and axe checks stub the API's answers
// (submission-notes-messages-api.ts) and run under the production content
// security policy in console-production; the axe checks run at desktop width,
// 320 px, 200% zoom and in the dark scheme. The @api journey runs against the
// real API (pnpm stack, then pnpm test:stack -- submission-notes-messages).

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';
import { submission } from './grants-adjustments-api.ts';
import { nextCode } from './auth-totp.ts';
import {
  change,
  changeKinds,
  conversationId,
  heldEmail,
  message,
  stubNotesAndMessages,
} from './submission-notes-messages-api.ts';
import type { NotesStubOptions } from './submission-notes-messages-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const SUBMISSION = `/northfield/submissions/${submission.id}`;

const notes = (page: Page) => page.getByRole('region', { name: 'Notes' });
const CONVERSATIONS = `${SUBMISSION}/conversations`;
const WAITING = '/northfield/messages-waiting';
const conversation = (page: Page, subject = 'Your accounts') =>
  page.getByRole('region', { name: subject });
const reply = (page: Page) =>
  conversation(page).getByRole('textbox', { name: /Reply to everyone/ });

async function openNotes(page: Page) {
  await page.goto(SUBMISSION);
  await page.getByRole('tab', { name: 'Notes' }).click();
  await expect(notes(page)).toBeVisible();
}

async function openConversation(page: Page) {
  await page.goto(`${CONVERSATIONS}/${conversationId}`);
  await expect(reply(page)).toBeVisible();
}

async function pick(page: Page, typed: string, name: string) {
  const box = notes(page).getByRole('combobox', { name: /Mention people/ });
  await box.fill(typed);
  await page.getByRole('option', { name }).click();
}

test.describe('staff notes', () => {
  test('adds a note that mentions a colleague, and moves focus to it', async ({ page }) => {
    const stub = await stubNotesAndMessages(page);
    await openNotes(page);
    await expect(notes(page).getByText(/No notes have been added yet/)).toBeVisible();

    await notes(page)
      .getByRole('textbox', { name: /Note for staff only/ })
      .fill('Ask for the signed accounts.');
    await pick(page, 'pri', 'Priya Shah');
    await notes(page).getByRole('button', { name: 'Add note' }).click();

    const list = notes(page).getByRole('list', { name: 'Notes, newest first' });
    await expect(list).toContainText('Ask for the signed accounts.');
    await expect(list).toContainText('Mentioned: Priya Shah');
    await expect(list.getByRole('listitem').first()).toBeFocused();
    expect(stub.posted).toEqual([
      { body: 'Ask for the signed accounts.', mentions: ['00000000-0000-4000-8000-000000000012'] },
    ]);
    expect(page.url()).not.toContain('accounts');
    await expect(page).not.toHaveTitle(/accounts/);
  });

  test('keeps the body and the other people when a mention is refused', async ({ page }) => {
    const stub = await stubNotesAndMessages(page);
    stub.refuseMention = 1;
    await openNotes(page);

    await notes(page)
      .getByRole('textbox', { name: /Note for staff only/ })
      .fill('Please review.');
    await pick(page, 'pri', 'Priya Shah');
    await pick(page, 'tom', 'Tom Okafor');
    await notes(page).getByRole('button', { name: 'Add note' }).click();

    const chips = notes(page).getByRole('list', { name: 'People mentioned' });
    await expect(chips.getByRole('listitem').nth(1)).toContainText('cannot see this application');
    await expect(chips.getByRole('listitem').first()).not.toContainText('cannot see');
    const textbox = notes(page).getByRole('textbox', { name: /Note for staff only/ });
    await expect(textbox).toBeFocused();
    await expect(textbox).toHaveAccessibleDescription(/Remove the people who cannot see this/);
    await expect(
      chips.getByRole('button', { name: 'Remove Tom Okafor' }),
    ).toHaveAccessibleDescription(/cannot see this application/);
    await expect(notes(page).getByRole('textbox', { name: /Note for staff only/ })).toHaveValue(
      'Please review.',
    );
    await chips.getByRole('button', { name: 'Remove Tom Okafor' }).click();
    await notes(page).getByRole('button', { name: 'Add note' }).click();
    await expect(notes(page).getByRole('list', { name: 'Notes, newest first' })).toContainText(
      'Please review.',
    );
  });
});

test.describe('conversations', () => {
  test('lists them on the submission, and reads one only when it is opened', async ({ page }) => {
    const stub = await stubNotesAndMessages(page, {
      messages: [message(1), message(2, { unread: true })],
    });
    await page.goto(SUBMISSION);
    await page.getByRole('tab', { name: 'Conversations' }).click();
    const card = page
      .getByRole('region', { name: 'Conversations' })
      .getByRole('link', { name: /Your accounts/ });
    await expect(card).toContainText('1 new');
    expect(stub.opened).toBe(0);

    await card.click();
    await expect(conversation(page).getByText('New', { exact: true })).toBeVisible();
    await expect(page.getByText('1 new')).toHaveCount(0);
    // The development server's StrictMode runs each load effect twice, so a count would be 2 there.
    expect(stub.opened).toBeGreaterThan(0);
    expect(stub.markedRead).toBeGreaterThan(0);
  });

  test('waits on the list across every grant until somebody opens it', async ({ page }) => {
    await stubNotesAndMessages(page, { messages: [message(1, { unread: true })] });
    await page.goto(WAITING);
    const card = page
      .getByRole('list', { name: 'Conversations, longest waiting first' })
      .getByRole('link', { name: /Low Fellgate Young Carers/ });
    await expect(card).toContainText('1 new');

    const mine = page.getByRole('checkbox', { name: 'Only mine' });
    // The tick follows the address, which changes a moment after the press.
    await mine.click();
    await expect(mine).toBeChecked();
    await expect(page.getByText('Nothing is waiting on yours')).toBeVisible();
    await expect(mine).toBeFocused();
    await mine.click();
    await expect(mine).not.toBeChecked();

    await card.click();
    await expect(page).toHaveURL(`${CONVERSATIONS}/${conversationId}`);
    await expect(conversation(page).getByText('New', { exact: true })).toBeVisible();
    await expect(page.getByText('1 new')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByText('Nothing is waiting', { exact: true })).toBeVisible();
  });

  test('replies to everyone by email and moves focus to the reply', async ({ page }) => {
    const stub = await stubNotesAndMessages(page, { messages: [message(1)] });
    await openConversation(page);

    await reply(page).fill('Thanks, we have your accounts.');
    await conversation(page).getByRole('button', { name: 'Send by email' }).click();

    const last = conversation(page)
      .getByRole('list', { name: 'Messages, oldest first' })
      .getByRole('listitem')
      .last();
    await expect(last).toContainText('Ada Reed');
    await expect(last).toContainText('Thanks, we have your accounts.');
    await expect(last).toBeFocused();
    expect(stub.posted).toEqual([{ body: 'Thanks, we have your accounts.', wordsInEmail: true }]);
    expect(page.url()).not.toContain('accounts');
  });

  test('starts one with a single person', async ({ page }) => {
    const stub = await stubNotesAndMessages(page);
    await page.goto(`${CONVERSATIONS}/new`);
    await page.getByRole('radio', { name: /Kit Marlow/ }).check();
    await page.getByRole('textbox', { name: /Subject/ }).fill('Who runs the lessons?');
    await page.getByRole('textbox', { name: /Message/ }).fill('Which days are they on?');
    await page.getByRole('button', { name: 'Send by email' }).click();

    await expect(conversation(page, 'Who runs the lessons?')).toContainText(
      'Which days are they on?',
    );
    await expect(page).toHaveURL(`${CONVERSATIONS}/${conversationId}`);
    expect(stub.posted).toEqual([
      {
        subject: 'Who runs the lessons?',
        personId: '00000000-0000-4000-8000-000000008402',
        body: 'Which days are they on?',
        wordsInEmail: true,
      },
    ]);
  });
});

test.describe('changes made from a message', () => {
  test('saves several together and lists them under the message', async ({ page }) => {
    const stub = await stubNotesAndMessages(page, { awarded: true, messages: [message(1)] });
    await openConversation(page);
    await conversation(page).getByRole('button', { name: 'Make a change' }).click();
    const form = page.getByRole('form', { name: 'What did they ask for?' });
    await expect(form.getByRole('heading')).toBeFocused();

    await form.getByRole('checkbox', { name: 'A later report date' }).check();
    await form.getByLabel('New date').fill('2027-01-31');
    await form.getByRole('checkbox', { name: 'More time' }).check();
    await form.getByLabel('Finish by, now 30 June 2027').fill('2027-09-30');
    await form.getByRole('button', { name: 'Save 2 changes' }).click();

    const list = page.getByRole('list', { name: 'Changes asked for in this message' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list).toBeFocused();
    expect(stub.posted).toEqual([
      {
        changes: [
          {
            kind: 'report',
            reportId: '00000000-0000-4000-8000-000000008501',
            dueOn: '2027-01-31',
          },
          { kind: 'time', endsOn: '2027-09-30' },
        ],
      },
    ]);
  });
});

const note = {
  id: '00000000-0000-4000-8000-000000008001',
  body: 'A long synthetic note with https://example.org/a-very-long-address-that-must-wrap-at-narrow-widths.',
  author: { membershipId: '00000000-0000-4000-8000-000000000011', name: 'Ada Reed' },
  mentions: [],
  createdAt: '2026-10-22T11:00:00.000Z',
};

const states: {
  name: string;
  stub?: NotesStubOptions;
  open: (page: Page) => Promise<void>;
}[] = [
  { name: 'notes, empty', open: openNotes },
  {
    name: 'notes, with a note and the picker open',
    stub: { notes: [note] },
    open: async (page) => {
      await openNotes(page);
      await notes(page)
        .getByRole('combobox', { name: /Mention people/ })
        .focus();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: 'Priya Shah' })).toBeVisible();
    },
  },
  {
    name: 'notes, with a long note shown in full',
    stub: {
      notes: [
        {
          ...note,
          body: Array.from(
            { length: 12 },
            (_, line) => `Line ${String(line + 1)} of a long synthetic note.`,
          ).join('\n'),
        },
      ],
    },
    open: async (page) => {
      await openNotes(page);
      const showAll = notes(page).getByRole('button', { name: 'Show all of the note' });
      await expect(showAll).toHaveAttribute('aria-expanded', 'false');
      await showAll.click();
      await expect(
        notes(page).getByRole('button', { name: 'Show less of the note' }),
      ).toHaveAttribute('aria-expanded', 'true');
    },
  },
  {
    name: 'notes, with a refused note',
    open: async (page) => {
      await openNotes(page);
      await notes(page).getByRole('button', { name: 'Add note' }).click();
      await expect(notes(page).getByText(/Enter a note\./)).toBeVisible();
    },
  },
  {
    name: 'conversations, none yet',
    open: async (page) => {
      await page.goto(CONVERSATIONS);
      await expect(page.getByText(/Nobody has written yet/)).toBeVisible();
    },
  },
  {
    name: 'conversations, none open',
    stub: { messages: [message(1)], held: [heldEmail] },
    open: async (page) => {
      await page.goto(CONVERSATIONS);
      await expect(page.getByRole('link', { name: /Your accounts/ })).toBeVisible();
    },
  },
  {
    name: 'a conversation, unread and with an email to check',
    stub: {
      messages: [
        message(1, { side: 'staff', automatic: true, authorName: null }),
        message(2, { unread: true, fromAddress: 'amara@example.org' }),
      ],
      held: [heldEmail],
    },
    open: async (page) => {
      await openConversation(page);
      await expect(page.getByRole('heading', { name: 'Emails to check' })).toBeVisible();
    },
  },
  {
    name: 'a conversation, after a reply',
    stub: { messages: [message(1)] },
    open: async (page) => {
      await openConversation(page);
      await reply(page).fill('Synthetic reply.');
      await conversation(page).getByRole('button', { name: 'Send by email' }).click();
      await expect(conversation(page).getByText('Synthetic reply.')).toBeVisible();
    },
  },
  {
    name: 'a conversation, writing down changes, refused',
    stub: { awarded: true, messages: [message(1)] },
    open: async (page) => {
      await openConversation(page);
      await conversation(page).getByRole('button', { name: 'Make a change' }).click();
      const form = page.getByRole('form', { name: 'What did they ask for?' });
      for (const { label } of changeKinds) {
        await form.getByRole('checkbox', { name: label }).check();
      }
      await form.getByRole('button', { name: 'Save 5 changes' }).click();
      await expect(form.getByRole('alert')).toBeVisible();
    },
  },
  {
    name: 'a conversation, with changes to decide and decided',
    stub: {
      awarded: true,
      messages: [
        message(1, {
          changes: [
            change(1, message(1).id),
            change(2, message(1).id, {
              state: 'accepted',
              change: { kind: 'variation', state: 'waiting' },
            }),
            change(3, message(1).id, { state: 'declined' }),
          ],
        }),
      ],
    },
    open: async (page) => {
      await openConversation(page);
      await expect(page.getByText('Waiting for approval')).toBeVisible();
    },
  },
  {
    name: 'the messages waiting',
    stub: { messages: [message(1, { unread: true })], held: [heldEmail] },
    open: async (page) => {
      await page.goto(WAITING);
      await expect(page.getByText('1 to check')).toBeVisible();
    },
  },
  {
    name: 'the messages waiting, with none of the member’s own',
    stub: { held: [heldEmail] },
    open: async (page) => {
      await page.goto(`${WAITING}?officer=me`);
      await expect(page.getByText('Nothing is waiting on yours')).toBeVisible();
    },
  },
  {
    name: 'the kinds of change',
    open: async (page) => {
      await page.route('**/api/console/change-kinds', (route) =>
        route.fulfill({ json: { kinds: changeKinds, updatedAt: null } }),
      );
      await page.goto('/northfield/change-kinds');
      await expect(page.getByRole('region', { name: 'More time' })).toBeVisible();
    },
  },
  {
    name: 'a new conversation, refused',
    open: async (page) => {
      await page.goto(`${CONVERSATIONS}/new`);
      await page.getByRole('button', { name: 'Send by email' }).click();
      await expect(page.getByRole('alert')).toBeVisible();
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
        await stubNotesAndMessages(page, state.stub);
        await state.open(page);
        await expect(page.locator('h1')).toHaveCount(1);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}

const EMAIL = process.env['TPS_E2E_MANAGER_EMAIL'];
const PASSWORD = process.env['TPS_E2E_MANAGER_PASSWORD'];
const TOTP_KEY = process.env['TPS_E2E_MANAGER_TOTP_KEY'];

test.describe('notes and messages against the real API', () => {
  test.use({ ignoreHTTPSErrors: true });
  test.skip(
    process.env['TPS_E2E_STACK'] !== '1',
    'Runs against the stack: pnpm stack, then pnpm test:stack -- submission-notes-messages.',
  );
  test.skip(
    EMAIL === undefined || PASSWORD === undefined || TOTP_KEY === undefined,
    "Needs the seed's Northfield programme manager: set TPS_E2E_MANAGER_EMAIL, TPS_E2E_MANAGER_PASSWORD and TPS_E2E_MANAGER_TOTP_KEY.",
  );
  test.setTimeout(120_000);

  test('@api a manager adds a note that mentions a colleague and writes to the applicant', async ({
    page,
  }) => {
    await page.goto('/northfield/sign-in');
    await page.getByRole('textbox', { name: 'Email address', exact: true }).fill(EMAIL ?? '');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD ?? '');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('Code from your app').fill(await nextCode(TOTP_KEY ?? '', null));
    await page.getByRole('button', { name: 'Confirm code' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();

    await page.goto('/northfield/submissions');
    await page.getByRole('table').getByRole('link').first().click();
    await page.getByRole('tab', { name: 'Notes' }).click();
    await notes(page)
      .getByRole('textbox', { name: /Note for staff only/ })
      .fill('Synthetic note from the end-to-end run.');
    const box = notes(page).getByRole('combobox', { name: /Mention people/ });
    await box.focus();
    await page.keyboard.press('ArrowDown');
    if ((await page.getByRole('option').count()) > 0) {
      await page.keyboard.press('Enter');
      await expect(notes(page).getByRole('list', { name: 'People mentioned' })).toBeVisible();
    }
    await notes(page).getByRole('button', { name: 'Add note' }).click();
    await expect(notes(page).getByRole('list', { name: 'Notes, newest first' })).toContainText(
      'Synthetic note from the end-to-end run.',
    );

    await page.getByRole('tab', { name: 'Conversations' }).click();
    await page.getByRole('link', { name: 'Start a conversation' }).click();
    await page.getByRole('textbox', { name: /Subject/ }).fill('Synthetic subject');
    await page
      .getByRole('textbox', { name: /Message/ })
      .fill('Synthetic message from the end-to-end run.');
    await page.getByRole('button', { name: 'Send by email' }).click();
    await expect(page.getByRole('list', { name: 'Messages, oldest first' })).toContainText(
      'Synthetic message from the end-to-end run.',
    );
  });
});
