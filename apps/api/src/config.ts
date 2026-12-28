// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The API's settings, read from the environment only and checked with Zod
// before anything else starts (ADR 0005). Follows the conventions of the
// database scripts (packages/db/scripts/settings.ts):
//
//   - No default credentials or addresses. A missing value stops the API with
//     a message naming the variable. Only the log level has a default.
//   - A secret comes from NAME, or from the file named by NAME_FILE (a mounted
//     Compose or Kubernetes secret). Setting both is an error.
//   - A database server that is not on this machine needs TPS_DB_TLS:
//     verify-full, or disable on a private network such as Compose's.
//   - Proxies are trusted only by address: TPS_API_TRUST_PROXY lists
//     the addresses or ranges of the reverse proxy, and nothing is trusted
//     when it is unset.
//   - TPS_PORTAL_CSS is on unless it says off: whether funders may use their
//     own CSS on the portal (ADR 0046).
//   - A development password is accepted only with TPS_DEV=1 and a
//     database server on this machine, and TPS_DEV=1 makes the
//     listener bind to the loopback address.
//   - The mail server is required: host, port, TLS mode and sender. The TLS
//     mode is starttls, tls, or none, which is accepted only for a
//     mail server at a loopback IP address, so mail never leaves the machine
//     (or the stack's shared network namespace), and with a login only with
//     TPS_DEV=1. Its user and password are set together or not at all.
//   - The API refuses to start with HTTP_PROXY, HTTPS_PROXY or
//     NODE_USE_ENV_PROXY set, in any case (ADR 0010): a proxy would resolve
//     names where the API cannot check them.
//
// Every problem is reported at once, so one restart fixes them all.

import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

import {
  readListUrl,
  readRegisterUrls,
  readRegistryKeys,
  type RegisterUrls,
  type RegistryKeys,
} from '@pixel-scientists/assure/server';
import { readSources, type GrantsSource } from '@pixel-scientists/atlas/server';
import { isLoopbackHost, readSecret, type Env } from '@pixel-scientists/db';
import { emailSchema } from '@pixel-scientists/domain/auth';
import { PROOF_DIFFICULTY } from '@pixel-scientists/forms/contracts';
import { z } from 'zod';

export type { Env };

/** A secret that never reaches a log line or a JSON document by accident. */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  /** The secret itself. Call this only where it is used. */
  reveal(): string {
    return this.#value;
  }

  toJSON(): string {
    return '[redacted]';
  }

  toString(): string {
    return '[redacted]';
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return 'Secret([redacted])';
  }
}

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const SMTP_TLS_MODES = ['starttls', 'tls', 'none'] as const;
export type SmtpTlsMode = (typeof SMTP_TLS_MODES)[number];

const SMTP_REQUIRED = ['TPS_SMTP_HOST', 'TPS_SMTP_PORT', 'TPS_SMTP_TLS', 'TPS_SMTP_FROM'] as const;

/** The outbound mail server (ADR 0010: a fixed destination, reached only through its own client). */
export interface SmtpSettings {
  readonly host: string;
  readonly port: number;
  /** starttls: upgrade or fail. tls: encrypted from the first byte. none: a loopback IP address only. */
  readonly tls: SmtpTlsMode;
  /** The address mail is sent from. */
  readonly from: string;
  readonly auth?: { readonly user: string; readonly password: Secret };
  /**
   * TPS_SMTP_SKIP_TEST_DOMAINS=1: mail to a name reserved for tests and
   * examples (RFC 2606, RFC 6761), such as the demo seed's, is never handed to
   * the mail server, which could only bounce it.
   */
  readonly skipTestDomains?: boolean;
  /**
   * TPS_SMTP_MAILING_HOST: a second relay for mailings (marketing email with
   * an unsubscribe link) and nothing else, on the same port and TLS, for a
   * provider that keeps bulk mail apart, such as Postmark's broadcast host.
   * Its own login, or the main one when it has none.
   */
  readonly mailingRelay?: {
    readonly host: string;
    readonly auth?: { readonly user: string; readonly password: Secret };
  };
}

