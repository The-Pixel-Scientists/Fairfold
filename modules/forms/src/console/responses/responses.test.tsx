// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  form,
  formId,
  response,
  responseId,
  responseSummary,
  versionSummary,
} from '../fixtures.test.ts';
import { id, ok, openForms, problem, setUpFormsTests, stale, stubApi } from '../harness.test.tsx';
import { formsMessages, responseExportSchema } from '../../contracts/index.ts';
import { answerCell, downloadText, responsesFileName } from './Download.tsx';

setUpFormsTests();

const base = `/console/forms/${formId}`;
const totals = {
  received: 12,
  signedIn: 9,
  anonymous: 3,
  sentWithoutCheck: 1,
  spam: 2,
  responseLimit: null,
  places: null,
  followUp: null,
};
const followedUp = {
  ...totals,
  responseLimit: 40,
  places: { held: 12, waiting: 0, givenUp: 0 },
  followUp: { new: 4, inHand: 3, done: 5 },
};
const ada = { membershipId: id(900), name: 'Ada Byron' };
const ben = { membershipId: id(901), name: 'Ben Okoro' };
const rosa = { name: 'Rosa Delgado', email: 'rosa@example.org' };

const opening = {
  [`GET ${base}`]: ok(form),
  [`GET ${base}/versions`]: ok({ versions: [versionSummary(1)] }),
  [`GET ${base}/response-totals*`]: ok(totals),
  [`GET ${base}/response-trend*`]: ok({ unit: 'day', points: [] }),
  [`GET ${base}/answer-summary*`]: ok({ responses: 0, more: false, questions: [] }),
  [`GET ${base}/watch`]: ok({ howOften: 'off', updatedAt: '1970-01-01T00:00:00.000Z' }),
};

describe('the responses page', () => {
  it('lists responses with the version, how sent and state in words, and shows totals as counts', async () => {
    stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({
        responses: [
          responseSummary(),
          responseSummary({
            id: id(8),
            route: 'anonymous',
            personId: null,
            sentWithoutCheck: true,
            submittedAt: '2027-07-02T10:00:00Z',
          }),
        ],
        nextCursor: null,
      }),
    });
    openForms(`/forms/${formId}/responses`);

    const table = await screen.findByRole('table', { name: /responses, the newest first/i });
    expect(within(table).getByRole('link', { name: '2 March 2027 at 10am' })).toBeTruthy();
    expect(within(table).getByText('Anonymous')).toBeTruthy();
    expect(within(table).getByText('Sent without the browser check')).toBeTruthy();
    expect(within(table).getByText('2 July 2027 at 11am')).toBeTruthy();

    const counts = await screen.findByRole('group', { name: /response totals/i });
    const count = (label: string) => within(counts).getByText(label).nextElementSibling;
    expect(count('Received')?.textContent).toBe('12');
    expect(count('Marked as spam')?.textContent).toBe('2');
    expect(within(counts).queryByText('To follow up')).toBeNull();
    expect(within(table).queryByText('Nobody')).toBeNull();
  });

  it('filters by how sent and version, and sends UTC days, never putting them in the address', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({
        responses: [responseSummary()],
        nextCursor: null,
      }),
      [`GET ${base}/responses?*`]: ok({ responses: [], nextCursor: null }),
      [`GET ${base}/response-totals?*`]: ok(totals),
    });
    openForms(`/forms/${formId}/responses`);

    await user.selectOptions(await screen.findByLabelText('How sent'), 'anonymous');
    await user.selectOptions(screen.getByLabelText('Version'), 'Version 1');
    await user.type(screen.getByLabelText('From'), '2027-07-01');

    expect(await screen.findByRole('heading', { name: 'No responses to show' })).toBeTruthy();
    expect(
      sent.some(({ key }) =>
        decodeURIComponent(key).includes('submittedFrom=2027-06-30T23:00:00Z'),
      ),
    ).toBe(true);
    expect(window.location.search).toBe('');
  });

  it('shows a page at a time', async () => {
    const user = userEvent.setup();
    stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({
        responses: [responseSummary()],
        nextCursor: 'p2',
      }),
      [`GET ${base}/responses?view=received&cursor=p2`]: ok({
        responses: [responseSummary({ id: id(8), submittedAt: '2027-03-01T10:00:00Z' })],
        nextCursor: null,
      }),
    });
    openForms(`/forms/${formId}/responses`);

    await user.click(await screen.findByRole('button', { name: 'Show more responses' }));
    expect(await screen.findByRole('link', { name: '1 March 2027 at 10am' })).toBeTruthy();
  });

  it('asks for the next page once however often the button is pressed, and says what happened', async () => {
    const sent = stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({
        responses: [responseSummary()],
        nextCursor: 'p2',
      }),
      [`GET ${base}/responses?view=received&cursor=p2`]: ok({
        responses: [responseSummary({ id: id(8), submittedAt: '2027-03-01T10:00:00Z' })],
        nextCursor: null,
      }),
    });
    openForms(`/forms/${formId}/responses`);

    const button = await screen.findByRole('button', { name: 'Show more responses' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(screen.getByText('Loading more responses').getAttribute('role')).toBe('status');

    expect(await screen.findByText('More responses loaded. Showing 2 in all.')).toBeTruthy();
    expect(sent.filter(({ key }) => key.includes('cursor=p2'))).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: '1 March 2027 at 10am' })).toHaveLength(1);
  });

  it('puts the list back as it was left when the member comes back to it', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({
        responses: [responseSummary()],
        nextCursor: null,
      }),
      [`GET ${base}/responses?view=spam`]: ok({ responses: [], nextCursor: null }),
      [`GET ${base}/response-totals`]: ok(totals),
    });
    const { unmount } = openForms(`/forms/${formId}/responses`);
    await user.selectOptions(await screen.findByLabelText('Show'), 'spam');
    await screen.findByRole('heading', { name: 'No responses to show' });
    unmount();

    sent.length = 0;
    openForms(`/forms/${formId}/responses`);
    expect(await screen.findByRole('heading', { name: 'No responses to show' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Show').value).toBe('spam');
    expect(sent.some(({ key }) => key.includes('/responses?'))).toBe(false);
  });

  it('says what to do when nothing matches', async () => {
    stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
    });
    openForms(`/forms/${formId}/responses`);

    expect(await screen.findByRole('heading', { name: 'No responses to show' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear the filters' })).toBeTruthy();
  });
});

