// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  certificateProblem,
  publicHosts,
  publicKeyHash,
  publishedPort,
  seedEnvironment,
  selfSignedCertificate,
  STACK_HOSTS,
  storageIdentities,
  storageSecurity,
} from './stack.ts';

describe('seedEnvironment', () => {
  it("points the seed at the stack's database through the tunnel, with secrets as files", () => {
    const secrets = join('home', '.tps', 'stack', 'tps_stack_w');
    const inherited = {
      PATH: '/usr/bin',
      TPS_DB_HOST: 'db.example.org',
      Tps_Dev_Databases: 'tps_production',
      TPS_SEED_PASSWORD: 'from-the-shell',
    };
    expect(seedEnvironment(inherited, '49153', secrets)).toEqual({
      PATH: '/usr/bin',
      TPS_DEV: '1',
      TPS_DB_HOST: '127.0.0.1',
      TPS_DB_PORT: '49153',
      TPS_DB_NAME: 'tps',
      TPS_DEV_DATABASES: 'tps',
      TPS_DB_MIGRATOR_PASSWORD_FILE: join(secrets, 'TPS_STACK_MIGRATOR_PASSWORD'),
      TPS_SEED_PASSWORD_FILE: join(secrets, 'TPS_STACK_SEED_PASSWORD'),
    });
  });
});

describe('publishedPort', () => {
  it('reads a port published on this machine only', () => {
    expect(publishedPort('127.0.0.1:49153\n')).toBe('49153');
    for (const output of ['0.0.0.0:49153', '[::]:49153', '', '127.0.0.1:']) {
      expect(() => publishedPort(output), output).toThrow('Docker published the tunnel at');
    }
  });
});

const storageSecrets = Object.fromEntries(
  [
    'ADMIN_SECRET_KEY',
    'WRITE_SECRET_KEY',
    'READ_SECRET_KEY',
    'SCANNER_SECRET_KEY',
    'REMOVAL_SECRET_KEY',
    'JWT_WRITE_KEY',
    'JWT_READ_KEY',
    'JWT_FILER_WRITE_KEY',
    'JWT_FILER_READ_KEY',
  ].map((name) => [`TPS_STACK_STORAGE_${name}`, `${name.toLowerCase()}-for-tests`]),
);

describe('storageIdentities', () => {
  it('gives each key pair only the bucket and prefix its purpose needs', () => {
    expect(JSON.parse(storageIdentities(storageSecrets))).toEqual({
      identities: [
        {
          name: 'tps-admin',
          credentials: [{ accessKey: 'tps-admin', secretKey: 'admin_secret_key-for-tests' }],
          actions: ['Admin:tps-files'],
        },
        {
          name: 'tps-write',
          credentials: [{ accessKey: 'tps-write', secretKey: 'write_secret_key-for-tests' }],
          actions: ['Write:tps-files/clean/*'],
        },
        {
          name: 'tps-read',
          credentials: [{ accessKey: 'tps-read', secretKey: 'read_secret_key-for-tests' }],
          actions: ['Read:tps-files/clean/*'],
        },
        {
          name: 'tps-scanner',
          credentials: [{ accessKey: 'tps-scanner', secretKey: 'scanner_secret_key-for-tests' }],
          actions: [
            'Read:tps-files/clean/*',
            'Read:tps-files/withheld/*',
            'Write:tps-files/withheld/*',
          ],
        },
        {
          name: 'tps-removal',
          credentials: [{ accessKey: 'tps-removal', secretKey: 'removal_secret_key-for-tests' }],
          actions: [
            'List:tps-files/clean/*',
            'Delete:tps-files/clean/*',
            'List:tps-files/withheld/*',
            'Delete:tps-files/withheld/*',
          ],
        },
      ],
    });
  });

  it('refuses a missing key rather than writing an identity without one', () => {
    const rest = { ...storageSecrets, TPS_STACK_STORAGE_READ_SECRET_KEY: '' };
    expect(() => storageIdentities(rest)).toThrow('TPS_STACK_STORAGE_READ_SECRET_KEY is missing.');
  });
});

describe('storageSecurity', () => {
  it("signs SeaweedFS's own requests with a key for each purpose", () => {
    expect(storageSecurity(storageSecrets)).toBe(
      [
        '[jwt.signing]',
        'key = "jwt_write_key-for-tests"',
        '[jwt.signing.read]',
        'key = "jwt_read_key-for-tests"',
        '[jwt.filer_signing]',
        'key = "jwt_filer_write_key-for-tests"',
        '[jwt.filer_signing.read]',
        'key = "jwt_filer_read_key-for-tests"',
        '',
      ].join('\n'),
    );
  });
});

