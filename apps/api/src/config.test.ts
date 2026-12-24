// SPDX-License-Identifier: AGPL-3.0-or-later

import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig, loadModuleSettings, Secret, type Env } from './config.ts';

/** A complete, valid environment for a deployed API. */
const deployed: Env = {
  TPS_API_HOST: '0.0.0.0',
  TPS_API_PORT: '8080',
  TPS_DB_HOST: 'db.internal',
  TPS_DB_PORT: '5432',
  TPS_DB_NAME: 'tps',
  TPS_DB_TLS: 'verify-full',
  TPS_DB_APP_API_PASSWORD: 'a-long-random-password-for-tests',
  TPS_SMTP_HOST: 'smtp.internal',
  TPS_SMTP_PORT: '587',
  TPS_SMTP_TLS: 'starttls',
  TPS_SMTP_FROM: 'grants@example.org',
};

/** What `pnpm dev` supplies. */
const development: Env = {
  TPS_DEV: '1',
  TPS_API_PORT: '41000',
  TPS_DB_HOST: '127.0.0.1',
  TPS_DB_PORT: '55432',
  TPS_DB_NAME: 'tps_2026_w40',
  TPS_DB_APP_API_PASSWORD: 'dev-app-api-password-not-a-secret',
  TPS_SMTP_HOST: '127.0.0.1',
  TPS_SMTP_PORT: '51025',
  TPS_SMTP_TLS: 'none',
  TPS_SMTP_FROM: 'grants@example.org',
};

const CERTIFICATE = '-----BEGIN CERTIFICATE-----\nMIIBtest\n-----END CERTIFICATE-----\n';

const files: Record<string, string> = {
  '/run/secrets/app_api_password': 'password-from-a-mounted-file\n',
  '/run/secrets/db_ca': CERTIFICATE,
  '/run/secrets/empty': '',
};
const readFile = (path: string): string => {
  const content = files[path];
  if (content === undefined) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
  return content;
};

function without(env: Env, name: string): Env {
  return Object.fromEntries(Object.entries(env).filter(([key]) => key !== name));
}

