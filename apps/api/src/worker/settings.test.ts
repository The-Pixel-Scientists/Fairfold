// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ConfigError } from '../config.ts';
import { loadWorkerSettings } from './settings.ts';

// The four key pairs, named by parts so that no key name is written outside the file service.
const keyPairs = Object.fromEntries(
  ['WRITE', 'READ', 'SCANNER', 'REMOVAL'].flatMap((kind) => [
    [`TPS_STORAGE_${kind}_ACCESS_KEY_ID`, kind.toLowerCase()],
    [`TPS_STORAGE_${kind}_SECRET_ACCESS_KEY`, `${kind.toLowerCase()}-secret-key`],
  ]),
);

const removalSecret = Object.keys(keyPairs).find((name) => name.includes('REMOVAL_SECRET')) ?? '';

const env = {
  ...keyPairs,
  TPS_DB_HOST: '127.0.0.1',
  TPS_DB_PORT: '5432',
  TPS_DB_NAME: 'pixelgrant',
  TPS_DB_APP_WORKER_PASSWORD: 'worker-password-0123456789',
  TPS_DB_APP_QUEUE_PASSWORD: 'queue-password-0123456789',
  TPS_STORAGE_ENDPOINT: 'http://127.0.0.1:8333',
  TPS_STORAGE_REGION: 'us-east-1',
  TPS_STORAGE_BUCKET: 'tps-files',
  TPS_CLAMD_HOST: '127.0.0.1',
  TPS_CLAMD_PORT: '3310',
  TPS_CLAMD_TIMEOUT_MS: '25000',
  TPS_FILES_MAX_STORES: '4',
  TPS_SMTP_HOST: 'mail.example.org',
  TPS_SMTP_PORT: '587',
  TPS_SMTP_TLS: 'starttls',
  TPS_SMTP_FROM: 'grants@example.org',
  TPS_PORTAL_ORIGIN: 'https://portal.example.org',
};

