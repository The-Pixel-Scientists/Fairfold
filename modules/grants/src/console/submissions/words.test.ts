// SPDX-License-Identifier: AGPL-3.0-or-later

import { parseDefinition } from '@pixel-scientists/domain/forms';
import { describe, expect, it } from 'vitest';

import { asksEligibility } from '../../contracts/index.ts';
import { eventText } from './detail/HistoryTab.tsx';
import { countOf, formatDay, nextStep } from './words.tsx';

/** A form of one section, as the engine stores it. */
function form(fields: readonly object[]) {
  const parsed = parseDefinition({ sections: [{ id: 's_one', title: 'About you', fields }] });
  if (!parsed.success) throw new Error('The test definition is not valid.');
  return parsed.data;
}

const name = { id: 'f_name', type: 'short_text', label: 'Your name', required: true };
const charity = {
  id: 'f_charity',
  type: 'yes_no',
  label: 'Is your organisation a registered charity?',
  required: true,
};

describe('nextStep', () => {
  it('says what a person has to do, from what staff can see', () => {
    expect(nextStep({ status: 'submitted', eligibility: null })).toBe('Check eligibility');
    expect(nextStep({ status: 'submitted', eligibility: 'stopped' })).toBe(
      'Check why it is not eligible',
    );
    expect(nextStep({ status: 'submitted', eligibility: 'eligible' })).toBe('Ready to move on');
  });

  it('says to assign reviewers where the page knows its stage has none', () => {
    const eligible = {
      status: 'submitted',
      eligibility: 'eligible',
      reviewersWanted: true,
    } as const;
    expect(nextStep(eligible)).toBe('Assign reviewers');
    // Eligibility and a decision still come first.
    expect(nextStep({ ...eligible, eligibility: null })).toBe('Check eligibility');
    expect(nextStep({ ...eligible, decision: { outcome: 'declined', released: false } })).toMatch(
      /^Send the decision/,
    );
  });

  it("puts a recorded decision ahead of eligibility, in the funder's own words", () => {
    const eligible = { status: 'submitted', eligibility: 'eligible' } as const;
    expect(nextStep({ ...eligible, decision: { outcome: 'accepted', released: true } })).toBe(
      'Decision sent: Accepted',
    );
    expect(
      nextStep({ ...eligible, decision: { outcome: 'declined', released: false } }, (outcome) =>
        outcome === 'declined' ? 'Not funded' : outcome,
      ),
    ).toBe('Send the decision (Not funded) to the applicant');
    expect(nextStep({ ...eligible, decision: null })).toBe('Ready to move on');
  });

  it('says nothing needs doing for a withdrawn submission, whatever its eligibility', () => {
    expect(nextStep({ status: 'withdrawn', eligibility: 'stopped' })).toBe(
      'Nothing: the applicant withdrew it',
    );
  });

  it('goes straight to the step after eligibility where the form asks no eligibility question', () => {
    const unasked = { status: 'submitted', eligibility: null, eligibilityAsked: false } as const;
    expect(nextStep(unasked)).toBe('Ready to move on');
    expect(nextStep({ ...unasked, reviewersWanted: true })).toBe('Assign reviewers');
    // Everything that outranks eligibility still does.
    expect(nextStep({ ...unasked, withApplicant: true })).toBe(
      'Wait for the applicant to send their changes',
    );
    expect(nextStep({ ...unasked, decision: { outcome: 'accepted', released: false } })).toBe(
      'Send the decision (Accepted) to the applicant',
    );
    expect(nextStep({ ...unasked, status: 'withdrawn' })).toBe(
      'Nothing: the applicant withdrew it',
    );
  });

  it('still says to check eligibility where the form asks, or the page cannot tell', () => {
    const unchecked = { status: 'submitted', eligibility: null } as const;
    expect(nextStep({ ...unchecked, eligibilityAsked: true })).toBe('Check eligibility');
    expect(nextStep({ ...unchecked, reviewersWanted: true })).toBe('Check eligibility');
  });
});

describe('asksEligibility', () => {
  it('is true only for a form with a question that can stop an applicant', () => {
    expect(asksEligibility(form([name, charity]))).toBe(false);
    expect(
      asksEligibility(
        form([
          name,
          {
            ...charity,
            eligibility: { stopWhen: false, explanation: 'We only fund registered charities.' },
          },
        ]),
      ),
    ).toBe(true);
  });
});

describe('countOf', () => {
  it('uses the singular for one only', () => {
    expect([0, 1, 2].map(countOf)).toEqual(['0 submissions', '1 submission', '2 submissions']);
  });
});

describe('formatDay', () => {
  it('writes a day as the style guide does', () => {
    expect(formatDay('2027-04-01T12:00:00.000Z')).toBe('1 April 2027');
  });
});

describe('eventText', () => {
  const at = '2027-04-01T12:00:00.000Z';
  const intake = { id: 'a', name: 'Intake' };
  const review = { id: 'b', name: 'Review' };

  it('says each kind of change', () => {
    expect(eventText({ event: 'submitted', at, by: null })).toBe('Submitted');
    expect(eventText({ event: 'withdrawn', at, by: null })).toBe('Withdrawn by the applicant');
    expect(eventText({ event: 'stage_changed', at, by: null, from: null, to: intake })).toBe(
      'Entered Intake',
    );
    expect(eventText({ event: 'stage_changed', at, by: null, from: intake, to: review })).toBe(
      'Moved from Intake to Review',
    );
  });
});