describe('a form whose responses are followed up', () => {
  const opened = {
    ...opening,
    [`GET ${base}/response-totals*`]: ok(followedUp),
    [`GET ${base}/responses?view=received`]: ok({
      responses: [responseSummary({ followUp: 'in_hand', assignedTo: ada })],
      nextCursor: null,
    }),
  };

  it('counts places and what is left to do, and shows who has each response', async () => {
    stubApi(opened);
    openForms(`/forms/${formId}/responses`);

    const counts = await screen.findByRole('group', { name: /response totals/i });
    expect(within(counts).getByText('Places taken').nextElementSibling?.textContent).toBe('12');
    expect(within(counts).getByText('of 40')).toBeTruthy();
    expect(within(counts).getByText('To follow up').nextElementSibling?.textContent).toBe('7');
    expect(within(counts).getByText('New: 4, In hand: 3, Done: 5')).toBeTruthy();
    const table = await screen.findByRole('table', { name: /responses, the newest first/i });
    expect(within(table).getByText('In hand')).toBeTruthy();
    expect(within(table).getByText('Ada Byron')).toBeTruthy();
  });

  it('narrows the list, never the counts, to my own or to one stage', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...opened,
      [`GET ${base}/responses?*`]: ok({ responses: [], nextCursor: null }),
    });
    openForms(`/forms/${formId}/responses`);

    await user.selectOptions(await screen.findByLabelText('Follow-up'), 'new');
    await user.selectOptions(screen.getByLabelText('Who has it'), 'me');

    await waitFor(() => {
      expect(sent.map(({ key }) => key)).toContain(
        `GET ${base}/responses?view=received&followUp=new&assigned=me`,
      );
    });
    expect(sent.some(({ key }) => /totals.*(followUp|assigned)/.test(key))).toBe(false);
  });

  it('puts how far each has got in the download, in words a spreadsheet can sort', () => {
    const text = downloadText(
      responseExportSchema.parse({
        fields: [],
        responses: [{ ...responseSummary({ assignedTo: ben }), respondent: rosa, answers: {} }],
        more: false,
      }),
      'Europe/London',
      { new: 'New', in_hand: 'In hand', done: 'Done' },
    );
    expect(text).toContain('Follow-up,Who has it');
    expect(text).toContain('New,Ben Okoro');
  });

  it('writes when each came in as a date and time a spreadsheet sorts, where the funder is', () => {
    const received = (submittedAt: string, zone: string) =>
      downloadText(
        responseExportSchema.parse({
          fields: [],
          responses: [{ ...responseSummary({}), submittedAt, respondent: null, answers: {} }],
          more: false,
        }),
        zone,
      )
        .split('\r\n')[1]
        ?.split(',')[0];
    // Half past midnight on 2 June in a British summer.
    expect(received('2027-06-01T23:30:00Z', 'Europe/London')).toBe('2027-06-02 00:30');
    expect(received('2027-02-02T09:00:00Z', 'Europe/London')).toBe('2027-02-02 09:00');
    expect(received('2027-02-02T09:00:00Z', 'Asia/Tokyo')).toBe('2027-02-02 18:00');
  });
});