export interface Config {
  /** TPS_DEV=1: development values may be used, and the listener binds to loopback. */
  readonly development: boolean;
  readonly logLevel: LogLevel;
  readonly listen: { readonly host: string; readonly port: number };
  /** Addresses or ranges of the reverse proxies whose forwarded headers are believed. */
  readonly trustProxy: readonly string[];
  /** Whether funders may use their own CSS on the portal (ADR 0046). */
  readonly portalCss: boolean;
  /** Connection to PostgreSQL as the `app_api` role. */
  readonly database: {
    readonly host: string;
    readonly port: number;
    readonly database: string;
    readonly password: Secret;
    /** Left out for a server on this machine, which is reached without TLS. */
    readonly tls?: { readonly mode: 'verify-full' | 'disable'; readonly ca?: string };
  };
  readonly smtp: SmtpSettings;
  /** The release this image was built for (TPS_RELEASE), such as v0.4.0. Left out in development. */
  readonly release?: string;
}

/** Thrown when the environment does not hold a valid configuration. */
export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      [
        'The API cannot start because its settings are not valid:',
        ...problems.map((problem) => `  - ${problem}`),
      ].join('\n'),
    );
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

const MINIMUM_PASSWORD_LENGTH = 16;

/** The fixed development passwords in infra/compose/compose.dev.yaml all end like this. */
const DEVELOPMENT_PASSWORD = /not-a-secret$/;

/** The same rule as DATABASE_NAME in packages/db/scripts/settings.ts. */
const DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
const SYSTEM_DATABASES = new Set(['postgres', 'template0', 'template1']);

/** A release tag, as the release workflow takes them. */
const RELEASE_TAG = /^v[0-9]+\.[0-9]+\.[0-9]+$/;

const HOST_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

const LOOPBACK_HOST = '127.0.0.1';

/** Variables that can also come from a file, named by NAME_FILE. */
const FILE_VARIABLES = [
  'TPS_DB_APP_API_PASSWORD',
  'TPS_DB_TLS_CA',
  'TPS_SMTP_PASSWORD',
  'TPS_SMTP_MAILING_PASSWORD',
] as const;

/** Proxy variables that the API refuses, in any case. */
const PROXY_VARIABLES: ReadonlySet<string> = new Set([
  'http_proxy',
  'https_proxy',
  'node_use_env_proxy',
]);

function required(name: string): z.ZodString {
  return z.string({ error: () => `Set ${name}.` }).min(1, `Set ${name}.`);
}

function portVariable(name: string) {
  const message = `${name} must be a port number from 1 to 65535.`;
  return required(name)
    .regex(/^[0-9]{1,5}$/, message)
    .transform(Number)
    .pipe(z.number().min(1, message).max(65535, message));
}

function hostVariable(name: string): z.ZodString {
  const message = `${name} must be a host name or an IP address.`;
  return required(name).refine((host) => isIP(host) !== 0 || HOST_NAME.test(host), message);
}

/** True for a control character, which includes every line break, so a value cannot add a header line. */
export function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

const MAX_TRUSTED_PROXIES = 32;

/** An address, or a range such as 10.0.0.0/8. A range of every address trusts everyone, so it is refused. */
function isTrustedProxy(entry: string): boolean {
  const [address = '', prefix, ...rest] = entry.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return (
    /^[0-9]{1,3}$/.test(prefix) &&
    Number(prefix) >= 1 &&
    Number(prefix) <= (family === 4 ? 32 : 128)
  );
}

/**
 * The schema for the environment. Its keys are the variable names, so a
 * problem always names its variable. `development` is TPS_DEV, read
 * first, because it decides which address the listener may use.
 */