describe('selfSignedCertificate', () => {
  const now = new Date('2026-10-29T12:00:00Z');
  const { certificate, key } = selfSignedCertificate(STACK_HOSTS, now);
  const parsed = new X509Certificate(certificate);

  it('names the stack hosts alone, for server authentication', () => {
    expect(parsed.subjectAltName).toBe('DNS:console.localhost, DNS:portal.localhost');
    expect(parsed.checkHost('portal.localhost')).toBe('portal.localhost');
    expect(parsed.checkHost('api.localhost')).toBeUndefined();
    expect(parsed.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1']);
    expect(parsed.ca).toBe(false);
  });

  it('is signed by its own P-256 key, which comes with it', () => {
    expect(parsed.verify(parsed.publicKey)).toBe(true);
    expect(parsed.checkPrivateKey(createPrivateKey(key))).toBe(true);
    expect(parsed.publicKey.asymmetricKeyDetails).toEqual({ namedCurve: 'prime256v1' });
  });

  it('is valid from an hour before it is made, for a year', () => {
    expect(new Date(parsed.validFrom)).toEqual(new Date('2026-10-29T11:00:00Z'));
    expect(new Date(parsed.validTo)).toEqual(new Date('2027-10-29T12:00:00Z'));
  });

  it('has a new key and serial number each time', () => {
    const other = new X509Certificate(selfSignedCertificate(STACK_HOSTS, now).certificate);
    expect(other.serialNumber).not.toBe(parsed.serialNumber);
    expect(other.publicKey.equals(parsed.publicKey)).toBe(false);
  });
});

describe('publicKeyHash', () => {
  it("is the SHA-256 of the certificate's public key, in base64", () => {
    const { certificate } = selfSignedCertificate(STACK_HOSTS);
    const spki = new X509Certificate(certificate).publicKey.export({ type: 'spki', format: 'der' });
    expect(publicKeyHash(certificate)).toBe(createHash('sha256').update(spki).digest('base64'));
  });
});

describe('publicHosts', () => {
  it('is undefined when neither host is set, so the stack keeps its .localhost names', () => {
    expect(publicHosts({})).toBeUndefined();
    expect(publicHosts({ TPS_STACK_CONSOLE_HOST: '', TPS_STACK_PORTAL_HOST: '' })).toBeUndefined();
  });

  it('reads both public hosts', () => {
    expect(
      publicHosts({
        TPS_STACK_CONSOLE_HOST: 'console.demo.example.org',
        TPS_STACK_PORTAL_HOST: 'portal.34-89-1-2.sslip.io',
      }),
    ).toEqual(['console.demo.example.org', 'portal.34-89-1-2.sslip.io']);
  });

  it.each([
    ['only one host', { TPS_STACK_CONSOLE_HOST: 'console.example.org' }, 'TPS_STACK_PORTAL_HOST'],
    [
      'a localhost name',
      { TPS_STACK_CONSOLE_HOST: 'console.localhost', TPS_STACK_PORTAL_HOST: 'portal.example.org' },
      'TPS_STACK_CONSOLE_HOST',
    ],
    [
      'a name with a port',
      { TPS_STACK_CONSOLE_HOST: 'console.example.org:443', TPS_STACK_PORTAL_HOST: 'p.example.org' },
      'TPS_STACK_CONSOLE_HOST',
    ],
    [
      'capitals',
      { TPS_STACK_CONSOLE_HOST: 'c.example.org', TPS_STACK_PORTAL_HOST: 'Portal.example.org' },
      'TPS_STACK_PORTAL_HOST',
    ],
    [
      'a single label',
      { TPS_STACK_CONSOLE_HOST: 'console', TPS_STACK_PORTAL_HOST: 'portal.example.org' },
      'TPS_STACK_CONSOLE_HOST',
    ],
    [
      'an address',
      { TPS_STACK_CONSOLE_HOST: 'c.example.org', TPS_STACK_PORTAL_HOST: '34.89.1.2' },
      'TPS_STACK_PORTAL_HOST',
    ],
    [
      'the same host twice',
      { TPS_STACK_CONSOLE_HOST: 'demo.example.org', TPS_STACK_PORTAL_HOST: 'demo.example.org' },
      'must be different hosts',
    ],
  ])('refuses %s', (_, env, message) => {
    expect(() => publicHosts(env)).toThrow(message);
  });
});

describe('certificateProblem', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  const hosts = ['console.demo.example.org', 'portal.demo.example.org'];
  const { certificate } = selfSignedCertificate(hosts, now);

  it('accepts a certificate that names both hosts and is valid now', () => {
    expect(certificateProblem(certificate, hosts, now)).toBeUndefined();
  });

  it('names a host the certificate leaves out', () => {
    const { certificate: one } = selfSignedCertificate(['console.demo.example.org'], now);
    expect(certificateProblem(one, hosts, now)).toBe(
      'The certificate does not name portal.demo.example.org.',
    );
  });

  it('refuses one that has run out or has not started', () => {
    expect(certificateProblem(certificate, hosts, new Date('2028-01-01T00:00:00Z'))).toMatch(
      /^The certificate is not valid now/,
    );
    expect(certificateProblem(certificate, hosts, new Date('2026-12-01T00:00:00Z'))).toMatch(
      /^The certificate is not valid now/,
    );
  });

  it('refuses text that is not a certificate', () => {
    expect(certificateProblem('not a certificate', hosts, now)).toBe(
      'The certificate is not a PEM certificate.',
    );
  });
});
