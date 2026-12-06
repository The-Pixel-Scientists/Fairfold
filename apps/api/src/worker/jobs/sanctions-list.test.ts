// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { scheduleProblems } from '@pixel-scientists/db/jobs';
import { describe, expect, it, vi } from 'vitest';

import { schedules } from '../schedules.ts';
import { platformHandlers } from './index.ts';
import { sanctionsListHandler, sanctionsListQueue } from './sanctions-list.ts';

const log = { error: vi.fn(), info: vi.fn() };

describe('the sanctions list job', () => {
  it('runs each morning with an empty payload, and every worker has its handler', () => {
    expect(scheduleProblems(schedules)).toEqual([]);
    const daily = schedules.find(({ queue }) => queue === sanctionsListQueue);
    expect(daily).toMatchObject({ cron: '15 6 * * *', data: {} });
    expect(platformHandlers(log).map(({ queue }) => queue.name)).toContain(
      'assure.sanctions_list_refresh',
    );
  });

  it('does nothing, and opens no transaction, where no list address is set', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const transaction = vi.fn();
    const { handle } = sanctionsListHandler({ url: undefined, fetcher });
    await handle({ transaction } as never, { id: randomUUID(), data: {} } as never);
    expect(fetcher).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('opens no transaction when the download fails', async () => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 503 })));
    const transaction = vi.fn();
    const { handle } = sanctionsListHandler({
      url: new URL('https://lists.example.test/list.json'),
      fetcher,
    });
    await expect(
      handle({ transaction } as never, { id: randomUUID(), data: {} } as never),
    ).rejects.toMatchObject({ code: 'internal' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(transaction).not.toHaveBeenCalled();
  });
});
