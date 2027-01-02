// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bid Manager's screens at work: what each sends, and what each refuses to
// do. How they look is checked by e2e/finder-accessibility.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { openedAts } from '../platform/settings/testing.ts';
import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi as stub } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import {
  AT as API,
  bid,
  blankOverview,
  board,
  fitQuestions,
  fund,
  funder,
  ids,
  ME,
  overview,
  reads,
  settings,
  suggestions,
  waitingBid,
  wonBid,
} from './fixtures.ts';

setUpConsoleTests();

const AT = '/northfield/bid-manager';
type Role = 'tenant_admin' | 'bid_manager' | 'bid_signatory' | 'reviewer';
const session = (...roles: Role[]) => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'finder', 'atlas'], roles })),
});

/** The lists carry their choices in the address, and each is answered whatever it asks. */
const stubApi = (handlers: Parameters<typeof stub>[0] = {}, ...roles: Role[]) =>
  stub(
    new Proxy<Parameters<typeof stub>[0]>(
      {
        ...session(...(roles.length === 0 ? (['bid_manager'] as const) : roles)),
        ...reads,
        ...handlers,
      },
      { get: (all, key) => all[String(key)] ?? all[String(key).replace(/\?.*$/, '')] },
    ),
  );

type Sent = ReturnType<typeof stubApi>;
const bodyOf = (sent: Sent, key: string) => sent.find((request) => request.key === key)?.body;
const wrote = (sent: Sent) => sent.filter(({ key }) => !key.startsWith('GET '));
const search = () => new URLSearchParams(window.location.search);
const dialogNamed = async (name: string | RegExp) =>
  within(await screen.findByRole('dialog', { name }));

describe('the first page', () => {
  it('lists what needs doing, each with a way to it', async () => {
    stubApi();
    openConsole(AT);
    const link = await screen.findByRole('link', { name: overview.todo.items[1]?.name ?? '' });
    expect(link.getAttribute('href')).toBe(`${AT}/funds/${ids.fund}`);
    expect(screen.getByText(/^Sign off, or turn back\. For Merrowdale Trust\./)).toBeTruthy();
    expect(screen.getByText('67%')).toBeTruthy();
  });

  it('says when money is left out because a currency has no rate', async () => {
    stubApi({ [`GET ${API}`]: ok({ ...overview, missingRates: ['EUR', 'USD'] }) });
    openConsole(AT);
    expect(await screen.findByText(/No exchange rate is recorded yet for EUR, USD/)).toBeTruthy();
  });

  it('offers the usual setup to an administrator, and sends nothing until asked', async () => {
    const user = userEvent.setup();
    const sent = stubApi(
      { [`GET ${API}`]: ok(blankOverview), [`POST ${API}/set-up`]: ok(overview) },
      'tenant_admin',
    );
    openConsole(AT);
    const start = await screen.findByRole('button', { name: 'Use the usual ones' });
    expect(wrote(sent)).toEqual([]);
    await user.click(start);
    await waitFor(() => {
      expect(wrote(sent).map(({ key }) => key)).toEqual([`POST ${API}/set-up`]);
    });
  });

  it('is closed to a member without the right', async () => {
    stubApi({}, 'reviewer');
    openConsole(AT);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });
});

describe('the lists', () => {
  it('keep their choices in the address, and ask the API for them', async () => {
    const user = userEvent.setup();
    const sent = stubApi();
    openConsole(`${AT}/bids`);
    await user.selectOptions(await screen.findByLabelText('Show'), 'won');
    expect(search().get('show')).toBe('won');
    await user.type(screen.getByLabelText('Search bids'), 'laptops{Enter}');
    await waitFor(() => {
      expect(search().get('search')).toBe('laptops');
      expect(sent.some(({ key }) => key === `GET ${API}/bids?search=laptops&show=won`)).toBe(true);
    });
  });

  it('show the board a stage at a time, and say what each is worth', async () => {
    stubApi();
    openConsole(`${AT}/board`);
    const writing = (await screen.findByRole('heading', { name: 'Writing' })).closest('section');
    expect(writing?.textContent).toContain('1 bid, £24k');
    expect(writing?.textContent).toContain(board.columns[1]?.bids[0]?.title);
  });

  it('move a bid from the board with what is left to do on it, as its own page does (#1216)', async () => {
    const user = userEvent.setup();
    const card = board.columns[1]?.bids[0];
    stubApi({ [`GET ${API}/bids/${card?.id ?? ''}`]: ok({ ...bid, ...card }) });
    openConsole(`${AT}/board`);
    await user.click(
      await screen.findByRole('button', { name: new RegExp(`^Move.*${card?.title ?? ''}`) }),
    );
    const move = await dialogNamed(`Move ${card?.title ?? ''}`);
    await user.selectOptions(await move.findByLabelText('Stage'), 'Sent');
    expect(move.getByText('Shorten the answers that are over the limit.')).toBeTruthy();
  });
});