function environmentSchema(development: boolean) {
  return z
    .object({
      TPS_DEV: z
        .enum(['0', '1'], { error: () => 'TPS_DEV must be 1, or unset.' })
        .optional()
        .transform((value) => value === '1'),
      // Set by the release image (infra/docker/api.Dockerfile); /health reports it.
      TPS_RELEASE: z
        .string()
        .regex(RELEASE_TAG, 'TPS_RELEASE must be a release tag, such as v1.2.3.')
        .optional(),
      TPS_LOG_LEVEL: z
        .enum(LOG_LEVELS, {
          error: () => `TPS_LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}.`,
        })
        .default('info'),
      // In development the listener binds to loopback, so no address is needed.
      TPS_API_HOST: development
        ? hostVariable('TPS_API_HOST')
            .refine(
              isLoopbackHost,
              'TPS_API_HOST must be a loopback address while TPS_DEV=1. ' +
                'Unset TPS_DEV to listen on another address.',
            )
            .optional()
        : hostVariable('TPS_API_HOST'),
      TPS_API_PORT: portVariable('TPS_API_PORT'),
      // Set to off, no funder's own CSS is taken or served.
      TPS_PORTAL_CSS: z
        .enum(['on', 'off'], { error: () => 'TPS_PORTAL_CSS must be on or off.' })
        .default('on'),
      TPS_API_TRUST_PROXY: z
        .string()
        .transform((value) => value.split(',').map((entry) => entry.trim()))
        .pipe(
          z
            .array(z.string())
            .max(MAX_TRUSTED_PROXIES)
            .refine(
              (entries) => entries.every(isTrustedProxy),
              'TPS_API_TRUST_PROXY must list proxy addresses or ranges, such as 10.0.0.0/8, ' +
                'separated by commas. A range of every address is not allowed.',
            ),
        )
        .optional(),
      TPS_DB_HOST: hostVariable('TPS_DB_HOST'),
      TPS_DB_PORT: portVariable('TPS_DB_PORT'),
      TPS_DB_NAME: required('TPS_DB_NAME').refine(
        (name) => DATABASE_NAME.test(name) && !SYSTEM_DATABASES.has(name),
        'TPS_DB_NAME must be 1 to 63 characters of lower-case letters, digits and ' +
          "underscores, not starting with a digit, and not one of PostgreSQL's own databases.",
      ),
      TPS_DB_TLS: z
        .enum(['verify-full', 'disable'], {
          error: () => 'TPS_DB_TLS must be verify-full or disable.',
        })
        .optional(),
      // The server's own certificate authority, in PEM, when Node.js does not trust it already.
      TPS_DB_TLS_CA: z
        .string()
        .min(1, 'TPS_DB_TLS_CA must hold a certificate in PEM format.')
        .optional(),
      TPS_DB_APP_API_PASSWORD: z
        .string({
          error: () => 'Set TPS_DB_APP_API_PASSWORD or TPS_DB_APP_API_PASSWORD_FILE.',
        })
        .min(
          MINIMUM_PASSWORD_LENGTH,
          `TPS_DB_APP_API_PASSWORD must be at least ${String(MINIMUM_PASSWORD_LENGTH)} characters.`,
        ),
      TPS_SMTP_HOST: hostVariable('TPS_SMTP_HOST'),
      TPS_SMTP_PORT: portVariable('TPS_SMTP_PORT'),
      TPS_SMTP_TLS: z.enum(SMTP_TLS_MODES, {
        error: () => 'TPS_SMTP_TLS must be starttls, tls or none.',
      }),
      TPS_SMTP_USER: z
        .string()
        .max(256)
        .refine(
          (user) => user !== '' && !hasControlCharacter(user),
          'TPS_SMTP_USER must be 1 to 256 characters with no control characters.',
        )
        .optional(),
      TPS_SMTP_PASSWORD: z
        .string()
        .max(256)
        .refine(
          (password) => !hasControlCharacter(password),
          'TPS_SMTP_PASSWORD must be at most 256 characters with no control characters.',
        )
        .optional(),
      TPS_SMTP_SKIP_TEST_DOMAINS: z
        .enum(['0', '1'], { error: () => 'TPS_SMTP_SKIP_TEST_DOMAINS must be 1 or 0.' })
        .optional()
        .transform((value) => value === '1'),
      TPS_SMTP_MAILING_HOST: hostVariable('TPS_SMTP_MAILING_HOST').optional(),
      TPS_SMTP_MAILING_USER: z
        .string()
        .max(256)
        .refine(
          (user) => user !== '' && !hasControlCharacter(user),
          'TPS_SMTP_MAILING_USER must be 1 to 256 characters with no control characters.',
        )
        .optional(),
      TPS_SMTP_MAILING_PASSWORD: z
        .string()
        .max(256)
        .refine(
          (password) => !hasControlCharacter(password),
          'TPS_SMTP_MAILING_PASSWORD must be at most 256 characters with no control characters.',
        )
        .optional(),
      TPS_SMTP_FROM: z
        .string()
        .refine(
          (from) =>
            from === from.trim() &&
            !hasControlCharacter(from) &&
            emailSchema.safeParse(from).success,
          'TPS_SMTP_FROM must be an email address, such as grants@example.org.',
        ),
    })
    .superRefine((env, context) => {
      if (env.TPS_DB_TLS === undefined && !isLoopbackHost(env.TPS_DB_HOST)) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_DB_TLS'],
          message:
            'Set TPS_DB_TLS to verify-full, or to disable on a private network. ' +
            'Only a database server on this machine is reached without TLS by default.',
        });
      }
      if (env.TPS_DB_TLS_CA !== undefined && env.TPS_DB_TLS !== 'verify-full') {
        context.addIssue({
          code: 'custom',
          path: ['TPS_DB_TLS_CA'],
          message: 'TPS_DB_TLS_CA is used only with TPS_DB_TLS=verify-full.',
        });
      }
      if (env.TPS_SMTP_USER === undefined && env.TPS_SMTP_PASSWORD !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_SMTP_USER'],
          message: 'Set TPS_SMTP_USER, or leave out the password: they go together.',
        });
      }
      if (env.TPS_SMTP_USER !== undefined && env.TPS_SMTP_PASSWORD === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_SMTP_PASSWORD'],
          message:
            'Set TPS_SMTP_PASSWORD or TPS_SMTP_PASSWORD_FILE, or leave out the ' +
            'user: they go together.',
        });
      }
      if (env.TPS_SMTP_MAILING_USER === undefined && env.TPS_SMTP_MAILING_PASSWORD !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_SMTP_MAILING_USER'],
          message: 'Set TPS_SMTP_MAILING_USER, or leave out its password: they go together.',
        });
      }
      if (env.TPS_SMTP_MAILING_USER !== undefined && env.TPS_SMTP_MAILING_PASSWORD === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_SMTP_MAILING_PASSWORD'],
          message:
            'Set TPS_SMTP_MAILING_PASSWORD or TPS_SMTP_MAILING_PASSWORD_FILE, or leave out ' +
            'the mailing user: they go together.',
        });
      }
      if (env.TPS_SMTP_MAILING_USER !== undefined && env.TPS_SMTP_MAILING_HOST === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_SMTP_MAILING_HOST'],
          message: 'Set TPS_SMTP_MAILING_HOST for the mailing login, or leave the login out.',
        });
      }
      // An IP literal, not a name: the mail client asks DNS before /etc/hosts,
      // so a spoofed answer could send a name such as localhost elsewhere.
      const loopbackIp = (host: string) => isIP(host) !== 0 && isLoopbackHost(host);
      const smtpHosts = [env.TPS_SMTP_HOST, env.TPS_SMTP_MAILING_HOST ?? env.TPS_SMTP_HOST];
      if (env.TPS_SMTP_TLS === 'none' && !smtpHosts.every(loopbackIp)) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_SMTP_TLS'],
          message:
            'TPS_SMTP_TLS=none works only for a mail server at a loopback IP address, ' +
            'such as 127.0.0.1. Use starttls or tls.',
        });
      }
      if (env.TPS_SMTP_TLS === 'none' && env.TPS_SMTP_USER !== undefined && !development) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_SMTP_USER'],
          message:
            'A mail server login is sent in clear with TPS_SMTP_TLS=none, so it is allowed ' +
            'only with TPS_DEV=1. Use starttls or tls, or a relay that needs no login.',
        });
      }
      const developmentServer = env.TPS_DEV && isLoopbackHost(env.TPS_DB_HOST);
      if (DEVELOPMENT_PASSWORD.test(env.TPS_DB_APP_API_PASSWORD) && !developmentServer) {
        context.addIssue({
          code: 'custom',
          path: ['TPS_DB_APP_API_PASSWORD'],
          message:
            'TPS_DB_APP_API_PASSWORD is a development password, which works only with ' +
            'TPS_DEV=1 against a database server on this machine. Set a real one.',
        });
      }
    });
}

