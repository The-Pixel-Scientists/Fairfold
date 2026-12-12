// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { homeFor } from './home.tsx';
import type { NavigationItem } from './navigation.ts';

const items: NavigationItem[] = [
  { to: '/', label: 'Programmes', permission: 'grants.programmes.manage' },
  { to: '/reviews', label: 'My reviews', permission: 'grants.reviews.score' },
  { to: '/team', label: 'Team', permission: 'platform.members.manage' },
];

describe('the funder home page', () => {
  it('keeps a member who may use the page there', () => {
    expect(homeFor({ permissions: ['grants.programmes.manage'] }, items)).toBeNull();
  });

  it('sends anyone else to the first page their roles open', () => {
    expect(
      homeFor({ permissions: ['platform.members.manage', 'grants.reviews.score'] }, items),
    ).toBe('/reviews');
  });

  it('keeps a member whom nothing opens for, so the page can say so', () => {
    expect(homeFor({ permissions: [] }, items)).toBeNull();
  });

  it('prefers a page whose main permission the member holds over one opened for a setting', () => {
    const withForms: NavigationItem[] = [
      items[0] as NavigationItem,
      {
        to: '/forms',
        label: 'Forms',
        permission: 'forms.forms.manage',
        or: ['forms.retention.manage'],
      },
      { to: '/team', label: 'Team', permission: 'platform.members.manage' },
    ];
    expect(
      homeFor({ permissions: ['forms.retention.manage', 'platform.members.manage'] }, withForms),
    ).toBe('/team');
    // With nothing else, the settings page is still somewhere to go.
    expect(homeFor({ permissions: ['forms.retention.manage'] }, withForms)).toBe('/forms');
  });
});
