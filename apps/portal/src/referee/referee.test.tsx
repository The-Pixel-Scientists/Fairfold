// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page a referee's link opens (ADR 0095). Every name is invented.

import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApplicantRefereePage } from '@pixel-scientists/grants/contracts';
import type { RefereePage } from '@pixel-scientists/people/contracts';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { ok } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const KEY = 'fcf_a-made-up-key';
const PAGE = 'POST /public/references/page';
const GIVE = 'POST /public/references/answers';
const REFUSE = 'POST /public/references/refusal';

const page: RefereePage = {
  organisation: 'Northfield Foundation',
  referee: 'Bronwen Achebe',
  candidate: 'Tegan Gill',
  job: 'Digital inclusion project worker',
  linkEndsAt: '2027-01-12T10:00:00.000Z',
  timeZone: 'Europe/London',
  questions: ['How do you know them?', 'Would you work with them again?'],
};

const open = async (more: Record<string, Reply | ((body: unknown) => Reply)> = {}) => {
  const sent = stubApi({ [PAGE]: ok(page), ...more });
  openPortal(`/northfield/reference#token=${KEY}`);
  await screen.findByRole('heading', { level: 1 });
  return sent;
};
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('a referee', () => {
  it('answers what they can, once, with nobody signed in', async () => {
    const user = userEvent.setup();
    const sent = await open({ [GIVE]: ok({ given: true }) });
    await heading('Give a reference for Tegan Gill');
    expect(window.location.hash).toBe('');
    expect(screen.getByText(/12 January 2027/)).toBeTruthy();

    await user.type(screen.getByLabelText('How do you know them?'), 'I was their manager.');
    await user.click(screen.getByRole('button', { name: 'Send my reference' }));

    const done = await heading('Thank you for your reference');
    expect(document.activeElement).toBe(done);
    expect(sent.find(({ key }) => key === GIVE)?.body).toEqual({
      key: KEY,
      openedOn: 'northfield',
      answers: ['I was their manager.', ''],
    });
    expect(sent.some(({ key }) => key === 'GET /auth/session')).toBe(false);
  });

  it('is told when nothing is written, and nothing is sent', async () => {
    const user = userEvent.setup();
    const sent = await open();
    await heading('Give a reference for Tegan Gill');
    await user.click(screen.getByRole('button', { name: 'Send my reference' }));
    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(within(summary).getByRole('link').getAttribute('href')).toBe('#answers-0');
    expect(sent.some(({ key }) => key === GIVE)).toBe(false);
  });

  it('says no after being asked once more', async () => {
    const user = userEvent.setup();
    const sent = await open({ [REFUSE]: ok({ declined: true }) });
    await heading('Give a reference for Tegan Gill');
    await user.click(screen.getByRole('button', { name: 'I cannot give a reference' }));
    expect(sent.some(({ key }) => key === REFUSE)).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Tell them I cannot' }));
    await heading('Thank you for telling us');
  });

  it('reads that a used link does not work, and not that a page is missing', async () => {
    await open({ [PAGE]: problem(404, 'Not found.') });
    await heading('This link does not work any more');
    expect(screen.queryByText('Page not found')).toBeNull();
  });

  it('keeps what was typed when the link has stopped working or the answer is lost', async () => {
    const user = userEvent.setup();
    let status = 500;
    await open({ [GIVE]: () => problem(status, 'No.') });
    await heading('Give a reference for Tegan Gill');
    const box = screen.getByLabelText<HTMLTextAreaElement>('How do you know them?');
    await user.type(box, 'I was their manager.');
    await user.click(screen.getByRole('button', { name: 'Send my reference' }));
    expect(
      await screen.findByText(/We could not tell whether your reference arrived/),
    ).toBeTruthy();
    status = 404;
    await user.click(screen.getByRole('button', { name: 'Send my reference' }));
    expect(await screen.findByText('Your link has stopped working')).toBeTruthy();
    expect(screen.getByText(/There is nothing more you need to do/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(box.value).toBe('I was their manager.');
  });

  it('starts again with a newer link opened in the same tab, keeping what was typed', async () => {
    const user = userEvent.setup();
    const sent = await open({
      [PAGE]: (body) =>
        (body as { key: string }).key === KEY
          ? ok(page)
          : ok({ ...page, linkEndsAt: '2027-02-12T10:00:00.000Z' }),
      [GIVE]: (body) =>
        (body as { key: string }).key === KEY ? problem(404, 'No.') : ok({ given: true }),
    });
    await heading('Give a reference for Tegan Gill');
    await user.type(screen.getByLabelText('How do you know them?'), 'I was their manager.');
    await user.click(screen.getByRole('button', { name: 'Send my reference' }));
    await screen.findByText('Your link has stopped working');

    act(() => {
      window.location.hash = '#token=fcf_a-newer-made-up-key';
    });
    expect(await screen.findByText(/12 February 2027/)).toBeTruthy();
    expect(window.location.hash).toBe('');
    expect(screen.queryByText('Your link has stopped working')).toBeNull();
    expect(screen.getByLabelText<HTMLTextAreaElement>('How do you know them?').value).toBe(
      'I was their manager.',
    );
    await user.click(screen.getByRole('button', { name: 'Send my reference' }));
    await heading('Thank you for your reference');
    expect(sent.filter(({ key }) => key === GIVE).at(-1)?.body).toMatchObject({
      key: 'fcf_a-newer-made-up-key',
    });
  });

  it('reads the newer link after an old one that does not work', async () => {
    await open({
      [PAGE]: (body) =>
        (body as { key: string }).key === KEY ? problem(404, 'Not found.') : ok(page),
    });
    await heading('This link does not work any more');
    act(() => {
      window.location.hash = '#token=fcf_a-newer-made-up-key';
    });
    await heading('Give a reference for Tegan Gill');
    await waitFor(() => {
      expect(window.location.hash).toBe('');
    });
  });
});

describe('a referee for a grant', () => {
  const ROUTES = 'POST /public/applicant-references';
  const asked: ApplicantRefereePage = {
    organisation: 'Northfield Foundation',
    referee: 'Bronwen Achebe',
    applicant: 'Eastmere Community Garden',
    programme: 'Community Grants',
    named: true,
    project: 'A weekly lunch club.',
    linkEndsAt: '2027-01-12T10:00:00.000Z',
    timeZone: 'Europe/London',
    questions: ['How do you know them?'],
  };

  it('reads who it is about and who may see it, and answers', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [`${ROUTES}/page`]: ok(asked),
      [`${ROUTES}/answers`]: ok({ given: true }),
    });
    openPortal('/northfield/applicant-reference#token=fcg_a-made-up-key');
    await heading('Give a reference for Eastmere Community Garden');
    expect(window.location.hash).toBe('');
    expect(screen.getByText(/that may include what you write/)).toBeTruthy();
    expect(screen.getByText(/Community Grants\. They gave your name/)).toBeTruthy();
    expect(screen.getByText(/says this about the project: A weekly lunch club\./)).toBeTruthy();
    expect(screen.getByText(/can see whether you have answered or said no/)).toBeTruthy();

    await user.type(screen.getByLabelText('How do you know them?'), 'We ran a project together.');
    await user.click(screen.getByRole('button', { name: 'Send my reference' }));
    await heading('Thank you for your reference');
    expect(sent.find(({ key }) => key === `${ROUTES}/answers`)?.body).toEqual({
      key: 'fcg_a-made-up-key',
      openedOn: 'northfield',
      answers: ['We ran a project together.'],
    });
    expect(sent.some(({ key }) => key.includes('/public/references/'))).toBe(false);
  });

  it('never says the applicant gave a name they did not give', async () => {
    stubApi({ [`${ROUTES}/page`]: ok({ ...asked, named: false, project: '' }) });
    openPortal('/northfield/applicant-reference#token=fcg_a-made-up-key');
    await heading('Give a reference for Eastmere Community Garden');
    expect(screen.getByText(/Northfield Foundation would like to ask you about them/)).toBeTruthy();
    expect(screen.queryByText(/about the project/)).toBeNull();
    expect(screen.queryByText(/gave your name|can see whether you have answered/)).toBeNull();
  });

  it('reads that a used link does not work', async () => {
    stubApi({ [`${ROUTES}/page`]: problem(404, 'Not found.') });
    openPortal('/northfield/applicant-reference#token=fcg_a-made-up-key');
    await heading('This link does not work any more');
  });
});
