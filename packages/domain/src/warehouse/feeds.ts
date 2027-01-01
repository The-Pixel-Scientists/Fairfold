// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Warehouse feeds (#214, ADR 0061): the funder's warehouse kept up to date
// on a schedule, in place of downloading the snapshot by hand. A feed sends
// the same star-schema tables the snapshot holds to the funder's own
// BigQuery dataset or PostgreSQL database. Each run sends only the versions
// kept since the last run that worked, so a table's history builds up in the
// warehouse as it does in Fairfold.
//
// A feed's credential is written once and never read back: a BigQuery
// service account key or a PostgreSQL password is sealed under the server's
// warehouse secret. Where the operator allows it, a BigQuery feed can use
// the identity Fairfold runs as on Google Cloud instead, with no key at all.
//
// `platform.warehouse_feeds.manage` sets feeds up. Setting one up, changing
// and archiving it need a recent sign-in; sending now does not. Every run, scheduled or asked for, is listed with
// what it sent or why it failed, in words a funder can act on.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import { idSchema } from '../id.ts';
import { catalogueParams, inOurWords } from '../platform/messages.ts';
import { moduleSchema } from '../platform/modules.ts';

/** Text that must match `pattern`, with words that say how. */
const matching = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .refine((value) => pattern.test(value), inOurWords(message));

export const feedKinds = ['bigquery', 'postgres'] as const;
export type FeedKind = (typeof feedKinds)[number];

/** `changes` sends within minutes of a record changing, and once a day whatever happens. */
export const feedSchedules = ['changes', 'hourly', 'daily', 'paused'] as const;
export type FeedSchedule = (typeof feedSchedules)[number];

export const feedCredentials = ['key', 'hosting', 'password'] as const;
export type FeedCredential = (typeof feedCredentials)[number];

/** The most feeds one funder keeps, archived ones aside. */
export const MAX_FEEDS = 5;

/** The longest service account key accepted: Google's are about 2.4 KB. */
export const MAX_KEY_BYTES = 16 * 1024;

export const bigQueryTargetSchema = z.strictObject({
  /** The Google Cloud project's id (not its name or number). */
  project: matching(
    /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/,
    'Enter the project id: 6 to 30 lower case letters, digits and hyphens.',
  ),
  /** The dataset, which must exist already: a feed never creates one. */
  dataset: matching(
    /^[A-Za-z0-9_]{1,1024}$/,
    'Enter the dataset name: letters, digits and underscores only.',
  ),
});

export type BigQueryTarget = z.infer<typeof bigQueryTargetSchema>;

export const postgresTargetSchema = z.strictObject({
  host: matching(
    /^(?:[A-Za-z0-9.-]{1,253}|\[[0-9A-Fa-f:.]{2,45}\])$/,
    'Enter a host name or address.',
  ),
  port: z.int().min(1).max(65_535),
  database: z.string().trim().min(1).max(63),
  /** The schema the tables go in; made if it is missing and the user may. */
  schema: matching(
    /^[a-z_][a-z0-9_]{0,62}$/,
    'Enter a schema name: lower case letters, digits and underscores.',
  ),
  user: z.string().trim().min(1).max(63),
  /**
   * Off only for a database on the operator's private network, and only
   * where the operator allows such addresses: otherwise every connection is
   * TLS with the certificate checked against the host name.
   */
  tls: z.boolean(),
});

export type PostgresTarget = z.infer<typeof postgresTargetSchema>;

const nameSchema = z.string().trim().min(1).max(120);

/** A service account key file as Google gives it, checked for its shape only. */
export const serviceAccountKeySchema = z
  .string()
  .min(2)
  .max(MAX_KEY_BYTES)
  .refine(
    (text) => {
      try {
        const key = JSON.parse(text) as Record<string, unknown>;
        return (
          key['type'] === 'service_account' &&
          typeof key['client_email'] === 'string' &&
          typeof key['private_key'] === 'string' &&
          key['private_key'].includes('PRIVATE KEY')
        );
      } catch {
        return false;
      }
    },
    { error: 'Paste the whole JSON key file of a service account.', params: catalogueParams },
  );

const bigQueryCredentialSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('key'), key: serviceAccountKeySchema }),
  z.strictObject({ kind: z.literal('hosting') }),
]);

const postgresCredentialSchema = z.strictObject({
  kind: z.literal('password'),
  password: z.string().min(1).max(500),
});

export const createFeedSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    name: nameSchema,
    kind: z.literal('bigquery'),
    target: bigQueryTargetSchema,
    credential: bigQueryCredentialSchema,
    schedule: z.enum(feedSchedules),
  }),
  z.strictObject({
    name: nameSchema,
    kind: z.literal('postgres'),
    target: postgresTargetSchema,
    credential: postgresCredentialSchema,
    schedule: z.enum(feedSchedules),
  }),
]);

export type CreateFeed = z.infer<typeof createFeedSchema>;

/** A change: the credential is left as it is unless a new one is given. */
export const changeFeedSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    name: nameSchema,
    kind: z.literal('bigquery'),
    target: bigQueryTargetSchema,
    credential: bigQueryCredentialSchema.nullable(),
    schedule: z.enum(feedSchedules),
  }),
  z.strictObject({
    name: nameSchema,
    kind: z.literal('postgres'),
    target: postgresTargetSchema,
    credential: postgresCredentialSchema.nullable(),
    schedule: z.enum(feedSchedules),
  }),
]);

export type ChangeFeed = z.infer<typeof changeFeedSchema>;

export const feedRunStatuses = ['waiting', 'succeeded', 'failed'] as const;
export type FeedRunStatus = (typeof feedRunStatuses)[number];

