// SPDX-License-Identifier: AGPL-3.0-or-later

import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { describe, expect, it, vi } from 'vitest';

import { formsMessages } from '../../contracts/index.ts';
import { tokenHash } from '../public/hash.ts';
import { encodeCursor } from '../staff/forms.ts';
import {
  responseRefusals,
  type DetailRow,
  type OpenForm,
  type OwnDetail,
  type ResponseContext,
  type ResponseDependencies,
  type ResponseStore,
  type SummaryRow,
} from './context.ts';
import { formsResolvers, responseHandlers } from './index.ts';

const ID = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';
const OTHER = 'c4d81b2f-7e65-4a03-8f9c-1b5e6a2d3c47';
const VERSION = '0b6f3c1e-58a2-4d1b-9c47-2e8d5f1a7b30';
const PERSON = '2e8d5f1a-7b30-4c1d-9c47-58a20b6f3c1e';
const MEMBER = '6f1c2d3e-4a5b-4c6d-8e7f-a0b1c2d3e4f5';
const COLLEAGUE = '9d2f4b6a-1c3e-4f5a-8b7c-0e1d2c3b4a59';
const TOKEN = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE';
const KEY = new Uint8Array(32).fill(2);

const definition = formDefinitionSchema.parse({
  sections: [
    {
      id: 's_one',
      title: 'Your feedback',
      fields: [
        {
          id: 'f_rating',
          type: 'short_text',
          label: 'Rating',
          required: true,
          classification: 'internal',
        },
        { id: 'f_note', type: 'short_text', label: 'Note', classification: 'personal' },
        {
          id: 'f_count',
          type: 'short_text',
          label: 'Counted only',
          audiences: 'aggregate_only',
          classification: 'special_category',
        },
        { id: 'f_file', type: 'file', label: 'A file' },
      ],
    },
  ],
});

const summary: SummaryRow = {
  id: ID,
  formId: OTHER,
  formVersionId: VERSION,
  version: 1,
  route: 'signed_in',
  personId: PERSON,
  submittedAt: new Date('2027-03-01T10:00:00.123Z'),
  sentWithoutCheck: false,
  spamReason: null,
  place: 'held',
  followUp: 'new',
  assignedTo: null,
  followedUpAt: null,
  updatedAt: new Date('2027-03-01T10:00:00.123Z'),
};

const detail = (change: Partial<DetailRow> = {}): DetailRow => ({
  ...summary,
  definition,
  answers: { f_rating: 'good', f_note: 'Private', f_count: 'secret' },
  ...change,
});

const openForm: OpenForm = {
  id: OTHER,
  title: 'Feedback',
  description: null,
  closesAt: null,
  closedMessage: 'Come back next year.',
  state: 'open',
  waitingList: false,
  oneEach: false,
  sendReceipt: false,
  formVersionId: VERSION,
  definition,
};

function setup(store: Partial<ResponseStore> = {}, hashKey: Uint8Array | null = KEY) {
  const written: { action: string; entityId: string; [key: string]: unknown }[] = [];
  const read: { action: string; entityId: string; subjectPartyId?: string }[] = [];
  const context: ResponseContext = {
    requestId: 'request-1',
    membership: { id: MEMBER },
    session: { userId: 'user-1', email: () => Promise.resolve('ada@example.org') },
    audit: {
      record: (event) => {
        written.push(event);
        return Promise.resolve();
      },
      read: (event) => {
        read.push(event);
        return Promise.resolve();
      },
    },
  };
  const queueReceipt = vi.fn(() => Promise.resolve());
  const queuePlace = vi.fn(() => Promise.resolve());
  const ensurePerson = vi.fn(() => Promise.resolve({ personId: PERSON, created: true }));
  const full = {
    form: () => Promise.resolve({ responseLimit: null, followUp: true }),
    openForm: () => Promise.resolve(openForm),
    personFor: () => Promise.resolve(PERSON),
    signedInVersion: () => Promise.resolve({ id: VERSION, definition }),
    ...store,
  } as ResponseStore;
  const deps: ResponseDependencies<null> = {
    notFound: () => new Error('not found'),
    refuse: (status, detail, errors) => Object.assign(new Error(detail), { status, errors }),
    formChanged: () => new Error('form changed'),
    draftChanged: () => new Error('draft changed'),
    cannotAnswer: (why) => new Error(`form ${why}`),
    respondents: (_tx, _membershipId, sent) =>
      Promise.resolve(
        new Map(sent.map(({ id }) => [id, { name: 'Rosa Delgado', email: 'rosa@example.org' }])),
      ),
    memberNames: (_tx, ids) =>
      Promise.resolve(new Map(ids.map((id) => [id, id === MEMBER ? 'Ada Byron' : null]))),
    responseReaders: () => Promise.resolve([MEMBER, COLLEAGUE]),
    queueReceipt,
    queuePlace,
    store: () => full,
    hashKey: hashKey ?? undefined,
    ensurePerson,
  };
  const handlers = responseHandlers(deps);
  const args = <I>(input: I) => ({ tx: null, context, input });
  return { handlers, args, written, read, ensurePerson, queueReceipt, queuePlace };
}