describe('a form with a waiting list', () => {
  const read = `/console/form-responses/${responseId}`;
  const places = { held: 39, waiting: 3, givenUp: 2 };
  const waiting = responseSummary({ place: 'waiting' });
  const opened = {
    ...opening,
    [`GET ${base}/response-totals*`]: ok({ ...totals, responseLimit: 40, places }),
    [`GET ${base}/responses?view=received`]: ok({
      responses: [responseSummary({ id: id(8) }), waiting],
      nextCursor: null,
    }),
    [`GET ${read}`]: ok(response({ place: 'waiting' })),
    [`GET ${read}/notes`]: ok({ notes: [], assignable: [ada] }),
  };

  it('says how many places are free, and shows the waiting list when asked', async () => {
    const user = userEvent.setup();
    stubApi({
      ...opened,
      [`GET ${base}/responses?view=received&place=waiting`]: ok({
        responses: [waiting],
        nextCursor: null,
      }),
    });
    openForms(`/forms/${formId}/responses`);

    expect(await screen.findByText('1 place is free for people on the waiting list')).toBeTruthy();
    const counts = await screen.findByRole('group', { name: /response totals/i });
    expect(within(counts).getByText('of 40 (3 waiting, 2 given up)')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show the waiting list' }));
    const table = await screen.findByRole('table', {
      name: 'The waiting list, the longest wait first',
    });
    expect(within(table).getByText('On the waiting list')).toBeTruthy();
    expect(within(table).queryByText('Has a place')).toBeNull();
  });

  it('gives somebody a place, says they are emailed, and counts it', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...opened,
      [`PUT ${read}/place`]: ok(responseSummary({ place: 'held' })),
    });
    openForms(`/forms/${formId}/responses/${responseId}`);

    const panel = await screen.findByRole('region', { name: 'Place' });
    expect(within(panel).getByText('39 of 40 places taken, 3 waiting')).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: 'Give them a place' }));

    expect(
      await within(panel).findByText('They have a place, and we are emailing them.'),
    ).toBeTruthy();
    expect(within(panel).getByText('40 of 40 places taken, 2 waiting')).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Give them a place' })).toBeNull();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({ place: 'held' });
  });

  it('says why when the places are all taken', async () => {
    const user = userEvent.setup();
    stubApi({
      ...opened,
      [`PUT ${read}/place`]: problem(409, formsMessages.placesTaken),
    });
    openForms(`/forms/${formId}/responses/${responseId}`);

    await user.click(await screen.findByRole('button', { name: 'Give them a place' }));
    expect((await screen.findByRole('alert')).textContent).toBe(formsMessages.placesTaken);
    expect(screen.getByText('On the waiting list')).toBeTruthy();
  });

  it('shows where a response stands to someone who may only read, and nothing for spam', async () => {
    stubApi(opened);
    openForms(`/forms/${formId}/responses/${responseId}`, ['forms.responses.read']);
    const panel = await screen.findByRole('region', { name: 'Place' });
    expect(within(panel).queryByRole('button')).toBeNull();
    cleanup();

    stubApi({ ...opened, [`GET ${read}`]: ok(response({ spamReason: 'test' })) });
    openForms(`/forms/${formId}/responses/${responseId}`);
    expect(await screen.findByRole('button', { name: 'Add note' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Place' })).toBeNull();
  });

  it('puts where each stands in the download', () => {
    const text = downloadText(
      responseExportSchema.parse({
        fields: [],
        responses: [{ ...waiting, respondent: rosa, answers: {} }],
        more: false,
      }),
      'Europe/London',
      null,
      true,
    );
    expect(text).toContain('State,Sent by,Their email address,Place');
    expect(text).toContain('Rosa Delgado,rosa@example.org,On the waiting list');
    expect(text).toContain('On the waiting list');
  });
});

describe('hearing about new responses', () => {
  const opened = {
    ...opening,
    [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
  };

  it('saves the choice as it is made', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...opened,
      [`PUT ${base}/watch`]: ok({ howOften: 'daily', updatedAt: '2027-03-05T09:00:00Z' }),
    });
    openForms(`/forms/${formId}/responses`);

    await user.selectOptions(
      await screen.findByLabelText('Email me about new responses'),
      'Once a day, at 8am',
    );
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({ howOften: 'daily' });
  });

  it('shows what was chosen on another device, and saves over it when asked to again', async () => {
    const user = userEvent.setup();
    const elsewhere = { howOften: 'daily', updatedAt: '2027-03-05T09:00:00Z' };
    let watch = { howOften: 'off', updatedAt: '1970-01-01T00:00:00.000Z' };
    const sent = stubApi({
      ...opened,
      [`GET ${base}/watch`]: () => ok(watch),
      [`PUT ${base}/watch`]: (_body, all) => {
        if (all.filter(({ key }) => key.startsWith('PUT')).length > 1) {
          return ok({ howOften: 'soon', updatedAt: '2027-03-05T10:00:00Z' });
        }
        watch = elsewhere;
        return stale;
      },
    });
    openForms(`/forms/${formId}/responses`);

    const choice = await screen.findByLabelText<HTMLSelectElement>('Email me about new responses');
    await user.selectOptions(choice, 'soon');
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(choice.value).toBe('daily');
    await user.selectOptions(choice, 'soon');
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('PUT')).map(({ openedAt }) => openedAt)).toEqual(
      ['1970-01-01T00:00:00.000Z', elsewhere.updatedAt],
    );
  });

  it('puts the choice back and says so when it could not be saved', async () => {
    const user = userEvent.setup();
    stubApi({ ...opened, [`PUT ${base}/watch`]: problem(500, 'Try again soon.') });
    openForms(`/forms/${formId}/responses`);

    const choice = await screen.findByLabelText<HTMLSelectElement>('Email me about new responses');
    await user.selectOptions(choice, 'soon');
    expect(await screen.findByText('Try again soon.')).toBeTruthy();
    expect(choice.value).toBe('off');
  });
});