function problemsOf(env: Env): readonly string[] {
  try {
    loadConfig(env, readFile);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  throw new Error('Expected the configuration to be refused.');
}

describe('loadConfig', () => {
  it('reads a deployed configuration', () => {
    const config = loadConfig(deployed, readFile);
    expect(config).toMatchObject({
      development: false,
      logLevel: 'info',
      listen: { host: '0.0.0.0', port: 8080 },
      database: {
        host: 'db.internal',
        port: 5432,
        database: 'tps',
        tls: { mode: 'verify-full' },
      },
    });
    expect(config.database.password.reveal()).toBe('a-long-random-password-for-tests');
  });

  it('reads a development configuration and binds to loopback', () => {
    const config = loadConfig(development, readFile);
    expect(config.development).toBe(true);
    expect(config.listen).toEqual({ host: '127.0.0.1', port: 41000 });
    expect(config.database.tls).toBeUndefined();
  });

  it('names every variable that is missing, in one message', () => {
    expect(problemsOf({})).toEqual([
      'Set TPS_API_HOST.',
      'Set TPS_API_PORT.',
      'Set TPS_DB_HOST.',
      'Set TPS_DB_PORT.',
      'Set TPS_DB_NAME.',
      'Set TPS_DB_APP_API_PASSWORD or TPS_DB_APP_API_PASSWORD_FILE.',
      'Set TPS_SMTP_HOST.',
      'Set TPS_SMTP_PORT.',
      'Set TPS_SMTP_TLS.',
      'Set TPS_SMTP_FROM.',
    ]);
    expect(() => loadConfig({}, readFile)).toThrow(/^The API cannot start because/);
    expect(() => loadConfig({}, readFile)).toThrow('  - Set TPS_DB_NAME.');
  });

  it.each(['TPS_API_HOST', 'TPS_API_PORT', 'TPS_DB_HOST', 'TPS_DB_PORT', 'TPS_DB_NAME'])(
    'names %s when it is missing',
    (name) => {
      expect(problemsOf(without(deployed, name))).toEqual([`Set ${name}.`]);
    },
  );

  it('counts a variable set to an empty string as missing', () => {
    expect(problemsOf({ ...deployed, TPS_DB_NAME: '' })).toEqual(['Set TPS_DB_NAME.']);
  });

  it('does not need an address in development', () => {
    expect(problemsOf({ ...development, TPS_DB_HOST: '' })).toEqual(['Set TPS_DB_HOST.']);
    expect(loadConfig({ ...development, TPS_API_HOST: '::1' }, readFile).listen.host).toBe('::1');
  });

  it('refuses a public address in development', () => {
    expect(problemsOf({ ...development, TPS_API_HOST: '0.0.0.0' })).toEqual([
      'TPS_API_HOST must be a loopback address while TPS_DEV=1. ' +
        'Unset TPS_DEV to listen on another address.',
    ]);
  });

  it('refuses ports that are not port numbers', () => {
    for (const port of ['0', '65536', 'http', '-1', '80.5', '1e3', ' 80']) {
      expect(problemsOf({ ...deployed, TPS_API_PORT: port })).toEqual([
        'TPS_API_PORT must be a port number from 1 to 65535.',
      ]);
    }
  });

  it('refuses a database name that would need quoting or names a system database', () => {
    for (const name of ['Tps', 'tps-dev', '1pixel', 'a"; DROP', 'postgres', 'template1']) {
      expect(problemsOf({ ...deployed, TPS_DB_NAME: name })).toEqual([
        expect.stringMatching(/^TPS_DB_NAME must be 1 to 63 characters/) as string,
      ]);
    }
  });

  it('refuses a host that is not a host name or address', () => {
    expect(problemsOf({ ...deployed, TPS_DB_HOST: 'db host; x' })).toEqual([
      'TPS_DB_HOST must be a host name or an IP address.',
    ]);
  });

  it('accepts only 1 or unset for TPS_DEV', () => {
    expect(loadConfig({ ...deployed, TPS_DEV: '0' }, readFile).development).toBe(false);
    expect(problemsOf({ ...deployed, TPS_DEV: 'true' })).toEqual(['TPS_DEV must be 1, or unset.']);
  });

  it('checks the log level, and defaults to info', () => {
    expect(loadConfig({ ...deployed, TPS_LOG_LEVEL: 'debug' }, readFile).logLevel).toBe('debug');
    expect(problemsOf({ ...deployed, TPS_LOG_LEVEL: 'verbose' })).toEqual([
      'TPS_LOG_LEVEL must be one of fatal, error, warn, info, debug, trace, silent.',
    ]);
  });
});

describe("an organisation's own portal stylesheet", () => {
  it('is allowed unless the operator says off, and any other word is refused', () => {
    expect(loadConfig(deployed).portalCss).toBe(true);
    expect(loadConfig({ ...deployed, TPS_PORTAL_CSS: 'on' }).portalCss).toBe(true);
    expect(loadConfig({ ...deployed, TPS_PORTAL_CSS: 'off' }).portalCss).toBe(false);
    expect(() => loadConfig({ ...deployed, TPS_PORTAL_CSS: 'no' })).toThrow(
      'TPS_PORTAL_CSS must be on or off.',
    );
  });
});

describe('trusted proxies', () => {
  const TRUST = 'TPS_API_TRUST_PROXY';

  it('reads the release tag, and refuses anything else', () => {
    expect(loadConfig(deployed, readFile).release).toBeUndefined();
    expect(loadConfig({ ...deployed, TPS_RELEASE: 'v0.4.0' }, readFile).release).toBe('v0.4.0');
    expect(problemsOf({ ...deployed, TPS_RELEASE: 'latest' })).toEqual([
      'TPS_RELEASE must be a release tag, such as v1.2.3.',
    ]);
  });

  it('trusts no proxy unless some are listed', () => {
    expect(loadConfig(deployed, readFile).trustProxy).toEqual([]);
  });

  it('reads a list of addresses and ranges', () => {
    const env = { ...deployed, [TRUST]: '10.0.0.0/8, 192.168.1.5,fd00::/8' };
    expect(loadConfig(env, readFile).trustProxy).toEqual(['10.0.0.0/8', '192.168.1.5', 'fd00::/8']);
  });

  it('refuses anything else, and a range that holds every address', () => {
    for (const value of [
      'true',
      '*',
      'proxy.internal',
      '10.0.0.0/0',
      '::/0',
      '10.0.0.0/33',
      '10.0.0.1,',
      '10.0.0.0/8/8',
    ]) {
      expect(problemsOf({ ...deployed, [TRUST]: value }), value).toEqual([
        expect.stringContaining(TRUST),
      ]);
    }
  });
});

describe('secrets', () => {
  const withoutPassword = without(deployed, 'TPS_DB_APP_API_PASSWORD');

  it('reads the password from the file named by NAME_FILE, without its final newline', () => {
    const config = loadConfig(
      {
        ...withoutPassword,
        TPS_DB_APP_API_PASSWORD_FILE: '/run/secrets/app_api_password',
      },
      readFile,
    );
    expect(config.database.password.reveal()).toBe('password-from-a-mounted-file');
  });

  it('refuses both NAME and NAME_FILE', () => {
    expect(
      problemsOf({
        ...deployed,
        TPS_DB_APP_API_PASSWORD_FILE: '/run/secrets/app_api_password',
      }),
    ).toEqual(['Set TPS_DB_APP_API_PASSWORD or TPS_DB_APP_API_PASSWORD_FILE, not both.']);
  });

  it('names the variable when its file cannot be read, without the path or the reason', () => {
    const problems = problemsOf({
      ...withoutPassword,
      TPS_DB_APP_API_PASSWORD_FILE: '/home/someone/secret-location',
    });
    expect(problems).toEqual(['TPS_DB_APP_API_PASSWORD_FILE names a file that cannot be read.']);
    expect(problems.join()).not.toContain('/home/someone');
    expect(problems.join()).not.toContain('ENOENT');
  });

  it('refuses a short password without repeating it', () => {
    const problems = problemsOf({ ...deployed, TPS_DB_APP_API_PASSWORD: 'short-secret' });
    expect(problems).toEqual(['TPS_DB_APP_API_PASSWORD must be at least 16 characters.']);
    expect(problems.join()).not.toContain('short-secret');
  });

  it('refuses a development password outside development', () => {
    const problems = problemsOf({
      ...deployed,
      TPS_DB_APP_API_PASSWORD: 'dev-app-api-password-not-a-secret',
    });
    expect(problems).toEqual([
      expect.stringMatching(/^TPS_DB_APP_API_PASSWORD is a development password/) as string,
    ]);
  });

  it('refuses a development password against a server that is not on this machine', () => {
    const problems = problemsOf({
      ...development,
      TPS_DB_HOST: 'db.internal',
      TPS_DB_TLS: 'verify-full',
    });
    expect(problems).toEqual([
      expect.stringMatching(/^TPS_DB_APP_API_PASSWORD is a development password/) as string,
    ]);
  });

  it('accepts a real password in development', () => {
    expect(
      loadConfig(
        { ...development, TPS_DB_APP_API_PASSWORD: 'a-long-random-password-for-tests' },
        readFile,
      ).development,
    ).toBe(true);
  });

  it('never writes a secret to JSON, a string or an inspected object', () => {
    const config = loadConfig(deployed, readFile);
    const password = 'a-long-random-password-for-tests';
    expect(JSON.stringify(config)).not.toContain(password);
    expect(String(config.database.password)).not.toContain(password);
    expect(inspect(config, { depth: 5 })).not.toContain(password);
    expect(new Secret(password).reveal()).toBe(password);
  });
});

describe('database TLS', () => {
  const withoutTls = without(deployed, 'TPS_DB_TLS');

  it('is required for a server that is not on this machine', () => {
    expect(problemsOf(withoutTls)).toEqual([
      expect.stringMatching(
        /^Set TPS_DB_TLS to verify-full, or to disable on a private network\./,
      ) as string,
    ]);
  });

  it('is not required for a server on this machine', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      const config = loadConfig({ ...withoutTls, TPS_DB_HOST: host }, readFile);
      expect(config.database.tls).toBeUndefined();
    }
  });

  it('can be turned off, for a private network', () => {
    const config = loadConfig({ ...deployed, TPS_DB_TLS: 'disable' }, readFile);
    expect(config.database.tls).toEqual({ mode: 'disable' });
  });

  it('refuses any other mode', () => {
    expect(problemsOf({ ...deployed, TPS_DB_TLS: 'require' })).toEqual([
      'TPS_DB_TLS must be verify-full or disable.',
    ]);
  });

  it('takes the certificate authority from a variable, or from a file without its final newline', () => {
    const fromVariable = loadConfig({ ...deployed, TPS_DB_TLS_CA: CERTIFICATE }, readFile);
    expect(fromVariable.database.tls).toEqual({ mode: 'verify-full', ca: CERTIFICATE });

    const fromFile = loadConfig(
      { ...deployed, TPS_DB_TLS_CA_FILE: '/run/secrets/db_ca' },
      readFile,
    );
    expect(fromFile.database.tls).toEqual({ mode: 'verify-full', ca: CERTIFICATE.trimEnd() });
  });

  it('refuses both the certificate authority and its file', () => {
    expect(
      problemsOf({
        ...deployed,
        TPS_DB_TLS_CA: CERTIFICATE,
        TPS_DB_TLS_CA_FILE: '/run/secrets/db_ca',
      }),
    ).toEqual(['Set TPS_DB_TLS_CA or TPS_DB_TLS_CA_FILE, not both.']);
  });

  it('refuses a certificate authority when the connection is not verified', () => {
    const withCa = { ...deployed, TPS_DB_TLS_CA: CERTIFICATE };
    const message = 'TPS_DB_TLS_CA is used only with TPS_DB_TLS=verify-full.';

    expect(problemsOf({ ...withCa, TPS_DB_TLS: 'disable' })).toEqual([message]);
    expect(problemsOf({ ...without(withCa, 'TPS_DB_TLS'), TPS_DB_HOST: 'localhost' })).toEqual([
      message,
    ]);
  });

  it('names the variable when the certificate file cannot be read, or is empty', () => {
    expect(problemsOf({ ...deployed, TPS_DB_TLS_CA_FILE: '/nowhere' })).toEqual([
      'TPS_DB_TLS_CA_FILE names a file that cannot be read.',
    ]);
    expect(problemsOf({ ...deployed, TPS_DB_TLS_CA_FILE: '/run/secrets/empty' })).toEqual([
      'Set TPS_DB_TLS_CA or TPS_DB_TLS_CA_FILE.',
    ]);
  });
});

