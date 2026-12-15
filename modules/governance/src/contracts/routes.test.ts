// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkRoute, type RouteContract } from '@pixel-scientists/domain/api';
import { permissions, roles } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import * as routes from './routes.ts';

const governanceRoutes: RouteContract[] = Object.values(routes.governanceRoutes);

describe('governance routes', () => {
  it('keep every route rule, and are all listed in governanceRoutes', () => {
    const exported = Object.values(routes).filter(
      (value) => typeof value === 'object' && 'audience' in value,
    );
    expect(new Set(exported)).toEqual(new Set(governanceRoutes));
    for (const route of governanceRoutes) expect(checkRoute(route), route.path).toEqual([]);
  });

  it('are console routes over the whole tenant, under governance permissions only', () => {
    for (const route of governanceRoutes) {
      expect(route).toMatchObject({ audience: 'console', module: 'governance', scope: 'tenant' });
      expect(Object.keys(permissions)).toContain(route.permission);
      expect(route.permission).toMatch(/^governance\./);
    }
  });

  it('change nothing under the read permission, and read with a GET', () => {
    // Adding a task to a meeting is the one exception: whoever reads the meeting may add one
    // if they also work on tasks, which the platform's handler checks (issue 179).
    for (const route of governanceRoutes) {
      if (route === routes.addMeetingTask) continue;
      if (route.permission?.endsWith('.read')) expect(route.method).toBe('GET');
    }
  });

  it('keep the register of interests under its own two permissions', () => {
    const register = governanceRoutes.filter((route) => route.path.includes('declared-interests'));
    expect(register).toHaveLength(4);
    for (const route of register) {
      expect(route.permission).toBe(
        route.method === 'GET' ? 'governance.interests.read' : 'governance.interests.manage',
      );
    }
  });

  it('answer 201 for every POST that makes a record, each idempotent', () => {
    const creates = governanceRoutes.filter((route) => Object.hasOwn(route.responses, 201));
    expect(creates.map((route) => route.path)).toEqual([
      '/console/boards',
      '/console/board-meetings',
      '/console/board-decisions',
      '/console/delegation-rules',
      '/console/boards/:boardId/members',
      '/console/declared-interests',
    ]);
    for (const route of creates) expect(route.idempotent).toBe(true);
  });

  it('give administrators every governance permission, and no reviewer or applicant any', () => {
    const governance = (role: keyof typeof roles) =>
      roles[role].permissions.filter((permission) => permission.startsWith('governance.'));
    expect(governance('tenant_admin')).toEqual([
      'governance.records.read',
      'governance.boards.manage',
      'governance.meetings.manage',
      'governance.delegations.manage',
      'governance.interests.read',
      'governance.interests.manage',
    ]);
    expect(governance('programme_manager')).toEqual([
      'governance.records.read',
      'governance.meetings.manage',
      'governance.interests.read',
    ]);
    expect(governance('analyst')).toEqual(['governance.records.read']);
    for (const role of ['reviewer', 'applicant'] as const) {
      expect(governance(role), role).toEqual([]);
    }
  });
});