describe('following one response up', () => {
  const read = `GET /console/form-responses/${responseId}`;
  const note = {
    id: id(70),
    body: 'Rang them on Tuesday.',
    author: ada,
    createdAt: '2027-03-03T09:00:00Z',
  };
  const opened = {
    [read]: ok(response()),
    [`GET ${base}/response-totals`]: ok(followedUp),
    [`${read}/notes`]: ok({ notes: [note], assignable: [ada, ben] }),
  };

  it('saves how far it has got and who has it together', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...opened,
      [`PUT /console/form-responses/${responseId}/follow-up`]: ok(
        responseSummary({
          followUp: 'in_hand',
          assignedTo: ben,
          followedUpAt: '2027-03-04T09:00:00Z',
        }),
      ),
    });
    openForms(`/forms/${formId}/responses/${responseId}`);

    const panel = await screen.findByRole('region', { name: 'Follow-up' });
    expect(within(panel).getByText('Nobody has it yet')).toBeTruthy();
    await user.selectOptions(within(panel).getByLabelText('How far it has got'), 'In hand');
    await user.selectOptions(within(panel).getByLabelText('Who has it'), 'Ben Okoro');
    await user.click(within(panel).getByRole('button', { name: 'Save follow-up' }));

    expect(await within(panel).findByText('With Ben Okoro')).toBeTruthy();
    expect(within(panel).getByText('Changed 4 March 2027 at 9am')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({
      followUp: 'in_hand',
      assignedTo: ben.membershipId,
    });
  });

  it('shows what a colleague did since, keeps what was picked, and saves it when asked to again', async () => {
    const user = userEvent.setup();
    const url = `PUT /console/form-responses/${responseId}/follow-up`;
    const theirs = { followUp: 'done', assignedTo: ben, updatedAt: '2027-03-04T09:00:00Z' };
    let now = response();
    const sent = stubApi({
      ...opened,
      [read]: () => ok(now),
      [url]: (_body, all) => {
        if (all.filter(({ key }) => key === url).length > 1) {
          return ok(responseSummary({ followUp: 'in_hand', updatedAt: '2027-03-04T10:00:00Z' }));
        }
        now = response(theirs);
        return stale;
      },
    });
    openForms(`/forms/${formId}/responses/${responseId}`);

    const panel = await screen.findByRole('region', { name: 'Follow-up' });
    const state = within(panel).getByLabelText<HTMLSelectElement>('How far it has got');
    await user.selectOptions(state, 'In hand');
    await user.click(within(panel).getByRole('button', { name: 'Save follow-up' }));
    expect(await within(panel).findByText(staleProblem.detail)).toBeTruthy();
    expect(within(panel).getByText('With Ben Okoro')).toBeTruthy();
    expect(state.value).toBe('in_hand');

    await user.click(within(panel).getByRole('button', { name: 'Save follow-up' }));
    expect(await within(panel).findByText('Saved.')).toBeTruthy();
    expect(sent.filter(({ key }) => key === url).map(({ openedAt }) => openedAt)).toEqual([
      response().updatedAt,
      theirs.updatedAt,
    ]);
  });

  it('adds a note under the ones already there, and refuses an empty one', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...opened,
      [`POST /console/form-responses/${responseId}/notes`]: {
        status: 201,
        body: { ...note, id: id(71), body: 'They called back.', author: ben },
      },
    });
    openForms(`/forms/${formId}/responses/${responseId}`);

    await user.click(await screen.findByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Enter a note.')).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);

    await user.type(screen.getByLabelText('Add a note'), 'They called back.');
    await user.click(screen.getByRole('button', { name: 'Add note' }));

    expect(await screen.findByText('Note added.')).toBeTruthy();
    const items = within(screen.getByRole('list', { name: /Notes/ })).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Rang them on Tuesday.'),
      expect.stringContaining('They called back.'),
    ]);
  });

  it('shows notes but no way to change anything to someone who may only read', async () => {
    stubApi({ ...opened, [`GET ${base}/response-totals`]: ok(totals) });
    openForms(`/forms/${formId}/responses/${responseId}`, ['forms.responses.read']);

    expect(await screen.findByText('Rang them on Tuesday.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add note' })).toBeNull();
    // The form is not one whose responses are followed up.
    expect(screen.queryByRole('region', { name: 'Follow-up' })).toBeNull();
  });
});

