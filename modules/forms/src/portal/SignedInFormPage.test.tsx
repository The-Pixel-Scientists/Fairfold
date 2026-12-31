// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError, staleProblem } from '@pixel-scientists/domain/api';
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  myResponsePageSchema,
  myResponseSchema,
  portalDraftSchema,
  portalFormProblems,
  portalFormSchema,
  portalReceiptSchema,
} from '../contracts/index.ts';
import { useMemoryDraft } from './host.tsx';
import { RESPONSES_PATH, RESPONSE_PATH, SIGNED_IN_FORM_PATH } from './paths.ts';
import { definition, fakeHost, FORM_ID, pageAt, RESPONSE_ID, VERSION_ID } from './testing.tsx';
import type { Sent } from './testing.tsx';

const FORM = 'GET /portal/forms/:formId';
const DRAFT = 'GET /portal/forms/:formId/draft';
const SAVE = 'PUT /portal/forms/:formId/draft';
const SUBMIT = 'POST /portal/forms/:formId/responses';
const NOW = '2027-01-05T10:00:00.000Z';

const form = portalFormSchema.parse({
  id: FORM_ID,
  state: 'open',
  title: 'Funder A survey',
  description: '',
  closesAt: null,
  closedMessage: '',
  waitingList: false,
  responseId: null,
  formVersionId: VERSION_ID,
  definition,
});
const noDraft = portalDraftSchema.parse({ formVersionId: null, answers: {}, updatedAt: null });
const receipt = portalReceiptSchema.parse({
  responseId: RESPONSE_ID,
  submittedAt: NOW,
  confirmationMessage: '',
  place: 'held',
  emailed: false,
});
const over = (state: 'closed' | 'full' | 'answered', more = {}) =>
  portalFormSchema.parse({ ...form, state, formVersionId: null, definition: null, ...more });
configure({ asyncUtilTimeout: 5000 });

const loadSignedInForm = () => import('./SignedInFormPage.tsx');
const loadMyResponses = () => import('./MyResponsesPage.tsx');
const loadMyResponse = () => import('./MyResponsePage.tsx');
const route = { path: SIGNED_IN_FORM_PATH, title: 'Answer a form', load: loadSignedInForm };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function open(draft = noDraft, submit: () => unknown = () => receipt) {
  const { host, sent } = fakeHost({
    [FORM]: () => form,
    [DRAFT]: () => draft,
    [SAVE]: () => draft,
    [SUBMIT]: submit,
  });
  render(pageAt(host, route, `/your-forms/${FORM_ID}`));
  return sent;
}

interface SaveInput {
  body: { answers: object };
}

const count = (sent: Sent[], key: string) => sent.filter((request) => request.key === key);