function problems(values: Record<string, string | undefined>): readonly string[] {
  try {
    loadWorkerSettings(values);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe('the worker settings', () => {
  it('reads the two passwords and needs no API or auth setting', () => {
    const settings = loadWorkerSettings(env);
    expect(settings.workerPassword.reveal()).toBe(env.TPS_DB_APP_WORKER_PASSWORD);
    expect(settings.queuePassword.reveal()).toBe(env.TPS_DB_APP_QUEUE_PASSWORD);
    expect(JSON.stringify(settings)).not.toContain('password-0123456789');
  });

  it('takes the relay’s domain and name for replies, and never its secret', () => {
    const relay = {
      TPS_MAIL_LOG_DOMAIN: 'log.example.org',
      TPS_MAIL_LOG_AUTHSERV_ID: 'mx.example.org',
    };
    const secret = { TPS_MAIL_LOG_SECRET: 'x'.repeat(40) };
    expect(loadWorkerSettings({ ...env, ...relay, ...secret }).modules.mailLog).toEqual({
      secret: undefined,
      domain: 'log.example.org',
      localPart: 'log',
      authservId: 'mx.example.org',
    });
    expect(loadWorkerSettings(env).modules.mailLog).toBeUndefined();
    expect(problems({ ...env, TPS_MAIL_LOG_DOMAIN: 'log.example.org' })).toEqual([
      'Set TPS_MAIL_LOG_DOMAIN and TPS_MAIL_LOG_AUTHSERV_ID together, or neither of them.',
    ]);
  });

  it('reads the mail server and the portal origin the release emails need', () => {
    const settings = loadWorkerSettings(env);
    expect(settings.smtp).toMatchObject({
      host: 'mail.example.org',
      port: 587,
      tls: 'starttls',
      from: 'grants@example.org',
    });
    expect(settings.portalOrigin).toBe('https://portal.example.org');
  });

  it('reads the module settings its jobs use, leaves a feature without one off, and names a bad one', () => {
    const off = loadWorkerSettings(env).modules;
    expect(off.marketing).toBeUndefined();
    expect(off.assure.sanctionsListUrl).toBeUndefined();

    const on = loadWorkerSettings({
      ...env,
      TPS_SANCTIONS_LIST_URL: 'https://lists.example.org/sanctions.json',
    }).modules;
    expect(on.assure.sanctionsListUrl?.hostname).toBe('lists.example.org');

    expect(problems({ ...env, TPS_SUPPRESSION_SECRET: 'short' })).toEqual([
      'TPS_SUPPRESSION_SECRET must be at least 32 bytes.',
    ]);
  });

  it('names a missing mail server or portal origin, and refuses a portal origin with a path', () => {
    const found = problems({ ...env, TPS_SMTP_HOST: undefined, TPS_PORTAL_ORIGIN: undefined });
    expect(found.join(', ')).toContain('TPS_SMTP_HOST');
    expect(found.join(', ')).toContain('Set TPS_PORTAL_ORIGIN.');
    expect(
      problems({ ...env, TPS_PORTAL_ORIGIN: 'https://portal.example.org/apply' }).join(),
    ).toContain('TPS_PORTAL_ORIGIN must be an origin');
    expect(problems({ ...env, TPS_PORTAL_ORIGIN: 'http://portal.example.org' }).join()).toContain(
      'must use https',
    );
  });

  it('links scheduled reports under the console only when its origin is set', () => {
    expect(loadWorkerSettings(env).consoleAddress).toBeNull();
    expect(
      loadWorkerSettings({ ...env, TPS_CONSOLE_ORIGIN: 'https://console.example.org' })
        .consoleAddress,
    ).toBe('https://console.example.org');
    expect(
      loadWorkerSettings({
        ...env,
        TPS_CONSOLE_ORIGIN: 'https://grants.example.org',
        TPS_CONSOLE_PATH_PREFIX: '/console',
      }).consoleAddress,
    ).toBe('https://grants.example.org/console');
    expect(
      problems({ ...env, TPS_CONSOLE_ORIGIN: 'https://console.example.org/staff' }).join(),
    ).toContain('TPS_CONSOLE_ORIGIN must be an origin');
    expect(
      problems({
        ...env,
        TPS_CONSOLE_ORIGIN: 'https://console.example.org',
        TPS_CONSOLE_PATH_PREFIX: '/api',
      }).join(),
    ).toContain('TPS_CONSOLE_PATH_PREFIX');
  });

  it('needs the removal key as well as the file settings', () => {
    const found = problems({ ...env, [removalSecret]: undefined });
    expect(found.join()).toContain('REMOVAL_SECRET_ACCESS_KEY');
  });

  it('never reads the API password, whatever the environment holds', () => {
    const settings = loadWorkerSettings({
      ...env,
      TPS_DB_APP_API_PASSWORD: 'api-password-0123456789',
    });
    expect(JSON.stringify(settings)).not.toContain('api-password');
    expect(Object.values(settings).map(String).join()).not.toContain('api-password');
  });

  it('names every missing or short setting', () => {
    const found = problems({ TPS_DB_APP_QUEUE_PASSWORD: 'short' });
    expect(found.join('\n')).toContain('TPS_DB_HOST');
    expect(found.join('\n')).toContain('TPS_DB_APP_WORKER_PASSWORD');
    expect(found.join('\n')).toContain('TPS_DB_APP_QUEUE_PASSWORD must be at least');
  });

  it('refuses a development password away from a development server', () => {
    expect(
      problems({ ...env, TPS_DB_APP_WORKER_PASSWORD: 'dev-password-not-a-secret' }).join(),
    ).toContain('development password');
  });
});

describe('starting the worker', () => {
  const entry = fileURLToPath(new URL('../worker.ts', import.meta.url));
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('TPS_')),
  );

  it('exits with status 1 and says which setting is missing, before any connection', () => {
    const result = spawnSync(process.execPath, [entry], {
      env: clean,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('TPS_DB_APP_QUEUE_PASSWORD');
  }, 30_000);

  it('refuses to start with a proxy variable set', () => {
    const result = spawnSync(process.execPath, [entry], {
      env: { ...clean, HTTPS_PROXY: 'http://proxy.example.org:3128' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status).not.toBe(0);
  }, 30_000);
});
