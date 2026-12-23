// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { schedules } from '../schedules.ts';
import { platformHandlers } from './index.ts';
import { registerHandler, registerQueue } from './registers.ts';

const log = { error: vi.fn(), info: vi.fn() };
const job = () => ({ id: randomUUID(), data: {} }) as never;

describe('the charity register job', () => {
  it('runs each morning with an empty payload, and every worker has its handler', () => {
    const daily = schedules.find(({ queue }) => queue === registerQueue);
    expect(daily).toMatchObject({ cron: '30 6 * * *', data: {} });
    expect(platformHandlers(log).map(({ queue }) => queue.name)).toContain(
      'assure.register_refresh',
    );
  });

  it('does nothing, and opens no transaction, where no address is set', async () => {
    const fetcherFor = vi.fn(() => fetch);
    const transaction = vi.fn();
    await registerHandler({ urls: {}, fetcherFor }).handle({ transaction } as never, job());
    expect(fetcherFor).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('asks each host through its own client, and opens no transaction when none answers', async () => {
    const hosts: string[] = [];
    const transaction = vi.fn();
    const { handle } = registerHandler({
      urls: {
        oscr: new URL('https://scotland.example.test/register'),
        ccni: new URL('https://ni.example.test/register'),
      },
      fetcherFor: (url) => {
        hosts.push(url.hostname);
        return () => Promise.resolve(new Response(null, { status: 503 }));
      },
    });
    await expect(handle({ transaction } as never, job())).rejects.toMatchObject({
      code: 'internal',
    });
    expect(hosts).toEqual(['scotland.example.test', 'ni.example.test']);
    expect(transaction).not.toHaveBeenCalled();
  });
});