describe('reading a response as staff', () => {
  it('shows only the staff projection and records a sensitive read about the respondent', async () => {
    const { handlers, args, read } = setup({ find: () => Promise.resolve(detail()) });

    const response = await handlers.getResponse(args({ params: { responseId: ID } }));

    expect(response.answers).toEqual({ f_rating: 'good', f_note: 'Private' });
    expect(response.submittedAt).toBe('2027-03-01T10:00:00.123Z');
    expect(response.respondent).toEqual({ name: 'Rosa Delgado', email: 'rosa@example.org' });
    expect(read).toEqual([
      { action: 'forms.response.viewed', entityId: ID, subjectPartyId: PERSON },
    ]);
    expect(JSON.stringify(response)).not.toContain('secret');
  });

  it('names no party for an anonymous response', async () => {
    const { handlers, args, read } = setup({
      find: () => Promise.resolve(detail({ route: 'anonymous', personId: null })),
    });

    const response = await handlers.getResponse(args({ params: { responseId: ID } }));

    expect(response.respondent).toBeNull();
    expect(read).toEqual([{ action: 'forms.response.viewed', entityId: ID }]);
  });

  it('answers 404 for a response that is not there, and records nothing', async () => {
    const { handlers, args, read } = setup({ find: () => Promise.resolve(undefined) });

    await expect(handlers.getResponse(args({ params: { responseId: ID } }))).rejects.toThrow(
      'not found',
    );
    expect(read).toEqual([]);
  });

  it('finds a response by the keyed hash of its reference, never the reference itself', async () => {
    const findByToken = vi.fn(() =>
      Promise.resolve(detail({ route: 'anonymous', personId: null })),
    );
    const { handlers, args, read } = setup({ findByToken });

    await handlers.findResponseByReference(args({ body: { reference: TOKEN } }));

    expect(findByToken).toHaveBeenCalledWith(await tokenHash(KEY, TOKEN));
    expect(read).toHaveLength(1);
  });

  it('finds nothing without the key, or for a reference that is not stored', async () => {
    const none = setup({ findByToken: () => Promise.resolve(undefined) });
    await expect(
      none.handlers.findResponseByReference(none.args({ body: { reference: TOKEN } })),
    ).rejects.toThrow('not found');
    const keyless = setup({ findByToken: () => Promise.resolve(detail()) }, null);
    await expect(
      keyless.handlers.findResponseByReference(keyless.args({ body: { reference: TOKEN } })),
    ).rejects.toThrow('not found');
    expect(keyless.read).toEqual([]);
  });
});

describe('listing responses', () => {
  const query = { view: 'received' as const };

  it('pages with a cursor made from the last response shown', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      ...summary,
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    }));
    const { handlers, args } = setup({ list: () => Promise.resolve(rows) });

    const page = await handlers.listResponses(args({ params: { formId: OTHER }, query }));

    expect(page.responses).toHaveLength(50);
    expect(page.nextCursor).toBe(
      encodeCursor({ updatedAt: summary.submittedAt, id: rows[49]?.id ?? '' }),
    );
  });

  it('refuses a cursor it did not make, and an unknown form', async () => {
    const { handlers, args } = setup({ list: () => Promise.resolve([]) });
    await expect(
      handlers.listResponses(
        args({ params: { formId: OTHER }, query: { ...query, cursor: 'AAAA' } }),
      ),
    ).rejects.toMatchObject({ status: 400 });

    const missing = setup({ form: () => Promise.resolve(undefined) });
    await expect(
      missing.handlers.listResponses(missing.args({ params: { formId: OTHER }, query })),
    ).rejects.toThrow('not found');
    await expect(
      missing.handlers.getResponseTotals(missing.args({ params: { formId: OTHER }, query: {} })),
    ).rejects.toThrow('not found');
  });
});

