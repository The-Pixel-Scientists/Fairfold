// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Role, ReadyModuleId } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { consoleSession } from '../../testing/api.ts';
import { addressFor, findableWords, reviewerKindsToCover, searchKinds } from './addresses.ts';

const id = '3f6c1a52-8d0e-4b7a-9c21-5e4d3b2a1f00';
const session = consoleSession({ modules: ['grants', 'crm'] });

describe('search addresses', () => {
  it('gives every kind a reviewer reaches an address', () => {
    for (const kind of reviewerKindsToCover) expect(searchKinds).toHaveProperty([kind]);
  });

  it('opens each kind at an address that holds its id only', () => {
    expect(addressFor(session, 'grants.application', id)).toBe(`/submissions/${id}`);
    expect(addressFor(session, 'grants.award', id)).toBe(`/grants/${id}`);
    expect(addressFor(session, 'party.organisation', id)).toBe(`/crm/organisations/${id}`);
    expect(addressFor(session, 'party.person', id)).toBe(`/crm/people/${id}`);
  });

  it('has no address for a kind it does not know, so its results are not shown', () => {
    expect(addressFor(session, 'made.up', id)).toBeNull();
    expect(addressFor(session, 'toString', id)).toBeNull();
  });

  it('opens a record of each tool that has its own', () => {
    expect(addressFor(session, 'finder.bid', id)).toBe(`/bid-manager/bids/${id}`);
    expect(addressFor(session, 'finder.funder', id)).toBe(`/bid-manager/funders/${id}`);
    expect(addressFor(session, 'funds.fund', id)).toBe(`/funds/${id}`);
    expect(addressFor(session, 'dca.project', id)).toBe(`/activities/projects/${id}`);
    expect(addressFor(session, 'fundraising.campaign', id)).toBe(`/fundraising/campaigns/${id}`);
    expect(addressFor(session, 'volunteers.role', id)).toBe(`/volunteers/roles/${id}`);
    expect(addressFor(session, 'people.vacancy', id)).toBe(`/recruitment/vacancies/${id}`);
  });

  it('says what a member can find, and nothing for one whose roles and tools give them nothing', () => {
    const everything = ['grants', 'crm', 'finder', 'funds', 'volunteers', 'people'] as const;
    const as = (role: Role, modules: readonly ReadyModuleId[] = everything) =>
      findableWords(consoleSession({ modules, roles: [role] }));
    expect(as('bid_manager')).toBe('Bids and funders');
    expect(as('recruiter')).toBe('Organisations, people and vacancies');
    expect(as('bid_manager', ['grants'])).toBe('');
    expect(as('case_worker')).toBe('');
    expect(as('reviewer')).toBe('');
  });

  it('has none for an organisation or a person where the member could not open the record', () => {
    const off = consoleSession({ modules: ['grants'] });
    const notAllowed = consoleSession({ modules: ['grants', 'crm'], roles: ['reviewer'] });
    for (const kind of ['party.organisation', 'party.person']) {
      expect(addressFor(off, kind, id)).toBeNull();
      expect(addressFor(notAllowed, kind, id)).toBeNull();
    }
  });
});
