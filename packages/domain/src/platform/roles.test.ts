// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { permissions, type Permission } from './access.ts';
import { moduleReady, type ModuleId } from './modules.ts';
import {
  changeableRoles,
  funderRolesFrom,
  grantablePermissions,
  isRoleOf,
  offeredConsoleRoles,
  offeredRole,
  permissionsFor,
  plannedRoles,
  roles,
  type Role,
} from './roles.ts';

const roleIds = Object.keys(roles) as Role[];
const permissionIds = Object.keys(permissions) as Permission[];

describe('role map', () => {
  it('matches the reviewed snapshot of permissions and roles', async () => {
    const permissionLines = permissionIds.map((id) => {
      const permission = permissions[id];
      const stepUp = 'stepUp' in permission ? ', step-up for changes' : '';
      const client = 'client' in permission ? ', an API client may hold it' : '';
      return `${id} (${permission.app}; ${permission.scopes.join(', ')}${stepUp}${client})`;
    });
    const roleLines = roleIds.map((id) => {
      const role = roles[id];
      const granted = role.permissions.map((p) => `  ${p}`).join('\n');
      return `${id} (${role.app}, "${role.label}"):\n${granted}`;
    });
    const text = `Permissions:\n${permissionLines.join('\n')}\n\n${roleLines.join('\n\n')}\n`;
    await expect(text).toMatchFileSnapshot('./__snapshots__/access.txt');
  });

  it('gives each role only permissions of its own app, once each', () => {
    for (const id of roleIds) {
      const role = roles[id];
      expect(new Set(role.permissions).size).toBe(role.permissions.length);
      for (const permission of role.permissions) expect(permissions[permission].app).toBe(role.app);
    }
  });

  it('grants every permission to some role', () => {
    const granted = new Set<Permission>(roleIds.flatMap((id) => roles[id].permissions));
    expect(permissionIds.filter((p) => !granted.has(p))).toEqual([]);
  });

  it('give equality monitoring answers only to the data protection lead, who opens no application (ADR 0032)', () => {
    const holders = roleIds.filter((id) =>
      (roles[id].permissions as readonly Permission[]).includes('grants.monitoring.disclose'),
    );
    expect(holders).toEqual(['data_protection_lead']);
    expect(roles.data_protection_lead.permissions).toEqual([
      'grants.monitoring.disclose',
      'privacy.overview.read',
      'privacy.requests.manage',
      'privacy.requests.export',
      'privacy.requests.erase',
      'privacy.breaches.manage',
      // Finding the person a request is about, and downloading their export.
      'party.records.read',
      'platform.search.use',
      'platform.files.download',
    ]);
  });

  it('keep due diligence and monitoring totals away from reviewers and programme managers (ADRs 0031, 0032)', () => {
    expect(roles.reviewer.permissions.filter((p) => !p.startsWith('platform.'))).toEqual([
      'grants.reviews.score',
      // Its own interests, and the policies staff are asked to read (#394).
      'governance.policies.read',
      'governance.interests.declare',
      'people.panel.score',
    ]);
    expect(roles.programme_manager.permissions).not.toContain('insight.monitoring.report');
  });

  it('leave shortening how long data is kept to administrators', () => {
    for (const permission of ['platform.retention.manage', 'forms.retention.manage'] as const) {
      const holders = roleIds.filter((id) =>
        (roles[id].permissions as readonly Permission[]).includes(permission),
      );
      expect(holders, permission).toEqual(['tenant_admin']);
    }
  });

  it('leave managing teams to administrators, reviewing emergency access to them and the safeguarding lead, and opening it to the safeguarding lead alone (ADR 0037)', () => {
    const holders = (permission: Permission) =>
      roleIds.filter((id) => (roles[id].permissions as readonly Permission[]).includes(permission));
    expect(holders('platform.teams.manage')).toEqual(['tenant_admin']);
    expect(holders('platform.break_glass.use')).toEqual(['safeguarding_lead']);
    expect(holders('platform.break_glass.review')).toEqual(['tenant_admin', 'safeguarding_lead']);
  });

  it('let every console role search', () => {
    for (const id of roleIds) {
      const role = roles[id];
      const searches = (role.permissions as readonly Permission[]).includes('platform.search.use');
      expect(searches, id).toBe(role.app === 'console');
    }
  });
});