type Values = z.infer<ReturnType<typeof environmentSchema>>;

function mailSettings(values: Values): SmtpSettings {
  const { TPS_SMTP_HOST: host, TPS_SMTP_PORT: port } = values;
  const { TPS_SMTP_TLS: tls, TPS_SMTP_FROM: from } = values;
  const { TPS_SMTP_USER: user, TPS_SMTP_PASSWORD: password } = values;
  return {
    host,
    port,
    tls,
    from,
    ...(values.TPS_SMTP_SKIP_TEST_DOMAINS ? { skipTestDomains: true } : {}),
    ...(values.TPS_SMTP_MAILING_HOST === undefined
      ? {}
      : { mailingRelay: mailingRelay(values.TPS_SMTP_MAILING_HOST, values) }),
    ...(user === undefined || password === undefined
      ? {}
      : { auth: { user, password: new Secret(password) } }),
  };
}

function mailingRelay(host: string, values: Values): NonNullable<SmtpSettings['mailingRelay']> {
  const { TPS_SMTP_MAILING_USER: user, TPS_SMTP_MAILING_PASSWORD: password } = values;
  return {
    host,
    ...(user === undefined || password === undefined
      ? {}
      : { auth: { user, password: new Secret(password) } }),
  };
}

/** Every variable the schema reads, in the order problems are reported. */
const VARIABLES = Object.keys(environmentSchema(false).shape);