describe('a bid', () => {
  it('starts with pounds and pence, and refuses anything else before it is sent', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ [`POST ${API}/bids`]: { status: 201, body: bid } });
    openConsole(`${AT}/bids/new?funder=${ids.funder}`);
    await user.type(await screen.findByLabelText('Title'), 'Drop-ins');
    await user.type(screen.getByLabelText(/^How much you are asking for/), 'lots');
    await user.click(screen.getByRole('button', { name: 'Start bid' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(wrote(sent)).toEqual([]);

    await user.clear(screen.getByLabelText(/^How much you are asking for/));
    await user.type(screen.getByLabelText(/^How much you are asking for/), '5,000.50');
    await user.click(screen.getByRole('button', { name: 'Start bid' }));
    expect(await screen.findByRole('heading', { name: bid.title })).toBeTruthy();
    expect(bodyOf(sent, `POST ${API}/bids`)).toMatchObject({
      title: 'Drop-ins',
      funderId: ids.funder,
      ownerId: ME,
      askedMinor: 500_050,
    });
  });

  it('says what is left to do, and still lets a person send it', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [`POST ${API}/bids/${ids.bid}/move`]: problem(409, 'Have this bid signed off first.'),
    });
    openConsole(`${AT}/bids/${ids.bid}`);
    expect(await screen.findByText('Shorten the answers that are over the limit.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Move to another stage' }));
    const move = await dialogNamed(`Move ${bid.title}`);
    await user.selectOptions(await move.findByLabelText('Stage'), 'Sent');
    expect(move.getByText('Not everything is done')).toBeTruthy();
    await user.type(move.getByLabelText('The day it was sent'), '2026-12-21');
    await user.click(move.getByRole('button', { name: 'Move bid' }));
    // The server has the last word on signing off, and the dialog says what it said.
    expect(await move.findByText('Have this bid signed off first.')).toBeTruthy();
    expect(bodyOf(sent, `POST ${API}/bids/${ids.bid}/move`)).toEqual({
      stageId: ids.sentStage,
      sentOn: '2026-12-21',
      expectedOn: null,
      decidedOn: null,
      awardedMinor: null,
      reasonId: null,
      feedback: '',
      learned: '',
    });
  });

  it('says when it asks for more than its fund gives, or comes after it closes (#1214)', async () => {
    stubApi({
      [`GET ${API}/bids/${ids.bid}`]: ok({
        ...bid,
        gaps: ['over_fund_limit', 'after_fund_closes'],
      }),
    });
    openConsole(`${AT}/bids/${ids.bid}`);
    expect(await screen.findByText('It asks for more than this fund gives.')).toBeTruthy();
    expect(screen.getByText('Its deadline is after the fund closes.')).toBeTruthy();
  });

  it('is signed off by somebody else, once they have said yes twice', async () => {
    const user = userEvent.setup();
    const signed = {
      ...waitingBid,
      gaps: [],
      signOff: { ...waitingBid.signOff, state: 'signed_off', canDecide: false },
    };
    const sent = stubApi(
      {
        [`GET ${API}/bids/${ids.bid}`]: ok(waitingBid),
        [`POST ${API}/bids/${ids.bid}/sign-off/decision`]: ok(signed),
      },
      'bid_signatory',
    );
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('button', { name: 'Sign off' }));
    const sure = await dialogNamed('Sign this bid off?');
    expect(sure.getByText(/^It asks Merrowdale Trust for £24,000\./)).toBeTruthy();
    expect(wrote(sent)).toEqual([]);
    await user.click(sure.getByRole('button', { name: 'Sign off' }));
    expect(await screen.findByText('Signed off.')).toBeTruthy();
    // Someone who only signs off is not told to send it: that is whoever manages the bid.
    expect(screen.queryByText('Ready to send')).toBeNull();
    expect(bodyOf(sent, `POST ${API}/bids/${ids.bid}/sign-off/decision`)).toEqual({
      outcome: 'sign_off',
    });
    expect(screen.queryByRole('button', { name: 'Sign off' })).toBeNull();
  });

  it('says what to do next once nothing is left to put right (#490)', async () => {
    stubApi({ [`GET ${API}/bids/${ids.bid}`]: ok({ ...waitingBid, gaps: [] }) });
    openConsole(`${AT}/bids/${ids.bid}`);
    expect(await screen.findByText('Ready to send')).toBeTruthy();
    expect(
      screen.getByText(/^Send it to Merrowdale Trust .* use Move to record it as sent/),
    ).toBeTruthy();
  });

  it('offers a reader no way to change it', async () => {
    stubApi({}, 'bid_signatory');
    openConsole(`${AT}/bids/${ids.bid}`);
    expect(await screen.findByRole('heading', { name: bid.title })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Move to another stage' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Put forward' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Change the bid' })).toBeNull();
  });

  it('says a problem with several pasted questions once', async () => {
    const user = userEvent.setup();
    const message = 'Enter a whole number from 1 to 100,000.';
    const sent = stubApi();
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('tab', { name: 'Questions (2)' }));
    await user.click(await screen.findByRole('button', { name: 'Add questions' }));
    const add = await dialogNamed('Add questions');
    await user.type(add.getByLabelText("The funder's questions"), 'First?{Enter}{Enter}Second?');
    await user.selectOptions(add.getByLabelText('Limit on the answer'), 'words');
    await user.type(add.getByLabelText('How many words'), 'many');
    await user.click(add.getByRole('button', { name: 'Add questions' }));
    expect(await add.findAllByRole('link', { name: message })).toHaveLength(1);
    expect(wrote(sent)).toEqual([]);
  });

  it('starts an answer from a kept one, and remembers which', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ [`PUT ${API}/bids/${ids.bid}/questions/${ids.blank}`]: ok(bid) });
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('tab', { name: 'Questions (2)' }));
    expect(await screen.findByText('7 of 5 words, 2 too many')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Answer/ }));
    const write = await dialogNamed('Answer a question');
    await user.click(write.getByRole('button', { name: 'Search' }));
    await user.click(await write.findByRole('button', { name: /^Use Why people here/ }));
    await user.click(write.getByRole('button', { name: 'Save answer' }));
    expect(await screen.findByText('Answer saved.')).toBeTruthy();
    expect(bodyOf(sent, `PUT ${API}/bids/${ids.bid}/questions/${ids.blank}`)).toEqual({
      question: 'Who are you?',
      limit: null,
      answer: 'One household in five has no computer at home.',
      ready: false,
      fromVersionId: ids.version,
    });
  });

  it('keeps where an answer started from when only its words change', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ [`PUT ${API}/bids/${ids.bid}/questions/${ids.question}`]: ok(bid) });
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('tab', { name: 'Questions (2)' }));
    await user.click(await screen.findByRole('button', { name: /^Edit.*What is the need/ }));
    const write = await dialogNamed('Answer a question');
    await user.click(write.getByRole('checkbox', { name: 'This answer is ready to send' }));
    await user.click(write.getByRole('button', { name: 'Save answer' }));
    expect(await screen.findByText('Answer saved.')).toBeTruthy();
    expect(bodyOf(sent, `PUT ${API}/bids/${ids.bid}/questions/${ids.question}`)).toMatchObject({
      ready: true,
      fromVersionId: ids.version,
    });
  });

  it('adds its budget up by who pays, and says when that is not what it asks for', async () => {
    const user = userEvent.setup();
    stubApi();
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('tab', { name: 'Budget' }));
    expect(
      await screen.findByText(
        'This funder pays £23,000 in the budget, and the bid asks for £24,000.',
      ),
    ).toBeTruthy();
    const totals = screen.getByRole('table', { name: /by year/i });
    const line = within(totals).getByRole('rowheader', { name: 'Us' }).closest('tr');
    expect(line?.textContent).toContain('£600');
  });

  it('puts the stage, the money and the people in its history into words', async () => {
    const user = userEvent.setup();
    stubApi({
      [`GET ${API}/bids/${ids.bid}/history`]: ok({
        events: [
          {
            id: ids.open,
            occurredAt: '2026-12-01T10:05:00.000Z',
            action: 'finder.bid.moved',
            entityType: 'finder.bid',
            entityId: ids.bid,
            actor: { kind: 'staff', membershipId: ME, name: 'Ada Example' },
            changes: {
              'finder.bid.stage_id': { before: ids.planning, after: ids.writing },
              'finder.bid.state': { before: 'preparing', after: 'preparing' },
              'finder.bid.owner_id': { before: ids.writer, after: ids.open },
              'finder.bid.asked_minor': { before: null, after: 2_400_000 },
            },
          },
        ],
        nextCursor: null,
      }),
    });
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('tab', { name: 'History' }));
    await user.click(await screen.findByRole('button', { name: 'Show the history' }));
    const entry = (await screen.findByText('Bid moved')).closest('li')?.textContent;
    expect(entry).toContain('Stage: Planning to Writing');
    expect(entry).toContain('Owner: Mary Somerville to No longer listed');
    expect(entry).toContain('Asked: Empty to £24,000');
    expect(entry).not.toContain('State');
  });

  it('keeps how it went and what is owed to the funder once it is won', async () => {
    stubApi();
    openConsole(`${AT}/bids/${ids.won}`);
    expect(await screen.findByText('£8,000, of £10,000 asked for')).toBeTruthy();
    expect(screen.getByText(wonBid.learned ?? '')).toBeTruthy();
    expect(screen.getByRole('table', { name: /report/i }).textContent).toContain(
      'First six months',
    );
  });

  it('says so when the award typed is more than was asked for (#1168)', async () => {
    const user = userEvent.setup();
    stubApi();
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('button', { name: 'Move to another stage' }));
    const move = await dialogNamed(`Move ${bid.title}`);
    await user.selectOptions(await move.findByLabelText('Stage'), 'Won');
    const awarded = move.getByLabelText(/^How much was awarded/);
    await user.type(awarded, '4999.99');
    expect(move.queryByText('This is more than you asked for')).toBeNull();
    await user.clear(awarded);
    await user.type(awarded, '999999.99');
    expect(await move.findByText('This is more than you asked for')).toBeTruthy();
  });
});

