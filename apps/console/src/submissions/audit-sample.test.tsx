// SPDX-License-Identifier: AGPL-3.0-or-later

import { AUDIT_METHOD } from '@pixel-scientists/grants/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SESSION } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { ok, uuid } from './fixtures.ts';

setUpConsoleTests();

const SAMPLE = uuid(1);
const SUBMISSION = uuid(2);
const member = { membershipId: uuid(3), name: 'Ada Marsh' };

const sample = {
  id: SAMPLE,
  title: 'Spot checks',
  rules: { programmeId: null, decidedYear: null, minAwardMinor: null, maxAwardMinor: null },
  programmeTitle: null,
  method: AUDIT_METHOD,
  seed: 'tide',
  requested: 1,
  population: 12,
  drawnBy: member,
  drawnAt: '2026-12-08T10:00:00.000Z',
  picked: 1,
  done: 0,
  issues: 0,
  grants: [
    {
      id: uuid(4),
      position: 1,
      outcome: 'to_do',
      note: '',
      recordedBy: null,
      recordedAt: null,
      submission: {
        id: SUBMISSION,
        organisation: { id: uuid(5), name: 'Eastmere Larder' },
        programme: { id: uuid(6), title: 'Neighbourhood Fund' },
        round: { id: uuid(7), title: 'Spring' },
        awardMinor: 250000,
        currency: 'GBP',
        decidedOn: '2026-03-01',
      },
    },
  ],
};

describe('recording an audit on a sample', () => {
  it('goes to the form, says the audit was saved and goes back to the row', async () => {
    const user = userEvent.setup();
    const [pick] = sample.grants;
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants'] })),
      [`GET /console/audit-samples/${SAMPLE}`]: ok(sample),
      [`PUT /console/audit-samples/${SAMPLE}/grants/${SUBMISSION}`]: ok({
        ...sample,
        done: 1,
        grants: [{ ...pick, outcome: 'no_issues', recordedBy: member }],
      }),
    });
    openConsole(`/northfield/audits/${SAMPLE}`);

    const record = () =>
      screen.getByRole('button', { name: 'Record the audit of Eastmere Larder' });
    await user.click(await screen.findByRole('button', { name: /Record the audit/ }));
    // The form opens above the list, so the keyboard goes into it.
    const stands = screen.getByRole('combobox', { name: 'Where the audit stands' });
    await waitFor(() => {
      expect(document.activeElement).toBe(stands);
    });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(record());
    });

    await user.click(record());
    await user.click(screen.getByRole('button', { name: 'Save the audit' }));
    const said = await screen.findByText('Audit of Eastmere Larder saved.');
    expect(said.closest('[role="status"]')).not.toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(record());
    });
  });
});
