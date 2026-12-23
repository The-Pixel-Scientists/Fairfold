// SPDX-License-Identifier: AGPL-3.0-or-later
//
// pnpm restore:erase-again [--tenant <id>] (ADR 0011, step 10; ADR 0027,
// "Re-apply"): after a restore, erases again everyone the restored erasure
// ledger lists, in the people records and in every tool. It runs as
// app_worker, and only in restore mode, which the database checks too.
//
// It works through every tenant, whatever its status, each in a transaction
// of its own, so one that fails is undone and named while the rest go on.
// The restore is not finished until a run ends with none. A second run
// changes nothing further, and --tenant repeats it for one tenant.
//
// It prints tenants' ids and counts only, never a person, a slug or the text
// of a database error.

import { parseArgs } from 'node:util';

import { createDatabase, currentRestore, withTenant } from '@pixel-scientists/db';
import { idSchema } from '@pixel-scientists/domain';
import { partyErasureTarget } from '@pixel-scientists/party/server';

import { ConfigError } from '../config.ts';
import { erasureContributions } from '../modules.ts';
import {
  reapplyErasures,
  ToolFailed,
  type ErasureDependencies,
  type Reapplied,
} from '../platform/erasure/index.ts';
import type { Output } from './command.ts';
import { loadOperatorSettings } from './settings.ts';

const USAGE =
  'Usage: pnpm restore:erase-again [--tenant <id>]\n' +
  'Run it after a restore, in restore mode, before anyone may sign in (docs/runbooks/restore.md).';

/** app.reapply_erasure_ledger()'s refusal to leave a tenant with no administrator. */
const NO_ADMIN = 'ER001';

/** Pg's error code, if `error` carries one. */
const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

function report(tenant: string, { ledger, tools }: Reapplied): string {
  const rows = Object.values(tools).reduce((sum, n) => sum + n, 0);
  return (
    `${tenant}: ${count(ledger.entries, 'ledger row', 'ledger rows')}, ` +
    `${count(ledger.re_erased, 'person or organisation', 'people or organisations')} erased again, ` +
    `${String(ledger.absent)} not in the restored data, ` +
    `${count(ledger.keys_destroyed, 'key', 'keys')} destroyed, ` +
    `${count(ledger.memberships_removed, 'membership', 'memberships')} removed, ` +
    `${count(ledger.files_erased, 'application file', 'application files')} erased, ` +
    `${count(rows, 'row', 'rows')} cleared in the tools.`
  );
}

/** Run the command. Returns the exit code: 0 only when every tenant asked for is done. */
export async function runEraseAgain(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  output: Output,
  contributions: ErasureDependencies['contributions'] = erasureContributions(),
): Promise<number> {
  let only: string | undefined;
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: { tenant: { type: 'string' } },
      strict: true,
    });
    only = values.tenant;
  } catch {
    output.err(USAGE);
    return 2;
  }
  if (only !== undefined && !idSchema.safeParse(only).success) {
    output.err('Tenant: give its id, as this command prints it.');
    return 2;
  }

  let settings;
  try {
    settings = loadOperatorSettings(env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    for (const problem of error.problems) output.err(problem);
    return 2;
  }
  const { database } = settings;
  const worker = createDatabase<unknown>({
    host: database.host,
    port: database.port,
    database: database.database,
    role: 'app_worker',
    password: database.password.reveal(),
    applicationName: 'tps-operator',
    tls: database.tls,
  });
  try {
    const restore = await currentRestore(worker);
    if (restore === undefined) {
      output.err(
        'The database is not in restore mode, so nothing was changed. Set it first (docs/runbooks/restore.md).',
      );
      return 1;
    }
    const tenants = restore.tenants.filter((id) => only === undefined || id === only);
    if (only !== undefined && tenants.length === 0) {
      output.err('No tenant has that id.');
      return 1;
    }
    const deps: ErasureDependencies = { contributions, target: partyErasureTarget };
    const failed: string[] = [];
    for (const tenant of tenants) {
      try {
        const done = await withTenant(worker, tenant, (trx) =>
          reapplyErasures(trx, deps, restore.requestId),
        );
        output.out(report(tenant, done));
      } catch (error) {
        failed.push(tenant);
        const tool = error instanceof ToolFailed ? ` in ${error.module}` : '';
        const code = codeOf(error instanceof ToolFailed ? error.cause : error);
        output.err(
          code === NO_ADMIN
            ? `${tenant}: stopped, because an erased person is its only administrator. Make another member an administrator, then run this again with --tenant ${tenant}.`
            : `${tenant}: failed${tool}${typeof code === 'string' ? ` (${code})` : ''}, and nothing of it was changed.`,
        );
      }
    }
    if (failed.length > 0) {
      output.err(
        `${count(failed.length, 'tenant is', 'tenants are')} not done. Keep restore mode on, and let nobody sign in, until a run ends with none.`,
      );
      return 1;
    }
    output.out(
      `Done for ${count(tenants.length, 'tenant', 'tenants')}. The restore's request id is ${restore.requestId}.`,
    );
    return 0;
  } finally {
    await worker.destroy();
  }
}
