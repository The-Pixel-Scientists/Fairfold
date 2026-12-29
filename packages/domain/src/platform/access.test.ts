// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  clientGrantable,
  clientChangePermissions,
  clientPermissions,
  clientReadFor,
  clientReadPermissions,
  decides,
  decidingPermissions,
  permissions,
  reachScopeRules,
  restrictableRecords,
  scopeRules,
  type Permission,
} from './access.ts';
import { moduleIds, modules, switchableModuleIds } from './modules.ts';

const permissionIds = Object.keys(permissions) as Permission[];

describe('permissions', () => {
  it('are named <module>.<subject>.<verb> for a module that exists', () => {
    for (const permission of permissionIds) {
      expect(permission).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+$/);
      expect(moduleIds).toContain(permission.split('.')[0]);
    }
  });

  it('have labels in sentence case', () => {
    for (const permission of permissionIds) {
      expect(permissions[permission].label).toMatch(/^[A-Z][a-z]/);
    }
  });

  it('use only scope rules of their own app', () => {
    for (const id of permissionIds) {
      const { app, scopes } = permissions[id];
      expect(scopes.length).toBeGreaterThan(0);
      for (const scope of scopes) expect(scopeRules[scope].app, `${id} ${scope}`).toBe(app);
    }
  });

  it('let reviewers reach only applications assigned to them', () => {
    expect(permissions['grants.reviews.score'].scopes).toEqual(['assigned_review']);
  });

  it("need step-up for members, teams, emergency access, exports, erasure, retention, SSO, approvals, merges, imports, releases, monitoring answers, match decisions, trustees' access, bank details, payment files, purchases, Gift Aid claims, the mailing service, API clients, vacancies, restricting a case and applications for membership", () => {
    const stepUp = permissionIds.filter((id) => 'stepUp' in permissions[id]);
    expect(stepUp).toEqual([
      'platform.members.manage',
      'platform.audit.export',
      'platform.retention.manage',
      'platform.subject_access.request',
      'platform.erasure.request',
      'platform.sso.manage',
      'platform.approvals.decide',
      'platform.teams.manage',
      'platform.break_glass.use',
      'grants.decisions.release',
      'grants.monitoring.disclose',
      'crm.records.export',
      'crm.parties.merge',
      'crm.imports.run',
      'crm.mail_log.manage',
      'assure.screening.decide',
      'forms.retention.manage',
      'forms.responses.export',
      'privacy.requests.export',
      'privacy.requests.erase',
      'finance.bank_details.propose',
      'finance.bank_details.reveal',
      'finance.payment_runs.release',
      'finance.accounts.manage',
      'governance.trustees.manage',
      'dca.purchases.approve',
      'fundraising.claims.manage',
      'engage.service.manage',
      'connect.clients.manage',
      'people.vacancies.approve',
      'membership.applications.decide',
      'cases.records.restrict',
    ]);
  });

  it('never need step-up only to read; opening emergency access is a change', () => {
    const reads = permissionIds.filter(
      (id) => /\.(read|use|report)$/.test(id) && id !== 'platform.break_glass.use',
    );
    for (const id of reads) expect('stepUp' in permissions[id], id).toBe(false);
  });
});

describe('what an API client may hold (ADR 0044, ADR 0066)', () => {
  it('is only what the catalogue marks: to read records and published data, or to change chosen records', () => {
    expect(clientReadPermissions).toEqual([
      'party.records.read',
      'grants.applications.read',
      'grants.data.export',
      'crm.records.read',
      'impact.frameworks.read',
      'engage.mailings.read',
    ]);
    expect(clientChangePermissions.map((id) => [id, clientReadFor(id)])).toEqual([
      ['party.records.manage', 'party.records.read'],
      ['crm.records.manage', 'crm.records.read'],
      ['crm.lists.manage', 'crm.records.read'],
      ['impact.results.manage', 'impact.frameworks.read'],
      ['engage.events.manage', 'engage.mailings.read'],
    ]);
    expect(new Set(clientPermissions)).toEqual(
      new Set([...clientReadPermissions, ...clientChangePermissions]),
    );
    for (const id of clientPermissions) expect(clientGrantable(id), id).toBe(true);
  });

  it('never includes a permission that awards, rejects, releases, pays, decides or changes access', () => {
    for (const id of decidingPermissions) {
      expect('client' in permissions[id], id).toBe(false);
      expect(clientGrantable(id), id).toBe(false);
      expect(decides(id), id).toBe(true);
    }
    expect(decidingPermissions).toEqual(
      expect.arrayContaining([
        'grants.decisions.record',
        'grants.decisions.release',
        'platform.approvals.decide',
        'platform.members.manage',
        'platform.teams.manage',
        'platform.erasure.request',
        'privacy.requests.erase',
        'platform.break_glass.use',
        'assure.screening.decide',
        'finance.bank_details.approve',
        'finance.payment_runs.approve',
        'finance.payment_runs.release',
      ]),
    );
  });

  it('never includes a permission that needs step-up, or one of the portal: a client cannot step up and is never an applicant', () => {
    for (const id of permissionIds) {
      const entry = permissions[id];
      if ('stepUp' in entry || entry.app !== 'console') {
        expect('client' in entry, id).toBe(false);
        expect(clientGrantable(id), id).toBe(false);
      }
    }
  });

  it('never includes a reviewer permission', () => {
    expect(clientPermissions).not.toContain('grants.reviews.score');
  });
});

describe('modules and scope rules', () => {
  it('switch grants and the tools after it, never the platform or party, and give each schema to one module', () => {
    expect(switchableModuleIds).toEqual([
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
    ]);
    const schemas = moduleIds.flatMap((id) => modules[id].schemas);
    expect(new Set(schemas).size).toBe(schemas.length);
  });

  it('name a module that exists for every scope rule, and keep tenant-wide reach in the console', () => {
    for (const rule of Object.values(scopeRules)) expect(moduleIds).toContain(rule.module);
    expect(scopeRules.tenant.app).toBe('console');
  });

  it('reach restrictable records only in the console, through the platform, and only cases so far', () => {
    for (const rule of reachScopeRules) {
      expect(scopeRules[rule]).toEqual({ module: 'platform', app: 'console' });
    }
    expect(restrictableRecords).toEqual(['cases.case']);
    const reaching = permissionIds.filter((id) =>
      (permissions[id].scopes as readonly string[]).includes('reachable'),
    );
    expect(reaching).toEqual([
      'cases.cases.read',
      'cases.cases.write',
      'cases.cases.allocate',
      'cases.records.restrict',
    ]);
  });

  it('keep the rules that came before record-level reach', () => {
    expect(scopeRules).toMatchObject({
      tenant: { module: 'platform', app: 'console' },
      assigned_review: { module: 'grants', app: 'console' },
      own_person: { module: 'party', app: 'portal' },
      own_organisation: { module: 'party', app: 'portal' },
      own_application: { module: 'grants', app: 'portal' },
    });
  });

  it('let a signed-in respondent reach only their own responses and forms taking responses', () => {
    expect(scopeRules.own_response).toEqual({ module: 'forms', app: 'portal' });
    expect(scopeRules.open_form).toEqual({ module: 'forms', app: 'portal' });
    expect(permissions['forms.responses.submit'].scopes).toEqual(['own_response', 'open_form']);
  });
});
