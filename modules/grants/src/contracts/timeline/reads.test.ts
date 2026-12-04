// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, expectTypeOf, it } from 'vitest';

import { applicationSubmitted, decisionReleased } from '../events/events.ts';
import {
  timelineApplicationSchema,
  timelineDecisionSchema,
  timelineReadTerms,
  type TimelineDecision,
} from './reads.ts';

const organisationId = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';
const personId = '6d2e3f4a-5b6c-4d7e-8f80-b1c2d3e4f5a6';
const at = new Date('2026-11-02T09:30:00Z');

const application = { organisationId, applicantPersonId: personId, submittedAt: at };
const decision = { organisationId, recipientPersonId: personId, releasedAt: at };

const parses = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('timeline application', () => {
  it('accepts the ids and the time it was submitted', () => {
    expect(timelineApplicationSchema.parse(application)).toEqual(application);
  });

  it('refuses anything more, such as a status or answers', () => {
    expect(parses(timelineApplicationSchema, { ...application, status: 'submitted' })).toBe(false);
    expect(parses(timelineApplicationSchema, { ...application, answers: {} })).toBe(false);
  });

  it('refuses a draft, which has no submitted time', () => {
    expect(parses(timelineApplicationSchema, { ...application, submittedAt: null })).toBe(false);
  });
});

describe('timeline decision', () => {
  it('accepts a released decision', () => {
    expect(timelineDecisionSchema.parse(decision)).toEqual(decision);
  });

  it('refuses an outcome, an amount or a status', () => {
    expect(parses(timelineDecisionSchema, { ...decision, outcome: 'awarded' })).toBe(false);
    expect(parses(timelineDecisionSchema, { ...decision, amountMinor: '100000' })).toBe(false);
    expect(parses(timelineDecisionSchema, { ...decision, released: false })).toBe(false);
  });

  it('cannot be unreleased', () => {
    expect(parses(timelineDecisionSchema, { ...decision, releasedAt: null })).toBe(false);
    expect(parses(timelineDecisionSchema, { organisationId, recipientPersonId: personId })).toBe(
      false,
    );
    expectTypeOf<TimelineDecision['releasedAt']>().toEqualTypeOf<Date>();
    expectTypeOf<TimelineDecision>().not.toHaveProperty('outcome');
  });
});

describe('timeline read terms', () => {
  it("stand under the events' own read permission", () => {
    expect(timelineReadTerms.application.permission).toBe(applicationSubmitted.read);
    expect(timelineReadTerms.releasedDecision.permission).toBe(decisionReleased.read);
  });

  it('classify every returned field', () => {
    expect(Object.keys(timelineReadTerms.application.classification).sort()).toEqual(
      Object.keys(timelineApplicationSchema.shape).sort(),
    );
    expect(Object.keys(timelineReadTerms.releasedDecision.classification).sort()).toEqual(
      Object.keys(timelineDecisionSchema.shape).sort(),
    );
  });
});
