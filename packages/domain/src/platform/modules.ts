// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The suite's modules (ADR 0016). Each owns its schemas. The platform and
// party are always on; moduleOn() says whether a switchable module is on for
// a tenant (ADR 0024), and a switch never sells access.

import { z } from 'zod';

import { toolNames } from './brand.ts';

export const moduleIds = [
  'platform',
  'party',
  'grants',
  'crm',
  'assure',
  'forms',
  'privacy',
  'insight',
  'impact',
  'finance',
  'governance',
  'engage',
  'connect',
  'dca',
  'funds',
  'people',
  'volunteers',
  'field',
  'finder',
  'fundraising',
  'cases',
  'membership',
  'assist',
  'atlas',
  'passport',
] as const;

export type ModuleId = (typeof moduleIds)[number];

export const moduleSchema = z.enum(moduleIds);

/**
 * Every module's name, schemas, and two marks. `switchable` says whether a
 * tenant has it as a tool, or always. `ready` says whether anyone is offered
 * it yet: a tool that is registered but still being built has its place in
 * the database and the code, and shows nowhere in the console, its settings
 * or the portal. The change that finishes a tool sets its mark to true.
 */
export const modules = {
  platform: { label: 'Platform', schemas: ['app', 'auth'], switchable: false, ready: true },
  party: { label: 'Organisations and people', schemas: ['party'], switchable: false, ready: true },
  grants: { label: toolNames.grants, schemas: ['grants'], switchable: true, ready: true },
  crm: { label: toolNames.crm, schemas: ['crm'], switchable: true, ready: true },
  assure: { label: toolNames.assure, schemas: ['assure'], switchable: true, ready: true },
  forms: { label: toolNames.forms, schemas: ['forms'], switchable: true, ready: true },
  privacy: { label: toolNames.privacy, schemas: ['privacy'], switchable: true, ready: true },
  insight: { label: toolNames.insight, schemas: ['insight'], switchable: true, ready: true },
  impact: { label: toolNames.impact, schemas: ['impact'], switchable: true, ready: true },
  finance: { label: toolNames.finance, schemas: ['finance'], switchable: true, ready: true },
  governance: {
    label: toolNames.governance,
    schemas: ['governance'],
    switchable: true,
    ready: true,
  },
  engage: { label: toolNames.engage, schemas: ['engage'], switchable: true, ready: true },
  connect: { label: toolNames.connect, schemas: ['connect'], switchable: true, ready: true },
  dca: { label: toolNames.dca, schemas: ['dca'], switchable: true, ready: false },
  funds: { label: toolNames.funds, schemas: ['funds'], switchable: true, ready: false },
  people: { label: toolNames.people, schemas: ['people'], switchable: true, ready: false },
  volunteers: {
    label: toolNames.volunteers,
    schemas: ['volunteers'],
    switchable: true,
    ready: false,
  },
  field: { label: toolNames.field, schemas: ['field'], switchable: true, ready: false },
  finder: { label: toolNames.finder, schemas: ['finder'], switchable: true, ready: false },
  fundraising: {
    label: toolNames.fundraising,
    schemas: ['fundraising'],
    switchable: true,
    ready: false,
  },
  cases: { label: toolNames.cases, schemas: ['cases'], switchable: true, ready: false },
  membership: {
    label: toolNames.membership,
    schemas: ['membership'],
    switchable: true,
    ready: false,
  },
  assist: { label: toolNames.assist, schemas: ['assist'], switchable: true, ready: false },
  atlas: { label: toolNames.atlas, schemas: ['atlas'], switchable: true, ready: false },
  passport: { label: toolNames.passport, schemas: ['passport'], switchable: true, ready: false },
} as const satisfies Record<
  ModuleId,
  { label: string; schemas: readonly string[]; switchable: boolean; ready: boolean }
>;

export type SwitchableModuleId = {
  [M in ModuleId]: (typeof modules)[M]['switchable'] extends true ? M : never;
}[ModuleId];

/**
 * The values of `app.tenant_module.module`: every tool, ready or not. What
 * guards a tool's routes and rows reads this list, so a tool still being
 * built is off like any other. What offers tools reads readyModuleIds.
 */
export const switchableModuleIds = moduleIds.filter(
  (id): id is SwitchableModuleId => modules[id].switchable,
);

export type ReadyModuleId = {
  [M in SwitchableModuleId]: (typeof modules)[M]['ready'] extends true ? M : never;
}[SwitchableModuleId];

/** Whether a module is offered to anyone: the platform, party and every finished tool. */
export function moduleReady(module: ModuleId): boolean {
  return modules[module].ready;
}

/** The module that owns a database schema. The job queue's schema, which no module lists, is the platform's. */
export function moduleOfSchema(schema: string): ModuleId {
  return (
    moduleIds.find((id) => (modules[id].schemas as readonly string[]).includes(schema)) ??
    'platform'
  );
}

/** The modules people may see named in a list or a filter: all but the tools still being built. */
export const shownModuleIds: readonly ModuleId[] = moduleIds.filter(moduleReady);

/** The tools a tenant is offered and can switch on. Nothing writes a switch for any other. */
export const readyModuleIds = switchableModuleIds.filter((id): id is ReadyModuleId =>
  moduleReady(id),
);

/**
 * Whether a module is on for a tenant, given its stored switch
 * (`app.tenant_module.enabled`, undefined where the tenant has no row). The
 * platform and party are always on. No tool is on without a row (ADR 0024).
 */
export function moduleOn(module: ModuleId, stored: boolean | undefined): boolean {
  if (!modules[module].switchable) return true;
  return stored === true;
}
