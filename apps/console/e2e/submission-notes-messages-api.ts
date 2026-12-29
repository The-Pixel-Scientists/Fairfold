// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the notes and conversations routes of one submission, on top
// of stubGrants() (grants-adjustments-api.ts), which answers the rest of the
// page. It keeps the notes and one conversation, counts the times it was
// opened, and can refuse the next note's mention, as the real API does when a
// member lost access. All text is invented.

import type { Page } from '@playwright/test';

import { stubGrants, submission } from './grants-adjustments-api.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ada = { membershipId: uuid(11), name: 'Ada Reed' };
export const priya = { membershipId: uuid(12), name: 'Priya Shah' };
export const tom = { membershipId: uuid(13), name: 'Tom Okafor' };

export const message = (n: number, change: Record<string, unknown> = {}) => ({
  id: uuid(8100 + n),
  side: 'applicant',
  body: `Synthetic message ${String(n)}`,
  sentAt: '2026-10-22T10:00:00.000Z',
  unread: false,
  automatic: false,
  authorName: 'Amara Okafor',
  fromAddress: null,
  dropped: null,
  files: [],
  emailedTo: [],
  changes: [],
  ...change,
});

/** An email that waits for staff, from an address nobody in the conversation uses. */
export const heldEmail = {
  id: uuid(8201),
  receivedAt: '2026-10-23T08:00:00.000Z',
  fromName: 'A Okafor',
  fromAddress: 'a-very-long-address-that-has-to-wrap@home.example.net',
  repliesFor: 'Amara Okafor',
  reason: 'other_sender',
  body: 'From my other address.',
  files: [{ name: 'bank-letter.pdf', file: null, refusal: 'not_checked' }],
};

const reportId = uuid(8501);

/** What each kind of change is called, as Fairfold ships them. */
export const changeKinds = [
  ['report', 'A later report date', 'Send a progress report later than planned.'],
  ['time', 'More time', 'Finish the work later than planned.'],
  ['budget', 'Move money between budget lines', 'Spend the same award differently.'],
  ['amount', 'A different award', 'More or less money than was agreed.'],
  ['other', 'Something else', 'Any other change to what was agreed.'],
].map(([kind, label, about]) => ({ kind, label, about, used: true }));

/** A change written down from the message with this id. */
export const change = (n: number, messageId: string, more: Record<string, unknown> = {}) => ({
  id: uuid(8600 + n),
  kind: 'time',
  label: 'More time',
  state: 'waiting',
  details: '',
  report: null,
  proposedDueOn: null,
  proposedEndOn: '2027-09-30',
  proposedAwardMinor: null,
  moves: [],
  logged: true,
  by: ada.name,
  requestedAt: '2026-10-22T11:00:00.000Z',
  reply: null,
  decidedAt: null,
  variationId: null,
  change: null,
  askedIn: { conversationId, messageId },
  ...more,
});

const budgetLine = (category: string) => ({
  category,
  year: 2027,
  quarter: null,
  amountMinor: 500_000,
  leftMinor: 200_000,
});

/** The one conversation there is, or the one that is started. */
export const conversationId = uuid(8301);
const amara = { personId: uuid(8401), name: 'Amara Okafor', part: 'applicant', hasEmail: true };
const kit = { personId: uuid(8402), name: 'Kit Marlow', part: 'colleague', hasEmail: true };

export interface NotesStubOptions {
  notes?: Record<string, unknown>[];
  messages?: Record<string, unknown>[];
  held?: Record<string, unknown>[];
  /** Whether there is a grant, whose messages can ask for changes. */
  awarded?: boolean;
}

