// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The hosted demo's data (ADR 0051), from the demo image only
// (infra/docker/demo.Dockerfile), never a release image:
//
//   node packages/db/seed/demo.ts seed    an empty, migrated database
//   node packages/db/seed/demo.ts reset   a demo database, wiped first
//
// Both need TPS_DEMO=1 and the migrate job's settings: TPS_DB_HOST,
// TPS_DB_PORT, TPS_DB_NAME, TPS_DB_TLS and the migrator's password. Unlike
// the development seed, the server need not be on this machine.
//
// `seed` refuses a database that has ever held a tenant, as the development
// seed does, writes the demo scenario, then marks the database as a demo
// (src/demo.ts). `reset` refuses a database without that mark, drops every
// schema migrator owns, applies every migration and seeds as above. Every
// account gets one random password, which is never printed or kept, so a
// demo account is reached only as a persona.

import { randomBytes } from 'node:crypto';

import { demoPersonas } from '@pixel-scientists/domain/auth';
import pg from 'pg';

import { migrateDatabase } from '../scripts/db.ts';
import { readRolePassword } from '../scripts/roles.ts';
import { readDatabaseName, readServerConnection, type Env } from '../scripts/settings.ts';
import { DEMO_MARK } from '../src/demo.ts';
import { checkConnection } from './guard.ts';
import { writeTenant, type SeededTenant } from './scenario.ts';
import { holdInserts } from './held.ts';
import { hollinsea } from './scenarios/demo/hollinsea.ts';
import { writeArchive } from './scenarios/demo/archive.ts';
import { writeAudits } from './scenarios/demo/audits.ts';
import { writeField } from './scenarios/demo/field.ts';
import { writeOwnFields } from './scenarios/demo/fields.ts';
import { writeFigures } from './scenarios/demo/figures.ts';
import { writeDemoFlow } from './scenarios/demo/flow.ts';
import { writeDepth } from './scenarios/demo/depth.ts';
import { writeAwards } from './scenarios/demo/awards.ts';
import { writeFellowships } from './scenarios/demo/fellowships.ts';
import { writePotPayments, writeVotes } from './scenarios/demo/votes.ts';
import { readBankDetailsSecret, writeBankDetails } from './scenarios/demo/bank.ts';
import { writeApprovals } from './scenarios/demo/approvals.ts';
import { writeCases } from './scenarios/demo/cases.ts';
import { writeChecks } from './scenarios/demo/checks.ts';
import { writeColleagues } from './scenarios/demo/colleagues.ts';
import { writeGreening } from './scenarios/demo/greening.ts';
import { writeDocumentImport } from './scenarios/demo/documents.ts';
import { writeDecisionWords } from './scenarios/demo/decisions.ts';
import { writeDesk, writeFunderDetails } from './scenarios/demo/desk.ts';
import { writeAccountsLink } from './scenarios/demo/accounts.ts';
import { writeActivities } from './scenarios/demo/activities.ts';
import { writeFundraising } from './scenarios/demo/fundraising.ts';
import { writeFundBalances } from './scenarios/demo/fund-balances.ts';
import { writeHeldFunds } from './scenarios/demo/held-funds.ts';
import { writeFunds } from './scenarios/demo/funds.ts';
import { writeMoneyOwed } from './scenarios/demo/owed.ts';
import { writeFiledEmails } from './scenarios/demo/emails.ts';
import { writeDuplicateFlags, writeHistory } from './scenarios/demo/history.ts';
import { writeImpact } from './scenarios/demo/impact.ts';
import { writeImports } from './scenarios/demo/imports.ts';
import { writeLifecycle } from './scenarios/demo/lifecycle.ts';
import { writeMonitoring } from './scenarios/demo/monitoring.ts';
import { writePrivacy } from './scenarios/demo/privacy.ts';
import { writeRegisters } from './scenarios/demo/registers.ts';
import { writeReports } from './scenarios/demo/reports.ts';
import { writeScreening } from './scenarios/demo/screening.ts';
import { writeOwnRoles, writePaymentRoles } from './scenarios/demo/staff.ts';
import { writeBankMatches, writeCoSigned } from './scenarios/demo/signing.ts';
import { writeContacts } from './scenarios/demo/contacts.ts';
import { writeReferences } from './scenarios/demo/references.ts';
import { writeInterimReports } from './scenarios/demo/interim.ts';
import { writeStanding } from './scenarios/demo/standing.ts';
import { writeSurvey } from './scenarios/demo/survey.ts';
import { writePaymentRuns } from './scenarios/demo/runs.ts';
import { writeMailingService } from './scenarios/demo/mailing-service.ts';
import { writeProposals } from './scenarios/demo/proposals.ts';
import { writeTools } from './scenarios/demo/tools.ts';
import { writeFundingMap } from './scenarios/demo/openGrants.ts';
import { publishedToOurs, writeWhoIsWho } from './scenarios/demo/fundedElsewhere.ts';
import { digitalDen, writeProfiles } from './scenarios/demo/workspace.ts';
import { writeTerms } from './scenarios/demo/terms.ts';
import { writeVolunteers } from './scenarios/demo/volunteers.ts';
import { writeMembership } from './scenarios/demo/membership.ts';
import { writeRecruitment } from './scenarios/demo/recruitment.ts';
import { loadParts } from './scenarios/wave1/index.ts';
import { partWriter, requireTenant } from './scenarios/wave1/write.ts';

