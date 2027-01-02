// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SamePersonRecords } from './SamePersonRecords.tsx';
import type { SamePersonFound } from './SamePersonRecords.tsx';

const show = (load: () => Promise<SamePersonFound>) =>
  render(
    <SamePersonRecords
      personId="one"
      load={load}
      before="erasure"
      link={(id, name) => <a href={`/people/${id}`}>{name}</a>}
    />,
  );

const other = { id: 'two', name: 'Amara Okafor', sameEmail: true, sameName: false };

describe('SamePersonRecords', () => {
  it('names each record, says why it may be theirs, and what would be left behind', async () => {
    show(() =>
      Promise.resolve({
        records: [other, { ...other, id: 'three', sameName: true }],
        more: true,
      }),
    );
    expect(await screen.findByText('They may have another record with you')).toBeTruthy();
    expect(screen.getByText(/An erasure reaches this record only/)).toBeTruthy();
    expect(screen.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'Amara Okafor: same email address',
      'Amara Okafor: same email address and name',
    ]);
    expect(screen.getAllByRole('link')[0]?.getAttribute('href')).toBe('/people/two');
    expect(screen.getByText(/There are more than these/)).toBeTruthy();
  });

  it('says nothing when there is no other record', async () => {
    const load = vi.fn(() => Promise.resolve({ records: [], more: false }));
    const { container } = show(load);
    await vi.waitFor(() => {
      expect(load).toHaveBeenCalled();
    });
    expect(container.textContent).toBe('');
  });

  it('never passes off a failed check as no other record', async () => {
    const load = vi
      .fn<() => Promise<SamePersonFound>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ records: [other], more: false });
    show(load);
    expect(
      await screen.findByText('We could not check for other records of this person'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Amara Okafor')).toBeTruthy();
  });
});