describe('a form for people who sign in', () => {
  it('saves the draft as the person moves on, and says so', async () => {
    const user = userEvent.setup();
    const sent = open();
    await user.click(await screen.findByRole('button', { name: 'Start' }));

    await user.type(await screen.findByLabelText(/Your name/), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));

    await screen.findByRole('heading', { level: 1, name: 'Anything else' });
    const [save] = count(sent, SAVE);
    expect(save?.input).toEqual({
      params: { formId: FORM_ID },
      body: { formVersionId: VERSION_ID, answers: { f_name: 'Sam' }, basedOn: null },
    });
    expect(screen.getByText(/Saved at/)).toBeTruthy();
    expect(
      screen.getByText('We save your answers as you type. You can leave at any time.'),
    ).toBeTruthy();
  });

  it('holds back an answer the engine refuses, instead of failing the save', async () => {
    const user = userEvent.setup();
    const sent = open();
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    await user.type(await screen.findByLabelText(/Your name/), 'Sam');
    fireEvent.change(screen.getByLabelText(/Your town/), { target: { value: 'x'.repeat(600) } });

    await waitFor(() => {
      expect(count(sent, SAVE).length).toBeGreaterThan(0);
    });
    const saves = count(sent, SAVE).map((request) => (request.input as SaveInput).body.answers);
    expect(saves.at(-1)).toEqual({ f_name: 'Sam' });
    expect(
      await screen.findByText('Some answers are not saved yet. Fix them to save them.'),
    ).toBeTruthy();
    expect(screen.getByText(/^Your town.*: /)).toBeTruthy();
  });

  it('opens on the answers already saved', async () => {
    const user = userEvent.setup();
    open(
      portalDraftSchema.parse({
        formVersionId: VERSION_ID,
        answers: { f_name: 'Sam' },
        updatedAt: NOW,
      }),
    );

    await user.click(await screen.findByRole('button', { name: 'Continue my answers' }));

    expect((await screen.findByLabelText<HTMLInputElement>(/Your name/)).value).toBe('Sam');
  });

  it('sends once when the button is pressed twice, and names no person or funder', async () => {
    const user = userEvent.setup();
    let release = () => undefined;
    const sent = open(
      portalDraftSchema.parse({
        formVersionId: VERSION_ID,
        answers: { f_name: 'Sam' },
        updatedAt: NOW,
      }),
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(receipt);
          };
        }),
    );
    await user.click(await screen.findByRole('button', { name: 'Continue my answers' }));
    await user.click(await screen.findByRole('button', { name: 'Save and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Save and check your answers' }));
    const button = await screen.findByRole('button', { name: 'Send my answers' });

    await user.click(button);
    await user.click(button);
    release();

    await screen.findByRole('heading', { name: 'Your answers have been sent' });
    const [request] = count(sent, SUBMIT);
    expect(count(sent, SUBMIT)).toHaveLength(1);
    expect(request?.input).toEqual({
      params: { formId: FORM_ID },
      body: { formVersionId: VERSION_ID, answers: { f_name: 'Sam' }, basedOn: NOW },
    });
  });

  it('says why a form takes no more answers, in the funder’s words, with no question', async () => {
    const { host } = fakeHost({
      [FORM]: () => over('closed', { closedMessage: 'We open again in May.' }),
      [DRAFT]: () => noDraft,
    });
    render(pageAt(host, route, `/your-forms/${FORM_ID}`));

    expect(await screen.findByRole('heading', { level: 1, name: 'Funder A survey' })).toBeTruthy();
    expect(screen.getByText('This form has closed, so it no longer takes answers.')).toBeTruthy();
    expect(screen.getByText('We open again in May.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.queryByText('Your answers were not sent')).toBeNull();
  });

  it('leads someone who has answered to what they said', async () => {
    const { host } = fakeHost({
      [FORM]: () => over('answered', { responseId: RESPONSE_ID }),
      [DRAFT]: () => noDraft,
    });
    render(pageAt(host, route, `/your-forms/${FORM_ID}`));

    const link = await screen.findByRole('link', { name: 'Read your answers' });
    expect(link.getAttribute('href')).toBe(`${RESPONSES_PATH}/${RESPONSE_ID}`);
  });

  it('says the answers were not sent when the last place went first', async () => {
    const user = userEvent.setup();
    let reads = 0;
    const { host } = fakeHost({
      [FORM]: () => (reads++ === 0 ? form : over('full')),
      [DRAFT]: () =>
        portalDraftSchema.parse({
          formVersionId: VERSION_ID,
          answers: { f_name: 'Sam' },
          updatedAt: NOW,
        }),
      [SUBMIT]: () => {
        throw new ProblemError(409, 'x', { type: portalFormProblems.full.type });
      },
    });
    render(pageAt(host, route, `/your-forms/${FORM_ID}`));
    await user.click(await screen.findByRole('button', { name: 'Continue my answers' }));
    await user.click(await screen.findByRole('button', { name: 'Save and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Save and check your answers' }));
    await user.click(await screen.findByRole('button', { name: 'Send my answers' }));

    expect(await screen.findByText('Your answers were not sent')).toBeTruthy();
    expect(screen.getByText('The last place went before they reached us.')).toBeTruthy();
  });

  it('says an email is on its way when the form sends one', async () => {
    const user = userEvent.setup();
    open(
      portalDraftSchema.parse({
        formVersionId: VERSION_ID,
        answers: { f_name: 'Sam' },
        updatedAt: NOW,
      }),
      () => ({ ...receipt, emailed: true }),
    );
    await user.click(await screen.findByRole('button', { name: 'Continue my answers' }));
    await user.click(await screen.findByRole('button', { name: 'Save and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Save and check your answers' }));
    await user.click(await screen.findByRole('button', { name: 'Send my answers' }));

    expect(await screen.findByText(/We have also emailed you/)).toBeTruthy();
  });

  it('says before and after that they join the waiting list', async () => {
    const user = userEvent.setup();
    const { host } = fakeHost({
      [FORM]: () => ({ ...form, waitingList: true }),
      [DRAFT]: () =>
        portalDraftSchema.parse({
          formVersionId: VERSION_ID,
          answers: { f_name: 'Sam' },
          updatedAt: NOW,
        }),
      [SUBMIT]: () => ({ ...receipt, place: 'waiting' }),
    });
    render(pageAt(host, route, `/your-forms/${FORM_ID}`));

    expect(await screen.findByText('All the places are taken')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Continue my answers' }));
    await user.click(await screen.findByRole('button', { name: 'Save and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Save and check your answers' }));
    await user.click(await screen.findByRole('button', { name: 'Send my answers' }));

    expect(
      await screen.findByRole('heading', { name: 'You are on the waiting list' }),
    ).toBeTruthy();
  });

  it('shows the page-not-found page when the API says no', async () => {
    const { host } = fakeHost({
      [FORM]: () => {
        throw new ProblemError(404, 'Not found.');
      },
      [DRAFT]: () => {
        throw new ProblemError(404, 'Not found.');
      },
    });
    render(pageAt(host, route, `/your-forms/${FORM_ID}`));

    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  });

  it('keeps what was typed and says so when a save fails', async () => {
    const user = userEvent.setup();
    const { host } = fakeHost({
      [FORM]: () => form,
      [DRAFT]: () => noDraft,
      [SAVE]: () => {
        throw new ProblemError(0, 'No connection.');
      },
    });
    render(pageAt(host, route, `/your-forms/${FORM_ID}`));
    await user.click(await screen.findByRole('button', { name: 'Start' }));

    await user.type(await screen.findByLabelText(/Your name/), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));

    expect(
      await screen.findByText(
        'We could not save your answers. Check your connection and try again.',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/Your name/).value).toBe('Sam');
  });
});

