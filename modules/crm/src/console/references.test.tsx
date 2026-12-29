// SPDX-License-Identifier: AGPL-3.0-or-later

import { SessionProvider } from '@pixel-scientists/ui';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import type { ExternalReference } from '../contracts/index.ts';
import { ExternalReferences } from './ExternalReferences.tsx';
import { id, session, stubFetch } from './harness.test.tsx';

const reference = (over: Partial<ExternalReference> = {}): ExternalReference => ({
  id: id(40),
  system: 'other',
  source: 'Old grants database',
  externalId: 'ACC-1040',
  url: null,
  addedAt: '2026-11-28T10:00:00.000Z',
  ...over,
});

const path = `/console/crm/parties/${id(1)}/external-references`;

async function show(references: ExternalReference[], permissions = ['crm.records.manage']) {
  const onChanged = vi.fn();
  render(
    <SessionProvider
      load={() => Promise.resolve(session(permissions))}
      signOut={() => Promise.resolve()}
    >
      <ExternalReferences
        partyId={id(1)}
        kind="organisation"
        references={references}
        onChanged={onChanged}
      />
    </SessionProvider>,
  );
  await screen.findByRole('table');
  return onChanged;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('names the system a record came from by the name the funder gave it', async () => {
  const sent = stubFetch({ [`DELETE ${path}/${id(40)}`]: { status: 204 } });
  const onChanged = await show([
    reference(),
    reference({ id: id(41), source: null, externalId: 'X-1' }),
  ]);

  expect(screen.getByRole('rowheader', { name: 'Old grants database' })).toBeDefined();
  expect(screen.getByRole('rowheader', { name: 'Another system' })).toBeDefined();

  await userEvent.click(
    screen.getByRole('button', { name: /^Remove.*Old grants database ACC-1040$/ }),
  );
  // Nothing is removed until the member says so: an import finds the record by this id.
  const dialog = await screen.findByRole('dialog', {
    name: 'Remove the Old grants database id ACC-1040?',
  });
  expect(sent).toHaveLength(0);
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Keep the id' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Remove the id' }));

  // The record's page says it, because reading the record again draws the panel afresh.
  await waitFor(() => {
    expect(onChanged).toHaveBeenCalledExactlyOnceWith('Old grants database id ACC-1040 removed.');
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sent).toHaveLength(1);
});

it('keeps an id when the member answers "Keep the id"', async () => {
  const sent = stubFetch({ [`DELETE ${path}/${id(40)}`]: { status: 204 } });
  const onChanged = await show([reference()]);
  await userEvent.click(
    screen.getByRole('button', { name: /^Remove.*Old grants database ACC-1040$/ }),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Keep the id' }));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sent).toHaveLength(0);
  expect(onChanged).not.toHaveBeenCalled();
});

it('says in the question why an id was not removed', async () => {
  stubFetch({ [`DELETE ${path}/${id(40)}`]: { status: 500, body: {} } });
  const onChanged = await show([reference()]);
  await userEvent.click(
    screen.getByRole('button', { name: /^Remove.*Old grants database ACC-1040$/ }),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Remove the id' }));

  const dialog = await screen.findByRole('dialog');
  expect((await within(dialog).findByRole('alert')).textContent).toMatch(/Try again/);
  expect(onChanged).not.toHaveBeenCalled();
});

it('adds an id from a system the funder has named', async () => {
  const sent = stubFetch({
    [`GET ${path}`]: { status: 200, body: { references: [], sources: ['Old grants database'] } },
    [`POST ${path}`]: { status: 201, body: reference() },
  });
  const onChanged = await show([]);
  await userEvent.click(screen.getByRole('button', { name: 'Add an id' }));

  const where = screen.getByRole('combobox', { name: 'Where the id comes from' });
  await within(where).findByRole('option', { name: 'Old grants database' });
  await userEvent.selectOptions(where, 'Old grants database');
  await userEvent.type(screen.getByRole('textbox', { name: 'Id' }), 'ACC-1040');
  await userEvent.click(screen.getByRole('button', { name: 'Add the id' }));

  await waitFor(() => {
    expect(onChanged).toHaveBeenCalledExactlyOnceWith('Id added.');
  });
  expect(sent.at(-1)).toMatchObject({
    key: `POST ${path}`,
    body: { system: 'other', source: 'Old grants database', externalId: 'ACC-1040' },
  });
});

it('says which box is wrong when an id is left out', async () => {
  const sent = stubFetch({
    [`GET ${path}`]: { status: 200, body: { references: [], sources: [] } },
  });
  await show([]);
  await userEvent.click(screen.getByRole('button', { name: 'Add an id' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add the id' }));

  const box = await screen.findByRole('textbox', { name: 'Id' });
  expect(box.getAttribute('aria-invalid')).toBe('true');
  expect(screen.queryByText(/Fix the fields listed/)).toBeNull();
  expect(sent.every(({ key }) => key.startsWith('GET '))).toBe(true);
});

it('still takes an id from any other system when the names cannot be read', async () => {
  const sent = stubFetch({
    [`GET ${path}`]: { status: 500, body: {} },
    [`POST ${path}`]: { status: 201, body: reference({ source: null }) },
  });
  const onChanged = await show([]);
  await userEvent.click(screen.getByRole('button', { name: 'Add an id' }));
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Where the id comes from' }),
    'Another system',
  );
  await userEvent.type(screen.getByRole('textbox', { name: 'Id' }), 'X-1');
  await userEvent.click(screen.getByRole('button', { name: 'Add the id' }));

  await waitFor(() => {
    expect(onChanged).toHaveBeenCalledExactlyOnceWith('Id added.');
  });
  expect(sent.at(-1)?.body).toEqual({ system: 'other', externalId: 'X-1' });
});
