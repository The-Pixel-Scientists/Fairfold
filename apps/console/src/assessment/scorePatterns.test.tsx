// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { staleProblem } from '@pixel-scientists/domain/api';
import type { StagePatterns } from '@pixel-scientists/grants/contracts';

import { keptBack, onLittle, stagePatterns, tooFew } from './patternsFixture.ts';
import { programme, round } from '../programme/fixtures.ts';
import { consoleSession, problem, stale, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, heading, ids, manager, ok, reviewer } from './fixtures.ts';

setUpConsoleTests();

const PATH = `/northfield/rounds/${ids.round}/score-patterns`;
const READ = `GET /console/rounds/${ids.round}/score-patterns`;
const CHOOSE = `PUT /console/stages/${ids.review}/adjusted-scores`;
const review = { id: ids.review, name: 'Review' };

const reads = (...stages: StagePatterns[]) => ({
  ...manager(),
  [api.round]: ok(round),
  [api.programme]: ok(programme),
  [READ]: ok({ stages }),
});

const table = (name: string | RegExp) => screen.findByRole('table', { name });
const rowOf = (within_: HTMLElement, name: string) =>
  within(within_)
    .getAllByRole('row')
    .find((row) => row.textContent.includes(name)) as HTMLElement;
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('the score patterns of a round', () => {
  it('maps each application by criterion, highest first, and marks wide gaps in words', async () => {
    stubApi(reads(stagePatterns(review)));
    openConsole(PATH);

    expect(await heading('Score patterns')).toBeTruthy();
    const map = await table('Mean score on each criterion at Review');
    expect(
      within(map)
        .getAllByRole('rowheader')
        .map((cell) => within(cell).getByRole('link').textContent),
    ).toEqual([
      'Harbourside Youth Project',
      'Northfield Lunch Club',
      'Millbrook Allotment Society',
      'Riverside Repair Cafe',
      'Eastgate Music Trust',
    ]);
    const riverside = cells(rowOf(map, 'Riverside'));
    expect(riverside[0]).toContain('3.00');
    expect(riverside[0]).toContain('1 to 5');
    expect(riverside[0]).toContain('Reviewers are more than half the scale apart');
    expect(riverside[1]).not.toContain('apart');
    expect(riverside[2]).toBe('2.83');
    expect(screen.getByText('Criteria to talk through').parentElement?.textContent).toContain('1');
  });

  it('shows each reviewer’s total as given, then adjusted with what they gave still there', async () => {
    const user = userEvent.setup();
    stubApi(reads(stagePatterns(review)));
    openConsole(PATH);

    const map = await table("Each reviewer's weighted total at Review, as given");
    const before = cells(rowOf(map, 'Harbourside'));
    expect(before[0]).toBe('4.50');
    expect(before[1]).toBe('3.50');
    expect(before[2]).toContain('Not reviewed by Hannah Lewis');
    expect(before.slice(3)).toEqual(['4.00', '1.00']);

    await user.click(screen.getByRole('button', { name: 'Adjusted' }));
    const adjusted = await table("Each reviewer's weighted total at Review, adjusted");
    const after = cells(rowOf(adjusted, 'Harbourside'));
    expect(after[0]).toBe('4.10gave 4.50');
    expect(after[1]).toBe('4.30gave 3.50');
    expect(after[3]).toBe('4.204.00 as given');
    expect(within(adjusted).getByText('0.80 added')).toBeTruthy();
  });

  it('says who marks high or low, and what adjusting does to each place', async () => {
    stubApi(reads(stagePatterns(review)));
    openConsole(PATH);

    const marks = await table('How each reviewer marks at Review');
    expect(cells(rowOf(marks, 'Tom Okafor'))).toEqual([
      '5',
      '5',
      '1.20 lower',
      '0.80 addedFrom 5 shared reviews',
    ]);
    const places = await table('Means as given and adjusted at Review');
    expect(cells(rowOf(places, 'Millbrook'))).toEqual(['3.50Place 3', '3.70Place 2', 'Up 1 place']);
    expect(cells(rowOf(places, 'Northfield'))).toEqual([
      '3.75Place 2',
      '3.35Place 3',
      'Down 1 place',
    ]);
    expect(cells(rowOf(places, 'Harbourside'))[2]).toBe('No change');
  });

  it('says beside the adjusted figures what they cannot tell, without anything to open', async () => {
    stubApi(reads(stagePatterns(review)));
    openConsole(PATH);

    const caution = await screen.findByText(/^It cannot tell who is right/);
    expect(caution.closest('details')).toBeNull();
    expect(screen.getByText(/^The fewer applications reviewers share/)).toBeTruthy();
  });

  it('marks what rests on one review, one still to come, and a reviewer who gives everything the same', async () => {
    stubApi(reads(onLittle(review)));
    openConsole(PATH);

    const map = await table("Each reviewer's weighted total at Review, as given");
    expect(cells(rowOf(map, 'Millbrook'))[1]).toContain('Not submitted yet by Tom Okafor');
    expect(cells(rowOf(map, 'Millbrook'))[0]).toContain('Not reviewed by Priya Shah');
    const places = await table('Means as given and adjusted at Review');
    expect(cells(rowOf(places, 'Millbrook'))[1]).toContain('From one review');
    expect(cells(rowOf(places, 'Northfield'))[1]).not.toContain('From one review');
    const marks = await table('How each reviewer marks at Review');
    expect(rowOf(marks, 'Tom Okafor').textContent).toContain(
      'Gave every application the same total',
    );
    expect(rowOf(marks, 'Priya Shah').textContent).not.toContain('the same total');
  });

  it('says why nothing is adjusted when reviewers differ by no more than chance', async () => {
    const whole = stagePatterns(review);
    stubApi(
      reads({ ...whole, reviewers: whole.reviewers.map((row) => ({ ...row, adjustment: 0 })) }),
    );
    openConsole(PATH);

    const marks = await table('How each reviewer marks at Review');
    expect(cells(rowOf(marks, 'Tom Okafor'))[3]).toBe(
      'Nothing to addNo more than chance would give',
    );
    expect(screen.getByText('The reviewers mark alike, so nothing is adjusted')).toBeTruthy();
  });

  it('switches the decisions page to adjusted scores after asking, and says it is done', async () => {
    const user = userEvent.setup();
    let on = false;
    const sent = stubApi({
      ...reads(),
      [READ]: () => ok({ stages: [stagePatterns(review, { adjusting: on })] }),
      [CHOOSE]: (body) => {
        on = (body as { on: boolean }).on;
        return ok({ on });
      },
    });
    openConsole(PATH);
    await user.click(await screen.findByRole('button', { name: /^Use adjusted scores/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Use adjusted scores for Review?' });
    expect(dialog.textContent).toContain("Your name and the time go in the round's history.");
    expect(sent.some(({ key }) => key === CHOOSE)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Use adjusted scores' }));

    const done = await screen.findByText('The decisions page now uses adjusted scores for Review.');
    expect(done.closest('[role="status"]')).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement?.textContent).toMatch(/^Use scores as given/);
    });
    expect(sent.find(({ key }) => key === CHOOSE)?.body).toEqual({ on: true });
    expect(screen.getByText('The decisions page uses adjusted scores')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Use scores as given/ })).toBeTruthy();
  });

  it('keeps the dialog open and says why when the choice is refused', async () => {
    const user = userEvent.setup();
    stubApi({
      ...reads(stagePatterns(review)),
      [CHOOSE]: () => problem(503, 'The service is busy.'),
    });
    openConsole(PATH);
    await user.click(await screen.findByRole('button', { name: /^Use adjusted scores/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Use adjusted scores' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('busy');
  });

  it('closes the question and reads the scores again when a colleague chose first', async () => {
    const user = userEvent.setup();
    let on = false;
    stubApi({
      ...reads(),
      [READ]: () => ok({ stages: [stagePatterns(review, { adjusting: on })] }),
      [CHOOSE]: () => {
        on = true;
        return stale;
      },
    });
    openConsole(PATH);
    await user.click(await screen.findByRole('button', { name: /^Use adjusted scores/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Use adjusted scores',
      }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(staleProblem.detail);
    expect(await screen.findByRole('button', { name: /^Use scores as given/ })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when there are too few scores, and offers nothing adjusted', async () => {
    stubApi(reads(tooFew(review)));
    openConsole(PATH);

    expect(await screen.findByText('There are too few scores to adjust')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adjusted' })).toBeNull();
    expect(screen.queryByRole('table', { name: /^Means as given/ })).toBeNull();
    expect(screen.getAllByText('Too few shared reviews')).toHaveLength(3);
  });

  it('says when the same people scored everything, and when groups never meet', async () => {
    stubApi(
      reads(
        stagePatterns(review, { sameForAll: true }),
        stagePatterns({ id: ids.decision, name: 'Panel' }, { groups: 2 }),
      ),
    );
    openConsole(PATH);

    expect(await screen.findByText('The same reviewers scored every application')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Panel' }));
    expect(
      await screen.findByText('Reviewers fall into 2 groups that share no applications'),
    ).toBeTruthy();
  });

  it('keeps back an application the reader has still to review', async () => {
    const whole = stagePatterns(review);
    stubApi(
      reads({
        ...whole,
        applications: whole.applications.map((row, index) =>
          index === 0 ? keptBack(row, 'own_review') : row,
        ),
      }),
    );
    openConsole(PATH);

    const title = await screen.findByText('Scores for 1 application are hidden from you');
    expect(title.parentElement?.textContent).toContain(
      'You are still reviewing it, and see what others gave once your own scores are in. Every figure here is worked out without them',
    );
    const map = await table('Mean score on each criterion at Review');
    expect(cells(rowOf(map, 'Harbourside'))).toEqual(['Hidden', 'Hidden', 'Hidden']);
    expect(rowOf(await table(/^Means as given/), 'Harbourside')).toBeUndefined();
    expect(rowOf(map, 'Harbourside').textContent).toContain('Hidden until you submit your review');
  });

  it('says that an application the reader has a conflict on stays hidden', async () => {
    const whole = stagePatterns(review);
    stubApi(
      reads({
        ...whole,
        applications: whole.applications.map((row, index) =>
          index === 0 ? keptBack(row, 'conflict') : index === 1 ? keptBack(row, 'own_review') : row,
        ),
      }),
    );
    openConsole(PATH);

    const title = await screen.findByText('Scores for 2 applications are hidden from you');
    expect(title.parentElement?.textContent).toContain('You are still reviewing 1');
    expect(title.parentElement?.textContent).toContain(
      'You declared a conflict on 1, so those scores stay hidden.',
    );
    const map = await table('Mean score on each criterion at Review');
    expect(rowOf(map, 'Harbourside').textContent).toContain('Hidden, as you declared a conflict');
  });

  it('says when a panel is too large to adjust', async () => {
    stubApi(reads({ ...tooFew(review), tooMany: true }));
    openConsole(PATH);

    expect(await screen.findByText('There are too many reviewers to adjust')).toBeTruthy();
    expect(screen.getByText(/panels of up to 150/)).toBeTruthy();
    expect(screen.queryByText('There are too few scores to adjust')).toBeNull();
    expect(screen.getAllByText('Not worked out')).toHaveLength(3);
  });

  it('offers the choice before any review is in, which is the fairest time', async () => {
    const whole = stagePatterns(review);
    stubApi(
      reads({
        ...whole,
        enough: false,
        reviewers: [],
        applications: whole.applications.map((row) => ({
          ...row,
          submitted: 0,
          criteria: [],
          reviews: [],
          mean: null,
          adjustedMean: null,
          place: null,
          adjustedPlace: null,
        })),
      }),
    );
    openConsole(PATH);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'No reviews are submitted yet' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Use adjusted scores/ })).toBeTruthy();
  });

  it('is for someone who can assign reviewers, and never for a reviewer', async () => {
    stubApi({ ...reviewer() });
    openConsole(PATH);
    expect(await heading('Score patterns')).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: 'You cannot manage reviewers' }),
    ).toBeTruthy();
  });

  it('leaves the choice to someone who manages programmes', async () => {
    stubApi({
      ...reads(stagePatterns(review)),
      'GET /auth/session': ok({ ...consoleSession(), permissions: ['grants.reviews.assign'] }),
    });
    openConsole(PATH);
    expect(await screen.findByText(/Someone who manages programmes can change this/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Use adjusted scores/ })).toBeNull();
  });
});
