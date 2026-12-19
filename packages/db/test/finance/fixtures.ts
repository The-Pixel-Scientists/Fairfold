// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the finance tests (migrations 0143 and 0144): staff with live
// sessions, the two stored workflows, and the steps from a proposed bank
// account version to a run ready for release, each taken as app_api through
// a member's session, as the server takes them.

import { randomBytes, randomUUID } from 'node:crypto';

import type pg from 'pg';

import {
  addSessionMember,
  committedAs,
  type Member,
  type SessionOptions,
} from '../app/workflow-fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import { asMigratorIn, insertRow, type Row, type TestTenant } from '../tenants.ts';

export type { Member };

export const BANK_DETAILS = { key: 'finance.bank_details', step: 'approve_change' } as const;
export const PAYMENT_RUN = { key: 'finance.payment_run', step: 'approve_run' } as const;

/** A member of `tenant` with a live console session, committed. */
export const addStaff = (tenant: TestTenant, options: SessionOptions = {}): Promise<Member> =>
  asMigratorIn(tenant.id, (client) => addSessionMember(client, tenant, options));

export const addPayee = (tenant: TestTenant): Promise<string> =>
  asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant));

/** A workflow document with one approval step, as the server stores a shipped one. */
function document(flow: { key: string; step: string }, approvers: number): Row {
  const permission =
    flow.key === BANK_DETAILS.key ? 'finance.bank_details.approve' : 'finance.payment_runs.approve';
  return {
    key: flow.key,
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'waiting', label: 'Waiting' },
      { id: 'approved', label: 'Approved', terminal: true },
    ],
    initial: 'waiting',
    transitions: [
      { from: 'waiting', to: 'approved', label: 'Approve', permission, approval: flow.step },
    ],
    approvalSteps: [
      {
        id: flow.step,
        label: 'Approve',
        approveLabel: 'Approve',
        rejectLabel: 'Reject',
        permission,
        approvers,
        movesMoney: true,
      },
    ],
  };
}

export interface Workflows {
  readonly bankDetails: string;
  readonly paymentRun: string;
}

/**
 * Store both finance workflows in `tenant` through `author`, and return their
 * version ids; or the ones the tenant already has.
 */
export async function addWorkflows(
  tenant: TestTenant,
  author: Member,
  approvers = 2,
): Promise<Workflows> {
  const stored = await asMigratorIn(tenant.id, (client) =>
    client.query<{ key: string; id: string }>(
      `SELECT d.key, v.id FROM app.workflow_definition d
         JOIN app.workflow_definition_version v ON v.definition_id = d.id
        WHERE d.key = ANY ($1)`,
      [[BANK_DETAILS.key, PAYMENT_RUN.key]],
    ),
  );
  const found = (key: string) => stored.rows.find((row) => row.key === key)?.id;
  const [bankDetails, paymentRun] = [found(BANK_DETAILS.key), found(PAYMENT_RUN.key)];
  if (bankDetails !== undefined && paymentRun !== undefined) return { bankDetails, paymentRun };
  return committedAs(tenant.id, author, async (client) => {
    const store = async (flow: { key: string; step: string }) => {
      const definition = await insertRow(client, 'app.workflow_definition', {
        tenant_id: tenant.id,
        key: flow.key,
        created_by: author.id,
      });
      return insertRow(client, 'app.workflow_definition_version', {
        tenant_id: tenant.id,
        definition_id: definition,
        version: 1,
        document: document(flow, approvers),
        created_by: author.id,
      });
    };
    return { bankDetails: await store(BANK_DETAILS), paymentRun: await store(PAYMENT_RUN) };
  });
}

/** A value as the server seals it: a nonce, ciphertext and tag the database cannot read. */
export const sealed = (): Buffer => randomBytes(40);

export function versionRow(
  tenant: TestTenant,
  payee: string,
  member: Member,
  change: Row = {},
): Row {
  return {
    tenant_id: tenant.id,
    id: randomUUID(),
    payee_party_id: payee,
    account_name: sealed(),
    sort_code: sealed(),
    account_number: sealed(),
    key_version: 1,
    account_last4: '4321',
    fingerprint: randomBytes(32),
    proposed_by: member.id,
    ...change,
  };
}

/** Ask for a step as `member`, on `client`, and return the request id. */
export const ask = (
  client: pg.ClientBase,
  tenant: TestTenant,
  version: string,
  step: string,
  member: Member,
): Promise<string> =>
  insertRow(client, 'app.approval_request', {
    tenant_id: tenant.id,
    definition_version_id: version,
    step_id: step,
    requested_by: member.id,
  });

/** Approve `request` as `member`, and close it if that settled it. */
export async function approve(
  tenant: TestTenant,
  request: string,
  member: Member,
  close = false,
): Promise<void> {
  await committedAs(tenant.id, member, async (client) => {
    await insertRow(client, 'app.approval_decision', {
      tenant_id: tenant.id,
      request_id: request,
      decided_by: member.id,
      outcome: 'approve',
      reason_code: null,
    });
    if (close) {
      await client.query(
        "UPDATE app.approval_request SET status = 'approved', closed_by = $2 WHERE id = $1",
        [request, member.id],
      );
    }
  });
}