describe('a form saved from somewhere else since', () => {
  const LATER = '2027-01-05T11:00:00.000Z';
  const draftOf = (answers: object, updatedAt: string) =>
    portalDraftSchema.parse({ formVersionId: VERSION_ID, answers, updatedAt });
  const longer = 'A long answer from the phone';

  /** A draft on the server that a phone saves again once the page has opened. */
  function twoPlaces() {
    let current = draftOf({}, NOW);
    let clock = 0;
    const { host, sent } = fakeHost({
      [FORM]: () => form,
      [DRAFT]: () => current,
      [SAVE]: (input) => {
        const { body } = input as { body: { answers: object; basedOn: string | null } };
        if (body.basedOn !== current.updatedAt) {
          throw new ProblemError(409, 'x', { type: staleProblem.type });
        }
        clock += 1;
        current = draftOf(body.answers, `2027-01-05T12:0${String(clock)}:00.000Z`);
        return current;
      },
      [SUBMIT]: () => receipt,
    });
    return {
      host,
      sent,
      now: () => current,
      fromThePhone: (answers: object) => {
        current = draftOf(answers, LATER);
      },
    };
  }

  /** Types a short answer here after the phone has saved a longer one. */
  async function clash() {
    const user = userEvent.setup();
    const server = twoPlaces();
    render(pageAt(server.host, route, `/your-forms/${FORM_ID}`));
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    const box = await screen.findByLabelText(/Your name/);
    server.fromThePhone({ f_name: longer });
    await user.type(box, 'One word');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('heading', { name: 'What is saved now' });
    return { user, server };
  }

  it('saves nothing over the newer answers, and shows both', async () => {
    const { server } = await clash();

    const now = within(screen.getByRole('region', { name: 'What is saved now' }));
    const here = within(screen.getByRole('region', { name: 'What you typed here' }));
    expect(now.getByText(longer)).toBeTruthy();
    expect(here.getByText('One word')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(server.now().answers).toEqual({ f_name: longer });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('carries on with the saved answers when that is the choice', async () => {
    const { user, server } = await clash();
    await user.click(screen.getByRole('button', { name: 'Carry on with the saved answers' }));
    await user.click(await screen.findByRole('button', { name: 'Continue my answers' }));

    const box = await screen.findByLabelText<HTMLInputElement>(/Your name/);
    expect(box.value).toBe(longer);
    await user.type(box, '!');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('heading', { level: 1, name: 'Anything else' });
    expect(server.now().answers).toEqual({ f_name: `${longer}!` });
  });

  it('saves what was typed here when that is the choice', async () => {
    const { user, server } = await clash();
    await user.click(screen.getByRole('button', { name: 'Use what I typed here' }));

    await waitFor(() => {
      expect(server.now().answers).toEqual({ f_name: 'One word' });
    });
  });

  it('asks nothing when the newer draft says the same, as when the answer to a save was lost', async () => {
    const user = userEvent.setup();
    const server = twoPlaces();
    render(pageAt(server.host, route, `/your-forms/${FORM_ID}`));
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    const box = await screen.findByLabelText(/Your name/);
    server.fromThePhone({ f_name: 'Sam' });
    await user.type(box, 'Sam');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Anything else' })).toBeTruthy();
  });

  it('asks as the form opens when what was kept here is older than what is saved', async () => {
    const { host, sent } = fakeHost({
      [FORM]: () => form,
      [DRAFT]: () => draftOf({ f_name: longer }, LATER),
    });
    const useOlder: typeof host.useDraft = <T,>() => ({
      ...useMemoryDraft('', { f_name: 'One word' } as T, ''),
      restored: true,
      moved: true,
    });
    render(pageAt({ ...host, useDraft: useOlder }, route, `/your-forms/${FORM_ID}`));

    expect(await screen.findByRole('heading', { name: 'What you typed here' })).toBeTruthy();
    expect(count(sent, SAVE)).toEqual([]);
  });
});

describe('the answers a person has sent', () => {
  const summary = {
    id: RESPONSE_ID,
    formId: FORM_ID,
    formTitle: 'Funder A survey',
    submittedAt: NOW,
    place: null,
  };

  it('lists them, newest first, with the date', async () => {
    const { host } = fakeHost({
      'GET /portal/form-responses': () =>
        myResponsePageSchema.parse({ responses: [summary], nextCursor: null }),
    });
    render(
      pageAt(
        host,
        { path: RESPONSES_PATH, title: 'Your answers', load: loadMyResponses },
        RESPONSES_PATH,
      ),
    );

    const link = await screen.findByRole('link', { name: 'Funder A survey' });
    expect(link.getAttribute('href')).toBe(`${RESPONSES_PATH}/${RESPONSE_ID}`);
    expect(screen.getByText('Sent on 5 January 2027')).toBeTruthy();
  });

  it('says so when there are none', async () => {
    const { host } = fakeHost({
      'GET /portal/form-responses': () =>
        myResponsePageSchema.parse({ responses: [], nextCursor: null }),
    });
    render(
      pageAt(
        host,
        { path: RESPONSES_PATH, title: 'Your answers', load: loadMyResponses },
        RESPONSES_PATH,
      ),
    );

    expect(await screen.findByText('You have not sent any answers yet')).toBeTruthy();
  });

  it('reads one back with the answers as the server showed them', async () => {
    const { host } = fakeHost({
      'GET /portal/form-responses/:responseId': () =>
        myResponseSchema.parse({
          ...summary,
          formVersionId: VERSION_ID,
          definition,
          answers: { f_name: 'Sam' },
        }),
    });
    render(
      pageAt(
        host,
        { path: RESPONSE_PATH, title: 'Your answers', load: loadMyResponse },
        `${RESPONSES_PATH}/${RESPONSE_ID}`,
      ),
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'Funder A survey' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('Sam')).toBeTruthy();
    });
    expect(screen.getByText('Your name')).toBeTruthy();
  });

  it('gives up a place only after asking', async () => {
    const user = userEvent.setup();
    const mine = myResponseSchema.parse({
      ...summary,
      place: 'held',
      formVersionId: VERSION_ID,
      definition,
      answers: { f_name: 'Sam' },
    });
    const GIVE_UP = 'POST /portal/form-responses/:responseId/given-up-place';
    const { host, sent } = fakeHost({
      'GET /portal/form-responses/:responseId': () => mine,
      [GIVE_UP]: () => ({ ...mine, place: 'given_up' }),
    });
    render(
      pageAt(
        host,
        { path: RESPONSE_PATH, title: 'Your answers', load: loadMyResponse },
        `${RESPONSES_PATH}/${RESPONSE_ID}`,
      ),
    );

    expect(await screen.findByText('You have a place')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Give up my place' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Give up your place?' }));
    expect(count(sent, GIVE_UP)).toHaveLength(0);
    await user.click(dialog.getByRole('button', { name: 'Give up my place' }));

    expect(await screen.findByText('You gave up your place')).toBeTruthy();
    expect(count(sent, GIVE_UP)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Give up my place' })).toBeNull();
  });
});
