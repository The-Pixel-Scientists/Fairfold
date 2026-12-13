// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Recording a list download through the whole API against the test
// database, as app_api: the record, its audit event, and who may download.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { answer, startProgrammeApi, type ProgrammeApi } from './programme-api.ts';
import { createGrantsTenant } from './modules-on.ts';
import { addMember, events } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ProgrammeApi;

beforeAll(async () => {
  t = await startProgrammeApi('41242');
}, 60_000);

afterAll(async () => {
  await t.close();
});

describe('a list download', () => {
  it('is recorded with the list, the rows and the filters, and audited', async () => {
    const tenant = await createGrantsTenant();
    const manager = await addMember(tenant, 'console', 'programme_manager');
    const recorded = await answer<{ id: string }>(
      t.send(manager, 'POST', '/console/list-downloads', {
        list: 'progress_reports',
        rows: 12,
        filters: ['step=overdue'],
        searched: true,
      }),
    );

    const [event] = await events(tenant, 'platform.list.downloaded');
    expect(event?.changes).toEqual({
      'app.list_download.list': { after: 'progress_reports' },
      'app.list_download.row_count': { after: 12 },
      'app.list_download.filters': { after: ['step=overdue'] },
      'app.list_download.searched': { after: true },
    });
    expect(recorded.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuses search text or a malformed filter in place of an option', async () => {
    const tenant = await createGrantsTenant();
    const manager = await addMember(tenant, 'console', 'programme_manager');
    const response = await t.send(manager, 'POST', '/console/list-downloads', {
      list: 'progress_reports',
      rows: 1,
      filters: ['q=Jane Smith'],
      searched: false,
    });
    expect(response.statusCode).toBe(400);
  });

  it('is not for a reviewer', async () => {
    const tenant = await createGrantsTenant();
    const reviewer = await addMember(tenant, 'console', 'reviewer');
    const response = await t.send(reviewer, 'POST', '/console/list-downloads', {
      list: 'progress_reports',
      rows: 1,
      filters: [],
      searched: false,
    });
    expect(response.statusCode).toBe(403);
  });
});
