// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { navigationPageKeys, placedLayout, defaultLayout } from '@pixel-scientists/domain/platform';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stale, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, heading, ok } from './testing.ts';

setUpConsoleTests();

const MENU = 'GET /console/settings/navigation';
const SAVE = 'PUT /console/settings/navigation';
const shipped = placedLayout(defaultLayout);

const box = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name });

async function openMenu(handlers: Record<string, Parameters<typeof stubApi>[0][string]> = {}) {
  const sent = stubApi({ [SESSION]: ok(administrator()), [MENU]: ok(shipped), ...handlers });
  openConsole('/northfield/settings/menu');
  await heading('Menu');
  await screen.findByRole('textbox', { name: 'Section 1 name' });
  return sent;
}

describe('the menu settings page', { timeout: 20_000 }, () => {
  it('shows the shipped sections with their names as placeholders, and where each page sits', async () => {
    await openMenu();

    expect(box('Section 1 name').value).toBe('');
    expect(box('Section 1 name').placeholder).toBe('Grant-making');
    expect(box('Section 5 name').placeholder).toBe('Administration');
    expect(select('Submissions').value).toBe('grant_making');
    expect(select('Settings').value).toBe('admin');
    expect(
      within(screen.getByRole('navigation', { name: 'Settings' }))
        .getByRole('link', { name: 'Menu' })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('renames a section, moves it to the top, moves a page into it, and sends the whole layout', async () => {
    const user = userEvent.setup();
    const sent = await openMenu({ [SAVE]: (body) => ok(body) });

    await user.type(box('Section 5 name'), 'Ops');
    for (let step = 0; step < 4; step += 1) {
      await user.click(screen.getByRole('button', { name: /^Move up Ops$/ }));
    }
    await user.selectOptions(select('Payments'), 'admin');
    await user.click(screen.getByRole('button', { name: 'Save menu' }));

    expect(await screen.findByText('Menu saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === SAVE)?.body as {
      sections: { key: string; name: string | null }[];
      pages: { page: string; section: string }[];
    };
    expect(body.sections[0]).toEqual({ key: 'admin', name: 'Ops' });
    expect(body.sections[1]).toEqual({ key: 'grant_making', name: null });
    expect(body.pages).toHaveLength(navigationPageKeys.length);
    expect(body.pages.find(({ page }) => page === 'payments')?.section).toBe('admin');
  });

  it('adds a section of the funder’s own and removes one, moving its pages to the first', async () => {
    const user = userEvent.setup();
    const sent = await openMenu({ [SAVE]: (body) => ok(body) });

    await user.click(screen.getByRole('button', { name: 'Add a section' }));
    await user.type(box('Section 6 name'), 'Money');
    await user.selectOptions(select('Commitments'), 'section_1');
    await user.click(screen.getByRole('button', { name: 'Remove Insight' }));
    await user.click(screen.getByRole('button', { name: 'Save menu' }));

    expect(await screen.findByText('Menu saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === SAVE)?.body as {
      sections: { key: string; name: string | null }[];
      pages: { page: string; section: string }[];
    };
    expect(body.sections.map(({ key }) => key)).toEqual([
      'grant_making',
      'relationships',
      'running',
      'admin',
      'section_1',
    ]);
    expect(body.sections.at(-1)?.name).toBe('Money');
    expect(body.pages.find(({ page }) => page === 'commitments')?.section).toBe('section_1');
    expect(body.pages.find(({ page }) => page === 'impact')?.section).toBe('grant_making');
  });

  it('keeps a menu a colleague has changed since until the admin saves again', async () => {
    const user = userEvent.setup();
    const at = (time: string, name: string | null) =>
      ok({
        ...shipped,
        sections: shipped.sections.map((section) =>
          section.key === 'admin' ? { ...section, name } : section,
        ),
        updatedAt: `2027-01-04T${time}:00.000Z`,
      });
    let reads = 0;
    let saves = 0;
    const sent = await openMenu({
      [MENU]: () => (reads++ === 0 ? at('09:00', null) : at('09:05', 'Office')),
      [SAVE]: (body) => (saves++ === 0 ? stale : ok(body)),
    });

    await user.type(box('Section 5 name'), 'Ops');
    await user.click(screen.getByRole('button', { name: 'Save menu' }));

    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(box('Section 5 name').value).toBe('Ops');
    expect(sent.filter(({ key }) => key === SAVE)).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Save menu' }));
    expect(await screen.findByText('Menu saved.')).toBeTruthy();
    expect(JSON.stringify(sent.at(-2))).toContain('"name":"Ops"');
  });
});
