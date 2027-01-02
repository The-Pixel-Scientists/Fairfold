// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Recruitment screens, over answers captured from the demo funder
// (test/fixtures/people), which apps/api checks against the contracts.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import answers from '../../../../test/fixtures/people/console.json' with { type: 'json' };
import { openedAts } from '../platform/settings/testing.ts';
import { consoleSession, problem, stale, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SHORTLISTING = uuid(1);
const ASKED = uuid(5);
const HIDDEN = uuid(6);
const OFFERED = uuid(7);
const INTERVIEWING = uuid(8);

const ok = (body: unknown): Reply => ({ status: 200, body });
const BASE = '/console/recruitment';
const read = `GET ${BASE}`;
const answer = (key: string) => answers[key as never] as object;

type Roles = NonNullable<Parameters<typeof consoleSession>[0]>['roles'];

/** Every read the demo funder answered, with whatever a test says instead. */
function stub(
  more: Record<string, Reply | ((body: unknown) => Reply)> = {},
  roles: Roles = ['recruiter'],
) {
  return stubApi({
    'GET /auth/session': ok(consoleSession({ modules: ['grants', 'people'], roles })),
    ...Object.fromEntries(Object.entries(answers).map(([key, body]) => [key, ok(body)])),
    ...more,
  });
}

const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });

/** The settings before anybody has set the tool up: suggestions that share one made-up id. */
function suggestions(settings: object) {
  const NEW = '00000000-0000-0000-0000-000000000000';
  return Object.fromEntries(
    Object.entries({ ...settings, setUp: false }).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.map((item: object) => ({ ...item, id: NEW })) : value,
    ]),
  );
}

beforeEach(() => {
  // The day the answers were captured, so what is past and to come is as it was.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T11:30:00Z') });
});

describe('the overview', () => {
  it('says what is waiting and leaves out what is not', async () => {
    stub();
    openConsole('/northfield/recruitment');
    await heading('Recruitment');
    const waiting = await screen.findByRole('link', { name: 'Offers waiting for an answer' });
    expect(within(waiting.closest('li') ?? waiting).getByText('1')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Approved and not advertised' })).toBeNull();
  });

  it('says in each figure in the table which job it is about', async () => {
    stub();
    openConsole('/northfield/recruitment');
    const table = await screen.findByRole('table', { name: /^Jobs being advertised/ });
    expect(within(table).getAllByRole('link', { name: /^\d+ applied, \S/ })).not.toHaveLength(0);
    expect(within(table).queryByRole('link', { name: /^\d+$/ })).toBeNull();
  });
});

describe('the list of candidates', () => {
  it('offers no stage to filter by before recruitment is set up', async () => {
    stub({ [`${read}/settings`]: ok(suggestions(answer(`GET ${BASE}/settings`))) });
    openConsole('/northfield/recruitment/candidates');
    const filter = await screen.findByRole('combobox', { name: 'Stage' });
    expect(within(filter).getAllByRole('option')).toHaveLength(1);
  });

  it('sends a name searched for in the body, and never puts it in an address', async () => {
    const user = userEvent.setup();
    const sent = stub();
    openConsole('/northfield/recruitment/candidates');

    await user.type(await screen.findByLabelText('Name'), 'Garbutt');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(sent.at(-1)).toMatchObject({
        key: `POST ${BASE}/candidates/search`,
        body: { words: 'Garbutt' },
      });
    });
    expect(window.location.href).not.toContain('Garbutt');
    expect(sent.some(({ key }) => key.includes('Garbutt'))).toBe(false);
  });
});

describe('a candidate whose name is hidden from the reader', () => {
  it('is known by a number, with no person, no scores and no history to open', async () => {
    const user = userEvent.setup();
    stub();
    openConsole(`/northfield/recruitment/candidates/${HIDDEN}`);
    await heading('Candidate 3');
    expect(screen.queryByRole('tab', { name: 'History' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: /^Scores/ }));
    expect(screen.getByText(/2 people have sent scores/)).toBeTruthy();
  });
});