describe('reading one response', () => {
  const key = `GET /console/form-responses/${responseId}`;

  it("shows only the answers the server's projection returns, by the pinned version's questions", async () => {
    stubApi({ [key]: ok(response()) });
    openForms(`/forms/${formId}/responses/${responseId}`);

    expect(await screen.findByText('Did the session help?')).toBeTruthy();
    expect(screen.getByText('The volunteers were kind.')).toBeTruthy();
    expect(screen.queryByText('Do you have a long-term health condition?')).toBeNull();
    expect(screen.queryByText(/respondent|token|proof|client/i)).toBeNull();
    expect(screen.getByText(/Received 2 March 2027 at 10am, on version 1/)).toBeTruthy();
  });

  it('says who signed in to send it, with their record for those who may open it', async () => {
    stubApi({ [key]: ok(response()) });
    openForms(`/forms/${formId}/responses/${responseId}`, [
      'forms.responses.read',
      'crm.records.read',
    ]);
    const link = await screen.findByRole('link', { name: 'Rosa Delgado' });
    expect(link.getAttribute('href')).toMatch(new RegExp(`/crm/people/${id(55)}$`));
    expect(screen.getByText(/rosa@example\.org/)).toBeTruthy();
  });

  it('keeps the name from whoever shortlists without names, and gives an anonymous one none', async () => {
    stubApi({ [key]: ok({ ...response(), respondent: null }) });
    openForms(`/forms/${formId}/responses/${responseId}`);
    expect(await screen.findByText(/^Not shown to you/)).toBeTruthy();
    cleanup();
    stubApi({
      [key]: ok({ ...response({ route: 'anonymous', personId: null }), respondent: null }),
    });
    openForms(`/forms/${formId}/responses/${responseId}`);
    expect(await screen.findByText('Anonymous')).toBeTruthy();
    expect(screen.queryByText('Sent by')).toBeNull();
  });

  it('marks a response as spam only with a reason, says it is kept, and offers no delete', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [key]: ok(response()),
      [`POST /console/form-responses/${responseId}/spam`]: ok(
        responseSummary({ spamReason: 'duplicate' }),
      ),
    });
    openForms(`/forms/${formId}/responses/${responseId}`);

    await user.click(await screen.findByRole('button', { name: 'Mark as spam' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark this response as spam?' });
    expect(within(dialog).getByText(/The response is kept/)).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Mark as spam' }));
    expect(await within(dialog).findByText('Choose why this response is spam.')).toBeTruthy();
    expect(sent.some(({ key: sentKey }) => sentKey.endsWith('/spam'))).toBe(false);

    await user.click(within(dialog).getByLabelText('A duplicate'));
    await user.click(within(dialog).getByRole('button', { name: 'Mark as spam' }));

    expect(await screen.findByText('Spam: A duplicate')).toBeTruthy();
    expect(sent.find(({ key: sentKey }) => sentKey.endsWith('/spam'))?.body).toEqual({
      reason: 'duplicate',
    });
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark as not spam' })).toBeTruthy();
  });

  it('shows no marking to a member who may only read', async () => {
    stubApi({ [key]: ok(response()) });
    openForms(`/forms/${formId}/responses/${responseId}`, ['forms.responses.read']);

    await screen.findByText('Did the session help?');
    expect(screen.queryByRole('button', { name: 'Mark as spam' })).toBeNull();
  });

  it('shows the not-found page for a response in another funder', async () => {
    stubApi({ [key]: problem(404, 'We could not find that.') });
    openForms(`/forms/${formId}/responses/${responseId}`);

    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  });

  it('keeps answers, filters and respondent details out of the address and history', async () => {
    stubApi({ [key]: ok(response()) });
    openForms(`/forms/${formId}/responses/${responseId}`);
    await screen.findByText('The volunteers were kind.');

    await waitFor(() => {
      expect(window.location.search).toBe('');
    });
    expect(window.location.href).not.toContain('kind');
    expect(JSON.stringify(window.history.state)).not.toContain('kind');
    expect(window.location.href).not.toContain(id(55));
  });
});