describe('marking spam', () => {
  it('sets the mark with the reason code and the acting member, and records it', async () => {
    const setSpam = vi.fn(() => Promise.resolve());
    const { handlers, args, written } = setup({ find: () => Promise.resolve(detail()), setSpam });

    const marked = await handlers.markResponseSpam(
      args({ params: { responseId: ID }, body: { reason: 'automated' } }),
    );

    expect(setSpam).toHaveBeenCalledWith(ID, 'automated', MEMBER);
    expect(marked.spamReason).toBe('automated');
    expect(written).toEqual([
      {
        action: 'forms.response.marked_spam',
        entityId: ID,
        changes: { 'forms.response.spam_reason': { before: null, after: 'automated' } },
        subjectPartyId: PERSON,
      },
    ]);
  });

  it('changes and records nothing when the mark is already as asked', async () => {
    const setSpam = vi.fn(() => Promise.resolve());
    const { handlers, args, written } = setup({
      find: () => Promise.resolve(detail({ spamReason: 'automated' })),
      setSpam,
    });

    await handlers.markResponseSpam(
      args({ params: { responseId: ID }, body: { reason: 'automated' } }),
    );
    const fresh = setup({ find: () => Promise.resolve(detail()), setSpam });
    await fresh.handlers.unmarkResponseSpam(fresh.args({ params: { responseId: ID } }));

    expect(setSpam).not.toHaveBeenCalled();
    expect([...written, ...fresh.written]).toEqual([]);
  });

  it('clears the mark and records it', async () => {
    const setSpam = vi.fn(() => Promise.resolve());
    const { handlers, args, written } = setup({
      find: () => Promise.resolve(detail({ spamReason: 'test' })),
      setSpam,
    });

    const cleared = await handlers.unmarkResponseSpam(args({ params: { responseId: ID } }));

    expect(setSpam).toHaveBeenCalledWith(ID, null, MEMBER);
    expect(cleared.spamReason).toBeNull();
    expect(written[0]).toMatchObject({ action: 'forms.response.unmarked_spam' });
  });
});

describe('following a response up', () => {
  const input = (followUp: 'new' | 'in_hand' | 'done', assignedTo: string | null) => ({
    params: { responseId: ID },
    body: { followUp, assignedTo },
  });

  it('records only what changed, with who it is about, and names whoever has it', async () => {
    const at = new Date('2027-03-02T09:00:00Z');
    const setFollowUp = vi.fn(() => Promise.resolve(at));
    const { handlers, args, written } = setup({
      find: () => Promise.resolve(detail()),
      setFollowUp,
    });

    const after = await handlers.followUpResponse(args(input('new', MEMBER)));

    expect(setFollowUp).toHaveBeenCalledWith(ID, { followUp: 'new', assignedTo: MEMBER }, MEMBER);
    expect(after).toMatchObject({
      followUp: 'new',
      assignedTo: { membershipId: MEMBER, name: 'Ada Byron' },
      followedUpAt: at.toISOString(),
    });
    expect(written).toEqual([
      {
        action: 'forms.response.followed_up',
        entityId: ID,
        changes: { 'forms.response.assigned_to': { before: null, after: MEMBER } },
        subjectPartyId: PERSON,
      },
    ]);
  });

  it('writes nothing when nothing changes, and refuses someone who cannot read responses', async () => {
    const setFollowUp = vi.fn();
    const { handlers, args, written } = setup({
      find: () => Promise.resolve(detail()),
      setFollowUp,
    });
    await handlers.followUpResponse(args(input('new', null)));
    await expect(handlers.followUpResponse(args(input('done', OTHER)))).rejects.toMatchObject({
      status: 400,
      errors: [{ field: 'body.assignedTo' }],
    });
    expect(setFollowUp).not.toHaveBeenCalled();
    expect(written).toEqual([]);
  });

  it('leaves a response with someone who can no longer read it until it is given away', async () => {
    const setFollowUp = vi.fn(() => Promise.resolve(new Date()));
    const { handlers, args } = setup({
      find: () => Promise.resolve(detail({ assignedTo: OTHER })),
      setFollowUp,
    });
    const after = await handlers.followUpResponse(args(input('done', OTHER)));
    expect(after.assignedTo).toEqual({ membershipId: OTHER, name: null });
  });

  it('adds a note without putting its words in the audit log', async () => {
    const note = {
      id: OTHER,
      body: 'Rang them on Tuesday.',
      authorId: MEMBER,
      createdAt: new Date('2027-03-02T09:00:00Z'),
    };
    const { handlers, args, written } = setup({
      find: () => Promise.resolve(detail()),
      addNote: () => Promise.resolve(OTHER),
      notes: () => Promise.resolve([note]),
    });

    const added = await handlers.addResponseNote(
      args({ params: { responseId: ID }, body: { body: note.body } }),
    );

    expect(added).toMatchObject({ body: note.body, author: { name: 'Ada Byron' } });
    expect(written).toMatchObject([
      { action: 'forms.response_note.added', entityId: OTHER, subjectPartyId: PERSON },
    ]);
    expect(JSON.stringify(written)).not.toContain('Tuesday');
    const { assignable } = await handlers.listResponseNotes(args({ params: { responseId: ID } }));
    expect(assignable.map(({ membershipId }) => membershipId).sort()).toEqual(
      [MEMBER, COLLEAGUE].sort(),
    );
  });

  it('refuses a note about someone who has been erased', async () => {
    const { handlers, args, written } = setup({
      find: () => Promise.resolve(detail()),
      addNote: () => Promise.resolve(null),
    });
    await expect(
      handlers.addResponseNote(args({ params: { responseId: ID }, body: { body: 'A note' } })),
    ).rejects.toMatchObject({ status: 409, message: responseRefusals.erased });
    expect(written).toEqual([]);
  });

  it('shows only the caller’s own, or those nobody has', async () => {
    const list = vi.fn(() => Promise.resolve([]));
    const { handlers, args } = setup({ list });
    for (const [assigned, assignedTo] of [
      ['me', MEMBER],
      ['nobody', null],
    ] as const) {
      await handlers.listResponses(
        args({ params: { formId: OTHER }, query: { view: 'received', assigned } }),
      );
      expect(list).toHaveBeenLastCalledWith(
        OTHER,
        { view: 'received', followUp: undefined, assignedTo },
        expect.any(Object),
        null,
        51,
      );
    }
  });

  it('counts how far staff have got only for a form that is followed up', async () => {
    const totals = {
      received: 3,
      signedIn: 3,
      anonymous: 0,
      sentWithoutCheck: 0,
      spam: 0,
      followUp: { new: 1, inHand: 1, done: 1 },
    };
    const places = { held: 3, waiting: 0, givenUp: 0 };
    const form = (followUp: boolean) =>
      setup({
        form: () => Promise.resolve({ responseLimit: 40, followUp, places }),
        totals: () => Promise.resolve(totals),
      });
    for (const followUp of [true, false]) {
      const { handlers, args } = form(followUp);
      const answer = await handlers.getResponseTotals(
        args({ params: { formId: OTHER }, query: {} }),
      );
      expect(answer.responseLimit).toBe(40);
      expect(answer.places).toEqual(places);
      expect(answer.followUp).toEqual(followUp ? totals.followUp : null);
    }
  });
});

