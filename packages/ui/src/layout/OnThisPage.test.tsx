// SPDX-License-Identifier: AGPL-3.0-or-later

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { OnThisPage } from './OnThisPage.tsx';
import { Panel } from './Panel.tsx';

const Page = ({ titles }: { titles: readonly string[] }) => (
  <OnThisPage>
    {titles.map((title) => (
      <Panel key={title} title={title}>
        <p>About {title}</p>
      </Panel>
    ))}
  </OnThisPage>
);

const five = ['Details', 'Contacts', 'Grants', 'Applications', 'Timeline'];
const links = () =>
  within(screen.getByRole('navigation', { name: 'On this page' }))
    .getAllByRole('link')
    .map((link) => link.textContent);

describe('OnThisPage', () => {
  it('links to each section in order, and to one that shows later', async () => {
    const { rerender } = render(<Page titles={five} />);
    expect(links()).toEqual(five);

    rerender(<Page titles={[...five.slice(0, 3), 'Payments made', ...five.slice(3)]} />);
    await waitFor(() => {
      expect(links()).toEqual([
        'Details',
        'Contacts',
        'Grants',
        'Payments made',
        'Applications',
        'Timeline',
      ]);
    });
  });

  it('takes focus to the section and leaves the address alone', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const before = window.location.href;
    render(<Page titles={five} />);

    await userEvent.setup().click(screen.getByRole('link', { name: 'Applications' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Applications' }));
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(before);
  });

  it('says nothing on a page short enough to scroll', () => {
    render(<Page titles={five.slice(0, 3)} />);
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
