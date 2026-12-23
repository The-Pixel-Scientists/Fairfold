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

import { z } from 'zod';

import {
  clientReadFor,
  decides,
  permissions,
  reachScopeRules,
  restrictableRecords,
  scopeRules,
  type Permission,
  type ScopeRule,
} from '../platform/access.ts';
import type { ModuleId } from '../platform/modules.ts';

/**
 * The session an `auth` route needs: none (one that is present is ignored),
 * one waiting for MFA and nothing else, any (signing out and reading the
 * session only), or a complete one.
 */
export const authSessions = ['none', 'mfa_pending', 'any', 'complete'] as const;

export type AuthSession = (typeof authSessions)[number];

/** The fields of a route contract these rules read. */
interface AccessFields {
  readonly path: string;
  readonly method: string;
  readonly audience: string;
  readonly module: string;
  readonly permission?: unknown;
  readonly scope?: unknown;
  readonly record?: unknown;
  readonly session?: unknown;
  readonly stepUp?: unknown;
  readonly outside?: unknown;
  readonly responses?: Readonly<Record<number, unknown>>;
  readonly proposes?: unknown;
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
    problems.push(
      ...outsideProblems(route, permission as Permission),
      ...proposesProblems(route, permission as Permission),
    );
    return problems;
  }
  if (Object.hasOwn(route, 'outside')) {
    problems.push(`No ${audience} route is marked for API clients or agent tools.`);
  }
  if (Object.hasOwn(route, 'proposes')) {
    problems.push(`No agent proposes a change through a route of the ${audience} audience.`);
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

/** What a client's change is sent with. A `DELETE` is never marked: a client removes nothing. */
export const CHANGE_METHODS: readonly string[] = ['POST', 'PUT', 'PATCH'];

/** A tool's own part of its name: lower case words joined by `_`. */
export const TOOL_NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+){0,7}$/;

/**
 * The `outside` mark (ADR 0044, ADR 0048, ADR 0066): only on a console route
 * that needs no step-up, reaches no restrictable record and sits under a
 * permission outside the rule-9 set, and always with the classification it
 * carries. A route that creates or changes a record is marked for API
 * clients alone, never for an agent tool, and only under a permission the
 * catalogue marks for a client's changes. A `POST` that only looks something
 * up, because what it looks for may not stand in a URL, says `reads: true`
 * and is a read. Nothing outside removes a record.
 */
