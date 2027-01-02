// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { crmMessages } from '../contracts/index.ts';
import { forgetNames } from './labels.tsx';
import { id, open, organisationRecord, problem, session, stubFetch } from './harness.test.tsx';

const ORG = id(1);
const OTHER = id(3);
const MERGE = id(10);
const merger = session(['crm.parties.merge']);
const reader = session([]);

const record = (kind: 'merge' | 'unmerge', recordId: string, reverses: string | null = null) => ({
  id: recordId,
  kind,
  partyKind: 'organisation',
  loserId: OTHER,
  survivorId: ORG,
  reverses,
  decidedAt: '2026-12-01T10:00:00.000Z',
  decidedBy: id(800),
  counts: {},
});

const pageApi = (records: unknown[]) => ({
  [`GET /console/crm/organisations/${ORG}`]: {
    status: 200,
    body: organisationRecord('Riverside Trust'),
  },
  [`GET /console/crm/organisations/${OTHER}`]: {
    status: 200,
    body: { state: 'merged', survivorId: ORG },
  },
  [`GET /console/crm/parties/${ORG}/timeline`]: {
    status: 200,
    body: { items: [], nextCursor: null },
  },
  [`GET /console/crm/parties/${ORG}/merges`]: { status: 200, body: { records } },
});

beforeEach(() => {
  forgetNames();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe("a record's merges", () => {
  it('shows no section for a record that was never merged', async () => {
    stubFetch(pageApi([]));
    open(`/crm/organisations/${ORG}`, merger);
    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Merges' })).toBeNull();
  });

  it('lists the merges for a reader, with nothing to undo', async () => {
    stubFetch(pageApi([record('merge', MERGE)]));
    open(`/crm/organisations/${ORG}`, reader);
    expect(await screen.findByRole('heading', { name: 'Merges' })).toBeTruthy();
    expect(screen.getByText('Merged into this record')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Undo merge/ })).toBeNull();
  });

  it('offers nothing to undo once every merge is undone', async () => {
    stubFetch(pageApi([record('unmerge', id(11), MERGE), record('merge', MERGE)]));
    open(`/crm/organisations/${ORG}`, merger);
    expect(await screen.findByText('Merge undone')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Undo merge/ })).toBeNull();
  });

  it('offers to undo every merge not undone yet, the earlier ones too', async () => {
    stubFetch(
      pageApi([
        record('merge', id(12)),
        record('unmerge', id(11), MERGE),
        record('merge', MERGE),
        record('merge', id(13)),
      ]),
    );
    open(`/crm/organisations/${ORG}`, merger);
    expect(await screen.findAllByRole('button', { name: /^Undo merge/ })).toHaveLength(2);
  });

  it('undoes a merge after asking, then says so and reads the record again', async () => {
    let reads = 0;
    const sent = stubFetch({
      ...pageApi([record('merge', MERGE)]),
      [`GET /console/crm/parties/${ORG}/merges`]: () => {
        reads += 1;
        return {
          status: 200,
          body: { records: reads === 1 ? [record('merge', MERGE)] : [] },
        };
      },
      [`POST /console/crm/merges/${MERGE}/reversal`]: {
        status: 201,
        body: record('unmerge', id(11), MERGE),
      },
    });
    open(`/crm/organisations/${ORG}`, merger);

    await userEvent.click(await screen.findByRole('button', { name: /^Undo merge/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Undo this merge' });
    // Only a person is asked about marketing.
    expect(dialog.textContent).not.toContain('marketing');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo the merge' }));

    expect(await screen.findByText('Merge undone. The other record is back.')).toBeTruthy();
    const reversal = sent.find(({ key }) => key.startsWith('POST'));
    expect(reversal?.key).toBe(`POST /console/crm/merges/${MERGE}/reversal`);
    expect(
      reversal?.headers['idempotency-key'] ?? reversal?.headers['Idempotency-Key'],
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Merges' })).toBeNull();
    });
  });

  it('shows the refusal the API gives in the dialog', async () => {
    stubFetch({
      ...pageApi([record('merge', MERGE)]),
      [`POST /console/crm/merges/${MERGE}/reversal`]: problem(409, crmMessages.unmergeDone),
    });
    open(`/crm/organisations/${ORG}`, merger);

    await userEvent.click(await screen.findByRole('button', { name: /^Undo merge/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Undo this merge' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo the merge' }));

    expect((await within(dialog).findByRole('alert')).textContent).toBe(crmMessages.unmergeDone);
  });
});
