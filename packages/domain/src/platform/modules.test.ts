// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { clientGrantable, clientPermissions, permissions, type Permission } from './access.ts';
import {
  moduleIds,
  moduleOfSchema,
  moduleOn,
  moduleReady,
  modules,
  readyModuleIds,
  shownModuleIds,
  switchableModuleIds,
} from './modules.ts';
import { grantablePermissions } from './roles.ts';
import { moduleStateSchema } from './settings/schemas.ts';

describe('moduleOn', () => {
  it('keeps every tool off without a row, and follows the row where there is one (ADR 0024)', () => {
    for (const id of switchableModuleIds) {
      expect(moduleOn(id, undefined), id).toBe(false);
      expect(moduleOn(id, true), id).toBe(true);
      expect(moduleOn(id, false), id).toBe(false);
    }
  });

  it('keeps grants off without a row', () => {
    expect(moduleOn('grants', undefined)).toBe(false);
  });

  it('keeps the platform and party always on', () => {
    for (const id of ['platform', 'party'] as const) {
      expect(moduleOn(id, undefined), id).toBe(true);
      expect(moduleOn(id, false), id).toBe(true);
    }
  });
});

describe('a tool that is registered and still being built', () => {
  const unready = switchableModuleIds.filter((id) => !moduleReady(id));

  it('has a switch like any other, so its routes are guarded, and is offered to nobody', () => {
    expect(readyModuleIds).toEqual(switchableModuleIds.filter((id) => modules[id].ready));
    expect(shownModuleIds).toEqual(moduleIds.filter((id) => modules[id].ready));
    for (const id of unready) {
      expect(readyModuleIds).not.toContain(id);
      expect(shownModuleIds).not.toContain(id);
      expect(moduleOn(id, undefined), id).toBe(false);
    }
  });

  it('is refused by the settings page, in the list and as a switch', () => {
    for (const module of readyModuleIds) {
      expect(moduleStateSchema.safeParse({ module, enabled: true }).success, module).toBe(true);
    }
    for (const module of unready) {
      expect(moduleStateSchema.safeParse({ module, enabled: true }).success, module).toBe(false);
    }
  });

  it('leaves the platform and party shown always', () => {
    expect(shownModuleIds.slice(0, 2)).toEqual(['platform', 'party']);
  });

  it('has no permission a funder can put in a role or give an API client', () => {
    const its = (Object.keys(permissions) as Permission[]).filter((id) =>
      unready.some((module) => id.startsWith(`${module}.`)),
    );
    for (const id of its) {
      expect(grantablePermissions, id).not.toContain(id);
      expect(clientPermissions, id).not.toContain(id);
      expect(clientGrantable(id), id).toBe(false);
    }
  });
});

describe('moduleOfSchema', () => {
  it('names the module that owns each schema, and gives the job schema to the platform', () => {
    for (const id of moduleIds) {
      for (const schema of modules[id].schemas) expect(moduleOfSchema(schema)).toBe(id);
    }
    expect(moduleOfSchema('pgboss')).toBe('platform');
  });
});