/**
 * Read a value from NAME, or from the file named by NAME_FILE, with a final
 * newline removed. Returns a problem instead of throwing, so every problem
 * can be reported together. A variable that is set in neither form is not an
 * error here: the schema says whether it is required.
 */
function resolveFileVariable(
  env: Env,
  name: string,
  readFile: (path: string) => string,
): { value?: string; problem?: string } {
  if ((env[name] ?? '') === '' && (env[`${name}_FILE`] ?? '') === '') return {};
  try {
    return { value: readSecret(env, name, readFile) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : `Set ${name}.` };
  }
}

function readTextFile(path: string): string {
  return readFileSync(path, 'utf8');
}

/**
 * Validate the environment. Returns the configuration, or throws a
 * ConfigError that names every variable that is missing or not valid. A
 * variable set to an empty string counts as not set.
 */
export function loadConfig(env: Env, readFile: (path: string) => string = readTextFile): Config {
  const raw: Record<string, string | undefined> = {};
  for (const name of VARIABLES) {
    const value = env[name];
    raw[name] = value === '' ? undefined : value;
  }

  // Problems by variable, so a variable is reported once.
  const problems = new Map<string, string>();
  for (const name of FILE_VARIABLES) {
    const resolved = resolveFileVariable(env, name, readFile);
    raw[name] = resolved.value;
    if (resolved.problem !== undefined) problems.set(name, resolved.problem);
  }

  const proxies = Object.keys(env)
    .filter((name) => PROXY_VARIABLES.has(name.toLowerCase()))
    .map(
      (name) =>
        `${name} is set. The API does not use a proxy, so unset it: ` +
        'a proxy would resolve names where the API cannot check them.',
    );

  // Checked here, not in the schema, so it is reported with every other problem.
  for (const name of SMTP_REQUIRED) {
    if (raw[name] === undefined) problems.set(name, `Set ${name}.`);
  }

  const result = environmentSchema(raw['TPS_DEV'] === '1').safeParse(raw);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const name = String(issue.path[0]);
      if (!problems.has(name)) problems.set(name, issue.message);
    }
  }
  if (problems.size > 0 || proxies.length > 0 || !result.success) {
    const ordered = VARIABLES.flatMap((name) => {
      const problem = problems.get(name);
      return problem === undefined ? [] : [problem];
    });
    throw new ConfigError([...ordered, ...proxies]);
  }

  const values = result.data;
  const tlsMode = values.TPS_DB_TLS;
  const tlsCa = values.TPS_DB_TLS_CA;
  return {
    development: values.TPS_DEV,
    logLevel: values.TPS_LOG_LEVEL,
    listen: { host: values.TPS_API_HOST ?? LOOPBACK_HOST, port: values.TPS_API_PORT },
    trustProxy: values.TPS_API_TRUST_PROXY ?? [],
    portalCss: values.TPS_PORTAL_CSS === 'on',
    database: {
      host: values.TPS_DB_HOST,
      port: values.TPS_DB_PORT,
      database: values.TPS_DB_NAME,
      password: new Secret(values.TPS_DB_APP_API_PASSWORD),
      tls:
        tlsMode === undefined
          ? undefined
          : { mode: tlsMode, ...(tlsCa === undefined ? {} : { ca: tlsCa }) },
    },
    smtp: mailSettings(values),
    ...(values.TPS_RELEASE === undefined ? {} : { release: values.TPS_RELEASE }),
  };
}

/** The secrets by key version, and the version that signs or hashes new values. */
export interface VersionedSecrets {
  readonly current: number;
  readonly versions: ReadonlyMap<number, Secret>;
}

/**
 * What the modules' wiring needs beyond the platform's settings. A feature
 * whose setting is absent stays off; a setting that is set badly stops
 * start-up with a message that names the variable, never its value.
 */