describe('proxy variables', () => {
  it.each([
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NODE_USE_ENV_PROXY',
    'http_proxy',
    'https_proxy',
    'node_use_env_proxy',
    'Http_Proxy',
  ])('refuses to start with %s set', (name) => {
    expect(problemsOf({ ...deployed, [name]: 'http://proxy.example.org:3128' })).toEqual([
      `${name} is set. The API does not use a proxy, so unset it: ` +
        'a proxy would resolve names where the API cannot check them.',
    ]);
  });

  it('refuses one set to an empty value or to 0, which a proxy library may still read', () => {
    expect(problemsOf({ ...deployed, HTTPS_PROXY: '' })).toHaveLength(1);
    expect(problemsOf({ ...deployed, NODE_USE_ENV_PROXY: '0' })).toHaveLength(1);
  });

  it('reports a proxy beside every other problem', () => {
    const problems = problemsOf({ ...without(deployed, 'TPS_DB_NAME'), HTTP_PROXY: 'x' });
    expect(problems).toHaveLength(2);
  });

  it('allows NO_PROXY, which only names exceptions', () => {
    expect(() => loadConfig({ ...deployed, NO_PROXY: 'localhost' }, readFile)).not.toThrow();
  });
});

describe('the mail server', () => {
  const SMTP_PASSWORD_FILE = '/run/secrets/smtp_password';
  const withFiles: Record<string, string> = {
    ...files,
    [SMTP_PASSWORD_FILE]: 'smtp-password-from-a-file\n',
  };
  const readSmtpFile = (path: string): string => {
    const content = withFiles[path];
    if (content === undefined) throw new Error(`ENOENT: ${path}`);
    return content;
  };

  it('needs a mail server', () => {
    const noMail = (env: Env): Env =>
      Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('TPS_SMTP_')));

    for (const env of [deployed, development]) {
      expect(problemsOf(noMail(env))).toEqual([
        'Set TPS_SMTP_HOST.',
        'Set TPS_SMTP_PORT.',
        'Set TPS_SMTP_TLS.',
        'Set TPS_SMTP_FROM.',
      ]);
    }
  });

  it('names every mail setting still missing once any is set', () => {
    expect(problemsOf({ TPS_SMTP_HOST: 'smtp.internal' })).toEqual(
      expect.arrayContaining([
        'Set TPS_SMTP_PORT.',
        'Set TPS_SMTP_TLS.',
        'Set TPS_SMTP_FROM.',
      ]) as string[],
    );
    expect(problemsOf(without(deployed, 'TPS_SMTP_TLS'))).toEqual(['Set TPS_SMTP_TLS.']);
  });

  it('refuses no TLS for a mail server on the stack network, which is not on this machine', () => {
    const stack = { ...development, TPS_SMTP_HOST: 'mailpit' };

    expect(problemsOf({ ...stack, TPS_SMTP_TLS: 'none' })).toEqual([
      expect.stringContaining('TPS_SMTP_TLS=none') as string,
    ]);
  });

  it('reads the mail server, with no credentials unless both are set', () => {
    expect(loadConfig(deployed, readFile).smtp).toEqual({
      host: 'smtp.internal',
      port: 587,
      tls: 'starttls',
      from: 'grants@example.org',
    });
  });

  it('reads the password from a variable or a file, and keeps it out of output', () => {
    const env = { ...deployed, TPS_SMTP_USER: 'mailer' };
    const fromVariable = loadConfig({ ...env, TPS_SMTP_PASSWORD: 'p4ss' }, readFile).smtp;
    expect(fromVariable.auth?.user).toBe('mailer');
    expect(fromVariable.auth?.password.reveal()).toBe('p4ss');
    const fromFile = loadConfig(
      { ...env, TPS_SMTP_PASSWORD_FILE: SMTP_PASSWORD_FILE },
      readSmtpFile,
    ).smtp;
    expect(fromFile.auth?.password.reveal()).toBe('smtp-password-from-a-file');
    expect(JSON.stringify(fromFile)).not.toContain('smtp-password-from-a-file');
    expect(inspect(fromFile)).not.toContain('smtp-password-from-a-file');
  });

  it('refuses a user without a password and a password without a user', () => {
    expect(problemsOf({ ...deployed, TPS_SMTP_USER: 'mailer' })).toEqual([
      expect.stringContaining('Set TPS_SMTP_PASSWORD or TPS_SMTP_PASSWORD_FILE') as string,
    ]);
    expect(problemsOf({ ...deployed, TPS_SMTP_PASSWORD: 'p4ss' })).toEqual([
      expect.stringContaining('Set TPS_SMTP_USER') as string,
    ]);
  });

  it('reads a second relay for mailings, with its own login or none', () => {
    const relay = { ...deployed, TPS_SMTP_MAILING_HOST: 'bulk.internal' };
    expect(loadConfig(relay, readFile).smtp.mailingRelay).toEqual({ host: 'bulk.internal' });
    const withLogin = loadConfig(
      {
        ...relay,
        TPS_SMTP_MAILING_USER: 'bulk-key',
        TPS_SMTP_MAILING_PASSWORD_FILE: SMTP_PASSWORD_FILE,
      },
      readSmtpFile,
    ).smtp.mailingRelay;
    expect(withLogin?.auth?.user).toBe('bulk-key');
    expect(withLogin?.auth?.password.reveal()).toBe('smtp-password-from-a-file');
    expect(JSON.stringify(withLogin)).not.toContain('smtp-password-from-a-file');
    expect(loadConfig(deployed, readFile).smtp.mailingRelay).toBeUndefined();
    expect(
      loadConfig({ ...deployed, TPS_SMTP_MAILING_HOST: '' }, readFile).smtp.mailingRelay,
    ).toBeUndefined();
  });

  it('refuses a mailing login without its host or half a mailing login', () => {
    expect(
      problemsOf({ ...deployed, TPS_SMTP_MAILING_USER: 'k', TPS_SMTP_MAILING_PASSWORD: 'p' }),
    ).toEqual(['Set TPS_SMTP_MAILING_HOST for the mailing login, or leave the login out.']);
    const relay = { ...deployed, TPS_SMTP_MAILING_HOST: 'bulk.internal' };
    expect(problemsOf({ ...relay, TPS_SMTP_MAILING_USER: 'k' })).toEqual([
      expect.stringContaining('Set TPS_SMTP_MAILING_PASSWORD or') as string,
    ]);
    expect(problemsOf({ ...relay, TPS_SMTP_MAILING_PASSWORD: 'p' })).toEqual([
      expect.stringContaining('Set TPS_SMTP_MAILING_USER') as string,
    ]);
    expect(problemsOf({ ...relay, TPS_SMTP_MAILING_HOST: 'bulk host' })).toEqual([
      'TPS_SMTP_MAILING_HOST must be a host name or an IP address.',
    ]);
  });

  it('refuses setting a password both ways', () => {
    expect(
      problemsOf({
        ...deployed,
        TPS_SMTP_USER: 'mailer',
        TPS_SMTP_PASSWORD: 'p4ss',
        TPS_SMTP_PASSWORD_FILE: SMTP_PASSWORD_FILE,
      }),
    ).toEqual(['Set TPS_SMTP_PASSWORD or TPS_SMTP_PASSWORD_FILE, not both.']);
  });

  it('accepts starttls and tls, and refuses any other mode', () => {
    expect(loadConfig({ ...deployed, TPS_SMTP_TLS: 'tls' }, readFile).smtp.tls).toBe('tls');
    expect(problemsOf({ ...deployed, TPS_SMTP_TLS: 'ssl' })).toEqual([
      'TPS_SMTP_TLS must be starttls, tls or none.',
    ]);
  });

  it('allows no TLS only for a mail server at a loopback IP address, with or without TPS_DEV', () => {
    expect(loadConfig(development, readFile).smtp.tls).toBe('none');
    // The stack: no TPS_DEV, and Mailpit on the API container's own loopback.
    for (const host of ['127.0.0.1', '::1']) {
      const smtp = loadConfig(
        { ...deployed, TPS_SMTP_TLS: 'none', TPS_SMTP_HOST: host },
        readFile,
      ).smtp;
      expect(smtp).toMatchObject({ host, tls: 'none' });
    }
    const refusal = [expect.stringContaining('TPS_SMTP_TLS=none') as string];
    expect(problemsOf({ ...deployed, TPS_SMTP_TLS: 'none' })).toEqual(refusal);
    expect(
      problemsOf({
        ...deployed,
        TPS_SMTP_TLS: 'none',
        TPS_SMTP_HOST: '127.0.0.1',
        TPS_SMTP_MAILING_HOST: 'bulk.example.org',
      }),
    ).toEqual(refusal);
    expect(problemsOf({ ...development, TPS_SMTP_HOST: 'smtp.internal' })).toEqual(refusal);
    // A name, even localhost, is resolved through DNS first, so it could lead elsewhere.
    expect(problemsOf({ ...development, TPS_SMTP_HOST: 'localhost' })).toEqual(refusal);
  });

  it('refuses a mail server login sent in clear outside development', () => {
    const login = {
      TPS_SMTP_HOST: '127.0.0.1',
      TPS_SMTP_TLS: 'none',
      TPS_SMTP_USER: 'mailer',
      TPS_SMTP_PASSWORD: 'p4ss',
    };
    expect(problemsOf({ ...deployed, ...login })).toEqual([
      expect.stringContaining('A mail server login is sent in clear') as string,
    ]);
    expect(loadConfig({ ...development, ...login }, readFile).smtp.auth?.user).toBe('mailer');
  });

  it('skips mail to test domains only when told to', () => {
    expect(loadConfig(deployed, readFile).smtp.skipTestDomains).toBeUndefined();
    expect(
      loadConfig({ ...deployed, TPS_SMTP_SKIP_TEST_DOMAINS: '0' }, readFile).smtp.skipTestDomains,
    ).toBeUndefined();
    expect(
      loadConfig({ ...deployed, TPS_SMTP_SKIP_TEST_DOMAINS: '1' }, readFile).smtp.skipTestDomains,
    ).toBe(true);
    expect(problemsOf({ ...deployed, TPS_SMTP_SKIP_TEST_DOMAINS: 'yes' })).toEqual([
      'TPS_SMTP_SKIP_TEST_DOMAINS must be 1 or 0.',
    ]);
  });

  it('refuses a sender address that is not an address, or holds a line break', () => {
    for (const from of ['grants', 'a@b.c\r\nBcc: x@y.z', 'grants@example.org\n', ' a@b.org']) {
      expect(problemsOf({ ...deployed, TPS_SMTP_FROM: from }), from).toEqual([
        'TPS_SMTP_FROM must be an email address, such as grants@example.org.',
      ]);
    }
  });

  it('refuses a host or port that is not valid', () => {
    expect(problemsOf({ ...deployed, TPS_SMTP_HOST: 'smtp host', TPS_SMTP_PORT: '0' })).toEqual([
      'TPS_SMTP_HOST must be a host name or an IP address.',
      'TPS_SMTP_PORT must be a port number from 1 to 65535.',
    ]);
  });

  it('refuses a user with a line break', () => {
    expect(problemsOf({ ...deployed, TPS_SMTP_USER: 'a\nb', TPS_SMTP_PASSWORD: 'p4ss' })).toEqual([
      expect.stringContaining('TPS_SMTP_USER must be') as string,
    ]);
  });
});

