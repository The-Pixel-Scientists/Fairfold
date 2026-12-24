// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { scheduleProblems } from '@pixel-scientists/db/jobs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { noUploadStorage } from '../../../test/uploads.ts';
import type { AuditEvent } from '../../audit/writer.ts';
import type { FilesJobDependencies } from '../../platform/files/index.ts';
import { schedules } from '../schedules.ts';
import { fanOutQueue, platformHandlers } from './index.ts';
import {
  expireDueRequests,
  jobRequestExpiryQueue,
  MAX_BATCHES,
  type ExpiryPorts,
} from './job-request-expiry.ts';

const jobId = randomUUID();
const log = { error: vi.fn(), info: vi.fn() };
const removal = {
  head: vi.fn(),
  delete: vi.fn(),
  list: vi.fn(),
  versioned: vi.fn(),
};
const files: FilesJobDependencies = {
  removal,
  scanner: { get: () => Promise.resolve(null) },
  restore: { put: () => Promise.resolve(), putStream: () => Promise.resolve() },
  uploads: noUploadStorage,
  scan: () => Promise.resolve('clean'),
  scanStream: () => Promise.resolve('clean'),
  version: () => Promise.resolve(null),
  versionNow: () => Promise.resolve(null),
};

interface Due {
  readonly id: string;
  readonly kind?: string;
  readonly filters?: unknown;
}

/**
 * Ports over `batches` of due requests. A request in `broken` fails its
 * expiry, and `keys` holds each output's storage key. `rolledBack` lists the
 * ids whose savepoint was undone, `skipped` what each read was told to leave
 * out, and `recorded` the events written.
 */
function ports(
  batches: readonly (readonly Due[])[],
  keys: Readonly<Record<string, string | null>> = {},
  { broken = [], parties = [] }: { broken?: readonly string[]; parties?: readonly string[] } = {},
) {
  const reads = [...batches];
  const skipped: (readonly string[])[] = [];
  const recorded: AuditEvent[] = [];
  const rolledBack: string[] = [];
  let current = '';
  const port: ExpiryPorts = {
    due: (skip) => {
      skipped.push([...skip]);
      return Promise.resolve(
        (reads.shift() ?? []).map(({ id, kind = 'audit_log_export', filters = {} }) => ({
          id,
          kind,
          filters,
        })),
      );
    },
    expire: (id) => {
      current = id;
      if (broken.includes(id)) return Promise.reject(new Error('relation "secret" is not ready'));
      return Promise.resolve(keys[id] ?? null);
    },
    heldParty: (id) => Promise.resolve(parties.includes(id) ? id : undefined),
    record: (event) => {
      recorded.push(event);
      return Promise.resolve();
    },
    attempt: async (work, dropped) => {
      try {
        await work();
        return true;
      } catch (error) {
        rolledBack.push(current);
        dropped(error);
        return false;
      }
    },
  };
  return { port, skipped, recorded, rolledBack };
}

const key = (id: string) => `clean/${randomUUID()}/${id}`;
const run = (port: ExpiryPorts) => expireDueRequests(port, { removal }, log, jobId);

beforeEach(() => {
  vi.clearAllMocks();
  removal.delete.mockResolvedValue(undefined);
});