describe('a place on a form that has a number of them', () => {
  const change = (place: 'held' | 'given_up') => ({ params: { responseId: ID }, body: { place } });

  it('is given to someone waiting, audited, and told to them by email', async () => {
    const setPlace = vi.fn(() => Promise.resolve('ok' as const));
    const { handlers, args, written, queuePlace } = setup({
      find: () => Promise.resolve(detail({ place: 'waiting' })),
      setPlace,
    });
    expect((await handlers.setResponsePlace(args(change('held')))).place).toBe('held');
    expect(setPlace).toHaveBeenCalledWith(ID, 'held', MEMBER);
    expect(written).toEqual([
      {
        action: 'forms.response.place_changed',
        entityId: ID,
        changes: { 'forms.response.place': { before: 'waiting', after: 'held' } },
        subjectPartyId: PERSON,
      },
    ]);
    expect(queuePlace).toHaveBeenCalledWith(null, ID, {
      requestId: 'request-1',
      membershipId: MEMBER,
    });
  });

  it('is refused when there is none, or they have answered again, and left alone when nothing changes', async () => {
    let outcome: 'full' | 'answered' = 'full';
    const { handlers, args, written, queuePlace } = setup({
      find: () => Promise.resolve(detail({ place: 'given_up' })),
      setPlace: () => Promise.resolve(outcome),
    });
    await expect(handlers.setResponsePlace(args(change('held')))).rejects.toMatchObject({
      status: 409,
      message: formsMessages.placesTaken,
    });
    outcome = 'answered';
    await expect(handlers.setResponsePlace(args(change('held')))).rejects.toMatchObject({
      status: 409,
      message: formsMessages.placeElsewhere,
    });
    const settled = setup({ find: () => Promise.resolve(detail({ place: 'held' })) });
    await settled.handlers.setResponsePlace(settled.args(change('held')));
    expect([...written, ...settled.written]).toEqual([]);
    expect(queuePlace).not.toHaveBeenCalled();
  });

  it('is given up by staff without an email', async () => {
    const { handlers, args, queuePlace } = setup({
      find: () => Promise.resolve(detail()),
      setPlace: () => Promise.resolve('ok'),
    });
    expect((await handlers.setResponsePlace(args(change('given_up')))).place).toBe('given_up');
    expect(queuePlace).not.toHaveBeenCalled();
  });

  it('is given up by the person who has it, once, and only where the form has places', async () => {
    const own = (place: OwnDetail['place']): OwnDetail => ({
      id: ID,
      formId: OTHER,
      formTitle: 'Open day',
      submittedAt: summary.submittedAt,
      place,
      formVersionId: VERSION,
      definition,
      answers: {},
    });
    for (const [before, changes] of [
      ['held', 1],
      ['waiting', 1],
      ['given_up', 0],
      [null, 0],
    ] as const) {
      let place: OwnDetail['place'] = before;
      const { handlers, args, written } = setup({
        ownOne: () => Promise.resolve(own(place)),
        setPlace: (_id, after) => {
          place = after;
          return Promise.resolve('ok');
        },
      });
      const after = await handlers.giveUpMyPlace(args({ params: { responseId: ID } }));
      expect(after.place).toBe(before === null ? null : 'given_up');
      expect(written).toHaveLength(changes);
    }
  });

  it('tells Home how many are free, and which form where it is one', async () => {
    const free = (...places: number[]) =>
      setup({
        waiting: () => Promise.resolve([]),
        freePlaces: () =>
          Promise.resolve(places.map((n, i) => ({ formId: i === 0 ? OTHER : ID, places: n }))),
      });
    for (const [places, expected] of [
      [[], { count: 0, formId: null, mostFormId: null }],
      [[2], { count: 2, formId: OTHER, mostFormId: OTHER }],
      [[1, 2], { count: 3, formId: null, mostFormId: ID }],
    ] as const) {
      const { handlers, args } = free(...places);
      expect((await handlers.getFollowUpsWaiting(args({}))).places).toEqual(expected);
    }
  });
});