describe('answers at a glance', () => {
  const summary = {
    responses: 4,
    more: false,
    questions: [
      {
        fieldId: 'f_where',
        label: 'Where did you hear about us?',
        type: 'single_choice',
        answered: 4,
        options: [
          { value: 'web', label: 'Our website', count: 3 },
          { value: 'friend', label: 'A friend', count: 1 },
        ],
        numbers: null,
        currency: null,
      },
      {
        fieldId: 'f_budget',
        label: 'Budget',
        type: 'currency',
        answered: 2,
        options: [],
        numbers: { min: 1000, max: 3000, mean: 2000, median: 2000, total: 4000 },
        currency: 'GBP',
      },
    ],
  };

  it('shows each choice as counts and shares, and each amount as its range and total', async () => {
    stubApi({
      ...opening,
      [`GET ${base}/answer-summary`]: ok(summary),
      [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
    });
    openForms(`/forms/${formId}/responses`);

    const bars = await screen.findByRole('list', {
      name: 'Answers to Where did you hear about us?',
    });
    expect(within(bars).getByText('3 responses (75%)')).toBeTruthy();
    expect(within(bars).getByText('1 response (25%)')).toBeTruthy();
    expect(screen.getByText('Answered by 2 responses of 4')).toBeTruthy();
    expect(screen.getByText('£10 to £30')).toBeTruthy();
    expect(screen.getByText('£40')).toBeTruthy();
  });

  it('splits the other questions by the one chosen, and says what it left out', async () => {
    const user = userEvent.setup();
    const budget = (mean: number) => ({
      ...summary.questions[1],
      numbers: { min: 1000, max: 3000, mean, median: 2000, total: 4000 },
    });
    stubApi({
      ...opening,
      [`GET ${base}/answer-summary`]: ok(summary),
      [`GET ${base}/answer-comparison?by=f_where`]: ok({
        by: { fieldId: 'f_where', label: 'Where did you hear about us?' },
        responses: 17,
        more: false,
        groups: [
          { value: 'web', label: 'Our website', responses: 9, questions: [budget(1500)] },
          { value: 'friend', label: 'A friend', responses: 5, questions: [budget(2500)] },
        ],
        heldBack: { groups: 1, responses: 2 },
        unanswered: 1,
      }),
      [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
    });
    openForms(`/forms/${formId}/responses`);

    await user.selectOptions(
      await screen.findByLabelText('Compare by'),
      'Where did you hear about us?',
    );

    const table = await screen.findByRole('table', { name: 'Budget' });
    expect(within(table).getByRole('columnheader', { name: 'Our website (9)' })).toBeTruthy();
    expect(within(table).getByRole('row', { name: 'Average £15 £25' })).toBeTruthy();
    expect(screen.getByText(/1 answer has fewer than 5 responses/)).toBeTruthy();
    expect(screen.getByText(/1 response did not answer this question/)).toBeTruthy();
    // A question that asks for a number has no one answer to split by.
    expect(screen.queryByRole('option', { name: 'Budget' })).toBeNull();
  });

  it('draws when responses came in, with the numbers in a table', async () => {
    const user = userEvent.setup();
    stubApi({
      ...opening,
      [`GET ${base}/response-trend`]: ok({
        unit: 'week',
        points: [
          { from: '2027-03-01', received: 2 },
          { from: '2027-03-08', received: 7 },
        ],
      }),
      [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
    });
    openForms(`/forms/${formId}/responses`);

    expect(
      await screen.findByText('The most in one week was 7, in the week of 8 March 2027.'),
    ).toBeTruthy();
    await user.click(screen.getByText('Show the numbers'));
    const table = screen.getByRole('table', { name: 'Responses by week' });
    expect(within(table).getByRole('row', { name: 'The week of 1 March 2027 2' })).toBeTruthy();
  });

  it('says when there is nothing to count', async () => {
    stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
    });
    openForms(`/forms/${formId}/responses`);

    expect(await screen.findByRole('heading', { name: 'Nothing to count' })).toBeTruthy();
  });

  it('downloads the responses as a spreadsheet and says how many', async () => {
    const user = userEvent.setup();
    const created = vi.fn(() => 'blob:responses');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }),
    );
    const sent = stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
      [`GET ${base}/response-export`]: ok({
        fields: [
          {
            fieldId: 'f_where',
            label: 'Where did you hear about us?',
            type: 'single_choice',
            options: [{ value: 'web', label: 'Our website' }],
          },
        ],
        responses: [{ ...responseSummary(), respondent: rosa, answers: { f_where: 'web' } }],
        more: false,
      }),
    });
    openForms(`/forms/${formId}/responses`);

    await user.click(await screen.findByRole('button', { name: 'Download responses (CSV)' }));

    expect(await screen.findByText('Downloaded 1 response.')).toBeTruthy();
    expect(sent.some(({ key }) => key === `GET ${base}/response-export`)).toBe(true);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('offers no download to somebody who may only read them', async () => {
    stubApi({
      ...opening,
      [`GET ${base}/responses?view=received`]: ok({ responses: [], nextCursor: null }),
    });
    openForms(`/forms/${formId}/responses`, ['forms.responses.read']);

    expect(await screen.findByText('No responses to show')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download responses (CSV)' })).toBeNull();
  });
});

