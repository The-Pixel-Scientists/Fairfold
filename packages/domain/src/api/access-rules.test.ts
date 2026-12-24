// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { decides, permissions } from '../platform/access.ts';
import {
  accessProblems,
  authSessions,
  neverProposed,
  proposablePermissions,
} from './access-rules.ts';

/** Access fields that keep every rule; each test breaks one. */
const member = {
  method: 'PATCH',
  path: '/console/programmes/:programmeId',
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
};

const auth = {
  method: 'POST',
  path: '/auth/sign-out',
  audience: 'auth',
  module: 'platform',
  permission: null,
  scope: null,
  session: 'any',
};

function problemsWith(change: Record<string, unknown>, base: object = member): string[] {
  return accessProblems({ ...member, ...base, ...change });
}

describe('accessProblems for console and portal routes', () => {
  it('passes a permission of the route module and app with a scope it uses', () => {
    expect(accessProblems(member)).toEqual([]);
  });

  it('needs a known permission of the route module and app, and a known scope', () => {
    for (const change of [
      { permission: 'grants.everything.do' },
      { permission: 'party.records.read' },
      { permission: 'grants.applications.apply' },
      { permission: null },
      { permission: 'toString' },
      { scope: 'everyone' },
      { scope: 'toString' },
      { scope: null },
      { session: 'none' },
    ]) {
      expect(problemsWith(change)).not.toEqual([]);
    }
  });

  it('needs a scope rule of the route app that the permission uses', () => {
    expect(problemsWith({ scope: 'own_application' })).not.toEqual([]);
    expect(problemsWith({ scope: 'assigned_review' })).not.toEqual([]);
    const score = { permission: 'grants.reviews.score', scope: 'tenant' };
    expect(problemsWith(score)).not.toEqual([]);
    expect(problemsWith({ ...score, scope: 'assigned_review' })).toEqual([]);
    const portal = { audience: 'portal', permission: 'grants.applications.apply', scope: 'tenant' };
    expect(problemsWith(portal)).not.toEqual([]);
    expect(problemsWith({ ...portal, scope: 'own_application' })).toEqual([]);
  });

  it('needs stepUp: true for changes under a step-up permission, and a boolean always', () => {
    const release = { method: 'POST', permission: 'grants.decisions.release' };
    expect(problemsWith(release)).toEqual([
      'Changes under grants.decisions.release need stepUp: true.',
    ]);
    expect(problemsWith({ ...release, stepUp: false })).not.toEqual([]);
    expect(problemsWith({ ...release, stepUp: true })).toEqual([]);
    expect(problemsWith({ ...release, method: 'GET' })).toEqual([]);
    const members = { method: 'DELETE', permission: 'platform.members.manage', module: 'platform' };
    expect(problemsWith(members)).not.toEqual([]);
    for (const stepUp of ['yes', 1, null]) {
      expect(problemsWith({ ...release, stepUp })).toContain('stepUp is true or false.');
    }
  });
});

describe('accessProblems for restrictable records (ADR 0037)', () => {
  it('needs the record type with a reach rule', () => {
    for (const scope of ['reachable', 'caseload']) {
      expect(problemsWith({ scope })).toContain(
        `The scope rule ${scope} needs the record type it reaches.`,
      );
    }
  });

  it('reaches a restrictable record only through a reach rule, and only one a module declares', () => {
    expect(problemsWith({ record: 'cases.case' })).toEqual([
      'A restrictable record is reached only through reachable or caseload.',
    ]);
    expect(problemsWith({ record: 'cases.client' })).toContain(
      'The record type is not restrictable.',
    );
    expect(problemsWith({ record: 'toString' })).toContain('The record type is not restrictable.');
  });

  it('gives auth and public routes no record', () => {
    expect(problemsWith({ record: 'cases.case' }, auth)).not.toEqual([]);
    const publicRoute = { audience: 'public', session: undefined, record: 'cases.case' };
    expect(problemsWith(publicRoute, auth)).toEqual([
      'A public route has no permission, scope or record.',
    ]);
  });
});

