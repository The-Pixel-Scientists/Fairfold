// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { fellowshipsCsv } from './fellowshipsCsv.ts';

const base = {
  submissionId: '0199c3a0-0000-7000-8000-000000000001',
  title: 'Kelp, light and tides',
  programme: { id: 'p', title: 'Coastal fellowships' },
  round: { id: 'r', title: '2027 round' },
  lateBack: false,
};

describe('the fellowships file', () => {
  it('names the columns as the funder does, and says which are still to set up', () => {
    const [heading, first, second] = fellowshipsCsv(
      [
        {
          ...base,
          fellow: 'Ann Lee',
          host: 'Harbour Institute',
          cohort: '2027',
          standing: 'paused',
          startsOn: '2027-01-01',
          endsOn: '2028-12-31',
          nextReview: { dueOn: '2027-07-01', overdue: false },
        },
        {
          ...base,
          title: '',
          fellow: 'Ben Okoro',
          host: null,
          cohort: null,
          standing: null,
          startsOn: null,
          endsOn: null,
          nextReview: null,
        },
      ],
      'Scholar',
      'Host',
    ).split('\r\n');
    expect(heading).toContain('Scholar,Title,Host,Programme');
    expect(first).toContain(
      'Ann Lee,"Kelp, light and tides",Harbour Institute,Coastal fellowships,2027 round,2027,Paused,2027-01-01,2028-12-31,2027-07-01',
    );
    expect(second).toContain('Ben Okoro,,,Coastal fellowships,2027 round,,To set up,,,');
  });
});
