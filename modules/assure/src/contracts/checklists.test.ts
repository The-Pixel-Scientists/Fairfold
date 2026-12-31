// SPDX-License-Identifier: AGPL-3.0-or-later

import { messageForIssue } from '@pixel-scientists/domain/platform';
import { configDiffSchemas } from '@pixel-scientists/domain/platform/settings';
import { describe, expect, it } from 'vitest';

import {
  answerConcerns,
  asksWhenItRunsOut,
  checklistInputSchema,
  checklistResponseInputSchema,
} from './checklists.ts';
import { assureMessages } from './messages.ts';

const ID = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';
const OTHER = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f6';

const item = { id: ID, label: 'Governing document seen', kind: 'yes_no', required: true };

function firstMessage(result: { error?: { issues: object[] } }): string {
  const [issue] = result.error?.issues ?? [];
  return issue === undefined ? 'no problem' : messageForIssue(issue);
}

describe('checklists', () => {
  it('take items with stable ids, each once', () => {
    expect(checklistInputSchema.parse({ name: 'Standard checks', items: [item] })).toEqual({
      name: 'Standard checks',
      description: '',
      items: [{ ...item, help: '' }],
    });
    expect(
      firstMessage(checklistInputSchema.safeParse({ name: 'Checks', items: [item, item] })),
    ).toBe(assureMessages.listedOnce);
    expect(
      firstMessage(
        checklistInputSchema.safeParse({ name: 'Checks', items: [{ ...item, kind: 'number' }] }),
      ),
    ).toBe(assureMessages.answerKind);
  });

  it('say how many answers are No, and how many dates have run out (#1089)', () => {
    const insurance = { ...item, id: OTHER, label: 'Insurance expiry date', kind: 'date' as const };
    const items = [
      { ...item, help: '', kind: 'yes_no' as const },
      { ...insurance, help: '' },
    ];
    const said = (value: 'yes' | 'no', expires: string) =>
      answerConcerns(
        items,
        { [ID]: { kind: 'yes_no', value }, [OTHER]: { kind: 'date', value: expires } },
        '2026-12-31',
      );
    expect(said('no', '2020-03-31')).toEqual({ no: 1, ranOut: 1 });
    expect(said('yes', '2026-12-31')).toEqual({ no: 0, ranOut: 0 });
    // A day in the past is only a problem where the question is about running out.
    expect(asksWhenItRunsOut({ label: 'Date of last accounts', kind: 'date' })).toBe(false);
    expect(asksWhenItRunsOut({ label: 'Insurance valid until', kind: 'date' })).toBe(true);
  });

  it('record their changes as the assure.checklist config diff allows', () => {
    expect(
      configDiffSchemas['assure.checklist'].safeParse([
        { path: `items.${ID}.label`, from: 'Old', to: 'New' },
        { path: `items.${ID}.kind`, from: 'yes_no', to: 'date' },
      ]).success,
    ).toBe(true);
  });

  it('take answers keyed by item id, of the kind asked, with files by id only', () => {
    const answers = {
      [ID]: { kind: 'yes_no', value: 'not_applicable' },
      [OTHER]: { kind: 'file', fileIds: [ID] },
    };
    expect(checklistResponseInputSchema.parse({ versionId: ID, answers }).answers).toEqual(answers);
    for (const bad of [
      { versionId: ID, answers: { q1: { kind: 'date', value: '2026-11-11' } } },
      { versionId: ID, answers: { [ID]: { kind: 'file', fileIds: [], name: 'a.pdf' } } },
      { versionId: ID, answers: { [ID]: { kind: 'file', fileIds: [ID, ID] } } },
      { answers: {} },
    ]) {
      expect(checklistResponseInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(
      firstMessage(
        checklistResponseInputSchema.safeParse({
          versionId: ID,
          answers: { [ID]: { kind: 'yes_no', value: 'maybe' } },
        }),
      ),
    ).toBe(assureMessages.yesNo);
  });
});
