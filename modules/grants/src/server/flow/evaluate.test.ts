// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { flowSchema, type FlowInput } from '../../contracts/index.ts';
import { actionsFor, arrivalStage, fingerprint, holds, moveRule, type Facts } from './evaluate.ts';

const stages = {
  received: '0b1c2d3e-4f50-4a61-8b72-c3d4e5f60711',
  checks: '0b1c2d3e-4f50-4a61-8b72-c3d4e5f60712',
  panel: '0b1c2d3e-4f50-4a61-8b72-c3d4e5f60713',
  large: '0b1c2d3e-4f50-4a61-8b72-c3d4e5f60714',
};
const label = '0b1c2d3e-4f50-4a61-8b72-c3d4e5f60799';

const facts = (over: Partial<Facts> = {}): Facts => ({
  answers: {},
  grant: {},
  organisation: {},
  amountMinor: null,
  ...over,
});

const flow = (input: Partial<FlowInput> = {}) =>
  flowSchema.parse({ open: false, arrival: [], paths: [], actions: [], ...input });

describe('holds', () => {
  it('compares words without minding case or spaces, and finds them in a list', () => {
    const condition = { source: 'answer', ref: 'region', test: 'is', value: 'North ' } as const;
    expect(holds(condition, facts({ answers: { region: 'north' } }))).toBe(true);
    expect(holds(condition, facts({ answers: { region: ['south', 'NORTH'] } }))).toBe(true);
    expect(holds(condition, facts({ answers: { region: 'south' } }))).toBe(false);
  });

  it('reads an amount answer by its pence, and the budget total', () => {
    const answer = { source: 'answer', ref: 'ask', test: 'at_least', value: 500000 } as const;
    expect(holds(answer, facts({ answers: { ask: { amountMinor: 750000 } } }))).toBe(true);
    const budget = { source: 'amount', ref: '', test: 'at_most', value: 100 } as const;
    expect(holds(budget, facts({ amountMinor: 100 }))).toBe(true);
    expect(holds(budget, facts())).toBe(false);
  });

  it('tells answered from blank, and reads the funder’s own fields', () => {
    const blank = {
      source: 'grant_field',
      ref: 'theme',
      test: 'not_answered',
      value: null,
    } as const;
    expect(holds(blank, facts({ grant: { theme: '  ' } }))).toBe(true);
    const yes = { source: 'organisation_field', ref: 'local', test: 'is', value: true } as const;
    expect(holds(yes, facts({ organisation: { local: true } }))).toBe(true);
    const text = { source: 'answer', ref: 'about', test: 'includes', value: 'Youth' } as const;
    expect(holds(text, facts({ answers: { about: 'A youth club' } }))).toBe(true);
  });
});

describe('arrivalStage', () => {
  const routed = flow({
    arrival: [
      {
        id: 'big',
        when: [{ source: 'amount', ref: '', test: 'at_least', value: 1000000 }],
        to: stages.large,
      },
    ],
  });

  it('sends an application by the first rule that holds, or leaves it to the first stage', () => {
    const ids = Object.values(stages);
    expect(arrivalStage(routed, ids, facts({ amountMinor: 2000000 }))).toBe(stages.large);
    expect(arrivalStage(routed, ids, facts({ amountMinor: 10 }))).toBeUndefined();
    expect(arrivalStage(null, ids, facts())).toBeUndefined();
  });

  it('routes on the form’s own amount question in a round with no budget lines (#237)', () => {
    const byAnswer = flow({
      arrival: [
        {
          id: 'big',
          when: [{ source: 'answer', ref: 'f_amount', test: 'at_least', value: 1000000 }],
          to: stages.large,
        },
      ],
    });
    const ids = Object.values(stages);
    const asking = (amountMinor: number) => facts({ answers: { f_amount: { amountMinor } } });
    expect(arrivalStage(byAnswer, ids, asking(1500000))).toBe(stages.large);
    expect(arrivalStage(byAnswer, ids, asking(999999))).toBeUndefined();
    // The budget total is unknown without budget lines, so a rule on it never routes.
    expect(arrivalStage(routed, ids, asking(1500000))).toBeUndefined();
  });

  it('ignores a rule whose stage the round no longer has', () => {
    expect(
      arrivalStage(routed, [stages.received], facts({ amountMinor: 2000000 })),
    ).toBeUndefined();
  });
});

