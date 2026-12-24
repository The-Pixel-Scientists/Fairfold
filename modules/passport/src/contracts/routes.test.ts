// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkRoute, type RouteContract } from '@pixel-scientists/domain/api';
import { permissions, roles } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import * as routes from './routes.ts';
import { askedDocumentSchema, openCodeSchema, profileRequestInputSchema } from './sharing.ts';

const all: RouteContract[] = Object.values(routes.passportRoutes);

describe('passport routes', () => {
  it('keep every route rule, and are all listed in passportRoutes', () => {
    for (const route of all) expect(checkRoute(route), route.path).toEqual([]);
    expect(new Set(all.map(({ method, path }) => `${method} ${path}`)).size).toBe(all.length);
  });

  it('are staff routes over the whole tenant or an applicant’s own, under passport permissions only', () => {
    const own = [routes.passportRoutes.getApplicantShare, routes.passportRoutes.makeApplicantCode];
    expect(all.filter((route) => route.audience === 'portal')).toEqual(own);
    for (const route of all) {
      expect(route).toMatchObject(
        route.audience === 'portal'
          ? { module: 'passport', scope: 'own_application', permission: 'passport.requests.open' }
          : { audience: 'console', module: 'passport', scope: 'tenant' },
      );
      expect(Object.keys(permissions)).toContain(route.permission);
      expect(route.permission).toMatch(/^passport\./);
    }
  });

  it('change nothing under a read permission', () => {
    for (const route of all) {
      if (route.permission?.endsWith('.read')) expect(route.method, route.path).toBe('GET');
    }
  });

  it('leave the answer to an approver, who signs in again to send a profile', () => {
    const { approveShare, refuseShare, stopConnection, allowConnection } = routes.passportRoutes;
    expect(all.filter((route) => route.permission === 'passport.shares.approve')).toEqual([
      approveShare,
      refuseShare,
      stopConnection,
      allowConnection,
    ]);
    expect(all.filter((route) => 'stepUp' in route && route.stepUp === true)).toEqual([
      approveShare,
    ]);
  });

  it('keep the two sides apart: a grants team reads what it is given and asks for more', () => {
    const passport = (role: keyof typeof roles) =>
      roles[role].permissions.filter((permission) => permission.startsWith('passport.'));
    expect(passport('programme_manager')).toEqual([
      'passport.profile.read',
      'passport.requests.manage',
      'passport.received.read',
    ]);
    expect(passport('due_diligence_officer')).toEqual([
      'passport.requests.manage',
      'passport.received.read',
    ]);
    for (const role of ['reviewer', 'analyst'] as const) {
      expect(passport(role), role).toEqual([]);
    }
    expect(passport('applicant')).toEqual(['passport.requests.open']);
  });
});

describe('a code', () => {
  it('is read however it was typed', () => {
    const typed = (code: string) => openCodeSchema.safeParse({ code });
    expect(typed(' abcde-fgh1k mn0pq-rstvw ').data?.code).toBe('ABCDEFGH1KMN0PQRSTVW');
    // Letters nobody is given read as the digits they look like.
    expect(typed('oOiIl-00000-00000-00000').data?.code).toBe('00111000000000000000');
    expect(typed('ABCDE').success).toBe(false);
    expect(typed('U'.repeat(20)).success).toBe(false);
    expect(typed('A'.repeat(61)).error?.issues[0]?.message).toContain('Enter the code');
  });
});

describe('a request', () => {
  it('asks for something, and each section once', () => {
    const input = {
      organisationId: '6a0c1fd6-6a4d-4a4d-8a7c-0f4d6d1f0b11',
      applicationId: null,
      purpose: 'Hall repairs',
      sections: ['details'],
      documents: [],
      closesOn: null,
    };
    const parse = (change: object) =>
      profileRequestInputSchema.safeParse({ ...input, ...change }).success;
    expect(parse({})).toBe(true);
    expect(parse({ sections: [] })).toBe(false);
    expect(parse({ sections: ['details', 'details'] })).toBe(false);
    expect(parse({ sections: ['everything'] })).toBe(false);
    expect(
      askedDocumentSchema.safeParse({ code: null, name: 'Travel plan', needed: false }).success,
    ).toBe(true);
  });
});