/** The demo's funder, and the charity it funds. */
const demoTenants = { funder: hollinsea, charity: digitalDen };

/** How long the reset waits for the API's and worker's locks on a table, each time. */
const LOCK_TIMEOUT = '60s';

/**
 * The demo's one funder, Hollinsea Community Foundation (scenarios/demo/),
 * with its grants, its tools' rows from the wave1 parts, its history and
 * five years of past grant-making (scenarios/demo/archive.ts), and the
 * workspace of a charity it funds (scenarios/demo/workspace.ts), in one
 * transaction. With the demo's bank details secret, the payees
 * waiting in Payments get bank details too (scenarios/demo/bank.ts).
 */
export async function writeDemo(
  connected: pg.ClientBase,
  password: string,
  bankDetailsSecret?: string,
  { funder: tenant, charity }: typeof demoTenants = demoTenants,
): Promise<SeededTenant> {
  const parts = await loadParts();
  const { client, insert } = holdInserts(connected);
  await client.query('BEGIN');
  try {
    const shell = await writeTenant(client, tenant, password);
    const rows = Object.fromEntries(
      Object.entries(shell.rows).map(([table, ids]) => [table, [...ids]]),
    );
    await requireTenant(client, shell.id);
    const writer = partWriter(client, tenant, shell, rows, insert);
    for (const part of parts) {
      if (tenant.tools.includes(part.tool)) await part.write(writer);
    }
    await writeHistory(writer);
    await writeDesk(writer);
    await writeFunderDetails(writer);
    await writePrivacy(writer);
    await writeChecks(writer);
    await writeAwards(writer);
    await writePaymentRoles(writer);
    await writeOwnRoles(writer);
    await writeImpact(writer);
    // After writeImpact(), because one of the forms asks for an indicator.
    await writeSurvey(writer);
    await writeReports(writer);
    await writeTools(writer);
    if (bankDetailsSecret !== undefined) await writeBankDetails(writer, bankDetailsSecret);
    await writeArchive(writer);
    await writeDuplicateFlags(writer);
    await writeMonitoring(writer);
    if (bankDetailsSecret !== undefined) await writePaymentRuns(writer, bankDetailsSecret);
    await writeOwnFields(writer);
    await writeDemoFlow(writer);
    await writeDepth(writer);
    await writeAudits(writer);
    await writeFellowships(writer);
    await writeVotes(writer);
    await writePotPayments(writer);
    await writeRegisters(writer);
    await writeLifecycle(writer);
    await writeApprovals(writer);
    await writeDocumentImport(writer);
    await writeImports(writer);
    await writeGreening(writer);
    await writeColleagues(writer);
    await writeDecisionWords(writer);
    await writeFiledEmails(writer);
    await writeReferences(writer);
    await writeContacts(writer);
    await writeVolunteers(writer);
    await writeField(writer);
    await writeFunds(writer, await writeActivities(writer));
    await writeFundraising(writer);
    // After writeFundraising(), whose gifts are part of what is left.
    await writeFundBalances(writer);
    await writeMoneyOwed(writer);
    await writeAccountsLink(writer);
    // After writeAccountsLink(), which reads each award as it was first made.
    await writeTerms(writer);
    // After writeTerms(), which agrees the dates of the grants it has a story for.
    await writeStanding(writer);
    await writeInterimReports(writer);
    // The agreed dates, payments and conditions are part of what is signed, so they come first.
    await writeCoSigned(writer);
    await writeBankMatches(writer);
    // After every application is in, because each one is screened as it arrives.
    await writeScreening(writer);
    await writeFundingMap(writer, await publishedToOurs(writer));
    await writeWhoIsWho(writer);
    // After every organisation and award is in, so the figures cover them all.
    await writeFigures(writer);
    const den = await writeTenant(client, charity, password);
    await writeProfiles(writer, partWriter(client, charity, den, {}, insert));
    await writeRecruitment(writer);
    await writeMembership(writer);
    await writeCases(writer);
    await writeProposals(writer);
    // Its charges go by what was paid out of a fund, so every payment is settled before it.
    await writeHeldFunds(writer);
    // Last, because it sends everyone the rest has agree.
    await writeMailingService(writer);
    await client.query('COMMIT');
    return { ...shell, rows };
  } catch (error) {
    // Through the client itself, so nothing still held is sent first.
    await connected.query('ROLLBACK');
    throw error;
  }
}