describe('somebody who applied for the job before', () => {
  it('is said to have while names are hidden, and linked once they show', async () => {
    const at = `${read}/candidates/${HIDDEN}`;
    stub({ [at]: ok({ ...answer(at), appliedBefore: true }) });
    openConsole(`/northfield/recruitment/candidates/${HIDDEN}`);
    expect(await screen.findByText('This person has applied before for this job')).toBeTruthy();
    cleanup();
    stub({
      [at]: ok({
        ...answer(at),
        appliedBefore: true,
        otherApplications: [{ id: uuid(77), number: 2 }],
      }),
    });
    openConsole(`/northfield/recruitment/candidates/${HIDDEN}`);
    const link = await screen.findByRole('link', { name: 'Number 2' });
    expect(link.getAttribute('href')).toContain(uuid(77));
    expect(screen.queryByText('This person has applied before for this job')).toBeNull();
  });
});

describe('moving a candidate on', () => {
  it('asks why someone is not taken further, and sends it with the stage', async () => {
    const user = userEvent.setup();
    const moves = `POST ${BASE}/candidates/moves`;
    const sent = stub({ [moves]: ok({ moved: 1 }) });
    openConsole(`/northfield/recruitment/candidates/${INTERVIEWING}`);

    await user.click(await screen.findByRole('button', { name: /^Move/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Move Tegan Gill' });
    expect(within(dialog).queryByLabelText(/^Why they are not/)).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText('Stage'), 'Not appointed');
    const why = within(dialog).getByLabelText(/^Why they are not/);
    const reason = within(why).getAllByRole('option')[1] as HTMLOptionElement;
    await user.selectOptions(why, reason);
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === moves)?.body).toMatchObject({
      candidateIds: [INTERVIEWING],
      reasonId: reason.value,
      goAhead: false,
    });
  });

  it('sends scores back only while the candidate is at the step they were for', async () => {
    const user = userEvent.setup();
    const at = `${read}/candidates/${INTERVIEWING}`;
    const candidate = answer(at) as { stage: object; sheets: object[] };
    const [sheet] = (answer(`${read}/candidates/${OFFERED}`) as { sheets: object[] }).sheets;
    const sheets = [{ ...sheet, step: 'interview' }];
    stub({ [at]: ok({ ...candidate, sheets }) });
    openConsole(`/northfield/recruitment/candidates/${INTERVIEWING}`);
    await user.click(await screen.findByRole('tab', { name: 'Scores (1)' }));
    expect(screen.getByRole('button', { name: /^Return to them/ })).toBeTruthy();
    cleanup();

    stub({ [at]: ok({ ...candidate, stage: { ...candidate.stage, kind: 'offer' }, sheets }) });
    openConsole(`/northfield/recruitment/candidates/${INTERVIEWING}`);
    await user.click(await screen.findByRole('tab', { name: 'Scores (1)' }));
    expect(screen.queryByRole('button', { name: /^Return to them/ })).toBeNull();
  });

  it('says that the offer stage is not an offer', async () => {
    const user = userEvent.setup();
    stub();
    openConsole(`/northfield/recruitment/candidates/${INTERVIEWING}`);
    await user.click(await screen.findByRole('button', { name: /^Move/ }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Stage'), 'Offer');
    expect(within(dialog).getByText('This does not make an offer')).toBeTruthy();
  });

  it('records that a check was seen, and never what it says', async () => {
    const user = userEvent.setup();
    const check = `PUT ${BASE}/candidates/${OFFERED}/checks/${uuid(24)}`;
    const sent = stub({ [check]: ok(answer(`${read}/candidates/${OFFERED}`)) });
    openConsole(`/northfield/recruitment/candidates/${OFFERED}`);

    await user.click(await screen.findByRole('tab', { name: /offer/i }));
    await user.click(await screen.findByRole('button', { name: /Record.*Two references/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Record “Two references”' });
    expect(within(dialog).getByText(/not what it says/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === check)?.body).toEqual({
        seenOn: '2026-12-22',
        level: '',
      });
    });
  });
});

describe('scoring', () => {
  const PAGE = `${BASE}/scoring/${HIDDEN}?step=sift`;
  const page = answer(`${read}/scoring/${HIDDEN}`);

  it('tells the scorer nothing of who it is, and shows the others only once theirs are sent', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [`GET ${PAGE}`]: ok(page),
      [`PUT ${PAGE}`]: (body) => {
        const { scores } = body as { scores: object[] };
        return ok({
          ...page,
          mine: { sentAt: '2026-12-22T11:30:00.000Z', scores, comment: '' },
          others: [
            {
              id: uuid(901),
              step: 'sift',
              scorer: 'Dev Ramsay',
              sentAt: '2026-12-20T11:30:00.000Z',
              scores: [],
              average: 3,
              comment: 'Clear and kind.',
            },
          ],
        });
      },
    });
    openConsole(`/northfield/recruitment/scoring/${HIDDEN}`);

    await heading('Candidate 3');
    expect(screen.getByText('You are not told who this is')).toBeTruthy();
    expect(screen.queryByText('What the others gave')).toBeNull();
    for (const good of screen.getAllByRole('radio', { name: '3: Good evidence' })) {
      await user.click(good);
    }
    await user.click(screen.getByRole('button', { name: 'Send scores' }));

    expect(await screen.findByText('Clear and kind.')).toBeTruthy();
    expect(sent.at(-1)?.body).toMatchObject({
      send: true,
      scores: [42, 43, 44, 45].map((n) => ({ criterionId: uuid(n), score: 3, note: '' })),
    });
  });

  it('keeps what was typed when the scores have changed since, and saves them when asked to again', async () => {
    const user = userEvent.setup();
    const copies = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
    const savedAt = '2026-12-22T11:30:00.000Z';
    stub({
      [`GET ${PAGE}`]: ok(page),
      [`PUT ${PAGE}`]: () =>
        copies().length === 1
          ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'test' } }
          : ok({ ...page, updatedAt: savedAt }),
    });
    openConsole(`/northfield/recruitment/scoring/${HIDDEN}`);

    const comment = await screen.findByLabelText<HTMLTextAreaElement>('Anything else (optional)');
    await user.type(comment, 'Warm.');
    const save = () => user.click(screen.getByRole('button', { name: 'Save for later' }));
    await save();
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(comment.value).toBe('Warm.');
    await save();
    expect(await screen.findByText('Saved. Nobody else sees them yet.')).toBeTruthy();
    await save();
    await waitFor(() => {
      expect(copies()).toEqual([(page as { updatedAt: string }).updatedAt, null, savedAt]);
    });
  });

  it('puts a missing score beside its own criterion', async () => {
    const user = userEvent.setup();
    const sent = stub({ [`GET ${PAGE}`]: ok(page) });
    openConsole(`/northfield/recruitment/scoring/${HIDDEN}`);
    await user.click(
      (await screen.findAllByRole('radio', { name: '3: Good evidence' }))[0] as Element,
    );
    await user.type(
      screen.getByLabelText(
        'Why, for “Makes fair judgements from incomplete information” (optional)',
      ),
      'Hard to tell.',
    );
    await user.click(screen.getByRole('button', { name: 'Send scores' }));
    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(
      within(summary)
        .getByRole('link', { name: 'Choose a score to go with this note.' })
        .getAttribute('href'),
    ).toBe(`#score-${uuid(43)}`);
    expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(false);
  });
});

