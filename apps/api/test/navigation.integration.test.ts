// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The menu layout routes through the whole API against the test database,
// as app_api: a tenant's own sections and placements, and the audit event.

import { messages } from '@pixel-scientists/domain/platform';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { answer, startProgrammeApi, type Problem, type ProgrammeApi } from './programme-api.ts';
import { createGrantsTenant } from './modules-on.ts';
import { addMember, events } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ProgrammeApi;

beforeAll(async () => {
  t = await startProgrammeApi('41240');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Layout {
  sections: { key: string; name: string | null }[];
  pages: { page: string; section: string }[];
}

describe('the menu layout', () => {
  it('starts as the shipped sections, with every page placed', async () => {
    const tenant = await createGrantsTenant();
    const admin = await addMember(tenant, 'console', 'tenant_admin');
    const layout = await answer<Layout>(t.send(admin, 'GET', '/console/settings/navigation'));
    expect(layout.sections.map(({ key }) => key)).toEqual([
      'grant_making',
      'relationships',
      'insight',
      'running',
      'admin',
    ]);
    expect(layout.pages.find(({ page }) => page === 'settings')?.section).toBe('admin');
  });

  it('saves a tenant’s own names, order and placements, reads them back and audits them', async () => {
    const tenant = await createGrantsTenant();
    const admin = await addMember(tenant, 'console', 'tenant_admin');
    const body = {
      sections: [
        { key: 'admin', name: 'Ops' },
        { key: 'grant_making', name: null },
        { key: 'section_1', name: 'Money' },
      ],
      pages: [{ page: 'payments', section: 'section_1' }],
    };
    const saved = await answer<Layout>(t.send(admin, 'PUT', '/console/settings/navigation', body));
    expect(saved.sections).toEqual(body.sections);
    expect(saved.pages.find(({ page }) => page === 'payments')?.section).toBe('section_1');
    expect(saved.pages.find(({ page }) => page === 'crm')?.section).toBe('admin');

    expect(
      (await answer<Layout>(t.send(admin, 'GET', '/console/settings/navigation'))).sections,
    ).toEqual(body.sections);

    const [event] = await events(tenant, 'platform.tenant.updated');
    expect(event?.changes).toHaveProperty('app.tenant.navigation');
  });

  it('refuses a page placed in a section the layout does not have', async () => {
    const tenant = await createGrantsTenant();
    const admin = await addMember(tenant, 'console', 'tenant_admin');
    const response = await t.send(admin, 'PUT', '/console/settings/navigation', {
      sections: [{ key: 'admin', name: null }],
      pages: [{ page: 'crm', section: 'money' }],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<Problem>().errors).toContainEqual({
      field: 'body.pages.0.section',
      message: messages.chooseSection,
    });
  });

  it('is only for those who manage settings', async () => {
    const tenant = await createGrantsTenant();
    const manager = await addMember(tenant, 'console', 'programme_manager');
    const response = await t.send(manager, 'GET', '/console/settings/navigation');
    expect(response.statusCode).toBe(403);
  });
});
