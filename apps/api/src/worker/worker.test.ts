// SPDX-License-Identifier: AGPL-3.0-or-later

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  defineHandler,
  defineQueue,
  scheduleProblems,
  startWorker,
  type JobSchedule,
} from '@pixel-scientists/db/jobs';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { captureLogs } from '../../test/support.ts';
import { createLogger } from '../logger.ts';
import { SafeError } from '../serialize-error.ts';
import { jobActor } from './job-actor.ts';
import { jobLogger } from './job-logger.ts';
import { workerModuleJobs } from './module-jobs.ts';
import { handlerRegistry } from './registry.ts';
import { schedules } from './schedules.ts';
import { shutDown } from './shutdown.ts';

vi.mock('../telemetry/index.ts', () => ({ recordJobFailure: vi.fn() }));

const empty = z.strictObject({});

describe('shutting down', () => {
  it('stops jobs, flushes telemetry, then closes the sender and the pool, whatever fails', async () => {
    const order: string[] = [];
    const step =
      (name: string, fail = false) =>
      () => {
        order.push(name);
        return fail ? Promise.reject(new Error(name)) : Promise.resolve();
      };
    const failed = await shutDown({
      stopJobs: (limit) => {
        expect(limit).toBeGreaterThan(0);
        return step('jobs', true)();
      },
      telemetry: step('telemetry'),
      sender: step('sender'),
      database: step('database'),
    });
    expect(order).toEqual(['jobs', 'telemetry', 'sender', 'database']);
    expect(failed).toBe(1);
  });
});

describe('the handler registry and schedules', () => {
  const logger = { error: vi.fn(), info: vi.fn() };

  it('refuses at start a handler twice, or for a queue not made by defineQueue()', async () => {
    const queue = defineQueue('test_registry_tenant', 'tenant', empty);
    const module = { queue, handler: () => Promise.resolve() };
    const twice = handlerRegistry(logger, [module, module]);
    const options = (handlers: typeof twice) => ({
      queue: { host: 'h', port: 1, database: 'd', password: 'p', applicationName: 'x' },
      setup: {} as never,
      handlers,
      schedules: [],
      onError: vi.fn(),
    });
    await expect(startWorker(options(twice))).rejects.toThrow('has two handlers');
    const fake = { ...queue, name: 'test_registry_fake' };
    const handlers = [defineHandler<unknown, z.ZodObject, 'tenant'>(fake, () => Promise.resolve())];
    await expect(startWorker(options(handlers))).rejects.toThrow('was not made by defineQueue()');
  });

  it('has a handler for every queue the API defines, and a schedule for each platform one', () => {
    const source = fileURLToPath(new URL('..', import.meta.url));
    const defined = readdirSync(source, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .flatMap((file) => [
        ...readFileSync(`${source}/${file}`, 'utf8').matchAll(
          /defineQueue\(\s*'([^']+)',\s*'(tenant|platform)'/g,
        ),
      ])
      .map(([, name = '', kind = '']) => ({ name, kind }));
    expect(defined.length).toBeGreaterThan(60);

    // Every part of the worker that a server's settings can leave out, made here.
    const never = {} as never;
    const mail = {
      sender: { send: () => Promise.resolve({ sent: true as const }) },
      portalOrigin: 'https://portal.example.org',
    };
    const handled = new Set(
      handlerRegistry(logger, workerModuleJobs(mail), never, never, never, never, never).map(
        ({ queue }) => queue.name,
      ),
    );
    const names = (list: readonly { name: string }[]) => list.map(({ name }) => name).sort();
    expect(names(defined.filter(({ name }) => !handled.has(name)))).toEqual([]);

    const scheduled = new Set(schedules.map(({ queue }) => queue.name));
    expect(
      names(defined.filter(({ name, kind }) => kind === 'platform' && !scheduled.has(name))),
    ).toEqual([]);
  });

  it('schedules platform queues only, and carries no tenant', () => {
    const tenant = defineQueue('test_schedule_tenant', 'tenant', empty);
    const platform = defineQueue('test_schedule_platform', 'platform', empty);
    const entry = (queue: unknown): JobSchedule =>
      ({ queue, cron: '0 2 * * *', data: {} }) as JobSchedule;
    expect(scheduleProblems([entry(tenant)])).toEqual([
      'test_schedule_tenant is not a platform queue',
    ]);
    expect(scheduleProblems([entry(platform)])).toEqual([]);
    expect(scheduleProblems(schedules)).toEqual([]);
    expect(JSON.stringify(schedules)).not.toMatch(/tenant/i);
  });
});

describe('the job audit actor and logger', () => {
  it('takes the job id and originating user from the job context only', () => {
    const context = { sender: {} as never, requestId: 'r', causingUserId: 'm' };
    expect(jobActor({ id: 'j', context })).toEqual({
      kind: 'job',
      jobId: 'j',
      originMembershipId: 'm',
    });
  });

  it('logs codes, queue names and ids, never the error', () => {
    const error = vi.fn();
    jobLogger({ error, info: vi.fn() }).error(
      {
        err: new Error('relation "secret" does not exist'),
        queue: 'q',
        jobId: 'j',
        code: 'internal',
      },
      'A job failed.',
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret');
    expect(error.mock.calls[0]?.[0]).toMatchObject({ queue: 'q', jobId: 'j', code: 'internal' });
  });

  /** The one line the worker writes for a job that failed with this error. */
  function lineFor(err: unknown) {
    const logs = captureLogs();
    const fields = { queue: 'q', jobId: 'j', requestId: 'r', code: 'internal', err };
    jobLogger(createLogger({ level: 'info', destination: logs.stream })).error(fields, 'Failed.');
    const [line] = logs.lines();
    return { line, text: JSON.stringify(line) };
  }

  it('says what the file store answered, so a full one can be told from a fault here', () => {
    const { line } = lineFor(new SafeError('Storage refused a write with status 507.'));
    expect(line).toMatchObject({
      queue: 'q',
      requestId: 'r',
      code: 'internal',
      err: { message: 'Storage refused a write with status 507.' },
    });
  });

  it('keeps an error to its class and code, never a value from the record', () => {
    const query = "insert into party.person values ('jane.doe@example.test')";
    const database = Object.assign(new Error('duplicate key: jane.doe@example.test'), {
      severity: 'ERROR',
      code: '23505',
      detail: 'Key (email)=(jane.doe@example.test) already exists.',
      where: query,
      parameters: ['jane.doe@example.test'],
      constraint: 'person_email',
    });
    const wrapped = new TypeError('jane.doe@example.test is not a function', { cause: database });
    const { line, text } = lineFor(wrapped);

    expect(text).not.toContain('jane.doe');
    expect(text).not.toContain('insert into');
    expect(line).toMatchObject({
      err: {
        type: 'TypeError',
        cause: { message: 'database error 23505', constraint: 'person_email' },
      },
    });
  });
});

describe('the code under apps/api', () => {
  it('never imports pg-boss or touches its schema', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
      (file) => file.endsWith('.ts') && !/\.test\.ts$/.test(file),
    );
    const bad = files.filter((file) =>
      /from ['"]pg-boss['"]|\bredrive\(|pgboss\.|boss\.(send|insert)\(/.test(
        readFileSync(`${root}/${file}`, 'utf8'),
      ),
    );
    expect(bad).toEqual([]);
  });
});
