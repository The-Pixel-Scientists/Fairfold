// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { ratingByHandInputSchema } from './routes.ts';
import { ratingRuleMessages, ratingRulesInputSchema, shippedRules } from './rules.ts';

const problems = (change: object) => {
  const result = ratingRulesInputSchema.safeParse({
    checks: { ...shippedRules.checks, ...change },
    measures: shippedRules.measures,
  });
  return result.error?.issues.map(({ path, message }) => [path.join('.'), message]) ?? [];
};

describe('the rating rules', () => {
  it('take what ships', () => {
    expect(ratingRulesInputSchema.parse(shippedRules)).toEqual(shippedRules);
  });

  it('want red further from good than amber, whichever way is good', () => {
    expect(problems({ reports: { on: true, amber: 14, red: 14 } })).toEqual([
      ['checks.reports.red', ratingRuleMessages.redAfterAmber],
    ]);
    const measures = { ...shippedRules.measures, on_track: { on: true, amber: 60, red: 80 } };
    const result = ratingRulesInputSchema.safeParse({ checks: shippedRules.checks, measures });
    expect(result.error?.issues[0]).toMatchObject({
      path: ['measures', 'on_track', 'red'],
      message: ratingRuleMessages.redBelowAmber,
    });
  });

  it('want whole numbers in range, and at least one check on', () => {
    expect(problems({ risks: { on: true, amber: 10, red: 26 } })).toEqual([
      ['checks.risks.red', ratingRuleMessages.tooMuch],
    ]);
    expect(problems({ risks: { on: true, amber: 0, red: 20 } })).toEqual([
      ['checks.risks.amber', ratingRuleMessages.whole],
    ]);
    const off = Object.fromEntries(
      Object.entries(shippedRules.checks).map(([key, rule]) => [key, { ...rule, on: false }]),
    );
    expect(problems(off)).toEqual([['checks.reports.on', ratingRuleMessages.oneCheck]]);
  });

  it('refuse a check nobody knows', () => {
    expect(problems({ mood: { on: true, amber: 1, red: 2 } })).toHaveLength(1);
  });
});

describe('a rating set by hand', () => {
  it('needs a reason in words', () => {
    const set = (reason: string) =>
      ratingByHandInputSchema.safeParse({ rating: 'red', reason, until: '2026-12-31' });
    expect(set('  The lead has left.\r\nCover starts in May. ').data?.reason).toBe(
      'The lead has left.\nCover starts in May.',
    );
    expect(set('   ').success).toBe(false);
    expect(set('x'.repeat(501)).success).toBe(false);
    expect(set('Hidden\u200bcharacter').success).toBe(false);
  });
});