describe('the name of a response download', () => {
  it('carries the form’s title in plain letters, and the day', () => {
    expect(responsesFileName('Café volunteers: sign-up / 2027', '2026-12-29')).toBe(
      'responses-cafe-volunteers-sign-up-2027-2026-12-29.csv',
    );
    expect(responsesFileName('  ', '2026-12-29')).toBe('responses-2026-12-29.csv');
  });
});

describe('a response download', () => {
  it('writes each answer in words', () => {
    const field = (type: string, options: { value: string; label: string }[] = []) => ({
      fieldId: 'f_x',
      label: 'X',
      type,
      options,
    });
    const choice = field('multiple_choice', [
      { value: 'a', label: 'Apples' },
      { value: 'b', label: 'Bananas' },
    ]);
    expect(answerCell(choice, ['a', 'b'])).toBe('Apples; Bananas');
    expect(answerCell(field('yes_no'), false)).toBe('No');
    expect(answerCell(field('currency'), { amountMinor: 1250, currency: 'GBP' })).toBe('£12.50');
    expect(
      answerCell(field('uk_address'), { line1: '1 High St', town: 'Leeds', postcode: 'LS1 1AA' }),
    ).toBe('1 High St, Leeds, LS1 1AA');
    expect(answerCell(field('table'), [{}, {}])).toBe('2 rows');
    expect(answerCell(field('short_text'), undefined)).toBe('');
  });
});
