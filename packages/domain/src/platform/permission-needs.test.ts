// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { clientReadFor, permissions, type Permission } from './access.ts';
import { allNeedsOf, DECIDING, permissionNeeds, permissionsByTool } from './permission-needs.ts';
import { changeableRoles, grantablePermissions, roles } from './roles.ts';

const ids = Object.keys(permissions) as Permission[];
const withNeeds = Object.keys(permissionNeeds) as Permission[];

describe('what each permission needs', () => {
  it('names only permissions a role can be given, and never the permission itself', () => {
    for (const id of withNeeds) {
      const needs = allNeedsOf(id);
      expect(needs, id).not.toContain(id);
      expect(new Set(needs).size, id).toBe(needs.length);
      for (const need of needs) expect(grantablePermissions, `${id} needs ${need}`).toContain(need);
    }
  });

  it('follows what a need needs in turn', () => {
    expect(allNeedsOf('people.candidates.manage')).toEqual([
      'people.vacancies.read',
      'people.candidates.read',
    ]);
    expect(allNeedsOf('platform.search.use')).toEqual([]);
  });

  it('includes the permission to read that a client needs for the same change', () => {
    for (const id of ids) {
      const read = clientReadFor(id);
      if (read === null || read === id || !grantablePermissions.includes(id)) continue;
      expect(allNeedsOf(id), id).toContain(read);
    }
  });

  // The shipped roles work as they come, so a need none of them meets would be a wrong one.
  it.each(changeableRoles)('is met by the shipped role %s', (role) => {
    const held: readonly Permission[] = roles[role].permissions;
    for (const id of held) {
      expect(
        allNeedsOf(id).filter((need) => !held.includes(need)),
        id,
      ).toEqual([]);
    }
  });

  it('asks for the permission to decide of every permission that approves', () => {
    const approving = grantablePermissions.filter((id) => /\.(approve|sign_off)$/.test(id));
    expect(approving.length).toBeGreaterThan(0);
    for (const id of approving) expect(allNeedsOf(id), id).toContain(DECIDING);
  });
});

describe('permissions by tool', () => {
  it('puts those that open a tool first, and leaves none out', () => {
    const groups = permissionsByTool(grantablePermissions);
    expect(groups.flatMap((group) => group.permissions).toSorted()).toEqual(
      [...grantablePermissions].toSorted(),
    );
    expect(new Set(groups.map(({ module }) => module)).size).toBe(groups.length);
    expect(
      permissionsByTool([
        'finance.payment_runs.approve',
        'crm.lists.manage',
        'finance.payments.read',
      ]),
    ).toEqual([
      { module: 'finance', permissions: ['finance.payments.read', 'finance.payment_runs.approve'] },
      { module: 'crm', permissions: ['crm.lists.manage'] },
    ]);
  });
});