describe('moving a bid that is over (#1213)', () => {
  const moving = `POST ${API}/bids/${ids.won}/move`;

  it('says what will be cleared, and is told when the bid has changed since', async () => {
    const user = userEvent.setup();
    stubApi({
      [moving]: { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } },
    });
    openConsole(`${AT}/bids/${ids.won}`);
    await user.click(await screen.findByRole('button', { name: 'Move to another stage' }));
    const move = await dialogNamed(`Move ${wonBid.title}`);
    expect(move.queryByText('How it went will be cleared')).toBeNull();
    await user.selectOptions(await move.findByLabelText('Stage'), 'Sent');
    expect(move.getByText('How it went will be cleared')).toBeTruthy();
    expect(move.getByText(/^The award of £8,000 comes off this bid\./)).toBeTruthy();
    await user.click(move.getByRole('button', { name: 'Move bid' }));
    expect((await move.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(openedAts('POST')).toEqual([wonBid.updatedAt]);
  });
});

describe('a fit check', () => {
  it('asks for every answer and a decision, and leaves the decision to the person', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [`POST ${API}/funds/${ids.fund}/fit-checks`]: { status: 201, body: fund },
    });
    openConsole(`${AT}/funds/${ids.fund}`);
    await user.click(await screen.findByRole('button', { name: 'Check again' }));
    const check = await dialogNamed(`Does ${fund.name} fit?`);
    await user.click(check.getByRole('button', { name: 'Save check' }));
    expect(await check.findAllByText('Say what to do about it.')).not.toHaveLength(0);
    expect(wrote(sent)).toEqual([]);

    const [first, second] = fitQuestions;
    const choose = async (asked: string, answer: string) => {
      const group = check.getByRole('group', { name: (name) => name.startsWith(asked) });
      await user.click(within(group).getByLabelText(answer));
    };
    await choose(first?.question ?? '', 'No');
    await choose(second?.question ?? '', 'Yes');
    // A no to a question that must be a yes does not stop them deciding to bid.
    await choose('What to do about it', 'Bid for it');
    await user.click(check.getByRole('button', { name: 'Save check' }));
    expect(await screen.findByText('Check saved.')).toBeTruthy();
    expect(bodyOf(sent, `POST ${API}/funds/${ids.fund}/fit-checks`)).toEqual({
      answers: [
        // What was noted last time is there to keep or change.
        { questionId: first?.id, answer: 'no', note: 'A small charity in the right place.' },
        { questionId: second?.id, answer: 'yes', note: '' },
      ],
      decision: 'bid',
      note: '',
    });
  });
});