describe('moveRule', () => {
  const drawn = flow({
    paths: [
      { id: 'to_checks', from: stages.received, to: stages.checks },
      {
        id: 'to_panel',
        from: stages.checks,
        to: stages.panel,
        signOff: 'when',
        signOffWhen: [{ source: 'amount', ref: '', test: 'at_least', value: 2500000 }],
      },
      {
        id: 'back',
        from: 'any',
        to: stages.received,
        when: [{ source: 'answer', ref: 'reopen', test: 'is', value: true }],
      },
    ],
    actions: [{ id: 'flag', stage: stages.panel, do: 'label', label }],
  });

  it('lets a round with no flow move freely', () => {
    expect(moveRule(null, stages.received, stages.panel, facts())).toEqual({
      allowed: true,
      signOff: false,
      path: null,
    });
  });

  it('refuses a move no path joins unless the flow is open', () => {
    expect(moveRule(drawn, stages.received, stages.panel, facts())).toEqual({
      allowed: false,
      why: 'no_path',
    });
    const open = { ...drawn, open: true };
    expect(moveRule(open, stages.received, stages.panel, facts())).toMatchObject({
      allowed: true,
      signOff: false,
    });
  });

  it('asks for sign-off only when its conditions hold', () => {
    expect(
      moveRule(drawn, stages.checks, stages.panel, facts({ amountMinor: 3000000 })),
    ).toMatchObject({
      allowed: true,
      signOff: true,
    });
    expect(
      moveRule(drawn, stages.checks, stages.panel, facts({ amountMinor: 1000 })),
    ).toMatchObject({
      allowed: true,
      signOff: false,
    });
  });

  it('takes a path from any stage, and refuses it when its conditions fail', () => {
    expect(moveRule(drawn, stages.panel, stages.received, facts())).toEqual({
      allowed: false,
      why: 'conditions',
    });
    expect(
      moveRule(drawn, stages.panel, stages.received, facts({ answers: { reopen: true } })),
    ).toMatchObject({ allowed: true });
  });

  it('lists the actions for a stage and fingerprints a flow the same way each time', () => {
    expect(actionsFor(drawn, stages.panel)).toHaveLength(1);
    expect(actionsFor(drawn, stages.checks)).toHaveLength(0);
    expect(fingerprint(drawn)).toBe(fingerprint(flow(structuredClone(drawn))));
    expect(fingerprint(drawn)).not.toBe(fingerprint(null));
  });
});

describe('flowSchema', () => {
  it('refuses two paths between the same stages and a path to its own stage', () => {
    const result = flowSchema.safeParse({
      open: false,
      arrival: [],
      paths: [
        { id: 'one', from: stages.received, to: stages.checks },
        { id: 'two', from: stages.received, to: stages.checks },
        { id: 'loop', from: stages.panel, to: stages.panel },
      ],
      actions: [],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      'There is already a path between these stages',
      'A path goes to another stage',
    ]);
  });

  it('refuses an amount tested for equality and a rule with no conditions', () => {
    expect(
      flowSchema.safeParse({
        open: false,
        arrival: [{ id: 'none', when: [], to: stages.large }],
        paths: [],
        actions: [],
      }).success,
    ).toBe(false);
    expect(
      flowSchema.safeParse({
        open: false,
        arrival: [
          {
            id: 'eq',
            when: [{ source: 'amount', ref: '', test: 'is', value: 5 }],
            to: stages.large,
          },
        ],
        paths: [],
        actions: [],
      }).success,
    ).toBe(false);
  });
});