/** Mark the connected database as a demo. Migrator owns it, so may comment on it. */
export async function markDemo(client: pg.ClientBase): Promise<void> {
  const { rows } = await client.query<{ name: string }>('SELECT current_database() AS name');
  const database = rows[0]?.name;
  if (database === undefined) throw new Error('The database did not say its name.');
  await client.query(
    `COMMENT ON DATABASE ${client.escapeIdentifier(database)} IS ${client.escapeLiteral(DEMO_MARK)}`,
  );
}

/** Whether the connected database carries the demo mark. */
async function marked(client: pg.ClientBase): Promise<boolean> {
  const { rows } = await client.query<{ demo: boolean }>(
    `SELECT pg_catalog.shobj_description(d.oid, 'pg_database') IS NOT DISTINCT FROM $1 AS demo
       FROM pg_catalog.pg_database d
      WHERE d.datname = pg_catalog.current_database()`,
    [DEMO_MARK],
  );
  return rows[0]?.demo === true;
}

/** What migrator owns, but for the extensions' schema and public, which stay. */
const OWNED = `n.nspowner = (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user)
           AND n.nspname <> 'public'
           AND n.nspname NOT LIKE 'pg\\_%'`;

/**
 * Drop every schema migrator owns, with everything in it, checking the mark
 * each time. A table at a time: a drop locks every index, constraint and
 * policy it takes with it, and all of them at once is some 22,000 locks, more
 * than a small server's lock table holds. `app` goes last, as every other
 * table refers to it. A wipe that stops part way leaves the demo broken until
 * the next one, which goes on from there.
 */
export async function wipe(client: pg.ClientBase, database: string): Promise<void> {
  const checkMark = async (): Promise<void> => {
    if (!(await marked(client))) {
      throw new Error(`Refusing to reset ${database}: it is not a demo database.`);
    }
  };
  const drop = async (statement: string): Promise<void> => {
    await client.query('BEGIN');
    try {
      await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
      await checkMark();
      await client.query(statement);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  };
  // Here too, for a database with nothing to drop.
  await checkMark();
  const { rows: tables } = await client.query<{ name: string }>(
    `SELECT pg_catalog.format('%I.%I', n.nspname, c.relname) AS name
       FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE ${OWNED} AND c.relkind IN ('r', 'p')
      ORDER BY n.nspname = 'app', c.oid DESC`,
  );
  // A partition goes with its table, so it may be gone already.
  for (const { name } of tables) await drop(`DROP TABLE IF EXISTS ${name} CASCADE`);
  const { rows: schemas } = await client.query<{ name: string }>(
    `SELECT pg_catalog.quote_ident(n.nspname) AS name FROM pg_catalog.pg_namespace n
      WHERE ${OWNED} ORDER BY n.nspname = 'app', n.nspname`,
  );
  for (const { name } of schemas) await drop(`DROP SCHEMA ${name} CASCADE`);
}

async function connect(env: Env, database: string): Promise<pg.Client> {
  const client = new pg.Client({
    ...readServerConnection(env),
    database,
    user: 'migrator',
    password: readRolePassword(env, 'migrator'),
    application_name: 'tps-demo-seed',
  });
  await client.connect();
  return client;
}

async function main(argv: readonly string[], env: Env): Promise<void> {
  const [command, ...rest] = argv.filter((argument) => argument !== '--');
  if ((command !== 'seed' && command !== 'reset') || rest.length > 0) {
    throw new Error('Name one command: seed or reset.');
  }
  if (env['TPS_DEMO'] !== '1') {
    throw new Error('Refusing to write demo data: set TPS_DEMO=1 (ADR 0051).');
  }
  const database = readDatabaseName(env, 'TPS_DB_NAME');
  if (database.endsWith('_test')) {
    throw new Error(`Refusing to seed ${database}: it is a test database.`);
  }

  if (command === 'reset') {
    const client = await connect(env, database);
    try {
      await wipe(client, database);
    } finally {
      await client.end();
    }
    console.log(`Wiped ${database}.`);
    await migrateDatabase(env, database, 'up');
  }

  const client = await connect(env, database);
  try {
    await checkConnection(client, database);
    const bankDetailsSecret = readBankDetailsSecret(env);
    if (bankDetailsSecret === undefined) {
      console.log('No TPS_BANK_DETAILS_SECRET is set, so no payee gets bank details.');
    }
    await writeDemo(client, randomBytes(32).toString('base64url'), bankDetailsSecret);
    await markDemo(client);
  } finally {
    await client.end();
  }
  console.log(`Seeded ${database} with the demo's data and marked it as a demo database.`);
  console.log('Its personas, which TPS_DEMO=1 on the API lets anyone sign in as:');
  for (const { title, name, tenant, app } of demoPersonas) {
    console.log(`  ${title}: ${name}, ${tenant}, ${app}`);
  }
}

if (import.meta.main) {
  main(process.argv.slice(2), process.env).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