export async function stubNotesAndMessages(page: Page, options: NotesStubOptions = {}) {
  const state = {
    notes: options.notes ?? [],
    messages: options.messages ?? [],
    held: options.held ?? [],
    subject: 'Your accounts',
    with: null as { personId: string; name: string } | null,
    opened: 0,
    markedRead: 0,
    /** Refuse the next note's mention at this position. */
    refuseMention: null as number | null,
    posted: [] as unknown[],
  };
  await stubGrants(page);
  const base = `/api/console/submissions/${submission.id}`;
  const one = `/conversations/${conversationId}`;
  const summary = () => ({
    id: conversationId,
    subject: state.subject,
    about: null,
    startedAt: '2026-10-22T09:00:00.000Z',
    lastMessageAt: '2026-10-22T10:00:00.000Z',
    messageCount: state.messages.length,
    unreadCount: state.messages.filter((item) => item['unread'] === true).length,
    with: state.with,
    heldCount: state.held.length,
  });
  const detail = () => ({
    ...summary(),
    messages: state.messages,
    held: state.held,
    currency: 'GBP',
  });
  const send = (body: unknown) => {
    state.messages = [
      ...state.messages,
      message(state.messages.length + 1, {
        side: 'staff',
        authorName: ada.name,
        body,
        emailedTo: [{ name: amara.name, status: 'queued' }],
      }),
    ];
  };

  // The same conversation on the list across every submission. Nobody looks after the submission.
  await page.route('**/api/console/waiting-conversations*', (route) => {
    const { unreadCount, heldCount, id, subject, with: only } = summary();
    const waits = unreadCount + heldCount > 0;
    const mine = new URL(route.request().url()).searchParams.get('officer') === 'me';
    const row = {
      id,
      submissionId: submission.id,
      subject,
      with: only,
      applicant: 'Low Fellgate Young Carers',
      programme: 'Community Grants',
      unreadCount,
      heldCount,
      waitingSince: '2026-10-22T10:00:00.000Z',
      officer: null,
    };
    return route.fulfill({
      json: {
        conversations: waits && !mine ? [row] : [],
        counts: { all: waits ? 1 : 0, mine: 0 },
        page: 1,
        pages: 1,
      },
    });
  });

  await page.route(
    (url) =>
      url.pathname.startsWith(`${base}/`) &&
      /\/(notes|mentionable-members|change-options|messages\/[^/]+\/changes|conversations(\/.*)?)$/.test(
        url.pathname,
      ),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      const key = `${request.method()} ${path}`;
      const body =
        request.postData() === null
          ? undefined
          : (request.postDataJSON() as Record<string, unknown>);
      const json = (status: number, payload?: unknown) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: payload === undefined ? undefined : JSON.stringify(payload),
        });

      if (key === 'GET /notes') return json(200, { notes: state.notes });
      if (key === 'GET /mentionable-members') return json(200, { members: [priya, tom] });
      if (key === 'POST /notes') {
        state.posted.push(body);
        if (state.refuseMention !== null) {
          const at = state.refuseMention;
          state.refuseMention = null;
          return json(422, {
            type: 'about:blank',
            title: 'Problem',
            status: 422,
            detail: 'Check the note and try again.',
            requestId: 'req_test',
            errors: [
              {
                field: `body.mentions.${String(at)}`,
                message: 'One of the people you mentioned cannot see this application.',
              },
            ],
          });
        }
        const ids = (body?.['mentions'] as string[] | undefined) ?? [];
        const note = {
          id: uuid(8000 + state.notes.length + 1),
          body: body?.['body'],
          author: ada,
          mentions: [priya, tom].filter((member) => ids.includes(member.membershipId)),
          createdAt: '2026-10-22T11:00:00.000Z',
        };
        state.notes = [note, ...state.notes];
        return json(201, note);
      }
      if (key === 'GET /conversations') {
        const conversations = state.messages.length === 0 ? [] : [summary()];
        return json(200, {
          applicant: 'Low Fellgate Young Carers',
          awarded: options.awarded ?? false,
          conversations,
          unreadCount: conversations.reduce((sum, { unreadCount }) => sum + unreadCount, 0),
          heldCount: state.held.length,
          people: [amara, kit],
          repliesByEmail: true,
        });
      }
      if (key === 'POST /conversations') {
        state.posted.push(body);
        state.subject = String(body?.['subject']);
        const only = [amara, kit].find(({ personId }) => personId === body?.['personId']);
        state.with = only === undefined ? null : { personId: only.personId, name: only.name };
        send(body?.['body']);
        return json(201, detail());
      }
      if (key === `GET ${one}`) {
        state.opened += 1;
        return json(200, detail());
      }
      if (key === `POST ${one}/read`) {
        state.markedRead += 1;
        state.messages = state.messages.map((item) => ({ ...item, unread: false }));
        return json(204);
      }
      if (key === `POST ${one}/messages`) {
        state.posted.push(body);
        send(body?.['body']);
        return json(201, detail());
      }
      if (key === 'GET /change-options') {
        return json(200, {
          open: true,
          kinds: changeKinds,
          currency: 'GBP',
          awardMinor: 2_500_000,
          endsOn: '2027-06-30',
          reports: [{ id: reportId, title: 'Second quarter report', dueOn: '2026-10-29' }],
          budgetLines: [budgetLine('Equipment'), budgetLine('Sessional workers')],
        });
      }
      const asked = /^POST \/messages\/([^/]+)\/changes$/.exec(key)?.[1];
      if (asked !== undefined) {
        state.posted.push(body);
        const requests = [
          change(1, asked, {
            kind: 'report',
            label: 'A later report date',
            report: { id: reportId, title: 'Second quarter report' },
            proposedDueOn: '2027-01-31',
            proposedEndOn: null,
          }),
          change(2, asked),
        ];
        return json(200, {
          open: true,
          mayAsk: true,
          award: { amountMinor: 2_500_000, currency: 'GBP' },
          kinds: changeKinds,
          reports: [],
          requests,
        });
      }
      return route.fallback();
    },
  );
  return state;
}
