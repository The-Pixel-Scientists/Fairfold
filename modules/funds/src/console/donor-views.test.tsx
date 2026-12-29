// SPDX-License-Identifier: AGPL-3.0-or-later

import { todayIn } from '@pixel-scientists/domain/platform';
import { SessionProvider, Router } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DonorView } from '../contracts/index.ts';
import { AWARD, COAST, donorViews, id, manager, ok, session, stubFetch } from './harness.test.tsx';
import { DonorViewPanel } from './index.ts';

const VIEW = id(80);
const page = `GET /award-funds/${AWARD}/donor-views`;
const add = `POST /award-funds/${AWARD}/donor-views`;
const remove = `POST /award-funds/${AWARD}/donor-views/${VIEW}/remove`;

const view = (overrides: Partial<DonorView> = {}): DonorView => ({
  id: VIEW,
  fund: { id: COAST, name: 'Coast fund' },
  donor: 'Tideline Trust',
  answer: 'declined',
  on: '2026-12-01',
  note: 'They would like it to go to coastal groups.',
  latest: true,
  addedBy: 'Ada Example',
  addedAt: '2026-12-01T09:00:00.000Z',
  ...overrides,
});

/** The panel as it sits on another tool's page, under a line that is always there. */
function show(signedIn: SessionData) {
  render(
    <SessionProvider load={() => Promise.resolve(signedIn)} signOut={() => Promise.resolve()}>
      <Router
        routes={[
          {
            path: '/',
            title: 'An application',
            component: () => (
              <>
                <h1>An application</h1>
                <DonorViewPanel submissionId={AWARD} />
              </>
            ),
          },
        ]}
      />
    </SessionProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('what the donor said', () => {
  it('shows nothing where nothing is recorded and no donor is asked', async () => {
    const [fund] = donorViews().funds;
    const sent = stubFetch({
      [page]: ok(donorViews({ funds: fund === undefined ? [] : [{ ...fund, asked: false }] })),
    });
    show(manager);
    expect(await screen.findByRole('heading', { name: 'An application' })).toBeTruthy();
    await waitFor(() => {
      expect(sent.to(page)).toHaveLength(1);
    });
    expect(screen.queryByRole('heading', { name: 'What the donor said' })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows what is recorded even where the donor is no longer asked, the latest marked', async () => {
    stubFetch({
      [page]: ok(
        donorViews({
          funds: [],
          views: [
            view(),
            view({ id: id(81), answer: 'suggested', on: '2026-11-01', latest: false, note: '' }),
          ],
        }),
      ),
    });
    show(session());
    const panel = within(await screen.findByRole('region', { name: 'What the donor said' }));
    const [latest, earlier] = panel.getAllByRole('listitem');
    expect(latest?.textContent).toContain('Would rather not');
    expect(latest?.textContent).toContain('Latest');
    expect(latest?.textContent).toContain('1 December 2026, recorded by Ada Example');
    expect(earlier?.textContent).toContain('Suggested it');
    expect(earlier?.textContent).not.toContain('Latest');
    // Someone who may only read has nothing to press.
    expect(panel.queryByRole('button')).toBeNull();
  });

  it('names who said it, who may no longer be the donor of the fund', async () => {
    stubFetch({
      [page]: ok(
        donorViews({
          views: [
            view(),
            view({ id: id(81), donor: 'Greta Example', on: '2025-11-01', latest: false }),
            // One whose name was erased.
            view({ id: id(82), donor: '', on: '2024-11-01', latest: false }),
          ],
        }),
      ),
    });
    show(manager);
    const panel = within(await screen.findByRole('region', { name: 'What the donor said' }));
    const [now, before, erased] = panel.getAllByRole('listitem');
    expect(now?.textContent).toContain('Coast fund (Tideline Trust)');
    expect(before?.textContent).toContain('Coast fund (Greta Example)');
    expect(before?.textContent).not.toContain('Tideline Trust');
    expect(erased?.textContent).not.toContain('(');
    expect(
      panel.getByRole('button', {
        name: /^Take out\s*what the donor said for Coast fund on 1 November 2024$/,
      }),
    ).toBeTruthy();
  });

  it('records an answer, once there is one', async () => {
    const sent = stubFetch({
      [page]: ok(donorViews()),
      [add]: ok(donorViews({ views: [view({ answer: 'agreed', note: '' })] })),
    });
    show(manager);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record what the donor said' }),
    );
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Leave out names and personal details.')).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Record it' }));
    expect(await dialog.findByRole('link', { name: 'Choose what the donor said.' })).toBeTruthy();
    expect(sent.to(add)).toHaveLength(0);
    await userEvent.selectOptions(dialog.getByLabelText('What they said'), 'agreed');
    await userEvent.click(dialog.getByRole('button', { name: 'Record it' }));
    expect(await screen.findByText('What the donor said is recorded.')).toBeTruthy();
    expect(screen.getByText('Agreed to it')).toBeTruthy();
    expect(sent.to(add)).toEqual([
      { fundId: COAST, answer: 'agreed', on: todayIn('Europe/London'), note: '' },
    ]);
  });

  it('takes one out, and says so even when it was the last', async () => {
    const sent = stubFetch({
      [page]: ok(donorViews({ funds: [], views: [view()] })),
      [remove]: ok(donorViews({ funds: [] })),
    });
    show(manager);
    await userEvent.click(
      await screen.findByRole('button', {
        name: /^Take out\s*what Tideline Trust said for Coast fund on 1 December 2026$/,
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Take it out' }));
    expect(await screen.findByText('Taken out.')).toBeTruthy();
    expect(sent.to(remove)).toHaveLength(1);
  });
});