export const feedRunReasons = ['schedule', 'manual', 'changes'] as const;

/** Why a run failed, each with words a funder can act on (feedProblemMessages). */
export const feedProblems = [
  'no_secret',
  'no_hosting_identity',
  'address_refused',
  'host_not_allowed',
  'unreachable',
  'tls_failed',
  'signed_out',
  'not_allowed',
  'not_found',
  'refused_data',
  'target_failed',
  'archived',
  'internal',
] as const;
export type FeedProblem = (typeof feedProblems)[number];

export const feedProblemMessages: Readonly<Record<FeedProblem, string>> = {
  no_secret:
    'This server can no longer open the saved credential. Enter the key or password again.',
  no_hosting_identity:
    'This server does not let feeds use its own Google Cloud identity. Give the feed a service account key instead.',
  address_refused:
    'The host is on a private network, which this server does not send to. Use a public address.',
  host_not_allowed:
    'This server only connects to hosts its operator has listed, and this one is not on the list. Ask them to add it.',
  unreachable: 'The warehouse could not be reached. Check the host and port, then try again.',
  tls_failed:
    'The warehouse’s certificate could not be checked. It must be valid for the host name given.',
  signed_out: 'The warehouse refused the credential. Check the key or password.',
  not_allowed:
    'The credential works but may not write there. Give it rights to create and change tables.',
  not_found: 'The project, dataset or database was not found. Check the names.',
  refused_data: 'The warehouse refused some of the data. Tell your Fairfold operator.',
  target_failed: 'The warehouse reported an error. Try again later.',
  archived: 'The feed was archived before this run started, so nothing was sent.',
  internal: 'Something went wrong in Fairfold. Try again later.',
};

export const feedRunSchema = z.strictObject({
  id: idSchema,
  reason: z.enum(feedRunReasons),
  status: z.enum(feedRunStatuses),
  requestedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** Row versions sent, the calendar and rollups included. */
  rows: z.int().min(0).nullable(),
  /** True when every table was sent whole, as on a first run. */
  whole: z.boolean().nullable(),
  /**
   * The tools whose records it read again, all of them or those changed since
   * the run before. Null while it waits, and for a run that never read any.
   */
  read: z.strictObject({ all: z.boolean(), tools: z.array(moduleSchema) }).nullable(),
  problem: z.enum(feedProblems).nullable(),
});

export type FeedRun = z.infer<typeof feedRunSchema>;

export const warehouseFeedSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  kind: z.enum(feedKinds),
  target: z.union([bigQueryTargetSchema, postgresTargetSchema]),
  credential: z.enum(feedCredentials),
  schedule: z.enum(feedSchedules),
  archived: z.boolean(),
  lastRun: feedRunSchema.nullable(),
  /** The last run that worked, which the next run sends on from. */
  lastSent: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});

export type WarehouseFeed = z.infer<typeof warehouseFeedSchema>;

export const warehouseFeedsSchema = z.strictObject({
  feeds: z.array(warehouseFeedSchema),
  /** What this server allows: a saved key or password needs its warehouse secret. */
  server: z.strictObject({ credentials: z.boolean(), hostingIdentity: z.boolean() }),
});

export type WarehouseFeeds = z.infer<typeof warehouseFeedsSchema>;

export const feedMessages = {
  full: `A funder can keep ${String(MAX_FEEDS)} feeds. Archive one you no longer use first.`,
  noSecret:
    'This server has no warehouse secret, so it cannot keep a key or password. Ask your Fairfold operator to set TPS_WAREHOUSE_SECRET.',
  noHosting:
    'This server does not let feeds use its own Google Cloud identity. Give the feed a service account key instead.',
  plainTls:
    'Only a database on a private network may go without TLS, and this server does not send to private networks.',
  archived: 'This feed is archived.',
  waiting: 'This feed has a run waiting already.',
} as const;

const manage = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.warehouse_feeds.manage',
  scope: 'tenant',
} as const;

const params = z.strictObject({ feedId: idSchema });

export const listWarehouseFeeds = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/warehouse/feeds',
  summary: "List the funder's warehouse feeds with each one's last run",
  responses: { 200: warehouseFeedsSchema },
});

export const createWarehouseFeed = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  stepUp: true,
  path: '/console/warehouse/feeds',
  summary: 'Set up a feed to BigQuery or PostgreSQL',
  body: createFeedSchema,
  responses: { 201: warehouseFeedSchema },
});

export const changeWarehouseFeed = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  stepUp: true,
  path: '/console/warehouse/feeds/:feedId',
  summary: "Change a feed's name, destination, credential or schedule",
  params,
  body: changeFeedSchema,
  responses: { 200: warehouseFeedSchema },
});

export const archiveWarehouseFeed = defineRoute({
  ...manage,
  method: 'POST',
  stepUp: true,
  path: '/console/warehouse/feeds/:feedId/archive',
  summary: 'Archive a feed: it stops, and its credential is wiped',
  params,
  responses: { 200: warehouseFeedSchema },
});

export const runWarehouseFeed = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/warehouse/feeds/:feedId/runs',
  summary: 'Send the changes now, without waiting for the schedule',
  params,
  responses: { 202: feedRunSchema },
});

export const listWarehouseFeedRuns = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/warehouse/feeds/:feedId/runs',
  summary: "A feed's last 50 runs, newest first",
  params,
  responses: { 200: z.strictObject({ runs: z.array(feedRunSchema) }) },
});

export const warehouseFeedRoutes = {
  listWarehouseFeeds,
  createWarehouseFeed,
  changeWarehouseFeed,
  archiveWarehouseFeed,
  runWarehouseFeed,
  listWarehouseFeedRuns,
} as const;