export interface ModuleSettings {
  /** TPS_CRM_PREVIEW_SECRET: signs the crm merge preview tokens. */
  readonly crm: { readonly previewSecret: Secret } | undefined;
  /**
   * Marketing email (ADR 0033), only when both are set: the suppression
   * hash secret, TPS_SUPPRESSION_SECRET, and the unsubscribe token
   * secret, TPS_UNSUBSCRIBE_SECRET, each by key version.
   */
  readonly marketing:
    { readonly suppression: VersionedSecrets; readonly unsubscribe: VersionedSecrets } | undefined;
  /**
   * TPS_FORMS_PROOF_KEY and TPS_FORMS_HASH_KEY (ADR 0036), only when both are
   * set. The browser check's difficulty in leading zero bits
   * (TPS_FORMS_PROOF_DIFFICULTY, 8 to 24) and whether a response may be sent
   * without it (TPS_FORMS_NO_PROOF_FALLBACK, 1 or 0, on by default), which
   * an operator changes by restarting.
   */
  readonly forms:
    | {
        readonly proofKey: Secret;
        readonly hashKey: Secret;
        readonly difficulty: number;
        readonly noProof: boolean;
      }
    | undefined;
  /**
   * The registry keys, TPS_SANCTIONS_LIST_URL, and the addresses of the
   * Scottish and Northern Irish charity registers (ADR 0031); a register
   * without a key, or that has never been downloaded, is off.
   */
  readonly assure: {
    readonly registryKeys: RegistryKeys;
    readonly sanctionsListUrl: URL | undefined;
    readonly registerUrls?: RegisterUrls;
  };
  /**
   * TPS_OPEN_GRANTS_SOURCES (ADR 0086): where the open grants data on Funding
   * Map comes from. Only the worker fetches it. Optional in the type, as for
   * connect.
   */
  readonly atlas?: { readonly sources: readonly GrantsSource[] } | undefined;
  /**
   * TPS_BANK_DETAILS_SECRET, by key version (ADR 0043): seals payee bank
   * details, and is no other secret's. Without it Payments keeps and shows
   * no bank details, and releases no payment file.
   */
  readonly finance?: { readonly bankDetails: VersionedSecrets } | undefined;
  /**
   * TPS_CONNECT_SECRET, by key version (ADR 0055): seals webhook signing
   * secrets. Without it no signing secret can be made, so no webhook sends.
   * Optional in the type, so a settings object written before connect needs
   * no line for it.
   */
  readonly connect?: { readonly secret: VersionedSecrets } | undefined;
  /**
   * Warehouse feeds (ADR 0061). TPS_WAREHOUSE_SECRET, by key version, seals
   * a feed's key or password; without it no feed can keep one.
   * TPS_WAREHOUSE_HOSTING_IDENTITY=1 lets a BigQuery feed use the identity
   * the server runs as on Google Cloud, from the metadata server.
   * TPS_WAREHOUSE_PRIVATE_NETWORK=1 lets a PostgreSQL feed reach a private
   * address, and go without TLS there. Optional in the type, as for connect.
   */
  readonly warehouse?:
    | {
        readonly secret: VersionedSecrets | undefined;
        readonly hostingIdentity: boolean;
        readonly privateNetwork: boolean;
      }
    | undefined;
  /**
   * Emails logged against records (ADR 0062), on only when all three are
   * set. TPS_MAIL_LOG_SECRET is the bearer secret the mail relay posts
   * with. TPS_MAIL_LOG_DOMAIN is the domain of the logging addresses,
   * `log+<token>@<domain>` (TPS_MAIL_LOG_LOCAL_PART changes `log`).
   * TPS_MAIL_LOG_AUTHSERV_ID names the relay in the Authentication-Results
   * header it adds, which says whether the sender's domain signed the
   * message. The worker reads all but the secret, which is the relay's to
   * the API: it gives each emailed conversation a reply address of the same
   * kind (ADR 0096). Optional in the type, as for connect.
   */
  readonly mailLog?:
    | {
        readonly secret?: Secret | undefined;
        readonly domain: string;
        readonly localPart: string;
        readonly authservId: string;
      }
    | undefined;
}

const MODULE_SECRET_BYTES = 32;
/** A starting point: ADR 0036 sets it by measurement, so that a low-end phone finishes in about 2 seconds. */
const DEFAULT_PROOF_DIFFICULTY = 14;
const REGISTRY_KEY_BYTES = 16;
const MAX_KEY_VERSION = 255;
const KEY_VERSION_SUFFIX = /^([2-9]|[1-9][0-9]{1,2})(?:_FILE)?$/;

/**
 * The versions of one secret: NAME is version 1, NAME_<n> is version n (2 to
 * 255), and NAME_CURRENT names the version that signs new values, which is
 * needed when more than one is set. Undefined when none is set.
 */