describe('somebody at a funder', () => {
  const add = async (...roles: Role[]) => {
    const user = userEvent.setup();
    stubApi({}, ...roles);
    openConsole(`${AT}/funders/${ids.funder}`);
    await user.click(await screen.findByRole('button', { name: 'Add a contact' }));
    return dialogNamed('Add a contact');
  };

  it('is looked for among the people already on record', async () => {
    const dialog = await add('bid_manager');
    expect(dialog.getByRole('combobox', { name: 'Person' })).toBeTruthy();
    expect(dialog.getByRole('checkbox', { name: 'They are not on record yet' })).toBeTruthy();
  });

  it('is only added as new by somebody who cannot see that record, and says why', async () => {
    const dialog = await add('tenant_admin');
    expect(dialog.queryByRole('combobox', { name: 'Person' })).toBeNull();
    expect(dialog.getByText(/You need a role that can view that record/)).toBeTruthy();
    expect(dialog.getByRole('textbox', { name: 'Last name' })).toBeTruthy();
  });
});

describe("a funder's record in CRM", () => {
  const withCrm = (...roles: ('bid_manager' | 'programme_manager')[]) => ({
    'GET /auth/session': ok(consoleSession({ modules: ['finder', 'crm'], roles })),
  });
  const saved = { [`PUT ${API}/funders/${ids.funder}`]: ok(funder) };
  const record = { id: funder.organisation?.id ?? '', name: funder.organisation?.name ?? '' };

  it('is linked from its page, and can be taken away', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...withCrm('bid_manager', 'programme_manager'), ...saved });
    openConsole(`${AT}/funders/${ids.funder}`);
    const link = await screen.findByRole('link', { name: record.name });
    expect(link.getAttribute('href')).toBe(`/northfield/crm/organisations/${record.id}`);
    await user.click(screen.getByRole('button', { name: 'Change the funder' }));
    const dialog = await dialogNamed(`Change ${funder.name}`);
    await user.click(dialog.getByRole('button', { name: 'Choose another' }));
    expect(dialog.getByRole('combobox', { name: 'Their record in CRM (optional)' })).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Save funder' }));
    await waitFor(() => {
      expect(bodyOf(sent, `PUT ${API}/funders/${ids.funder}`)).toMatchObject({
        organisationId: null,
      });
    });
  });

  it('is kept, and not offered, by somebody who cannot read CRM', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...withCrm('bid_manager'), ...saved });
    openConsole(`${AT}/funders/${ids.funder}`);
    await user.click(await screen.findByRole('button', { name: 'Change the funder' }));
    expect(screen.queryByRole('link', { name: record.name })).toBeNull();
    const dialog = await dialogNamed(`Change ${funder.name}`);
    expect(dialog.queryByText(record.name)).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Save funder' }));
    await waitFor(() => {
      expect(bodyOf(sent, `PUT ${API}/funders/${ids.funder}`)).toMatchObject({
        organisationId: record.id,
      });
    });
  });
});

