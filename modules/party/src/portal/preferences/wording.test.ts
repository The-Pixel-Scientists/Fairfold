// SPDX-License-Identifier: AGPL-3.0-or-later

import { consentChannels } from '@pixel-scientists/party/contracts';
import { describe, expect, it } from 'vitest';

import { preferenceLabel } from './wording.ts';

describe('preferenceLabel', () => {
  it('says what the person would receive and how', () => {
    expect(preferenceLabel('News about future funding rounds', 'email')).toBe(
      'News about future funding rounds, by email',
    );
  });

  it('has words for every channel', () => {
    for (const channel of consentChannels) {
      expect(preferenceLabel('Our newsletter', channel)).toMatch(/^Our newsletter, by .+/);
    }
  });
});
