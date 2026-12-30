// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import { joined } from '../testing/names.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, ids, manager, ok, reads, round, stages, nth } from './fixtures.ts';
import type { Handlers } from './fixtures.ts';

setUpConsoleTests();

const open = async (stage: string = ids.review, more: Handlers = {}) => {
  const sent = stubApi({ ...manager(), ...reads, ...more });
  openConsole(`/northfield/rounds/${round.id}/stages/${stage}/rubric`);
  await screen.findByRole('heading', { level: 1, name: /^Rubric/ });
  return sent;
};

const labels = () =>
  screen
    .getAllByRole<HTMLInputElement>('textbox', { name: /^Criterion\s*\d/ })
    .map((box) => box.value);
const button = (verb: string, criterion: string) =>
  screen.getByRole('button', { name: joined(verb, criterion) });
const total = () => screen.getByText('Total weight').nextElementSibling?.textContent;

describe('the rubric of a stage', () => {
  it('shows each criterion with its weight and scale, and the total weight', async () => {
    await open();

    await screen.findByDisplayValue('Need');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Rubric for Review' }),
    ).toBeTruthy();
    expect(labels()).toEqual(['Need', 'Approach', 'Value for money']);
    expect(
      screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Weight/ }).map((box) => box.value),
    ).toEqual(['5', '3', '2']);
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: /^Lowest score/ })
        .map((box) => box.value),
    ).toEqual(['1', '1', '1']);
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: /^Highest score/ })
        .map((box) => box.value),
    ).toEqual(['5', '5', '5']);
    expect(screen.getByDisplayValue('Is there evidence of local need?')).toBeTruthy();
    expect(total()).toBe('10');
    const meters = screen.getAllByRole('meter');
    expect(meters.map((meter) => meter.getAttribute('aria-valuetext'))).toEqual([
      '50%',
      '30%',
      '20%',
    ]);
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Autumn 2026' })).toBeTruthy();
  });

  it('keeps the total up to date as weights change', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findByDisplayValue('Need');

    const first = nth(screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Weight/ }), 0);
    await user.clear(first);
    await user.type(first, '8');

    expect(total()).toBe('13');
    expect(
      screen.getAllByRole('meter').map((meter) => meter.getAttribute('aria-valuetext')),
    ).toEqual(['62%', '23%', '15%']);
  });

  it('adds a criterion with the usual scale and puts the cursor in it', async () => {
    const user = userEvent.setup();
    await open(ids.intake);

    expect(
      await screen.findByRole('heading', { level: 3, name: 'No rubric for this stage' }),
    ).toBeTruthy();
    expect(
      screen.getByText(/Add a criterion to make this a stage where reviewers score/),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add criterion' }));

    expect(labels()).toEqual(['']);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /^Criterion\s*1$/ }));
    });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: /^Lowest score/ }).value).toBe(
      '1',
    );
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: /^Highest score/ }).value).toBe(
      '5',
    );
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: /^Weight/ }).value).toBe('');
  });

  it('moves and removes criteria with buttons, and says what happened', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findByDisplayValue('Need');

    await user.click(button('Move down', 'Need'));
    expect(labels()).toEqual(['Approach', 'Need', 'Value for money']);
    expect(screen.getByText('Need moved to position 2 of 3')).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(button('Move down', 'Need'));
    });

    await user.click(button('Remove', 'Approach'));
    expect(labels()).toEqual(['Need', 'Value for money']);
    expect(screen.getByText('Approach removed')).toBeTruthy();
  });

  it('saves the rubric with the id of each criterion that exists, then shows the saved total', async () => {
    const user = userEvent.setup();
    const sent = await open(ids.review, {
      [api.setRubric]: (body) => {
        const { criteria } = body as { criteria: object[] };
        return ok({
          ...stages[1],
          criteria: criteria.map((criterion, index) => ({
            id: ids.need,
            guidance: '',
            ...criterion,
            ...(index === 3 ? { id: 'a0a0a0a0-b1b1-4c2c-8d3d-e4e4e4e4e4e4' } : {}),
          })),
        });
      },
    });
    await screen.findByDisplayValue('Need');
    await user.click(screen.getByRole('button', { name: 'Add criterion' }));
    await user.type(screen.getByRole('textbox', { name: /^Criterion\s*4$/ }), 'Reach');
    await user.type(nth(screen.getAllByRole('textbox', { name: /^Weight/ }), 3), '4');
    await user.clear(nth(screen.getAllByRole('textbox', { name: /^Highest score/ }), 3));
    await user.type(nth(screen.getAllByRole('textbox', { name: /^Highest score/ }), 3), '10');

    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.setRubric)?.body).toEqual({
      reviewKind: 'assessment',
      reviewsDueOn: null,
      questions: [],
      criteria: [
        {
          id: ids.need,
          label: 'Need',
          guidance: 'Is there evidence of local need?',
          weight: 5,
          scaleMin: 1,
          scaleMax: 5,
        },
        { id: ids.approach, label: 'Approach', guidance: '', weight: 3, scaleMin: 1, scaleMax: 5 },
        {
          id: ids.value,
          label: 'Value for money',
          guidance: '',
          weight: 2,
          scaleMin: 1,
          scaleMax: 5,
        },
        { label: 'Reach', guidance: '', weight: 4, scaleMin: 1, scaleMax: 10 },
      ],
    });
    await user.click(screen.getByRole('link', { name: 'Back to round' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('saves the kind of review and the date reviews are due', async () => {
    const user = userEvent.setup();
    const sent = await open(ids.review, {
      [api.setRubric]: (body) => ok({ ...stages[1], ...(body as object) }),
    });
    await screen.findByDisplayValue('Need');
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'What reviewers do at this stage' }),
      'Due diligence',
    );
    fireEvent.change(screen.getByLabelText('Reviews due by (optional)'), {
      target: { value: '2027-02-26' },
    });

    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.setRubric)?.body).toMatchObject({
      reviewKind: 'due_diligence',
      reviewsDueOn: '2027-02-26',
    });
  });

  it("takes a kind of review of the funder's own by name, and asks for a name it can keep", async () => {
    const user = userEvent.setup();
    const sent = await open(ids.review, {
      [api.setRubric]: (body) =>
        ok({ ...stages[1], ...(body as object), reviewKindName: 'Site visit' }),
      [api.nameReviewKind]: (body) => ok(body),
    });
    await screen.findByDisplayValue('Need');
    const kind = screen.getByRole('combobox', { name: 'What reviewers do at this stage' });
    await user.selectOptions(kind, 'Another kind of review');
    const name = screen.getByRole('textbox', { name: 'Name of this kind of review' });

    await user.type(name, '2nd look');
    await user.click(screen.getByRole('button', { name: 'Save rubric' }));
    expect(await screen.findAllByText(/^Enter a name for this kind of review\./)).not.toHaveLength(
      0,
    );
    expect(sent.some(({ key }) => key === api.setRubric)).toBe(false);

    await user.clear(name);
    await user.type(name, 'Site visit');
    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.nameReviewKind)?.body).toEqual({
      key: 'site_visit',
      name: 'Site visit',
    });
    expect(sent.find(({ key }) => key === api.setRubric)?.body).toMatchObject({
      reviewKind: 'site_visit',
    });
    // Once saved, the funder's own kind is one of the listed kinds, by its name.
    expect(kind).toHaveProperty('value', 'site_visit');
    expect(screen.getByRole('option', { name: 'Site visit' })).toBeTruthy();
  });

  it("renames the funder's own kind, everywhere it is used", async () => {
    const user = userEvent.setup();
    const own = { ...nth(stages, 1), reviewKind: 'site_visit', reviewKindName: 'Site visit' };
    const sent = await open(ids.review, {
      [api.stages]: ok({ stages: stages.map((stage) => (stage.id === own.id ? own : stage)) }),
      [api.reviewKinds]: ok({ kinds: [{ key: 'site_visit', name: 'Site visit' }] }),
      [api.nameReviewKind]: (body) => ok(body),
      [api.setRubric]: (body) => ok({ ...own, ...(body as object), reviewKindName: 'Visit' }),
    });
    const name = await screen.findByRole('textbox', { name: 'Name of this kind of review' });
    expect(name).toHaveProperty('value', 'Site visit');
    await user.clear(name);
    await user.type(name, 'Visit');
    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.nameReviewKind)?.body).toEqual({
      key: 'site_visit',
      name: 'Visit',
    });
  });

  it('saves questions answered in words', async () => {
    const user = userEvent.setup();
    const sent = await open(ids.review, {
      [api.setRubric]: (body) => {
        const { questions = [], ...rest } = body as { questions?: object[] };
        return ok({
          ...stages[1],
          ...rest,
          questions: questions.map((question) => ({ ...question, id: ids.author })),
        });
      },
    });
    await screen.findByDisplayValue('Need');
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const question = screen.getByRole('textbox', { name: /^Question\s*1/ });
    expect(document.activeElement).toBe(question);
    await user.type(question, 'What would you ask the applicant?');
    await user.click(screen.getByRole('checkbox', { name: /must answer/ }));
    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.setRubric)?.body).toMatchObject({
      questions: [{ label: 'What would you ask the applicant?', guidance: '', required: true }],
    });
  });

  it('says what is wrong beside each box and in a summary, and sends nothing', async () => {
    const user = userEvent.setup();
    const sent = await open();
    await screen.findByDisplayValue('Need');
    await user.clear(screen.getByDisplayValue('Approach'));
    const second = nth(screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Weight/ }), 1);
    await user.clear(second);
    const high = nth(
      screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Highest score/ }),
      2,
    );
    await user.clear(high);
    await user.type(high, '1');

    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(
      within(summary)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Enter a label for the criterion.',
      'Enter a weight from 1 to 100.',
      'Enter a lowest score that is less than the highest score.',
    ]);
    expect(
      within(summary)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['#criterion-1-label', '#criterion-1-weight', '#criterion-2-scaleMax']);
    expect(second.getAttribute('aria-invalid')).toBe('true');
    expect(sent.map(({ key }) => key)).not.toContain(api.setRubric);
  });

  it('refuses a weight outside 1 to 100, in the contract words', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findByDisplayValue('Need');
    const first = nth(screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Weight/ }), 0);
    await user.clear(first);
    await user.type(first, '101');

    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(within(summary).getByRole('link').getAttribute('href')).toBe('#criterion-0-weight');
  });

  it("shows the API's refusal beside the criterion it names", async () => {
    const user = userEvent.setup();
    await open(ids.review, {
      [api.setRubric]: problem(
        400,
        'Some fields are not valid. Fix the fields listed and try again.',
        [{ field: 'body.criteria.2.weight', message: 'Enter a smaller weight.' }],
      ),
    });
    await screen.findByDisplayValue('Need');
    await user.type(screen.getByDisplayValue('Need'), '!');

    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findAllByText('Enter a smaller weight.')).toHaveLength(2);
    expect(
      nth(screen.getAllByRole('textbox', { name: /^Weight/ }), 2).getAttribute('aria-invalid'),
    ).toBe('true');
  });

  it('asks before leaving with changes that are not saved', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findByDisplayValue('Need');
    await user.type(screen.getByDisplayValue('Need'), ' of the area');

    await user.click(screen.getByRole('link', { name: 'Back to round' }));

    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeTruthy();
  });

  it('says so when the stage is not in the round', async () => {
    await open('11111111-2222-4333-8444-555555555555');

    expect(
      await screen.findByRole('heading', { level: 2, name: 'We cannot find this stage' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to round' }).getAttribute('href')).toBe(
      `/northfield/rounds/${round.id}`,
    );
  });

  const words = ['None', 'A little', 'Some', 'Clear', 'Strong'];
  const described = {
    ...nth(stages, 1),
    criteria: nth(stages, 1).criteria.map((criterion, index) =>
      index === 0 ? { ...criterion, scoreWords: words } : criterion,
    ),
  };
  const withStage = (stage: object) => ({
    [api.stages]: ok({ stages: [stages[0], stage, stages[2]] }),
  });

  it('takes what each score means, one box for each score, and sends them lowest first', async () => {
    const user = userEvent.setup();
    const sent = await open(ids.review, {
      [api.setRubric]: (body) => ok({ ...stages[1], ...(body as object) }),
    });
    await screen.findByDisplayValue('Need');
    await user.click(nth(screen.getAllByText('What each score means'), 0));

    await user.type(screen.getByRole('textbox', { name: /^1, the lowest\s*for Need$/ }), 'None');
    await user.type(screen.getByRole('textbox', { name: /^5, the highest\s*for Need$/ }), 'Strong');
    expect(screen.getByText('(2 of 5 described)')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    const { criteria } = sent.find(({ key }) => key === api.setRubric)?.body as {
      criteria: object[];
    };
    expect(criteria[0]).toMatchObject({ scoreWords: ['None', '', '', '', 'Strong'] });
    expect(criteria[1]).not.toHaveProperty('scoreWords');
  });

  it('says how long a description is once it nears the most a box takes', async () => {
    const user = userEvent.setup();
    await open(ids.review, withStage(described));
    await screen.findByDisplayValue('Need');
    expect(screen.getAllByText(/Up to 300 characters each/).length).toBeGreaterThan(0);

    const [box] = screen.getAllByRole<HTMLTextAreaElement>('textbox', {
      name: /^1, the lowest.*for Need$/,
    });
    await user.clear(box as HTMLElement);
    await user.click(box as HTMLElement);
    await user.paste('a'.repeat(250));
    expect(screen.getByText('250 of 300 characters')).toBeTruthy();
    await user.paste('a'.repeat(100));
    expect(screen.getByText('300 characters, the most this takes')).toBeTruthy();
  });

  it('fixes the scoring once a review has a score saved, and leaves the wording open', async () => {
    await open(ids.review, withStage({ ...described, scoredReviews: 3 }));
    await screen.findByDisplayValue('Need');

    expect(screen.getByText('3 reviews have scores saved, so the scoring is fixed')).toBeTruthy();
    for (const name of [/^Weight/, /^Lowest score/, /^Highest score/]) {
      for (const box of screen.getAllByRole<HTMLInputElement>('textbox', { name })) {
        expect(box.readOnly).toBe(true);
      }
    }
    expect(nth(screen.getAllByDisplayValue<HTMLInputElement>('Need'), 0).readOnly).toBe(false);
    expect(screen.queryByRole('button', { name: 'Add criterion' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start from another rubric' })).toBeNull();
    // The descriptions are there to read, and there is no box to change them in.
    expect(screen.getByText('A little')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^\d.*for Need$/ })).toBeNull();
  });

  it('asks before new wording goes under scores already given (#965)', async () => {
    const user = userEvent.setup();
    const stage = { ...described, scoredReviews: 3 };
    const sent = await open(ids.review, { ...withStage(stage), [api.setRubric]: ok(stage) });
    const box = nth(await screen.findAllByDisplayValue<HTMLInputElement>('Need'), 0);
    await user.clear(box);
    await user.type(box, 'Risk');
    const saves = () => sent.filter(({ key }) => key === api.setRubric).length;
    const save = () => user.click(screen.getByRole('button', { name: 'Save rubric' }));

    await save();
    const dialog = await screen.findByRole('dialog', {
      name: 'Does each score already given still fit?',
    });
    expect(within(dialog).getByText('“Need” becomes “Risk”')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(saves()).toBe(0);
    expect(box.value).toBe('Risk');

    await save();
    await user.click(await screen.findByRole('button', { name: 'Save the new wording' }));
    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    expect(saves()).toBe(1);
  });

  it("starts from another stage's rubric, as new criteria that are not saved until asked", async () => {
    const user = userEvent.setup();
    const other = {
      programme: { id: ids.programme, title: 'Community Spaces Fund' },
      round: { id: ids.approach, title: 'Spring 2026' },
      stage: { id: ids.need, name: 'Panel' },
      criteria: described.criteria,
      questions: [{ id: ids.author, label: 'What would you ask?', guidance: '', required: true }],
    };
    const own = { ...other, stage: { id: ids.review, name: 'Review' } };
    const sent = await open(ids.review, {
      'GET /console/rubrics': ok({ rubrics: [own, other], more: true }),
      [api.setRubric]: ok({ ...stages[1], criteria: described.criteria }),
    });
    await screen.findByDisplayValue('Need');
    await user.click(screen.getByRole('button', { name: 'Start from another rubric' }));
    const dialog = await screen.findByRole('dialog', { name: 'Start from another rubric' });
    // Its own rubric is not on the list.
    expect(
      (await within(dialog).findAllByRole('option')).map((option) => option.textContent),
    ).toEqual(['Spring 2026, Panel (3 criteria)']);
    expect(within(dialog).getByText(/^The latest 1 are listed\./)).toBeTruthy();
    expect(dialog.textContent).toContain('Panel in Spring 2026, Community Spaces Fund');
    await user.click(within(dialog).getByRole('button', { name: 'Use this rubric' }));

    expect(screen.getByText('3 criteria copied from Panel. They are not saved yet.')).toBeTruthy();
    expect(sent.some(({ key }) => key === api.setRubric)).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Save rubric' }));

    expect(await screen.findByText('Rubric saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === api.setRubric)?.body as {
      criteria: object[];
      questions: object[];
    };
    expect(body.criteria).toHaveLength(3);
    expect(body.criteria[0]).toMatchObject({ label: 'Need', scoreWords: words });
    for (const item of [...body.criteria, ...body.questions]) expect(item).not.toHaveProperty('id');
  });
});
