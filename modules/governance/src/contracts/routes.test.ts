// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkRoute, type RouteContract } from '@pixel-scientists/domain/api';
import { permissions, roles } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { meetingCommentRoutes } from './comments.ts';
import { proposalRoutes } from './proposals.ts';
import { registerRoutes } from './register-routes.ts';
import * as routes from './routes.ts';
import { trusteeRoutes } from './trustee-routes.ts';

const governanceRoutes: RouteContract[] = Object.values(routes.governanceRoutes);

describe('governance routes', () => {
  it('keep every route rule, and are all listed in governanceRoutes', () => {
    const exported = [
      ...Object.values(routes).filter((value) => typeof value === 'object' && 'audience' in value),
      ...Object.values(registerRoutes),
      ...Object.values(meetingCommentRoutes),
      ...Object.values(proposalRoutes),
      ...Object.values(trusteeRoutes),
    ];
    expect(new Set(exported)).toEqual(new Set(governanceRoutes));
    for (const route of governanceRoutes) expect(checkRoute(route), route.path).toEqual([]);
  });

  it('are console routes over the whole tenant or trustee pages over their own groups, under governance permissions only', () => {
    for (const route of governanceRoutes) {
      expect(route.module).toBe('governance');
      expect(Object.keys(permissions)).toContain(route.permission);
      expect(route.permission).toMatch(/^governance\./);
      if (route.path === '/portal/board/join') {
        expect(route).toMatchObject({ audience: 'portal', scope: 'own_person' });
      } else if (route.path.startsWith('/portal/')) {
        expect(route).toMatchObject({
          audience: 'portal',
          scope: 'own_board',
          permission: 'governance.boards.attend',
        });
      } else {
        expect(route).toMatchObject({ audience: 'console', scope: 'tenant' });
      }
    }
  });

  it('change nothing under the read permission, and read with a GET', () => {
    // Whoever reads a meeting, a risk or an incident may add a task to it if they also work
    // on tasks, which the platform's handler checks (issue 179); and whoever reads a policy
    // says so themselves.
    const own: RouteContract[] = [
      routes.addMeetingTask,
      registerRoutes.addRiskTask,
      registerRoutes.addIncidentTask,
      registerRoutes.confirmPolicyRead,
    ];
    for (const route of governanceRoutes) {
      if (own.includes(route)) continue;
      if (route.permission?.endsWith('.read')) expect(route.method, route.path).toBe('GET');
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
      '/console/board-risks',
      '/console/policies',
      '/console/policy-files',
      '/console/incidents',
      '/console/board-proposals',
    ]);
    for (const route of creates) expect(route.idempotent).toBe(true);
  });

  it('give administrators every staff permission, a reviewer their own interests and the policies, and an applicant only the way to take up an invitation', () => {
    const own = ['governance.policies.read', 'governance.interests.declare'];
    const governance = (role: keyof typeof roles) =>
      roles[role].permissions.filter((permission) => permission.startsWith('governance.'));
    expect(governance('tenant_admin')).toEqual([
      'governance.records.read',
      'governance.boards.manage',
      'governance.meetings.manage',
      'governance.delegations.manage',
      'governance.interests.read',
      'governance.interests.manage',
      'governance.interests.declare',
      'governance.settings.manage',
      'governance.risks.manage',
      'governance.policies.read',
      'governance.policies.manage',
      'governance.incidents.read',
      'governance.incidents.manage',
      'governance.trustees.manage',
    ]);
    expect(governance('programme_manager')).toEqual([
      'governance.records.read',
      'governance.meetings.manage',
      'governance.interests.read',
      ...own,
      'governance.risks.manage',
      'governance.policies.manage',
    ]);
    expect(governance('analyst')).toEqual(['governance.records.read', ...own]);
    expect(governance('reviewer')).toEqual(own);
    expect(governance('trustee')).toEqual(['governance.boards.join', 'governance.boards.attend']);
    expect(governance('applicant')).toEqual(['governance.boards.join']);
  });
});