describe('accessProblems for auth and public routes', () => {
  it('passes each session an auth route can need', () => {
    for (const session of authSessions) expect(problemsWith({ session }, auth)).toEqual([]);
  });

  it('gives them no permission, scope or step-up, and only auth routes a session', () => {
    for (const change of [
      { permission: 'platform.settings.manage' },
      { scope: 'tenant' },
      { session: 'sometimes' },
      { session: undefined },
      { stepUp: true },
      { stepUp: false },
      { module: 'grants' },
    ]) {
      expect(problemsWith(change, auth)).not.toEqual([]);
    }
    const publicRoute = { audience: 'public' };
    expect(problemsWith(publicRoute, auth)).toEqual(['Only auth routes state a session.']);
    expect(problemsWith({ ...publicRoute, session: undefined }, auth)).toEqual([]);
  });

  it('let an auth route need step-up only with a complete session', () => {
    expect(problemsWith({ session: 'complete', stepUp: true }, auth)).toEqual([]);
    expect(problemsWith({ session: 'complete', stepUp: false }, auth)).toEqual([]);
    for (const session of authSessions.filter((value) => value !== 'complete')) {
      expect(problemsWith({ session, stepUp: true }, auth), session).toEqual([
        'An auth route needs step-up only as stepUp: true or false, with a complete session.',
      ]);
    }
    for (const stepUp of ['yes', 1, null]) {
      expect(problemsWith({ session: 'complete', stepUp }, auth)).not.toEqual([]);
    }
    const publicRoute = { audience: 'public', session: undefined, stepUp: true };
    expect(problemsWith(publicRoute, auth)).toEqual([
      'Only console, portal and auth routes can need step-up.',
    ]);
  });
});

describe('accessProblems for the outside mark (ADR 0044, ADR 0048, ADR 0066)', () => {
  const read = { method: 'GET', permission: 'grants.applications.read' };

  it('passes a console read that says what it carries, with or without the tool mark', () => {
    for (const outside of [
      { carries: 'internal' },
      { carries: 'personal' },
      { carries: 'internal', tool: 'list_things' },
    ]) {
      expect(problemsWith({ ...read, outside }), JSON.stringify(outside)).toEqual([]);
    }
  });

  it('refuses a mark that does not say what it carries, or carries special category data', () => {
    for (const outside of [
      true,
      null,
      {},
      { carries: 'special_category' },
      { carries: 'public' },
      { carries: 'internal', tool: false },
      { carries: 'internal', client: true },
    ]) {
      expect(problemsWith({ ...read, outside }), JSON.stringify(outside)).not.toEqual([]);
    }
  });

  const change = { method: 'POST', module: 'crm', permission: 'crm.records.manage' };
  const internal = { carries: 'internal' };

  it('passes a change only under a permission the catalogue marks for changes', () => {
    for (const method of ['POST', 'PUT', 'PATCH']) {
      expect(problemsWith({ ...change, method, outside: internal }), method).toEqual([]);
      expect(problemsWith({ ...read, method, outside: internal }), method).toContain(
        "grants.applications.read is not marked for an API client's changes.",
      );
    }
  });

  it('refuses the mark on a DELETE, so nothing outside removes a record', () => {
    expect(problemsWith({ ...change, method: 'DELETE', outside: internal })).toContain(
      'Only a console GET, POST, PUT or PATCH route is marked outside.',
    );
  });

  it('refuses an agent tool on anything but a GET', () => {
    const outside = { carries: 'internal', tool: 'change_thing' };
    expect(problemsWith({ ...change, outside })).toContain(
      'Only a GET route is wrapped by an agent tool.',
    );
  });

  it('passes a POST that says it only looks something up, and refuses that of anything else', () => {
    const outside = { carries: 'internal', reads: true };
    const refusal = 'outside.reads is true, on a POST that looks something up and creates nothing.';
    expect(problemsWith({ ...read, method: 'POST', outside })).toEqual([]);
    expect(problemsWith({ ...read, outside })).toContain(refusal);
    expect(problemsWith({ ...change, method: 'PUT', outside })).toContain(refusal);
    expect(problemsWith({ ...change, outside, responses: { 201: {} } })).toContain(refusal);
    expect(problemsWith({ ...change, outside: { ...internal, reads: false } })).toContain(refusal);
  });

  it('refuses the mark under every permission that decides or changes access, and every one that needs step-up', () => {
    for (const permission of [
      'grants.decisions.record',
      'grants.decisions.release',
      'grants.monitoring.disclose',
    ]) {
      expect(
        problemsWith({
          method: 'GET',
          permission,
          outside: { carries: 'internal', tool: 'read_thing' },
        }),
        permission,
      ).not.toEqual([]);
    }
    expect(problemsWith({ ...read, stepUp: true, outside: { carries: 'internal' } })).toContain(
      'A route that needs step-up is never marked outside: no client or agent can step up.',
    );
  });

  it('refuses the mark on portal, auth and public routes', () => {
    const outside = { carries: 'internal' };
    const portal = {
      method: 'GET',
      audience: 'portal',
      permission: 'grants.applications.apply',
      scope: 'own_application',
      outside,
    };
    expect(problemsWith(portal)).toContain(
      'Only a console GET, POST, PUT or PATCH route is marked outside.',
    );
    expect(problemsWith({ method: 'GET', outside }, auth)).toContain(
      'No auth route is marked for API clients or agent tools.',
    );
    const open = { audience: 'public', session: undefined, method: 'GET', outside };
    expect(problemsWith(open, auth)).toContain(
      'No public route is marked for API clients or agent tools.',
    );
  });
});