describe('a vacancy', () => {
  it('opens once it is saved, without asking about changes that are safe', async () => {
    const user = userEvent.setup();
    const made = `${read}/vacancies/${uuid(1)}`;
    const { title } = answer(made) as { title: string };
    const sent = stub({ [`POST ${BASE}/vacancies`]: { status: 201, body: answer(made) } });
    openConsole('/northfield/recruitment/vacancies/new');

    await user.type(await screen.findByLabelText('Job title'), title);
    await user.click(screen.getByRole('button', { name: 'Save as a draft' }));
    expect(await heading(title)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.some(({ key }) => key === `POST ${BASE}/vacancies`)).toBe(true);
  });

  it('still shows a colleague who has left and a contract no longer offered, so they can be changed', async () => {
    const user = userEvent.setup();
    const made = `${read}/vacancies/${uuid(1)}`;
    const gone = { id: uuid(98), name: 'Someone who has left' };
    const old = { id: uuid(99), name: 'Zero hours' };
    const sent = stub({
      [made]: ok({ ...answer(made), lead: gone, contract: old }),
      [`PUT ${BASE}/vacancies/${uuid(1)}`]: ok(answer(made)),
    });
    openConsole(`/northfield/recruitment/vacancies/${uuid(1)}/edit`);

    const lead = await screen.findByLabelText<HTMLSelectElement>('Who runs it (optional)');
    expect(lead.selectedOptions[0]?.text).toBe('Someone who has left');
    const contract = screen.getByLabelText<HTMLSelectElement>('Contract (optional)');
    expect(contract.selectedOptions[0]?.text).toBe('Zero hours');

    await user.selectOptions(lead, 'No one yet');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toMatchObject({
        leadId: null,
        contractId: old.id,
      });
    });
  });

  it('warns before finishing shortlisting early, and finishes only when told to', async () => {
    const user = userEvent.setup();
    const finish = `POST ${BASE}/vacancies/${SHORTLISTING}/sift`;
    const sent = stub({
      [finish]: (body) =>
        (body as { goAhead: boolean }).goAhead
          ? ok({
              ...answer(`${read}/vacancies/${SHORTLISTING}`),
              siftFinishedAt: '2026-12-22T11:30:00.000Z',
            })
          : problem(400, 'Not everyone is scored.', [
              { field: 'body.goAhead', message: 'Some candidates have not been scored.' },
            ]),
    });
    openConsole(`/northfield/recruitment/vacancies/${SHORTLISTING}`);

    await user.click(await screen.findByRole('button', { name: 'Finish shortlisting' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finish shortlisting?' });
    await user.click(within(dialog).getByRole('button', { name: 'Finish shortlisting' }));
    await user.click(await within(dialog).findByRole('checkbox', { name: /Finish anyway/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Finish shortlisting' }));
    expect(await screen.findByText('Shortlisting is finished.')).toBeTruthy();
    expect(sent.filter(({ key }) => key === finish).map(({ body }) => body)).toEqual([
      { goAhead: false },
      { goAhead: true },
    ]);
  });

  it('is never approved by whoever asked', async () => {
    stub({}, ['recruiter', 'tenant_admin']);
    openConsole(`/northfield/recruitment/vacancies/${ASKED}`);
    await heading('Communications and events officer');
    expect(screen.getByRole('button', { name: 'Take back' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('is approved by someone else', async () => {
    const user = userEvent.setup();
    const vacancy = answer(`${read}/vacancies/${ASKED}`) as { approval: object };
    const decision = `POST ${BASE}/vacancies/${ASKED}/decision`;
    const sent = stub(
      {
        [`${read}/vacancies/${ASKED}`]: ok({
          ...vacancy,
          approval: { ...vacancy.approval, mine: false },
        }),
        [decision]: ok({ ...vacancy, status: 'approved', approval: null }),
      },
      ['tenant_admin'],
    );
    openConsole(`/northfield/recruitment/vacancies/${ASKED}`);
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await user.click(await screen.findByRole('button', { name: 'Approve vacancy' }));
    expect(await screen.findByText('Your approval is recorded.')).toBeTruthy();
    expect(sent.find(({ key }) => key === decision)?.body).toEqual({ outcome: 'approve' });
  });
});

describe('who came to an interview (#1213)', () => {
  it('says which copy it was recorded from, and is told once when that has changed', async () => {
    const user = userEvent.setup();
    const list = answer(`${read}/interviews`) as { slots: { id: string; updatedAt: string }[] };
    const [slot] = list.slots;
    // Once the first of them has begun.
    vi.setSystemTime(new Date('2026-12-28T10:00:00Z'));
    stub({
      [`POST ${BASE}/interviews/${slot?.id ?? ''}/outcome`]: stale,
    });
    openConsole('/northfield/recruitment/interviews');
    await user.click(await screen.findByRole('button', { name: /^Came/ }));
    const dialog = within(await screen.findByRole('dialog'));
    const save = dialog.getByRole('button', { name: 'Record that they came' });
    await user.click(save);
    expect(await dialog.findByText(staleProblem.detail)).toBeTruthy();
    await user.click(save);
    await waitFor(() => {
      expect(openedAts('POST')).toEqual([slot?.updatedAt, null]);
    });
  });
});

describe('someone who only sits on panels', () => {
  it('starts at what they have to score, and is offered no lists of candidates', async () => {
    stub({}, ['reviewer']);
    openConsole('/northfield/recruitment');
    await heading('Candidates to score');
    expect(screen.queryByRole('link', { name: 'Candidates' })).toBeNull();
  });
});

describe('references', () => {
  const at = `${BASE}/candidates/${INTERVIEWING}/references`;
  const told = answer(`${read}/candidates/${OFFERED}/references`) as {
    references: { id: string; name: string }[];
  };
  const open = async (candidate: string) => {
    openConsole(`/northfield/recruitment/candidates/${candidate}`);
    await userEvent.setup().click(await screen.findByRole('tab', { name: 'References' }));
  };

  it('shows what each referee said, and what they left out', async () => {
    stub();
    await open(OFFERED);
    expect(await screen.findByText('Yes, tomorrow.')).toBeTruthy();
    expect(screen.getByText('They left this out.')).toBeTruthy();
    // Someone who has answered or refused is not sent another link.
    expect(screen.queryByRole('button', { name: 'Send a new link to Bronwen Achebe' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Send a new link to Dafydd Bellweather' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Send a new link to Marguerite Oyelaran' }),
    ).toBeTruthy();
  });

  it('warns when a referee has the candidate’s own name', async () => {
    const list = `${read}/candidates/${OFFERED}/references`;
    stub({ [list]: ok({ ...answer(list), sameName: ['Jordan Heslop, my manager'] }) });
    await open(OFFERED);
    expect(await screen.findByText('A referee has the candidate’s own name')).toBeTruthy();
    expect(screen.getByText(/^Jordan Heslop, my manager\. Check who they are/)).toBeTruthy();
  });

  it('says what the email leaves out, sends one, and puts a refusal beside its field', async () => {
    const user = userEvent.setup();
    let asked = 0;
    const sent = stub({
      [`POST ${at}`]: () => {
        asked += 1;
        return asked === 1
          ? problem(400, 'Check the form.', [
              { field: 'body.email', message: 'You have asked this person already.' },
            ])
          : { status: 201, body: told };
      },
    });
    await open(INTERVIEWING);

    await user.click(await screen.findByRole('button', { name: 'Ask for a reference' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a reference' });
    expect(within(dialog).getByText(/The email does not say who it is about/)).toBeTruthy();
    expect(within(dialog).getByText('Would you work with them again?')).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Their name'), 'Bronwen Achebe');
    await user.type(within(dialog).getByLabelText('Their email address'), 'b@example.org');
    await user.click(within(dialog).getByRole('button', { name: 'Send the email' }));
    expect(
      (
        await within(dialog).findByRole('link', { name: 'You have asked this person already.' })
      ).getAttribute('href'),
    ).toBe('#email');
    await user.click(within(dialog).getByRole('button', { name: 'Send the email' }));

    expect(await screen.findByText('We have emailed them a link.')).toBeTruthy();
    expect(sent.findLast(({ key }) => key === `POST ${at}`)?.body).toEqual({
      name: 'Bronwen Achebe',
      email: 'b@example.org',
      capacity: '',
    });
  });

  it('asks someone the candidate named with what the candidate gave, and says to tell them', async () => {
    const user = userEvent.setup();
    const sent = stub({ [`POST ${at}`]: { status: 201, body: told } });
    const { named: all } = answer(`${read}/candidates/${INTERVIEWING}/references`) as {
      named: { id: string }[];
    };
    const [named] = all;
    expect(named?.id).toBeTruthy();
    await open(INTERVIEWING);

    await user.click(
      await screen.findByRole('button', { name: 'Ask for a reference from Desmond Achterberg' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a reference' });
    expect(within(dialog).getByText('Tell the candidate first')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Send the email' }));
    expect(await screen.findByText('We have emailed them a link.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${at}`)?.body).toEqual({
      name: 'Desmond Achterberg',
      email: 'd.achterberg@example.org',
      capacity: 'Chair of a group I volunteer for',
      candidateRefereeId: named?.id,
    });
  });

  it('warns that what a referee wrote cannot be brought back, before removing it', async () => {
    const user = userEvent.setup();
    const [first] = told.references;
    const gone = `DELETE ${BASE}/candidates/${OFFERED}/references/${first?.id ?? ''}`;
    const sent = stub({ [gone]: ok({ ...told, references: told.references.slice(1) }) });
    await open(OFFERED);
    await user.click(
      await screen.findByRole('button', { name: 'Remove the reference from Bronwen Achebe' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/It cannot be brought back/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('The reference is removed.')).toBeTruthy();
    expect(screen.queryByText('Yes, tomorrow.')).toBeNull();
    expect(sent.some(({ key }) => key === gone)).toBe(true);
  });

  it('are not offered while the candidate’s name is hidden', async () => {
    stub();
    openConsole(`/northfield/recruitment/candidates/${HIDDEN}`);
    await heading('Candidate 3');
    expect(screen.queryByRole('tab', { name: 'References' })).toBeNull();
  });
});
