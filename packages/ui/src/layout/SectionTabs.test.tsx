// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { renderRouter, setUpRouterTests } from '../../test/routerTesting.tsx';
import { Router } from '../router/index.ts';
import { SectionTabs } from './SectionTabs.tsx';

setUpRouterTests();

const sections = [
  { to: '/funds', label: 'Overview' },
  { to: '/funds/budgets', label: 'Budgets' },
  { to: '/funds/awards?show=all', label: 'Awards' },
];

function renderAt(path: string, shown = sections): void {
  const component = () => <SectionTabs label="Fund sections" sections={shown} />;
  renderRouter(
    path,
    <Router
      routes={['/funds', '/funds/budgets', '/funds/awards'].map((route) => ({
        path: route,
        title: 'Page',
        component,
      }))}
    />,
  );
}

const current = () =>
  within(screen.getByRole('navigation', { name: 'Fund sections' }))
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent);

describe('SectionTabs', () => {
  it('links to each section and marks the open one alone', () => {
    renderAt('/funds/budgets');
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Overview',
      'Budgets',
      'Awards',
    ]);
    expect(current()).toEqual(['Budgets']);
  });

  it('marks a section whatever its list is filtered by', () => {
    renderAt('/funds/awards?show=late');
    expect(current()).toEqual(['Awards']);
  });

  it('marks the section it is told is open where all share one path', () => {
    renderRouter(
      '/funds?view=lists',
      <Router
        routes={[
          {
            path: '/funds',
            title: 'Page',
            component: () => (
              <SectionTabs
                label="Fund sections"
                sections={[
                  { to: '/funds?view=home', label: 'Home' },
                  { to: '/funds?view=lists', label: 'Lists' },
                ]}
                current="/funds?view=lists"
              />
            ),
          },
        ]}
      />,
    );
    expect(current()).toEqual(['Lists']);
  });

  it('goes to the section', async () => {
    renderAt('/funds');
    await userEvent.click(screen.getByRole('link', { name: 'Budgets' }));
    expect(window.location.pathname).toBe('/funds/budgets');
    expect(current()).toEqual(['Budgets']);
  });

  it('shows nothing to someone who may open one section only', () => {
    renderAt('/funds', sections.slice(0, 1));
    expect(screen.queryByRole('navigation', { name: 'Fund sections' })).toBeNull();
  });
});