describe('permissionsFor', () => {
  it('joins the permissions of a membership roles in one app', () => {
    expect(permissionsFor(['reviewer', 'programme_manager'], 'console')).toEqual(
      expect.arrayContaining(['grants.reviews.score', 'grants.decisions.release']),
    );
  });

  it('gives a portal session no staff permission, and the other way round', () => {
    expect(permissionsFor(['tenant_admin', 'applicant'], 'portal')).toEqual([
      'party.profile.manage',
      'grants.applications.apply',
      'forms.responses.submit',
      'impact.figures.report',
      'volunteers.own.manage',
      'governance.boards.join',
      'privacy.requests.send',
      'passport.requests.open',
      'people.applications.own',
      'membership.own.manage',
    ]);
    expect(permissionsFor(['applicant'], 'console')).toEqual([]);
  });

  it('reads roles alone, so being in a team gives no permission (ADR 0037)', () => {
    expect(permissionsFor.length).toBe(2);
    expect(permissionsFor(['reviewer'], 'console')).toEqual([...roles.reviewer.permissions]);
  });

  it('gives nothing for names that are not roles', () => {
    for (const name of ['owner', 'toString', '__proto__', 'constructor', '']) {
      expect(permissionsFor([name], 'console')).toEqual([]);
      expect(permissionsFor([name], 'portal')).toEqual([]);
    }
  });
});

describe("a funder's own roles (issue 90)", () => {
  const funder = funderRolesFrom([
    { key: 'reviewer', permissions: ['grants.reviews.score'] },
    { key: 'custom_finance_officer', permissions: ['grants.applications.read'] },
    { key: 'tenant_admin', permissions: ['grants.reviews.score'] },
    { key: 'custom_sneaky', permissions: ['platform.members.manage', 'grants.applications.read'] },
  ]);

  it('lets a changed shipped role give what the funder chose instead of what ships', () => {
    expect(permissionsFor(['reviewer'], 'console', funder)).toEqual(['grants.reviews.score']);
  });

  it('gives a role of the funder own the permissions it was made with, in the console only', () => {
    expect(permissionsFor(['custom_finance_officer'], 'console', funder)).toEqual([
      'grants.applications.read',
    ]);
    expect(permissionsFor(['custom_finance_officer'], 'portal', funder)).toEqual([]);
    expect(isRoleOf('custom_finance_officer', 'console')).toBe(true);
    expect(isRoleOf('custom_finance_officer', 'portal')).toBe(false);
  });

  it('never changes the administrator, and never grants what only the administrator holds', () => {
    expect(permissionsFor(['tenant_admin'], 'console', funder)).toEqual([
      ...roles.tenant_admin.permissions,
    ]);
    expect(permissionsFor(['custom_sneaky'], 'console', funder)).toEqual([
      'grants.applications.read',
    ]);
    expect(grantablePermissions).not.toContain('platform.members.manage');
  });

  it('gives nothing for a role of the funder own that has no row', () => {
    expect(permissionsFor(['custom_gone'], 'console', funder)).toEqual([]);
  });
});

describe('the roles of the tools being built', () => {
  it('leave the planned list as they join the shipped one', () => {
    for (const id of Object.keys(plannedRoles)) expect(roleIds, id).not.toContain(id);
  });

  it('are offered to nobody until their tool is finished', () => {
    for (const id of roleIds) {
      const shipped: { readonly label: string; readonly tool?: ModuleId } = roles[id];
      const offered = shipped.tool === undefined || moduleReady(shipped.tool);
      expect(offeredRole(id), id).toBe(offered);
      expect(offeredConsoleRoles.includes(id), id).toBe(offered && roles[id].app === 'console');
      if (!offered) expect(changeableRoles, id).not.toContain(id);
    }
  });
});