describe('finding funders', () => {
  it('links to one already followed, and offers to follow one that is not', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [`POST ${API}/funders`]: {
        status: 201,
        body: { ...(reads[`GET ${API}/funders/${ids.funder}`]?.body as object) },
      },
    });
    openConsole(`${AT}/find-funders`);
    const known = await screen.findByRole('row', { name: /Merrowdale Trust/ });
    expect(within(known).queryByRole('button')).toBeNull();
    const fresh = screen.getByRole('row', { name: /The Oddfield Bequest/ });
    await user.click(within(fresh).getByRole('button', { name: /^Add/ }));
    const add = await dialogNamed('Add a funder');
    await user.click(add.getByRole('button', { name: 'Save funder' }));
    await waitFor(() => {
      expect(bodyOf(sent, `POST ${API}/funders`)).toMatchObject({
        name: 'The Oddfield Bequest',
        openFunderId: suggestions.suggestions[1]?.openFunderId,
      });
    });
  });

  it('says so when the Funding Map is off', async () => {
    stubApi({ [`GET ${API}/suggestions`]: ok({ ...suggestions, mapOn: false, suggestions: [] }) });
    openConsole(`${AT}/find-funders`);
    expect(await screen.findByRole('heading', { name: 'The Funding Map is off' })).toBeTruthy();
  });
});

