// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { authorityBands, holdsAuthority, pinAuthority, type CoveringRule } from './authority.ts';

const ids = {
  a: '00000000-0000-4000-8000-00000000000a',
  b: '00000000-0000-4000-8000-00000000000b',
  c: '00000000-0000-4000-8000-00000000000c',
  d: '00000000-0000-4000-8000-00000000000d',
  team: '00000000-0000-4000-8000-0000000000ee',
  board: '00000000-0000-4000-8000-0000000000ff',
};

const rule = (
  id: string,
  holderKind: CoveringRule['holderKind'],
  holder: string,
  approvers: number,
  ceilingMinor: number | null = null,
): CoveringRule => ({ id, holderKind, holder, approvers, ceilingMinor });

describe('pinAuthority', () => {
  it('keeps nothing where the organisation has no rule for the action', () => {
    expect(pinAuthority({ source: 'default' })).toBeNull();
  });

  it('says no one may approve where rules exist and none covers the amount', () => {
    expect(pinAuthority({ source: 'rules', rules: [] })).toBe('none');
  });

  it('takes the count from the narrowest rule, and holders whose rules need no more people', () => {
    const answer = {
      source: 'rules' as const,
      rules: [
        rule(ids.a, 'role', 'chief_executive', 1),
        rule(ids.b, 'team', ids.team, 2, 5_000_000),
        rule(ids.c, 'role', 'trustee', 3),
        rule(ids.d, 'board', ids.board, 1),
      ],
    };

    expect(pinAuthority(answer)).toEqual({
      rules: [ids.a, ids.b],
      approvers: 2,
      roles: ['chief_executive'],
      teams: [ids.team],
      boards: [],
    });
  });

  it('breaks a tie of ceilings by the fewest approvers', () => {
    const answer = {
      source: 'rules' as const,
      rules: [rule(ids.a, 'role', 'director', 2, 100), rule(ids.b, 'role', 'officer', 1, 100)],
    };

    expect(pinAuthority(answer)).toMatchObject({ approvers: 1, roles: ['officer'] });
  });

  it('leaves an amount only boards cover to the board', () => {
    expect(pinAuthority({ source: 'rules', rules: [rule(ids.d, 'board', ids.board, 3)] })).toEqual({
      rules: [ids.d],
      approvers: null,
      roles: [],
      teams: [],
      boards: [ids.board],
    });
  });
});

describe('authorityBands (#1154)', () => {
  const bands = (...rules: CoveringRule[]) => authorityBands({ source: 'rules', rules });

  it('says what the rules ask at each amount, as a request would be given', () => {
    expect(
      bands(
        rule(ids.a, 'role', 'chief_executive', 3),
        rule(ids.b, 'team', ids.team, 2, 5_000_000),
        rule(ids.c, 'role', 'trustee', 2, 1_000_000),
      ),
    ).toEqual([
      { upToMinor: 5_000_000, approvers: 2 },
      { upToMinor: null, approvers: 3 },
    ]);
  });

  it('leaves larger amounts to a board, stops at the last ceiling, and says nothing without rules', () => {
    expect(
      bands(
        rule(ids.b, 'team', ids.team, 2, 5_000_000),
        rule(ids.d, 'board', ids.board, 1, 9_000_000),
      ),
    ).toEqual([
      { upToMinor: 5_000_000, approvers: 2 },
      { upToMinor: 9_000_000, approvers: null },
    ]);
    expect(bands()).toEqual([]);
    expect(authorityBands({ source: 'default' })).toBeNull();
  });
});

describe('holdsAuthority', () => {
  const authority = {
    rules: [ids.a],
    approvers: 2,
    roles: ['finance_director'],
    teams: [ids.team],
    boards: [],
  };

  it('lets a holder of a role or a member of a team decide, and no one else', () => {
    expect(holdsAuthority(authority, { roles: ['finance_director'], teamIds: [] })).toBe(true);
    expect(holdsAuthority(authority, { roles: [], teamIds: [ids.team] })).toBe(true);
    expect(holdsAuthority(authority, { roles: ['tenant_admin'], teamIds: [] })).toBe(false);
  });

  it('lets anyone decide with no authority or a board’s', () => {
    const none = { roles: [], teamIds: [] };
    expect(holdsAuthority(null, none)).toBe(true);
    expect(
      holdsAuthority(
        { ...authority, approvers: null, roles: [], teams: [], boards: [ids.board] },
        none,
      ),
    ).toBe(true);
  });
});