function versionedSecrets(
  name: string,
  read: (name: string) => Secret | undefined,
  env: Env,
  problems: string[],
): VersionedSecrets | undefined {
  const versions = new Map<number, Secret>();
  const first = read(name);
  if (first !== undefined) versions.set(1, first);
  const seen = new Set<string>();
  for (const [key, value] of Object.entries(env)) {
    const ignored = [`${name}_FILE`, `${name}_CURRENT`];
    if (!value || !key.startsWith(`${name}_`) || ignored.includes(key)) continue;
    const version = KEY_VERSION_SUFFIX.exec(key.slice(name.length + 1))?.[1];
    if (version === undefined || Number(version) > MAX_KEY_VERSION) {
      problems.push(`${key} is not a setting. Name key versions ${name}_2 to _${MAX_KEY_VERSION}.`);
    } else if (!seen.has(version)) {
      seen.add(version);
      const secret = read(`${name}_${version}`);
      if (secret !== undefined) versions.set(Number(version), secret);
    }
  }
  if (versions.size === 0) return undefined;
  const named = env[`${name}_CURRENT`] || undefined;
  if (named === undefined) {
    if (versions.size === 1) return { current: [...versions.keys()][0] as number, versions };
    problems.push(`More than one ${name} key version is set, so set ${name}_CURRENT.`);
  } else if (/^[1-9][0-9]{0,2}$/.test(named) && versions.has(Number(named))) {
    return { current: Number(named), versions };
  } else {
    problems.push(`${name}_CURRENT must name a key version that is set.`);
  }
  return undefined;
}