describe('the settings', () => {
  it('ask for an amount only when the rule needs one', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ [`PUT ${API}/settings`]: ok(settings) }, 'tenant_admin');
    openConsole(`${AT}/settings`);
    expect(await screen.findByLabelText('Above how much')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: /every bid/i }));
    expect(screen.queryByLabelText('Above how much')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(bodyOf(sent, `PUT ${API}/settings`)).toMatchObject({
      signOff: 'always',
      signOffOverMinor: null,
    });
  });

  it('take the days to email a bid’s owner, and none for an empty box', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ [`PUT ${API}/settings`]: ok(settings) }, 'tenant_admin');
    openConsole(`${AT}/settings`);
    const first = await screen.findByLabelText(/^First email, how many days before/);
    expect((first as HTMLInputElement).value).toBe('14');
    await user.clear(first);
    await user.type(first, '21');
    await user.clear(screen.getByLabelText(/^Second email, how many days before/));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(bodyOf(sent, `PUT ${API}/settings`)).toMatchObject({
      remindDays: 21,
      remindAgainDays: null,
    });
  });

  it('are shown to a bid writer, who cannot change the rule they work under', async () => {
    stubApi();
    openConsole(`${AT}/settings`);
    expect(await screen.findByRole('heading', { name: 'How we bid' })).toBeTruthy();
    expect(
      screen.getByText(
        '14 days before a date, again 3 days before, and the day after if it is missed',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
  });
});

describe('a change somebody else made first', () => {
  const stale = { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } };
  /** The copy each save said it was made from. */
  const openedAts = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === 'PUT')
      .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
  /** Refused the first time, and saved the second. */
  const once = (after: unknown) => {
    let told = false;
    return () => {
      if (told) return ok(after);
      told = true;
      return stale;
    };
  };

  it('is said in the budget, which keeps what was typed and saves the second time', async () => {
    const user = userEvent.setup();
    stubApi({ [`PUT ${API}/bids/${ids.bid}/budget`]: once(bid) });
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('tab', { name: 'Budget' }));
    await user.click(screen.getByRole('button', { name: 'Change the budget' }));
    const what = (await screen.findAllByLabelText<HTMLInputElement>('What for'))[2];
    if (what === undefined) throw new Error('There is no third line.');
    await user.clear(what);
    await user.type(what, 'Village halls');
    await user.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(what.value).toBe('Village halls');
    await user.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByText('Budget saved.')).toBeTruthy();
    expect(openedAts()).toEqual([bid.budgetUpdatedAt, null]);
  });

  it('is said when questions are moved, and the list is read again', async () => {
    const user = userEvent.setup();
    const after = { ...bid, questions: bid.questions.slice(0, 1) };
    let changed = false;
    stubApi({
      [`GET ${API}/bids/${ids.bid}`]: () => ok(changed ? after : bid),
      [`PUT ${API}/bids/${ids.bid}/question-order`]: () => {
        changed = true;
        return stale;
      },
    });
    openConsole(`${AT}/bids/${ids.bid}`);
    await user.click(await screen.findByRole('tab', { name: 'Questions (2)' }));
    await user.click(screen.getByRole('button', { name: /^Move up/ }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Questions (1)' })).toBeTruthy();
    expect(openedAts()).toEqual([bid.questionsUpdatedAt]);
  });
});