describe('the changes an agent may propose (ADR 0082)', () => {
  const proposes = {
    carries: 'internal',
    tool: 'application_labels',
    title: "Change an application's labels",
    change: z.strictObject({ add: z.array(z.string()).optional() }),
    fields: { labels: 'Labels' },
  };
  const proposed = {
    ...member,
    path: '/console/submissions/:submissionId/labels',
    permission: 'grants.applications.triage',
    proposes,
  };

  it('are console changes open across the tenant, under a permission that decides nothing', () => {
    expect(problemsWith({}, proposed)).toEqual([]);
    expect(problemsWith({ method: 'POST' }, proposed)).toEqual([]);
    for (const [broken, change] of [
      ['a read', { method: 'GET' }],
      ['a deletion', { method: 'DELETE' }],
      ['one that needs step-up', { stepUp: true }],
      ['one on a record some members may not reach', { scope: 'assigned' }],
      ['a decision', { permission: 'grants.decisions.record' }],
      ['a release', { permission: 'grants.decisions.release' }],
      ['a payment', { permission: 'grants.payments.request' }],
      ['a score', { permission: 'grants.reviews.score' }],
      ['a file to download', { permission: 'grants.data.export' }],
      ['a round', { permission: 'grants.programmes.manage' }],
    ] as const) {
      expect(problemsWith(change, proposed), broken).not.toEqual([]);
    }
  });

  it('sit under a short list of permissions, none of which decides or needs step-up', () => {
    expect(proposablePermissions).toEqual([
      'party.records.manage',
      'crm.records.manage',
      'grants.applications.triage',
      'assure.visits.manage',
    ]);
    for (const permission of proposablePermissions) {
      expect(decides(permission), permission).toBe(false);
      expect(permissions[permission], permission).not.toHaveProperty('stepUp');
    }
  });

  it('are never in the modules that hold access, money, rights or cases, whatever the route says', () => {
    expect([...neverProposed].sort()).toEqual([
      'assist',
      'cases',
      'connect',
      'finance',
      'people',
      'platform',
      'privacy',
    ]);
    for (const module of neverProposed) {
      expect(problemsWith({ module }, proposed), module).toContain(
        `No agent proposes a change in ${module}.`,
      );
    }
  });

  it('say what they carry, what they are and each part a person is shown', () => {
    for (const broken of [
      null,
      'labels',
      { ...proposes, carries: 'special_category' },
      { ...proposes, tool: 'Application labels' },
      { ...proposes, title: ' ' },
      { ...proposes, change: z.string() },
      { ...proposes, change: z.strictObject({}) },
      { ...proposes, change: z.strictObject({ submissionId: z.string() }) },
      { ...proposes, change: z.strictObject({ reason: z.string() }) },
      { ...proposes, fields: {} },
      { ...proposes, fields: { labels: '' } },
      { ...proposes, also: true },
    ]) {
      expect(problemsWith({ proposes: broken }, proposed), JSON.stringify(broken)).not.toEqual([]);
    }
  });
});