/** Read and check the modules' settings, or throw a ConfigError naming every problem. */
export function loadModuleSettings(
  env: Env,
  readFile: (path: string) => string = readTextFile,
  /** The worker answers no relay, so it runs without the relay's secret. */
  { relaySecret = true }: { readonly relaySecret?: boolean } = {},
): ModuleSettings {
  const problems: string[] = [];
  const development = env['TPS_DEV'] === '1';
  const secret = (name: string, minimum = MODULE_SECRET_BYTES): Secret | undefined => {
    if ((env[name] ?? '') === '' && (env[`${name}_FILE`] ?? '') === '') return undefined;
    try {
      const value = readSecret(env, name, readFile);
      if (Buffer.byteLength(value) < minimum) {
        problems.push(`${name} must be at least ${String(minimum)} bytes.`);
      } else if (DEVELOPMENT_PASSWORD.test(value) && !development) {
        problems.push(`${name} is a development value, which works only with TPS_DEV=1.`);
      } else return new Secret(value);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : `Set ${name}.`);
    }
    return undefined;
  };

  const previewSecret = secret('TPS_CRM_PREVIEW_SECRET');

  const before = problems.length;
  const suppression = versionedSecrets('TPS_SUPPRESSION_SECRET', secret, env, problems);
  const unsubscribe = versionedSecrets('TPS_UNSUBSCRIBE_SECRET', secret, env, problems);
  if (problems.length === before && (suppression === undefined) !== (unsubscribe === undefined)) {
    problems.push(
      'Set TPS_SUPPRESSION_SECRET and TPS_UNSUBSCRIBE_SECRET together: marketing email needs both.',
    );
  }

  const formsBefore = problems.length;
  const proofKey = secret('TPS_FORMS_PROOF_KEY');
  const hashKey = secret('TPS_FORMS_HASH_KEY');
  // A key that was refused is reported once, not again as missing.
  if (problems.length === formsBefore) {
    if ((proofKey === undefined) !== (hashKey === undefined)) {
      problems.push(
        'Set TPS_FORMS_PROOF_KEY and TPS_FORMS_HASH_KEY together: public forms need both.',
      );
    } else if (proofKey !== undefined && proofKey.reveal() === hashKey?.reveal()) {
      problems.push(
        'TPS_FORMS_PROOF_KEY and TPS_FORMS_HASH_KEY must differ: each is used for one thing.',
      );
    }
  }

  const difficulty = env['TPS_FORMS_PROOF_DIFFICULTY'] || String(DEFAULT_PROOF_DIFFICULTY);
  if (
    !/^[0-9]{1,2}$/.test(difficulty) ||
    Number(difficulty) < PROOF_DIFFICULTY.min ||
    Number(difficulty) > PROOF_DIFFICULTY.max
  ) {
    problems.push(
      `TPS_FORMS_PROOF_DIFFICULTY must be a whole number from ${String(PROOF_DIFFICULTY.min)} to ${String(PROOF_DIFFICULTY.max)}.`,
    );
  }
  const noProof = env['TPS_FORMS_NO_PROOF_FALLBACK'] || '1';
  if (noProof !== '1' && noProof !== '0') {
    problems.push('TPS_FORMS_NO_PROOF_FALLBACK must be 1 or 0.');
  }

  const connectSecret = versionedSecrets('TPS_CONNECT_SECRET', secret, env, problems);

  let registryKeys: RegistryKeys = {};
  try {
    registryKeys = readRegistryKeys(env);
    for (const [name, key] of [
      ['TPS_CHARITY_COMMISSION_API_KEY', registryKeys.charityCommission],
      ['TPS_COMPANIES_HOUSE_API_KEY', registryKeys.companiesHouse],
    ] as const) {
      if (key !== undefined && key.reveal().length < REGISTRY_KEY_BYTES) {
        problems.push(`${name} must be at least ${String(REGISTRY_KEY_BYTES)} characters.`);
      }
    }
  } catch (error) {
    problems.push(error instanceof Error ? error.message : 'A registry key is not valid.');
  }
  let sanctionsListUrl: URL | undefined;
  try {
    sanctionsListUrl = readListUrl(env);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : 'TPS_SANCTIONS_LIST_URL is not valid.');
  }

  let registerUrls: RegisterUrls = {};
  try {
    registerUrls = readRegisterUrls(env);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : 'A register address is not valid.');
  }
  let openGrants: readonly GrantsSource[] = [];
  try {
    openGrants = readSources(env);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : 'TPS_OPEN_GRANTS_SOURCES is not valid.');
  }

  const bankDetails = versionedSecrets('TPS_BANK_DETAILS_SECRET', secret, env, problems);

  const warehouseSecret = versionedSecrets('TPS_WAREHOUSE_SECRET', secret, env, problems);
  const flag = (name: string): boolean => {
    const value = env[name] || '0';
    if (value !== '1' && value !== '0') problems.push(`${name} must be 1 or 0.`);
    return value === '1';
  };
  const hostingIdentity = flag('TPS_WAREHOUSE_HOSTING_IDENTITY');
  const privateNetwork = flag('TPS_WAREHOUSE_PRIVATE_NETWORK');

  const mailLogSecret = relaySecret ? secret('TPS_MAIL_LOG_SECRET') : undefined;
  const mailLogDomain = (env['TPS_MAIL_LOG_DOMAIN'] ?? '').trim().toLowerCase();
  const mailLogLocalPart = (env['TPS_MAIL_LOG_LOCAL_PART'] || 'log').trim().toLowerCase();
  const authservId = (env['TPS_MAIL_LOG_AUTHSERV_ID'] ?? '').trim().toLowerCase();
  const mailLogParts = [
    ...(relaySecret ? [mailLogSecret !== undefined] : []),
    mailLogDomain !== '',
    authservId !== '',
  ];
  if (mailLogParts.some(Boolean) && !mailLogParts.every(Boolean)) {
    problems.push(
      relaySecret
        ? 'Set TPS_MAIL_LOG_SECRET, TPS_MAIL_LOG_DOMAIN and TPS_MAIL_LOG_AUTHSERV_ID together, or none of them.'
        : 'Set TPS_MAIL_LOG_DOMAIN and TPS_MAIL_LOG_AUTHSERV_ID together, or neither of them.',
    );
  }
  if (
    mailLogDomain !== '' &&
    !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(mailLogDomain)
  ) {
    problems.push('TPS_MAIL_LOG_DOMAIN must be a domain name, like log.example.org.');
  }
  if (!/^[a-z0-9]([a-z0-9._-]{0,30}[a-z0-9])?$/.test(mailLogLocalPart)) {
    problems.push(
      'TPS_MAIL_LOG_LOCAL_PART must be up to 32 letters, digits, dots, hyphens or underscores.',
    );
  }
  if (authservId !== '' && !/^[a-z0-9.-]{1,253}$/.test(authservId)) {
    problems.push('TPS_MAIL_LOG_AUTHSERV_ID must be the host name the relay names itself with.');
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return {
    finance: bankDetails === undefined ? undefined : { bankDetails },
    crm: previewSecret === undefined ? undefined : { previewSecret },
    marketing:
      suppression === undefined || unsubscribe === undefined
        ? undefined
        : { suppression, unsubscribe },
    forms:
      proofKey === undefined || hashKey === undefined
        ? undefined
        : { proofKey, hashKey, difficulty: Number(difficulty), noProof: noProof === '1' },
    assure: { registryKeys, sanctionsListUrl, registerUrls },
    atlas: { sources: openGrants },
    connect: connectSecret === undefined ? undefined : { secret: connectSecret },
    warehouse: { secret: warehouseSecret, hostingIdentity, privateNetwork },
    mailLog: !mailLogParts.every(Boolean)
      ? undefined
      : {
          secret: mailLogSecret,
          domain: mailLogDomain,
          localPart: mailLogLocalPart,
          authservId,
        },
  };
}