function outsideProblems(route: AccessFields, permission: Permission): string[] {
  if (!Object.hasOwn(route, 'outside')) return [];
  const { outside } = route;
  if (typeof outside !== 'object' || outside === null) {
    return ['outside is an object naming what the response carries, or left out.'];
  }
  const { carries, tool, reads, ...rest } = outside as Record<string, unknown>;
  const lookup = route.method === 'POST' && reads === true;
  const change = !lookup && CHANGE_METHODS.includes(route.method);
  const problems: string[] = [];
  if (!OUTSIDE_CEILINGS.includes(carries)) {
    problems.push('outside.carries is internal or personal: special category data never leaves.');
  }
  if (tool !== undefined && (typeof tool !== 'string' || !TOOL_NAME.test(tool))) {
    problems.push(
      'outside.tool is the tool\'s name, as lower case words joined by "_", or left out.',
    );
  }
  if (reads !== undefined && (!lookup || Object.hasOwn(route.responses ?? {}, 201))) {
    problems.push('outside.reads is true, on a POST that looks something up and creates nothing.');
  }
  if (Object.keys(rest).length > 0) problems.push('outside takes only carries, tool and reads.');
  if (route.audience !== 'console' || (route.method !== 'GET' && !lookup && !change)) {
    problems.push('Only a console GET, POST, PUT or PATCH route is marked outside.');
  }
  if (route.method !== 'GET' && tool !== undefined) {
    problems.push('Only a GET route is wrapped by an agent tool.');
  }
  if (change && clientReadFor(permission) === null) {
    problems.push(`${permission} is not marked for an API client's changes.`);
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

/**
 * The modules no agent ever proposes a change in, whatever a route says (ADR
 * 0048, ADR 0082): who may do what and how the suite is set up, people's
 * rights over their data, money, recruitment, and people's own cases.
 */
export const neverProposed = [
  'platform',
  'privacy',
  'finance',
  'connect',
  'people',
  'cases',
  'assist',
] as const satisfies readonly ModuleId[];

/**
 * The permissions an agent may propose a change under (ADR 0082): keeping a
 * record straight, and nothing that awards, scores, pays, releases, exports
 * or sends. A permission joins this list in the change that needs it, so
 * that marking a route is never enough by itself.
 */
export const proposablePermissions = [
  'party.records.manage',
  'crm.records.manage',
  'grants.applications.triage',
  'assure.visits.manage',
] as const satisfies readonly Permission[];

/** The argument every proposing tool takes beside its change: why. */
export const PROPOSAL_REASON = 'reason';

/**
 * The `proposes` mark (ADR 0082): only on a console change that needs no
 * step-up, reaches no restrictable record, is open across the tenant and
 * sits under one of the permissions above, in a module where a proposal is
 * allowed at all.
 */
function proposesProblems(route: AccessFields, permission: Permission): string[] {
  if (!Object.hasOwn(route, 'proposes')) return [];
  const { proposes } = route;
  if (typeof proposes !== 'object' || proposes === null) {
    return ['proposes is an object naming the tool, or left out.'];
  }
  const { carries, tool, title, change, fields, ...rest } = proposes as Record<string, unknown>;
  const problems: string[] = [];
  if (!OUTSIDE_CEILINGS.includes(carries)) {
    problems.push('proposes.carries is internal or personal: special category data never leaves.');
  }
  if (typeof tool !== 'string' || !TOOL_NAME.test(tool)) {
    problems.push('proposes.tool is the tool\'s name, as lower case words joined by "_".');
  }
  if (typeof title !== 'string' || title.trim() === '') {
    problems.push('proposes.title says what it proposes, for the person who decides.');
  }
  if (!(change instanceof z.ZodObject)) {
    problems.push('proposes.change is an object schema of what the agent sends.');
  } else {
    const names = Object.keys(change.shape);
    const taken = [...pathNames(route.path), PROPOSAL_REASON].filter((name) =>
      names.includes(name),
    );
    if (names.length === 0) problems.push('proposes.change names something to change.');
    if (taken.length > 0) {
      problems.push(
        `proposes.change may not name ${taken.join(', ')}, which the tool takes itself.`,
      );
    }
  }
  if (
    typeof fields !== 'object' ||
    fields === null ||
    Object.values(fields).length === 0 ||
    Object.values(fields).some((label) => typeof label !== 'string' || label.trim() === '')
  ) {
    problems.push('proposes.fields gives each part of the record a name a person reads.');
  }
  if (Object.keys(rest).length > 0) {
    problems.push('proposes takes only carries, tool, title, change and fields.');
  }
  if (route.audience !== 'console' || !['POST', 'PUT', 'PATCH'].includes(route.method)) {
    problems.push('Only a console POST, PUT or PATCH route can be proposed.');
  }
  if ((neverProposed as readonly string[]).includes(route.module)) {
    problems.push(`No agent proposes a change in ${route.module}.`);
  }
  if (decides(permission) || !(proposablePermissions as readonly string[]).includes(permission)) {
    problems.push(`${permission} is not one an agent may propose a change under.`);
  }
  if ('stepUp' in permissions[permission] || route.stepUp === true) {
    problems.push('A change that needs step-up is never proposed.');
  }
  if (route.record !== undefined || route.scope !== 'tenant') {
    problems.push('Only a change on a record open to the whole tenant is proposed.');
  }
  return problems;
}

const pathNames = (path: string): string[] =>
  path
    .split('/')
    .filter((segment) => segment.startsWith(':'))
    .map((segment) => segment.slice(1));
