// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { describe, expect, it } from 'vitest';

import { boxFor, contentOf, itemsOf, rubricBody } from './rubricDraft.ts';
import type { Item, QuestionItem, ReviewSettings } from './rubricDraft.ts';

const NEED = 'f6a7b8c9-d0e1-4f2a-9b4c-5d6e7f8091a2';

const saved = itemsOf([
  { id: NEED, label: 'Need', guidance: 'Local evidence', weight: 5, scaleMin: 1, scaleMax: 5 },
]);

const fresh: Item = {
  key: 'new-1',
  label: 'Reach',
  guidance: '',
  weight: '4',
  scaleMin: '1',
  scaleMax: '5',
  words: {},
};

const assessment: ReviewSettings = {
  reviewKind: 'assessment',
  ownKindName: null,
  kindName: null,
  reviewsDueOn: null,
};

function problemsOf(
  items: readonly Item[],
  review = assessment,
  questions: readonly QuestionItem[] = [],
): { field: string; message: string }[] {
  try {
    rubricBody(items, review, questions);
  } catch (error) {
    if (error instanceof ProblemError) return [...error.errors];
    throw error;
  }
  return [];
}

describe('rubricBody', () => {
  it('keeps the id of a criterion that exists and leaves the id out of one that does not', () => {
    expect(rubricBody([...saved, fresh], assessment)).toEqual({
      reviewKind: 'assessment',
      reviewsDueOn: null,
      questions: [],
      criteria: [
        {
          id: NEED,
          label: 'Need',
          guidance: 'Local evidence',
          weight: 5,
          scaleMin: 1,
          scaleMax: 5,
        },
        { label: 'Reach', guidance: '', weight: 4, scaleMin: 1, scaleMax: 5 },
      ],
    });
  });

  it('allows no criteria, which is a stage with no rubric', () => {
    expect(rubricBody([], assessment)).toEqual({
      reviewKind: 'assessment',
      reviewsDueOn: null,
      questions: [],
      criteria: [],
    });
  });

  it('sends the kind of review and the date its reviews are due', () => {
    expect(
      rubricBody(saved, {
        reviewKind: 'due_diligence',
        ownKindName: null,
        kindName: null,
        reviewsDueOn: '2027-02-26',
      }),
    ).toMatchObject({ reviewKind: 'due_diligence', reviewsDueOn: '2027-02-26' });
  });

  it("sends a kind of the funder's own as a key made from its name", () => {
    const named = (ownKindName: string) => ({ ...assessment, ownKindName });
    expect(rubricBody(saved, named('  Site visit ')).reviewKind).toBe('site_visit');
    expect(rubricBody(saved, named('Safeguarding & welfare check')).reviewKind).toBe(
      'safeguarding_welfare_check',
    );
    for (const name of ['', '   ', '2nd look', 'x'.repeat(41), '!!!']) {
      expect(
        problemsOf(saved, named(name)).map(({ field }) => field),
        name,
      ).toEqual(['body.reviewKindName']);
    }
  });

  it('sends questions answered in words, and names a box for each problem', () => {
    const question = { key: 'q', label: 'What would you ask?', guidance: '', required: true };
    expect(rubricBody(saved, assessment, [question]).questions).toEqual([
      { label: 'What would you ask?', guidance: '', required: true },
    ]);
    expect(
      problemsOf(saved, assessment, [{ ...question, label: '' }]).map(({ field }) => field),
    ).toEqual(['body.questions.0.label']);
    expect(boxFor('body.questions.0.label')).toBe('question-0-label');
  });

  it("asks for a name when the funder's own kind is renamed to nothing", () => {
    const own = { ...assessment, reviewKind: 'site_visit', kindName: '  ' };
    expect(problemsOf(saved, own).map(({ field }) => field)).toEqual(['body.reviewKindName']);
  });

  it('refuses a due date that is not a real date, before the criteria', () => {
    expect(
      problemsOf([{ ...fresh, weight: '' }], {
        reviewKind: 'peer_review',
        ownKindName: null,
        kindName: null,
        reviewsDueOn: '2027-02-31',
      }).map(({ field }) => field),
    ).toEqual(['body.reviewsDueOn', 'body.criteria.0.weight']);
  });

  it('names each number that is empty or not a whole number, beside its box', () => {
    expect(problemsOf([{ ...fresh, weight: '', scaleMin: '1.5', scaleMax: 'five' }])).toEqual([
      { field: 'body.criteria.0.weight', message: 'Enter a weight from 1 to 100.' },
      { field: 'body.criteria.0.scaleMin', message: 'Enter a lowest score from 0 to 9.' },
      { field: 'body.criteria.0.scaleMax', message: 'Enter a highest score from 1 to 10.' },
    ]);
  });

  it('adds what the contract finds, criterion by criterion, in the order of the form', () => {
    expect(
      problemsOf([
        { ...fresh, label: '', weight: '101' },
        { ...fresh, key: 'new-2', scaleMin: '5', scaleMax: '5' },
        { ...fresh, key: 'new-3', label: 'Reach' },
      ]).map(({ field }) => field),
    ).toEqual(['body.criteria.0.label', 'body.criteria.0.weight', 'body.criteria.1.scaleMax']);
  });

  it('refuses a criterion listed twice', () => {
    expect(problemsOf([...saved, ...saved]).map(({ field }) => field)).toEqual([
      'body.criteria.1.id',
    ]);
  });
});

describe('the rows of a rubric', () => {
  it('know when nothing has changed', () => {
    expect(contentOf(saved)).toBe(
      contentOf(
        itemsOf([
          {
            id: NEED,
            label: 'Need',
            guidance: 'Local evidence',
            weight: 5,
            scaleMin: 1,
            scaleMax: 5,
          },
        ]),
      ),
    );
    expect(contentOf(saved)).not.toBe(contentOf(saved.map((item) => ({ ...item, weight: '6' }))));
  });

  it('name the box a path from the API belongs to', () => {
    expect(boxFor('body.criteria.2.weight')).toBe('criterion-2-weight');
    expect(boxFor('body.criteria.2.id')).toBe('criterion-2-label');
    expect(boxFor('body.criteria')).toBe('add-criterion');
    expect(boxFor('body.reviewsDueOn')).toBe('reviewsDueOn');
    expect(boxFor('body.reviewKind')).toBe('reviewKind');
  });
});
