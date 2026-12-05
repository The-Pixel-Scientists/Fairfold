// SPDX-License-Identifier: AGPL-3.0-or-later

import { demoPersonas } from '@pixel-scientists/domain/auth';
import { roles } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { applications } from './applications.ts';
import { wave1Tenants } from './scenarios/wave1/tenants.ts';
import { applicantEmailOf, applicationsOf, emailOf } from './scenario.ts';

/** Every account the demo seed writes, with the app its role belongs to, by address. */
const accounts = new Map<string, { tenant: string; app: string }>(
  [...applications, ...wave1Tenants].flatMap((tenant) => [
    ...tenant.staff.map(
      (member) =>
        [emailOf(tenant, member), { tenant: tenant.slug, app: roles[member[2]].app }] as const,
    ),
    ...applicationsOf(tenant).map(
      ({ applicant }) =>
        [applicantEmailOf(tenant, applicant), { tenant: tenant.slug, app: 'portal' }] as const,
    ),
  ]),
);

describe('the demo personas', () => {
  it.each(demoPersonas)('$id is an account the demo seed writes, in its tenant and app', (p) => {
    expect(accounts.get(p.email)).toEqual({ tenant: p.tenant, app: p.app });
  });

  it('are all at a .example address, which no one can receive mail at', () => {
    for (const { email } of demoPersonas) expect(email).toMatch(/@[a-z.]+\.example$/);
  });

  it('have different ids', () => {
    expect(new Set(demoPersonas.map(({ id }) => id)).size).toBe(demoPersonas.length);
  });
});
