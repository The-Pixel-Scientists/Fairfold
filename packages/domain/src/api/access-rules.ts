// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may call a route (ADR 0004, ADR 0010), as checkRoute() checks it:
//   - console and portal routes need a permission of their own module and
//     app, a scope rule of that app which the permission uses, and
//     `stepUp: true` for changes under a step-up permission;
//   - a route on a restrictable record names it as `record` and uses a reach
//     rule, and a reach rule always has its record (ADR 0037);
//   - auth and public routes have neither, and auth routes belong to the
//     platform module and state the session they need; an auth route that
//     changes MFA, email, password or SSO settings needs step-up, which only
//     a complete session can give.
// The fields are read as unknown: a cast or plain JavaScript can get past
// the types.

import {
  decides,
  permissions,
  reachScopeRules,
  restrictableRecords,
  scopeRules,
  type Permission,
  type ScopeRule,
} from '../platform/access.ts';

/**
 * The session an `auth` route needs: none (one that is present is ignored),
 * one waiting for MFA and nothing else, any (signing out and reading the
 * session only), or a complete one.
 */
export const authSessions = ['none', 'mfa_pending', 'any', 'complete'] as const;

export type AuthSession = (typeof authSessions)[number];

/** The fields of a route contract these rules read. */
interface AccessFields {
  readonly method: string;
  readonly audience: string;
  readonly module: string;
  readonly permission?: unknown;
  readonly scope?: unknown;
  readonly record?: unknown;
  readonly session?: unknown;
  readonly stepUp?: unknown;
  readonly outside?: unknown;
}

export function accessProblems(route: AccessFields): string[] {
  const { method, audience, module, permission, scope, record, session, stepUp } = route;
  const problems: string[] = [];
  if (audience === 'console' || audience === 'portal') {
    if (typeof permission !== 'string' || !Object.hasOwn(permissions, permission)) {
      return ['The permission is not in the catalogue.'];
    }
    const granted = permissions[permission as Permission];
    if (!permission.startsWith(`${module}.`)) {
      problems.push(`The permission ${permission} belongs to another module.`);
    }
    if (granted.app !== audience) {
      problems.push(`The permission ${permission} is not for the ${audience}.`);
    }
    if (typeof scope !== 'string' || !Object.hasOwn(scopeRules, scope)) {
      problems.push('The scope rule is not in the catalogue.');
    } else if (
      scopeRules[scope as ScopeRule].app !== audience ||
      !(granted.scopes as readonly string[]).includes(scope)
    ) {
      problems.push(`The scope rule ${scope} is not one ${permission} uses in the ${audience}.`);
    }
    problems.push(...recordProblems(scope, record));
    if (stepUp !== undefined && typeof stepUp !== 'boolean') {
      problems.push('stepUp is true or false.');
    }
    if ('stepUp' in granted && method !== 'GET' && stepUp !== true) {
      problems.push(`Changes under ${permission} need stepUp: true.`);
    }
    if (session !== undefined) problems.push('Only auth routes state a session.');
    problems.push(...outsideProblems(route, permission as Permission));
    return problems;
  }
  if (Object.hasOwn(route, 'outside')) {
    problems.push(`No ${audience} route is marked for API clients or agent tools.`);
  }
  if (permission !== null || scope !== null || record !== undefined) {
    problems.push(`A ${audience} route has no permission, scope or record.`);
  }
  if (stepUp !== undefined && audience !== 'auth') {
    problems.push('Only console, portal and auth routes can need step-up.');
  } else if (stepUp !== undefined && (typeof stepUp !== 'boolean' || session !== 'complete')) {
    problems.push(
      'An auth route needs step-up only as stepUp: true or false, with a complete session.',
    );
  }
  if (audience === 'auth' && module !== 'platform') {
    problems.push('An auth route belongs to the platform module.');
  }
  if (audience === 'auth' && !authSessions.some((value) => value === session)) {
    problems.push(`An auth route states the session it needs: ${authSessions.join(', ')}.`);
  }
  if (audience === 'public' && session !== undefined) {
    problems.push('Only auth routes state a session.');
  }
  return problems;
}

/** A restrictable record is reached only through a reach rule, and a reach rule only names one. */
function recordProblems(scope: unknown, record: unknown): string[] {
  const reach = (reachScopeRules as readonly unknown[]).includes(scope);
  if (record === undefined) {
    return reach ? [`The scope rule ${String(scope)} needs the record type it reaches.`] : [];
  }
  const problems: string[] = [];
  if (!(restrictableRecords as readonly unknown[]).includes(record)) {
    problems.push('The record type is not restrictable.');
  }
  if (!reach) {
    problems.push(`A restrictable record is reached only through ${reachScopeRules.join(' or ')}.`);
  }
  return problems;
}

const OUTSIDE_CEILINGS: readonly unknown[] = ['internal', 'personal'];

/** A tool's own part of its name: lower case words joined by `_`. */
export const TOOL_NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+){0,7}$/;

/**
 * The `outside` mark (ADR 0044, ADR 0048): only on a console read that needs
 * no step-up, reaches no restrictable record and sits under a permission
 * outside the rule-9 set, and always with the classification it carries.
 */
function outsideProblems(route: AccessFields, permission: Permission): string[] {
  if (!Object.hasOwn(route, 'outside')) return [];
  const { outside } = route;
  if (typeof outside !== 'object' || outside === null) {
    return ['outside is an object naming what the response carries, or left out.'];
  }
  const { carries, tool, ...rest } = outside as Record<string, unknown>;
  const problems: string[] = [];
  if (!OUTSIDE_CEILINGS.includes(carries)) {
    problems.push('outside.carries is internal or personal: special category data never leaves.');
  }
  if (tool !== undefined && (typeof tool !== 'string' || !TOOL_NAME.test(tool))) {
    problems.push(
      'outside.tool is the tool\'s name, as lower case words joined by "_", or left out.',
    );
  }
  if (Object.keys(rest).length > 0) problems.push('outside takes only carries and tool.');
  if (route.audience !== 'console' || route.method !== 'GET') {
    problems.push('Only a console GET route is marked for API clients or agent tools.');
  }
  if (decides(permission)) {
    problems.push(
      `${permission} decides or changes access, so its routes are never marked outside.`,
    );
  }
  if ('stepUp' in permissions[permission] || route.stepUp === true) {
    problems.push(
      'A route that needs step-up is never marked outside: no client or agent can step up.',
    );
  }
  if (route.record !== undefined) {
    problems.push('A route on a restrictable record is never marked outside.');
  }
  return problems;
}