describe('loadModuleSettings', () => {
  const A = 'a'.repeat(32);
  const B = 'b'.repeat(32);
  const C = 'c'.repeat(32);

  const problemsOfModules = (env: Env): readonly string[] => {
    try {
      loadModuleSettings(env, readFile);
    } catch (error) {
      if (error instanceof ConfigError) return error.problems;
      throw error;
    }
    throw new Error('Expected the settings to be refused.');
  };

  it('leaves every feature off when nothing is set', () => {
    expect(loadModuleSettings({}, readFile)).toEqual({
      crm: undefined,
      marketing: undefined,
      forms: undefined,
      assure: { registryKeys: {}, sanctionsListUrl: undefined, registerUrls: {} },
      warehouse: { secret: undefined, hostingIdentity: false, privateNetwork: false },
      atlas: { sources: [] },
    });
  });

  it("reads Funding Map's sources, and says which one is wrong without repeating it", () => {
    const source = {
      key: 'made-up',
      title: 'Made-up grants',
      url: 'https://data.example.org/grants.json',
      format: 'json',
      licence: 'Made-up open licence',
      licenceUrl: 'https://example.org/licence',
      credit: 'Contains made-up data.',
    };
    const read = (...list: object[]) =>
      loadModuleSettings({ TPS_OPEN_GRANTS_SOURCES: JSON.stringify(list) }, readFile).atlas;
    expect(read(source)?.sources).toMatchObject([{ key: 'made-up', format: 'json' }]);
    const problem = problemsOfModules({
      TPS_OPEN_GRANTS_SOURCES: JSON.stringify([
        source,
        { ...source, key: 'other', url: 'http://data.example.org/' },
      ]),
    });
    expect(problem.join()).toContain('source 2 has a url that is missing or not valid');
    expect(problem.join()).not.toContain('data.example.org');
  });

  describe('warehouse feeds', () => {
    it('reads the secret by key version and the two switches', () => {
      const { warehouse } = loadModuleSettings(
        {
          TPS_WAREHOUSE_SECRET: A,
          TPS_WAREHOUSE_SECRET_2: B,
          TPS_WAREHOUSE_SECRET_CURRENT: '2',
          TPS_WAREHOUSE_HOSTING_IDENTITY: '1',
          TPS_WAREHOUSE_PRIVATE_NETWORK: '0',
        },
        readFile,
      );
      expect(warehouse?.secret?.current).toBe(2);
      expect(warehouse?.secret?.versions.get(1)?.reveal()).toBe(A);
      expect(warehouse?.hostingIdentity).toBe(true);
      expect(warehouse?.privateNetwork).toBe(false);
    });

    it('refuses a switch that is not 1 or 0, and a short secret', () => {
      expect(
        problemsOfModules({
          TPS_WAREHOUSE_SECRET: 'short',
          TPS_WAREHOUSE_HOSTING_IDENTITY: 'yes',
        }),
      ).toEqual([
        'TPS_WAREHOUSE_SECRET must be at least 32 bytes.',
        'TPS_WAREHOUSE_HOSTING_IDENTITY must be 1 or 0.',
      ]);
    });
  });

  describe('TPS_CRM_PREVIEW_SECRET', () => {
    it('is read from the variable or from its file', () => {
      const fromVariable = loadModuleSettings({ TPS_CRM_PREVIEW_SECRET: A }, readFile);
      expect(fromVariable.crm?.previewSecret.reveal()).toBe(A);
      files['/run/secrets/preview'] = `${B}\n`;
      const fromFile = { TPS_CRM_PREVIEW_SECRET_FILE: '/run/secrets/preview' };
      expect(loadModuleSettings(fromFile, readFile).crm?.previewSecret.reveal()).toBe(B);
    });

    it('is refused when it is too short, naming the variable and not the value', () => {
      const problems = problemsOfModules({ TPS_CRM_PREVIEW_SECRET: 'short-secret' });
      expect(problems).toEqual(['TPS_CRM_PREVIEW_SECRET must be at least 32 bytes.']);
    });

    it('is refused when set in both forms, or as a development value outside TPS_DEV=1', () => {
      expect(
        problemsOfModules({ TPS_CRM_PREVIEW_SECRET: A, TPS_CRM_PREVIEW_SECRET_FILE: '/x' }),
      ).toEqual(['Set TPS_CRM_PREVIEW_SECRET or TPS_CRM_PREVIEW_SECRET_FILE, not both.']);
      const dev = { TPS_CRM_PREVIEW_SECRET: `${'d'.repeat(20)}-dev-value-not-a-secret` };
      expect(problemsOfModules(dev)).toEqual([
        'TPS_CRM_PREVIEW_SECRET is a development value, which works only with TPS_DEV=1.',
      ]);
      expect(loadModuleSettings({ ...dev, TPS_DEV: '1' }, readFile).crm).toBeDefined();
    });
  });

  describe('marketing email', () => {
    const together =
      'Set TPS_SUPPRESSION_SECRET and TPS_UNSUBSCRIBE_SECRET together: marketing email needs both.';

    it('is off with neither secret, and refused with only one', () => {
      expect(problemsOfModules({ TPS_SUPPRESSION_SECRET: A })).toEqual([together]);
      expect(problemsOfModules({ TPS_UNSUBSCRIBE_SECRET: A })).toEqual([together]);
    });

    it('reads one version of each as version 1, current', () => {
      const { marketing } = loadModuleSettings(
        { TPS_SUPPRESSION_SECRET: A, TPS_UNSUBSCRIBE_SECRET: B },
        readFile,
      );
      expect(marketing?.suppression.current).toBe(1);
      expect(marketing?.suppression.versions.get(1)?.reveal()).toBe(A);
      expect(marketing?.unsubscribe.versions.get(1)?.reveal()).toBe(B);
    });

    it('reads numbered versions, with the current one named', () => {
      const env = {
        TPS_SUPPRESSION_SECRET: A,
        TPS_SUPPRESSION_SECRET_2: B,
        TPS_SUPPRESSION_SECRET_CURRENT: '2',
        TPS_UNSUBSCRIBE_SECRET: C,
      };
      const { marketing } = loadModuleSettings(env, readFile);
      expect(marketing?.suppression.current).toBe(2);
      expect([...(marketing?.suppression.versions.keys() ?? [])]).toEqual([1, 2]);
    });

    it('needs the current version named when more than one is set, and set', () => {
      const base = { TPS_SUPPRESSION_SECRET: A, TPS_UNSUBSCRIBE_SECRET: B };
      expect(problemsOfModules({ ...base, TPS_SUPPRESSION_SECRET_2: C })).toEqual([
        'More than one TPS_SUPPRESSION_SECRET key version is set, so set TPS_SUPPRESSION_SECRET_CURRENT.',
      ]);
      expect(problemsOfModules({ ...base, TPS_UNSUBSCRIBE_SECRET_CURRENT: '3' })).toEqual([
        'TPS_UNSUBSCRIBE_SECRET_CURRENT must name a key version that is set.',
      ]);
    });

    it('refuses a short secret and a version name that is not one', () => {
      expect(
        problemsOfModules({
          TPS_SUPPRESSION_SECRET: 'too-short',
          TPS_UNSUBSCRIBE_SECRET: B,
          TPS_UNSUBSCRIBE_SECRET_256: C,
        }),
      ).toEqual([
        'TPS_SUPPRESSION_SECRET must be at least 32 bytes.',
        'TPS_UNSUBSCRIBE_SECRET_256 is not a setting. Name key versions TPS_UNSUBSCRIBE_SECRET_2 to _255.',
      ]);
    });
  });

  describe('public forms', () => {
    it('reads both keys', () => {
      const { forms } = loadModuleSettings(
        { TPS_FORMS_PROOF_KEY: A, TPS_FORMS_HASH_KEY: B },
        readFile,
      );
      expect(forms?.proofKey.reveal()).toBe(A);
      expect(forms?.hashKey.reveal()).toBe(B);
      expect(forms).toMatchObject({ difficulty: 14, noProof: true });
    });

    it('reads the difficulty and the switch for sending without the check, and refuses what is not a setting', () => {
      const keys = { TPS_FORMS_PROOF_KEY: A, TPS_FORMS_HASH_KEY: B };
      const { forms } = loadModuleSettings(
        { ...keys, TPS_FORMS_PROOF_DIFFICULTY: '20', TPS_FORMS_NO_PROOF_FALLBACK: '0' },
        readFile,
      );
      expect(forms).toMatchObject({ difficulty: 20, noProof: false });
      for (const value of ['7', '25', '1.5', 'fast', '']) {
        const env = { ...keys, TPS_FORMS_PROOF_DIFFICULTY: value };
        if (value === '') expect(loadModuleSettings(env, readFile).forms?.difficulty).toBe(14);
        else {
          expect(problemsOfModules(env), value).toEqual([
            'TPS_FORMS_PROOF_DIFFICULTY must be a whole number from 8 to 24.',
          ]);
        }
      }
      expect(problemsOfModules({ ...keys, TPS_FORMS_NO_PROOF_FALLBACK: 'off' })).toEqual([
        'TPS_FORMS_NO_PROOF_FALLBACK must be 1 or 0.',
      ]);
    });

    it('refuses one key without the other, a short key, and two keys that are the same', () => {
      const both =
        'Set TPS_FORMS_PROOF_KEY and TPS_FORMS_HASH_KEY together: public forms need both.';
      expect(problemsOfModules({ TPS_FORMS_PROOF_KEY: A })).toEqual([both]);
      expect(problemsOfModules({ TPS_FORMS_PROOF_KEY: A, TPS_FORMS_HASH_KEY: 'short' })).toEqual([
        'TPS_FORMS_HASH_KEY must be at least 32 bytes.',
      ]);
      expect(problemsOfModules({ TPS_FORMS_PROOF_KEY: A, TPS_FORMS_HASH_KEY: A })).toEqual([
        'TPS_FORMS_PROOF_KEY and TPS_FORMS_HASH_KEY must differ: each is used for one thing.',
      ]);
    });
  });

  describe('due diligence', () => {
    const KEY = 'registry-key-of-sixteen-or-more';

    it('leaves a register off with no key, and reads one that is set', () => {
      const { assure } = loadModuleSettings({ TPS_COMPANIES_HOUSE_API_KEY: KEY }, readFile);
      expect(assure.registryKeys.charityCommission).toBeUndefined();
      expect(assure.registryKeys.companiesHouse?.reveal()).toBe(KEY);
    });

    it('refuses a key that is too short, or set in both forms', () => {
      expect(problemsOfModules({ TPS_CHARITY_COMMISSION_API_KEY: 'short' })).toEqual([
        'TPS_CHARITY_COMMISSION_API_KEY must be at least 16 characters.',
      ]);
      const both = { TPS_COMPANIES_HOUSE_API_KEY: KEY, TPS_COMPANIES_HOUSE_API_KEY_FILE: '/x' };
      expect(problemsOfModules(both)).toEqual([
        'Set TPS_COMPANIES_HOUSE_API_KEY or TPS_COMPANIES_HOUSE_API_KEY_FILE, not both.',
      ]);
    });

    it('reads the sanctions list address, and refuses one that is not plain HTTPS', () => {
      const url = 'https://lists.example.org/sanctions.json';
      const { assure } = loadModuleSettings({ TPS_SANCTIONS_LIST_URL: url }, readFile);
      expect(assure.sanctionsListUrl).toEqual(new URL(url));
      expect(problemsOfModules({ TPS_SANCTIONS_LIST_URL: 'http://lists.example.org/x' })).toEqual([
        'TPS_SANCTIONS_LIST_URL must be an https:// address with no user name.',
      ]);
      expect(problemsOfModules({ TPS_SANCTIONS_LIST_URL: 'not a url' })).toEqual([
        'TPS_SANCTIONS_LIST_URL must be an https:// address.',
      ]);
    });

    it("reads the charity registers' addresses, and refuses former charities with no register", () => {
      const url = 'https://registers.example.org/download';
      const { assure } = loadModuleSettings(
        { TPS_OSCR_REGISTER_URL: url, TPS_CCNI_REGISTER_URL: url },
        readFile,
      );
      expect(assure.registerUrls).toEqual({ oscr: new URL(url), ccni: new URL(url) });
      expect(problemsOfModules({ TPS_OSCR_FORMER_REGISTER_URL: url })).toEqual([
        'TPS_OSCR_FORMER_REGISTER_URL needs TPS_OSCR_REGISTER_URL to be set as well.',
      ]);
      expect(problemsOfModules({ TPS_CCNI_REGISTER_URL: 'http://registers.example.org' })).toEqual([
        'TPS_CCNI_REGISTER_URL must be an https:// address with no user name.',
      ]);
    });
  });

  it('reports every problem at once and never repeats a secret', () => {
    const secretLooking = 'x'.repeat(8);
    const problems = problemsOfModules({
      TPS_CRM_PREVIEW_SECRET: secretLooking,
      TPS_FORMS_PROOF_KEY: secretLooking,
      TPS_CHARITY_COMMISSION_API_KEY: secretLooking,
    });
    expect(problems.length).toBeGreaterThanOrEqual(3);
    expect(problems.join()).not.toContain(secretLooking);
  });

  it('keeps every secret out of a log line and a JSON document', () => {
    const { crm } = loadModuleSettings({ TPS_CRM_PREVIEW_SECRET: A }, readFile);
    expect(JSON.stringify(crm)).not.toContain(A);
    expect(inspect(crm)).not.toContain(A);
  });
});
