// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok, openedAts, SESSION } from '../platform/settings/testing.ts';
import { consoleSession, stale, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const READ = 'GET /console/field-settings';
const SAVE = 'PUT /console/field-settings';
const [opened, changed] = ['2027-01-04T09:00:00.000Z', '2027-01-04T09:05:00.000Z'];

const settings = (change: object = {}) => ({
  holdDays: 7,
  lockMinutes: 10,
  passcodeTries: 10,
  photos: true,
  kinds: [{ kind: 'assure.visit', label: 'Monitoring visits', tool: 'Due Diligence', on: true }],
  updatedAt: opened,
  ...change,
});

/** The page, where a colleague has saved `theirs` since it was opened. */
async function openAfter(theirs: object) {
  let reads = 0;
  let saves = 0;
  const sent = stubApi({
    [SESSION]: ok(consoleSession({ roles: ['tenant_admin'], modules: ['grants', 'field'] })),
    [READ]: () => ok(reads++ === 0 ? settings() : settings({ ...theirs, updatedAt: changed })),
    [SAVE]: () => (saves++ === 0 ? stale : ok(settings({ ...theirs, holdDays: 3 }))),
  });
  openConsole('/northfield/field/settings');
  const days = await screen.findByRole<HTMLInputElement>('textbox', {
    name: /Days a record stays on a phone/,
  });
  const user = userEvent.setup();
  await user.clear(days);
  await user.type(days, '3');
  await user.click(screen.getByRole('button', { name: 'Save settings' }));
  return { sent, days, user };
}

describe('the Field App settings', () => {
  it('keeps what a colleague has changed since beside what this person changed', async () => {
    const { sent } = await openAfter({ photos: false });

    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(sent.at(-1)).toMatchObject({ key: SAVE, body: { holdDays: 3, photos: false } });
    expect(openedAts('PUT')).toEqual([opened, changed]);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /add photos/ }).checked).toBe(
      false,
    );
  });

  it('asks once where both changed the same rule, then saves', async () => {
    const { days, sent, user } = await openAfter({ holdDays: 2 });

    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(days.value).toBe('3');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(sent.at(-1)).toMatchObject({ key: SAVE, body: { holdDays: 3 } });
  });
});

describe('the Field App for a role that takes nothing out', () => {
  const openAs = (permission: string) => {
    stubApi({
      [SESSION]: ok({
        ...consoleSession({ roles: ['tenant_admin'], modules: ['grants', 'field'] }),
        permissions: [permission],
      }),
    });
    openConsole('/northfield/field');
  };

  it('says what checking everyone’s work gives and no more (#1194)', async () => {
    openAs('field.sends.oversee');
    expect(
      await screen.findByText(/^Your role is for checking the work everyone sends/),
    ).toBeTruthy();
  });

  it('opens on everyone’s phones for somebody who only sets the rules (#1188)', async () => {
    openAs('field.settings.manage');
    await waitFor(() => {
      expect(window.location.pathname).toBe('/northfield/field/devices');
    });
  });
});