describe('answering as a signed-in person', () => {
  const body = (answers: Record<string, unknown>, formVersionId = VERSION) => ({
    params: { formId: OTHER },
    body: { formVersionId, answers: answers as never },
  });

  it('submits cleaned answers against the version named, and audits it with the person', async () => {
    const submit = vi.fn(() => Promise.resolve({ code: 'ok' as const, responseId: ID }));
    const receipt = {
      responseId: ID,
      submittedAt: new Date('2027-03-01T10:00:00Z'),
      confirmationMessage: 'Thank you.',
      place: 'held' as const,
      emailed: false,
    };
    const { handlers, args, written, ensurePerson, queueReceipt } = setup({
      submit,
      receipt: () => Promise.resolve(receipt),
      personFor: () => Promise.resolve(null),
    });

    const answered = await handlers.submitMyResponse(
      args(body({ f_rating: 'good', f_note: '  ' })),
    );

    expect(submit).toHaveBeenCalledWith(
      OTHER,
      PERSON,
      VERSION,
      { f_rating: 'good', f_note: null },
      MEMBER,
    );
    expect(ensurePerson).toHaveBeenCalledWith(null, { userId: 'user-1', email: 'ada@example.org' });
    expect(answered).toEqual({
      responseId: ID,
      submittedAt: '2027-03-01T10:00:00.000Z',
      confirmationMessage: 'Thank you.',
      place: 'held',
      emailed: false,
    });
    expect(queueReceipt).not.toHaveBeenCalled();
    expect(written.map(({ action }) => action)).toEqual([
      'party.person.created',
      'forms.response.submitted',
    ]);
    expect(written[1]).toMatchObject({ entityId: ID, subjectPartyId: PERSON });
    expect(JSON.stringify(written)).not.toContain('good');
  });

  it('queues a receipt where the form sends them, and says so', async () => {
    const { handlers, args, queueReceipt } = setup({
      openForm: () => Promise.resolve({ ...openForm, sendReceipt: true }),
      submit: () => Promise.resolve({ code: 'ok', responseId: ID }),
      receipt: () =>
        Promise.resolve({
          responseId: ID,
          submittedAt: new Date('2027-03-01T10:00:00Z'),
          confirmationMessage: 'See you there.',
          place: 'waiting',
          emailed: true,
        }),
    });

    const answered = await handlers.submitMyResponse(args(body({ f_rating: 'good' })));

    expect(answered.emailed).toBe(true);
    // Someone who waits is not told what those with a place are told.
    expect(answered).toMatchObject({ place: 'waiting', confirmationMessage: '' });
    expect(queueReceipt).toHaveBeenCalledWith(null, ID, {
      requestId: 'request-1',
      membershipId: MEMBER,
    });
  });

  it.each(['closed', 'full'] as const)(
    'shows a %s form without its questions, and takes no draft or response',
    async (state) => {
      const submit = vi.fn();
      const saveDraft = vi.fn();
      const { handlers, args } = setup({
        openForm: () => Promise.resolve({ ...openForm, state }),
        submit,
        saveDraft,
      });

      expect(await handlers.getPortalForm(args({ params: { formId: OTHER } }))).toEqual({
        id: OTHER,
        state,
        title: 'Feedback',
        description: '',
        closesAt: null,
        closedMessage: 'Come back next year.',
        waitingList: false,
        responseId: null,
        formVersionId: null,
        definition: null,
      });
      const answers = args(body({ f_rating: 'good' }));
      await expect(handlers.submitMyResponse(answers)).rejects.toThrow(`form ${state}`);
      await expect(handlers.saveMyFormDraft(answers)).rejects.toThrow(`form ${state}`);
      expect(submit).not.toHaveBeenCalled();
      expect(saveDraft).not.toHaveBeenCalled();
    },
  );

  it('leads someone to the one response they gave, even once the form has closed', async () => {
    const { handlers, args } = setup({
      openForm: () => Promise.resolve({ ...openForm, oneEach: true, state: 'closed' }),
      answered: (formId, personId) =>
        Promise.resolve(formId === OTHER && personId === PERSON ? ID : null),
    });
    expect(await handlers.getPortalForm(args({ params: { formId: OTHER } }))).toMatchObject({
      state: 'answered',
      responseId: ID,
      closedMessage: '',
      definition: null,
    });
    await expect(handlers.submitMyResponse(args(body({ f_rating: 'good' })))).rejects.toThrow(
      'form answered',
    );
  });

  it('says why when the last place goes while the request runs, and audits no response', async () => {
    const { handlers, args, written } = setup({
      submit: () => Promise.resolve({ code: 'full' }),
    });
    await expect(handlers.submitMyResponse(args(body({ f_rating: 'good' })))).rejects.toThrow(
      'form full',
    );
    expect(written).toEqual([]);
  });

  it('answers form-changed for a version the form does not take, and stores nothing', async () => {
    const submit = vi.fn();
    const { handlers, args, written } = setup({
      submit,
      signedInVersion: () => Promise.resolve(undefined),
    });

    await expect(handlers.submitMyResponse(args(body({ f_rating: 'good' })))).rejects.toThrow(
      'form changed',
    );
    await expect(handlers.saveMyFormDraft(args(body({ f_rating: 'good' })))).rejects.toThrow(
      'form changed',
    );
    expect(submit).not.toHaveBeenCalled();
    expect(written).toEqual([]);
  });

  it('refuses answers that fail the form, by field id, and answers to a file question', async () => {
    const submit = vi.fn();
    const { handlers, args } = setup({ submit });

    await expect(
      handlers.submitMyResponse(args(body({ f_note: 'No rating' }))),
    ).rejects.toMatchObject({
      status: 400,
      errors: [{ field: 'f_rating' }],
    });
    await expect(
      handlers.submitMyResponse(args(body({ f_rating: 'good', f_file: [OTHER] }))),
    ).rejects.toMatchObject({
      status: 400,
      errors: [{ field: 'f_file', message: responseRefusals.noFiles }],
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it('saves a draft with the answers given so far and shows only questions that are on the form, without an audit event', async () => {
    const saved = {
      formVersionId: VERSION,
      definition,
      answers: { f_note: 'Half done', f_unknown: 'stale' },
      updatedAt: new Date('2027-03-01T10:00:00Z'),
    };
    const saveDraft = vi.fn(() => Promise.resolve(saved));
    const { handlers, args, written } = setup({ saveDraft });

    const draft = await handlers.saveMyFormDraft(args(body({ f_note: 'Half done' })));

    expect(saveDraft).toHaveBeenCalledWith(OTHER, PERSON, VERSION, { f_note: 'Half done' }, MEMBER);
    expect(draft.answers).toEqual({ f_note: 'Half done' });
    expect(written).toEqual([]);
  });

  it('refuses a save or a submission based on a draft saved again since, and writes nothing', async () => {
    const saved = new Date('2027-03-01T10:00:00.123Z');
    const saveDraft = vi.fn();
    const submit = vi.fn();
    const { handlers, args } = setup({
      saveDraft,
      submit,
      lockDraft: () => Promise.resolve(saved),
    });
    const older = (basedOn: string | null) => {
      const input = body({ f_rating: 'good' });
      return args({ ...input, body: { ...input.body, basedOn } });
    };

    for (const basedOn of [null, '2027-03-01T09:00:00.000Z']) {
      await expect(handlers.saveMyFormDraft(older(basedOn))).rejects.toThrow('draft changed');
      await expect(handlers.submitMyResponse(older(basedOn))).rejects.toThrow('draft changed');
    }
    expect(saveDraft).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('reads an empty draft for a person with none, and no person at all', async () => {
    const none = setup({ draft: () => Promise.resolve(undefined) });
    const empty = { formVersionId: null, answers: {}, updatedAt: null };
    expect(await none.handlers.getMyFormDraft(none.args({ params: { formId: OTHER } }))).toEqual(
      empty,
    );

    const stranger = setup({ personFor: () => Promise.resolve(null) });
    expect(
      await stranger.handlers.getMyFormDraft(stranger.args({ params: { formId: OTHER } })),
    ).toEqual(empty);
    expect(stranger.ensurePerson).not.toHaveBeenCalled();
  });

  it('reads only the caller own responses, as the respondent sees them', async () => {
    const own: OwnDetail = {
      id: ID,
      formId: OTHER,
      formTitle: 'Feedback',
      submittedAt: summary.submittedAt,
      place: null,
      formVersionId: VERSION,
      definition,
      answers: { f_rating: 'good', f_count: 'secret' },
    };
    const ownOne = vi.fn<ResponseStore['ownOne']>(() => Promise.resolve(own));
    const { handlers, args } = setup({ ownOne });

    const response = await handlers.getMyResponse(args({ params: { responseId: ID } }));

    expect(ownOne).toHaveBeenCalledWith(ID, PERSON);
    expect(response.answers).toEqual({ f_rating: 'good', f_count: 'secret' });
    expect(Object.keys(response)).not.toContain('spamReason');

    const stranger = setup({ ownOne: () => Promise.resolve(undefined) });
    await expect(
      stranger.handlers.getMyResponse(stranger.args({ params: { responseId: ID } })),
    ).rejects.toThrow('not found');
  });

  it('reads a form taking answers, and refuses one that is not', async () => {
    const open = setup({ openForm: () => Promise.resolve(openForm) });
    expect(
      await open.handlers.getPortalForm(open.args({ params: { formId: OTHER } })),
    ).toMatchObject({
      id: OTHER,
      description: '',
      formVersionId: VERSION,
    });
    const closed = setup({ openForm: () => Promise.resolve(undefined) });
    await expect(
      closed.handlers.getPortalForm(closed.args({ params: { formId: OTHER } })),
    ).rejects.toThrow('not found');
  });
});

describe('the portal scope rules', () => {
  it('reach a form only while it takes answers, and a response only if it is the caller own', async () => {
    const store = {
      openForm: (formId: string) => Promise.resolve(formId === OTHER ? openForm : undefined),
      personFor: (userId: string) => Promise.resolve(userId === 'user-1' ? PERSON : null),
      ownOne: (responseId: string, person: string) =>
        Promise.resolve(responseId === ID && person === PERSON ? ({} as OwnDetail) : undefined),
    } as ResponseStore;
    const rules = formsResolvers({ store: () => store });

    expect(await rules.open_form({ tx: null, input: { params: { formId: OTHER } } })).toBe(true);
    expect(await rules.open_form({ tx: null, input: { params: { formId: ID } } })).toBe(false);
    expect(await rules.open_form({ tx: null, input: { params: { formId: 'nope' } } })).toBe(false);

    const own = (userId: string, params: unknown) =>
      rules.own_response({ tx: null, userId, input: { params } });
    expect(await own('user-1', { responseId: ID })).toBe(true);
    expect(await own('user-2', { responseId: ID })).toBe(false);
    expect(await own('user-1', { responseId: OTHER })).toBe(false);
    expect(await own('user-1', undefined)).toBe(true);
  });
});

describe('counting and downloading answers', () => {
  const charted = formDefinitionSchema.parse({
    sections: [
      {
        id: 's_one',
        title: 'About you',
        fields: [
          {
            id: 'f_where',
            type: 'single_choice',
            label: 'Where did you hear?',
            options: [
              { value: 'web', label: 'Website' },
              { value: 'friend', label: 'A friend' },
            ],
          },
          {
            id: 'f_topics',
            type: 'multiple_choice',
            label: 'Topics',
            options: [
              { value: 'safety', label: 'Safety' },
              { value: 'skills', label: 'Skills' },
            ],
          },
          { id: 'f_again', type: 'yes_no', label: 'Would you apply again?' },
          { id: 'f_staff', type: 'number', label: 'Staff' },
          { id: 'f_budget', type: 'currency', label: 'Budget' },
          {
            id: 'f_health',
            type: 'yes_no',
            label: 'Counted only',
            audiences: 'aggregate_only',
            classification: 'special_category',
          },
          { id: 'f_note', type: 'short_text', label: 'Anything else' },
        ],
      },
    ],
  });
  const row = (id: string, answers: Record<string, unknown>) =>
    detail({ id, definition: charted, answers });
  const rows = [
    row(ID, {
      f_where: 'web',
      f_topics: ['safety', 'skills'],
      f_again: true,
      f_staff: 4,
      f_budget: { amountMinor: 1000, currency: 'GBP' },
      f_health: true,
      f_note: 'Thanks',
    }),
    row(OTHER, {
      f_where: 'friend',
      f_topics: ['safety'],
      f_again: false,
      f_staff: 10,
      f_budget: { amountMinor: 3000, currency: 'GBP' },
      f_health: false,
    }),
    row(PERSON, { f_where: 'web', f_staff: 7, f_health: true }),
  ];
  const input = { params: { formId: OTHER }, query: {} };

  it('counts choices and sums numbers, never an aggregate-only or a text question', async () => {
    const received = vi.fn(() => Promise.resolve(rows));
    const { handlers, args, read } = setup({ received });

    const summary = await handlers.getAnswerSummary(args(input));

    expect(received).toHaveBeenCalledWith(OTHER, expect.any(Object), 5001);
    expect(summary.responses).toBe(3);
    expect(summary.more).toBe(false);
    expect(summary.questions.map((question) => question.fieldId)).toEqual([
      'f_where',
      'f_topics',
      'f_again',
      'f_staff',
      'f_budget',
    ]);
    const [where, topics, again, staff, budget] = summary.questions;
    expect(where?.options).toEqual([
      { value: 'web', label: 'Website', count: 2 },
      { value: 'friend', label: 'A friend', count: 1 },
    ]);
    expect(topics).toMatchObject({ answered: 2 });
    expect(topics?.options.map((option) => option.count)).toEqual([2, 1]);
    expect(again?.options.map((option) => option.count)).toEqual([1, 1]);
    expect(staff?.numbers).toEqual({ min: 4, max: 10, mean: 7, median: 7, total: 21 });
    expect(budget).toMatchObject({ answered: 2, currency: 'GBP' });
    expect(budget?.numbers?.total).toBe(4000);
    expect(read).toEqual([]);
  });

  it('splits the counted questions by one of them, and holds back groups too small to say much', async () => {
    const answered = (where: string | null, staff: number) =>
      row(ID, { f_where: where, f_staff: staff, f_again: true });
    const { handlers, args } = setup({
      received: () =>
        Promise.resolve([
          ...[1, 2, 3, 4, 5].map((staff) => answered('web', staff)),
          answered('friend', 50),
          answered(null, 60),
        ]),
    });

    const split = await handlers.compareAnswers(
      args({ params: { formId: OTHER }, query: { by: 'f_where' } }),
    );

    expect(split).toMatchObject({
      by: { fieldId: 'f_where' },
      responses: 7,
      heldBack: { groups: 1, responses: 1 },
      unanswered: 1,
    });
    expect(split.groups.map(({ value, label, responses }) => [value, label, responses])).toEqual([
      ['web', 'Website', 5],
    ]);
    const [web] = split.groups;
    expect(web?.questions.map(({ fieldId }) => fieldId)).toEqual([
      'f_topics',
      'f_again',
      'f_staff',
      'f_budget',
    ]);
    expect(web?.questions.find(({ fieldId }) => fieldId === 'f_staff')?.numbers).toMatchObject({
      min: 1,
      max: 5,
      total: 15,
    });
    expect(JSON.stringify(split)).not.toContain('50');
  });

  it.each(['f_topics', 'f_staff', 'f_health', 'f_nothing'])(
    'refuses to split by %s, which has no one answer staff may read',
    async (by) => {
      const { handlers, args } = setup({ received: () => Promise.resolve(rows) });
      await expect(
        handlers.compareAnswers(args({ params: { formId: OTHER }, query: { by } })),
      ).rejects.toMatchObject({ status: 400, errors: [{ field: 'query.by' }] });
    },
  );

  it('counts responses over time with every day, week or month between', async () => {
    const trend = async (first: string, last: string, counts: [string, number][]) => {
      const { handlers, args } = setup({
        span: () => Promise.resolve({ first, last }),
        trend: () => Promise.resolve(new Map(counts)),
      });
      return handlers.getResponseTrend(args(input));
    };
    expect(await trend('2027-02-27', '2027-03-01', [['2027-03-01', 2]])).toEqual({
      unit: 'day',
      points: [
        { from: '2027-02-27', received: 0 },
        { from: '2027-02-28', received: 0 },
        { from: '2027-03-01', received: 2 },
      ],
    });
    // Weeks start on a Monday: 28 December 2026 holds New Year's Day.
    const weeks = await trend('2027-01-01', '2027-03-01', [['2026-12-28', 4]]);
    expect(weeks.unit).toBe('week');
    expect(weeks.points[0]).toEqual({ from: '2026-12-28', received: 4 });
    expect(weeks.points.at(-1)).toEqual({ from: '2027-03-01', received: 0 });
    expect(weeks.points).toHaveLength(10);
    const months = await trend('2026-01-31', '2027-02-28', [['2027-02-01', 1]]);
    expect(months.unit).toBe('month');
    expect(months.points).toHaveLength(14);
    expect(months.points.at(-1)).toEqual({ from: '2027-02-01', received: 1 });

    const none = setup({ span: () => Promise.resolve(null) });
    expect(await none.handlers.getResponseTrend(none.args(input))).toEqual({
      unit: 'day',
      points: [],
    });
  });

  it('downloads the staff projection and records it as a read of the form', async () => {
    const { handlers, args, read } = setup({ received: () => Promise.resolve(rows) });

    const download = await handlers.exportResponses(args(input));

    expect(download.fields.map((field) => field.fieldId)).not.toContain('f_health');
    expect(download.fields.map((field) => field.fieldId)).toContain('f_note');
    expect(download.responses[0]?.answers).not.toHaveProperty('f_health');
    expect(download.responses[0]?.answers).toHaveProperty('f_note', 'Thanks');
    expect(read).toEqual([{ action: 'forms.form.responses_exported', entityId: OTHER }]);
  });

  it('says when more responses matched than it reads, and refuses an unknown form', async () => {
    const many = Array.from({ length: 5001 }, () => rows[2] ?? detail());
    const { handlers, args } = setup({ received: () => Promise.resolve(many) });
    const summary = await handlers.getAnswerSummary(args(input));
    expect(summary).toMatchObject({ responses: 5000, more: true });

    const gone = setup({ form: () => Promise.resolve(undefined) });
    await expect(gone.handlers.exportResponses(gone.args(input))).rejects.toThrow('not found');
    expect(gone.read).toEqual([]);
  });
});
