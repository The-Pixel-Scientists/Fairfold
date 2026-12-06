// SPDX-License-Identifier: AGPL-3.0-or-later

import { messageForIssue } from '@pixel-scientists/domain/platform';
import { configDiffSchemas } from '@pixel-scientists/domain/platform/settings';
import { describe, expect, it } from 'vitest';

import {
  MAX_INDICATORS,
  MAX_OUTCOMES,
  MAX_UNIT_LABEL,
  frameworkDiff,
  frameworkInputSchema,
  type FrameworkInput,
} from './frameworks.ts';
import { impactMessages } from './messages.ts';

const OUTCOME = '0b8f3a52-6c1d-4e7a-9f20-3d5c8e1b7a64';
const INDICATOR = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';

/** A lower-case uuid that differs for each `n`. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function firstMessage(result: { error?: { issues: object[] } }): string {
  const [issue] = result.error?.issues ?? [];
  return issue === undefined ? 'no problem' : messageForIssue(issue);
}

const framework = {
  name: 'Community outcomes',
  description: '',
  outcomes: { [OUTCOME]: { name: 'Fewer older people are isolated', description: '' } },
  indicators: {
    [INDICATOR]: {
      outcomeId: OUTCOME,
      name: 'People at a lunch club each week',
      unit: 'people',
      unitLabel: '',
      direction: 'increase',
      aggregation: 'latest',
    },
  },
} satisfies FrameworkInput;

describe('a framework', () => {
  it('takes outcomes and indicators keyed by lower-case ids, trimmed', () => {
    const parsed = frameworkInputSchema.parse({
      ...framework,
      name: '  Community outcomes ',
      description: 'Agreed by trustees.\r\nReviewed yearly.',
    });
    expect(parsed.name).toBe('Community outcomes');
    expect(parsed.description).toBe('Agreed by trustees.\nReviewed yearly.');
    for (const bad of [
      { ...framework, outcomes: { [OUTCOME.toUpperCase()]: framework.outcomes[OUTCOME] } },
      { ...framework, outcomes: { tenantId: framework.outcomes[OUTCOME] } },
      { ...framework, owner: 'Alex Example' },
      { ...framework, outcomes: { [OUTCOME]: { name: 'x', description: '', weight: 2 } } },
    ]) {
      expect(frameworkInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('says what is wrong in the catalogue’s words', () => {
    const indicator = framework.indicators[INDICATOR];
    const cases: [object, string][] = [
      [{ ...framework, name: ' ' }, impactMessages.frameworkName],
      [{ ...framework, name: 'Out\u202ecomes' }, impactMessages.hiddenCharacters],
      [{ ...framework, outcomes: {} }, impactMessages.outcomes],
      [
        { ...framework, outcomes: { [OUTCOME]: { name: '', description: '' } } },
        impactMessages.outcomeName,
      ],
      [
        { ...framework, indicators: { [INDICATOR]: { ...indicator, name: '' } } },
        impactMessages.indicatorName,
      ],
      [
        { ...framework, indicators: { [INDICATOR]: { ...indicator, unit: 'miles' } } },
        impactMessages.unit,
      ],
      [
        { ...framework, indicators: { [INDICATOR]: { ...indicator, direction: 'sideways' } } },
        impactMessages.direction,
      ],
      [
        { ...framework, indicators: { [INDICATOR]: { ...indicator, aggregation: 'median' } } },
        impactMessages.aggregation,
      ],
      [
        { ...framework, indicators: { [INDICATOR]: { ...indicator, outcomeId: id(1) } } },
        impactMessages.indicatorOutcome,
      ],
    ];
    for (const [input, message] of cases) {
      expect(firstMessage(frameworkInputSchema.safeParse(input)), message).toBe(message);
    }
  });

  it('holds at most 50 outcomes and 150 indicators, and may hold no indicator yet', () => {
    const outcomes = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, n) => [
          id(n),
          { name: `Outcome ${String(n)}`, description: '' },
        ]),
      );
    const indicators = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, n) => [
          id(1000 + n),
          { ...framework.indicators[INDICATOR], outcomeId: id(0), name: `Indicator ${String(n)}` },
        ]),
      );
    const full = {
      ...framework,
      outcomes: outcomes(MAX_OUTCOMES),
      indicators: indicators(MAX_INDICATORS),
    };
    expect(frameworkInputSchema.safeParse(full).success).toBe(true);
    expect(frameworkInputSchema.safeParse({ ...framework, indicators: {} }).success).toBe(true);
    expect(
      firstMessage(
        frameworkInputSchema.safeParse({ ...full, outcomes: outcomes(MAX_OUTCOMES + 1) }),
      ),
    ).toBe(impactMessages.outcomes);
    expect(
      firstMessage(
        frameworkInputSchema.safeParse({ ...full, indicators: indicators(MAX_INDICATORS + 1) }),
      ),
    ).toBe(impactMessages.indicators);

    // The largest new framework still fits one config version.
    const diff = frameworkDiff(null, frameworkInputSchema.parse(full));
    expect(diff).toHaveLength(2 + MAX_OUTCOMES * 2 + MAX_INDICATORS * 5);
    expect(configDiffSchemas['impact.framework'].safeParse(diff).success).toBe(true);
  });
});

describe('frameworkDiff', () => {
  it('lists every value of a new framework, each a path the config diff schema takes', () => {
    const diff = frameworkDiff(null, framework);
    expect(diff.map(({ path }) => path)).toEqual([
      'name',
      'description',
      `outcomes.${OUTCOME}.name`,
      `outcomes.${OUTCOME}.description`,
      `indicators.${INDICATOR}.outcome`,
      `indicators.${INDICATOR}.name`,
      `indicators.${INDICATOR}.unit`,
      `indicators.${INDICATOR}.direction`,
      `indicators.${INDICATOR}.aggregation`,
    ]);
    expect(configDiffSchemas['impact.framework'].parse(diff)).toEqual(diff);
  });

  it('lists only what changed, with removed values going to null', () => {
    const renamed = {
      ...framework,
      outcomes: { [OUTCOME]: { name: 'Fewer people are isolated', description: '' } },
    };
    expect(frameworkDiff(framework, renamed)).toEqual([
      {
        path: `outcomes.${OUTCOME}.name`,
        from: 'Fewer older people are isolated',
        to: 'Fewer people are isolated',
      },
    ]);
    expect(frameworkDiff(framework, framework)).toEqual([]);
    const removed = frameworkDiff(framework, { ...framework, indicators: {} });
    expect(removed).toHaveLength(5);
    for (const change of removed) expect(change.to).toBeNull();
  });

  it("names a unit's label only where one is set", () => {
    const counted = (unitLabel: string): FrameworkInput => ({
      ...framework,
      indicators: {
        [INDICATOR]: { ...framework.indicators[INDICATOR], unit: 'count', unitLabel },
      },
    });
    const path = `indicators.${INDICATOR}.unitLabel`;
    expect(frameworkDiff(counted(''), counted('sessions'))).toEqual([
      { path, from: null, to: 'sessions' },
    ]);
    expect(frameworkDiff(counted('sessions'), counted('visits'))).toEqual([
      { path, from: 'sessions', to: 'visits' },
    ]);
    const added = frameworkDiff(null, counted('sessions'));
    expect(added.map((change) => change.path)).toContain(path);
    expect(configDiffSchemas['impact.framework'].parse(added)).toEqual(added);
  });
});

describe("a unit's label", () => {
  const labelled = (unit: string, unitLabel: unknown) =>
    frameworkInputSchema.safeParse({
      ...framework,
      indicators: { [INDICATOR]: { ...framework.indicators[INDICATOR], unit, unitLabel } },
    });

  it('is optional, trimmed, and only for a count or another number', () => {
    const unlabelled = Object.fromEntries(
      Object.entries(framework.indicators[INDICATOR]).filter(([key]) => key !== 'unitLabel'),
    );
    const parsed = frameworkInputSchema.parse({
      ...framework,
      indicators: { [INDICATOR]: unlabelled },
    });
    expect(parsed.indicators[INDICATOR]?.unitLabel).toBe('');
    expect(labelled('count', '  sessions ').data?.indicators[INDICATOR]?.unitLabel).toBe(
      'sessions',
    );
    expect(labelled('number', 'tonnes').success).toBe(true);
    for (const unit of ['people', 'percentage', 'money', 'hours']) {
      expect(firstMessage(labelled(unit, 'sessions')), unit).toBe(impactMessages.unitLabel);
    }
  });

  it('is one short line', () => {
    expect(labelled('count', 'x'.repeat(MAX_UNIT_LABEL)).success).toBe(true);
    expect(labelled('count', 'x'.repeat(MAX_UNIT_LABEL + 1)).success).toBe(false);
    expect(firstMessage(labelled('count', 'ses\nsions'))).toBe(impactMessages.hiddenCharacters);
  });

  it('lets the largest framework, every indicator labelled, fit one config version', () => {
    const full = frameworkInputSchema.parse({
      name: 'Full',
      description: 'Everything',
      outcomes: Object.fromEntries(
        Array.from({ length: MAX_OUTCOMES }, (_unused, n) => [
          id(n),
          { name: `Outcome ${String(n)}`, description: 'About it' },
        ]),
      ),
      indicators: Object.fromEntries(
        Array.from({ length: MAX_INDICATORS }, (_unused, n) => [
          id(1000 + n),
          {
            outcomeId: id(0),
            name: `Indicator ${String(n)}`,
            unit: 'count',
            unitLabel: 'sessions',
            direction: 'increase',
            aggregation: 'sum',
          },
        ]),
      ),
    });
    const diff = frameworkDiff(null, full);
    expect(diff).toHaveLength(2 + MAX_OUTCOMES * 2 + MAX_INDICATORS * 6);
    expect(configDiffSchemas['impact.framework'].safeParse(diff).success).toBe(true);
  });
});