/** Propose a version for `payee` as `proposer` and ask for its approval. */
export function proposeVersion(
  tenant: TestTenant,
  workflows: Workflows,
  proposer: Member,
  payee: string,
  change: Row = {},
): Promise<{ version: string; request: string }> {
  return committedAs(tenant.id, proposer, async (client) => {
    const version = await insertRow(
      client,
      'finance.bank_account_version',
      versionRow(tenant, payee, proposer, change),
    );
    const request = await ask(client, tenant, workflows.bankDetails, BANK_DETAILS.step, proposer);
    await insertRow(client, 'finance.bank_account_version_approval', {
      tenant_id: tenant.id,
      version_id: version,
      approval_request_id: request,
    });
    return { version, request };
  });
}

export const verify = (tenant: TestTenant, version: string, member: Member): Promise<string> =>
  committedAs(tenant.id, member, (client) =>
    insertRow(client, 'finance.bank_account_verification', {
      tenant_id: tenant.id,
      version_id: version,
      verified_by: member.id,
      method: 'phone_on_record',
    }),
  );

/**
 * End a version's cooling-off period now. Only time does this, so the test
 * moves the times back as the table's owner, with the update check off.
 */
export const endCoolingOff = (tenant: TestTenant, version: string): Promise<unknown> =>
  asMigratorIn(tenant.id, async (client) => {
    const table = 'finance.bank_account_version';
    await client.query(`ALTER TABLE ${table} DISABLE TRIGGER check_bank_account_version_update`);
    await client.query(
      `UPDATE ${table} SET approved_at = now() - interval '7 days',
                           active_from = now() - interval '1 minute' WHERE id = $1`,
      [version],
    );
    await client.query(`ALTER TABLE ${table} ENABLE TRIGGER check_bank_account_version_update`);
  });

/**
 * A payee with bank details entered by `proposer`, verified and approved by
 * both `approvers`, and, unless `coolingOff`, past the cooling-off period.
 */
export async function addApprovedVersion(
  tenant: TestTenant,
  workflows: Workflows,
  proposer: Member,
  approvers: readonly [Member, Member],
  options: { payee?: string; coolingOff?: boolean } = {},
): Promise<{ payee: string; version: string; request: string }> {
  const payee = options.payee ?? (await addPayee(tenant));
  const { version, request } = await proposeVersion(tenant, workflows, proposer, payee);
  for (const [index, approver] of approvers.entries()) {
    await verify(tenant, version, approver);
    await approve(tenant, request, approver, index === approvers.length - 1);
  }
  await committedAs(tenant.id, approvers[1], (client) =>
    client.query("UPDATE finance.bank_account_version SET status = 'approved' WHERE id = $1", [
      version,
    ]),
  );
  if (options.coolingOff !== true) await endCoolingOff(tenant, version);
  return { payee, version, request };
}

export function requestRow(
  tenant: TestTenant,
  payee: string,
  member: Member,
  change: Row = {},
): Row {
  return {
    tenant_id: tenant.id,
    payee_party_id: payee,
    amount_minor: 250_000,
    currency: 'GBP',
    due_on: '2027-04-01',
    source_module: 'grants',
    source_kind: 'award_payment',
    source_id: randomUUID(),
    requested_by: member.id,
    ...change,
  };
}

export const addRequest = (
  tenant: TestTenant,
  payee: string,
  member: Member,
  change: Row = {},
): Promise<string> =>
  committedAs(tenant.id, member, (client) =>
    insertRow(client, 'finance.payment_request', requestRow(tenant, payee, member, change)),
  );

/** A draft run made by `maker` holding `requests`. */
export function addRun(
  tenant: TestTenant,
  maker: Member,
  requests: readonly string[],
): Promise<string> {
  return committedAs(tenant.id, maker, async (client) => {
    const run = await insertRow(client, 'finance.payment_run', {
      tenant_id: tenant.id,
      created_by: maker.id,
    });
    for (const request of requests) {
      await insertRow(client, 'finance.payment_run_item', {
        tenant_id: tenant.id,
        run_id: run,
        request_id: request,
      });
    }
    return run;
  });
}

/** Ask for the run's approval as its maker and submit it; returns the request id. */
export function submitRun(
  tenant: TestTenant,
  workflows: Workflows,
  maker: Member,
  run: string,
): Promise<string> {
  return committedAs(tenant.id, maker, async (client) => {
    const request = await ask(client, tenant, workflows.paymentRun, PAYMENT_RUN.step, maker);
    await insertRow(client, 'finance.payment_run_approval', {
      tenant_id: tenant.id,
      payment_run_id: run,
      approval_request_id: request,
    });
    await client.query("UPDATE finance.payment_run SET status = 'submitted' WHERE id = $1", [run]);
    return request;
  });
}

export const RELEASE = `UPDATE finance.payment_run
                           SET status = 'released', release_count = release_count + 1,
                               file_sha256 = $2
                         WHERE id = $1`;
