// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo's references ask the questions that ship. A seed file may not
// import a module's contracts, so it copies them out, and this compares them.

import { shippedReferenceQuestions } from '@pixel-scientists/grants/contracts';
import { describe, expect, it } from 'vitest';

import { REFERENCE_QUESTIONS } from '../../../../packages/db/seed/scenarios/demo/references.ts';

describe('the demo’s references', () => {
  it('ask the questions that ship', () => {
    expect(REFERENCE_QUESTIONS).toEqual(shippedReferenceQuestions);
  });
});
