// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { accessProblems, authSessions } from './access-rules.ts';

/** Access fields that keep every rule; each test breaks one. */
const member = {
  method: 'PATCH',
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
};

const auth = {
  method: 'POST',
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

describe('accessProblems for the outside mark (ADR 0044, ADR 0048)', () => {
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

  it('refuses the mark on a change, whatever it is under', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(problemsWith({ ...read, method, outside: { carries: 'internal' } }), method).toContain(
        'Only a console GET route is marked for API clients or agent tools.',
      );
    }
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
      'Only a console GET route is marked for API clients or agent tools.',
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