describe('expiring a tenant’s requests', () => {
  it('expires each due request, writes its event and removes its output', async () => {
    const [one, two] = [randomUUID(), randomUUID()];
    const keys = { [one]: key(one), [two]: key(two) };
    const { port, recorded } = ports([[{ id: one }, { id: two }]], keys);
    expect(await run(port)).toBe(2);
    expect(recorded).toEqual(
      [one, two].map((id) => ({
        action: 'platform.retention.applied',
        entityId: id,
        changes: { 'app.job_request.status': { after: 'expired' } },
      })),
    );
    expect(removal.delete.mock.calls).toEqual([[keys[one]], [keys[two]]]);
  });

  it('removes no object for a request whose output row stayed', async () => {
    const id = randomUUID();
    const { port, recorded } = ports([[{ id }]], { [id]: null });
    expect(await run(port)).toBe(1);
    expect(recorded).toHaveLength(1);
    expect(removal.delete).not.toHaveBeenCalled();
  });

  it('does nothing when no request is due', async () => {
    const { port, recorded } = ports([[]]);
    expect(await run(port)).toBe(0);
    expect(recorded).toEqual([]);
    expect(log.info).not.toHaveBeenCalled();
  });

  it('undoes one failed request, leaves it for the next run and goes on with the rest', async () => {
    const [bad, good] = [randomUUID(), randomUUID()];
    const { port, recorded, rolledBack, skipped } = ports(
      [[{ id: bad }, { id: good }], [{ id: randomUUID() }]],
      { [good]: key(good) },
      { broken: [bad] },
    );
    expect(await run(port)).toBe(2);
    expect(rolledBack).toEqual([bad]);
    expect(recorded.map(({ entityId }) => entityId)).not.toContain(bad);
    expect(removal.delete).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(
      {
        queue: jobRequestExpiryQueue.name,
        jobId,
        code: 'internal',
        err: expect.any(Error) as Error,
      },
      'A job request was not expired.',
    );
    // The failure is logged as a code, never the database's message.
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('secret');
    // The next read leaves the failed request out, so it cannot starve the others.
    expect(skipped).toEqual([[], [bad], [bad]]);
  });

  it('undoes a request whose event cannot be written, and removes no object for it', async () => {
    const id = randomUUID();
    const { port, rolledBack } = ports([[{ id }]], { [id]: key(id) });
    const refusing: ExpiryPorts = {
      ...port,
      record: () => Promise.reject(new Error('not written')),
    };
    expect(await run(refusing)).toBe(0);
    expect(rolledBack).toEqual([id]);
    expect(removal.delete).not.toHaveBeenCalled();
  });

  it('keeps a failed object removal for the file sweep, and still finishes', async () => {
    const [one, two] = [randomUUID(), randomUUID()];
    removal.delete.mockRejectedValueOnce(new Error('connect ECONNREFUSED storage.internal'));
    const { port } = ports([[{ id: one }, { id: two }]], { [one]: key(one), [two]: key(two) });
    expect(await run(port)).toBe(2);
    expect(removal.delete).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledWith(
      {
        queue: jobRequestExpiryQueue.name,
        jobId,
        code: 'internal',
        err: expect.any(Error) as Error,
      },
      'An expired output was not removed.',
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('ECONNREFUSED');
  });

  it('names the party a subject access request is about only while the tenant holds them', async () => {
    const [held, gone, plain] = [randomUUID(), randomUUID(), randomUUID()];
    const { port, recorded } = ports(
      [
        [
          { id: randomUUID(), kind: 'subject_access', filters: { partyId: held } },
          { id: randomUUID(), kind: 'subject_access', filters: { partyId: gone } },
          { id: randomUUID(), kind: 'audit_log_export', filters: { partyId: plain } },
          { id: randomUUID(), kind: 'subject_access', filters: { partyId: 'Ada Lovelace' } },
        ],
      ],
      {},
      { parties: [held, plain] },
    );
    expect(await run(port)).toBe(4);
    expect(recorded.map(({ subjectPartyId }) => subjectPartyId)).toEqual([
      held,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('writes an event that holds ids and a status only, never a name, key or content', async () => {
    const id = randomUUID();
    const { port, recorded } = ports([[{ id }]], { [id]: key(id) });
    await run(port);
    const [event] = recorded;
    expect(Object.keys(event ?? {}).sort()).toEqual(['action', 'changes', 'entityId']);
    expect(JSON.stringify(event)).not.toMatch(/clean\/|\.json|\.pdf|storage_key/);
  });

  it('stops after a bounded number of batches', async () => {
    const batches = Array.from({ length: MAX_BATCHES + 2 }, () => [{ id: randomUUID() }]);
    const { port } = ports(batches);
    expect(await run(port)).toBe(MAX_BATCHES);
  });
});

describe('the job request expiry queue', () => {
  it('is migration 0029’s tenant queue, taking a slot only', () => {
    expect(jobRequestExpiryQueue).toMatchObject({
      name: 'platform.job_request_expiry',
      kind: 'tenant',
    });
    const accepts = (data: object) => jobRequestExpiryQueue.data.safeParse(data).success;
    expect(accepts({ slot: randomUUID() })).toBe(true);
    for (const bad of [
      {},
      { slot: randomUUID(), tenantId: randomUUID() },
      { slot: randomUUID(), jobRequest: randomUUID() },
      { slot: randomUUID(), fileName: 'Accounts.pdf' },
    ]) {
      expect(accepts(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('is sent to every tenant each hour, and has its handler where the worker has the file settings', () => {
    expect(scheduleProblems(schedules)).toEqual([]);
    const hourly = schedules.find(({ queue }) => queue === fanOutQueue);
    expect(hourly).toMatchObject({ cron: '0 * * * *' });
    expect(fanOutQueue.data.safeParse(hourly?.data).success).toBe(true);
    expect(hourly?.data).toMatchObject({ also: jobRequestExpiryQueue.name });
    const names = (deps?: FilesJobDependencies) =>
      platformHandlers(log, deps).map(({ queue }) => queue.name);
    expect(names()).not.toContain(jobRequestExpiryQueue.name);
    expect(names(files)).toContain(jobRequestExpiryQueue.name);
  });
});
