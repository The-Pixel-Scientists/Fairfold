// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Nine months of payment runs, so Payments, its ledger and each payee's
// "Payments made" show a funder that has been paying grants through
// Fairfold, not one that has never made a run (ADR 0043, ADR 0051).
//
// Every instalment paid in the last nine months is paid by a weekly run, on
// the last day that week's instalments were paid: made by whoever prepares
// payments a few days before, approved by the two who approve them,
// released as a payment file and marked paid by whoever releases them. Each payee gets bank details entered well before
// its first run, as bank.ts writes them. A payee that already has bank
// details (one waiting in Payments) keeps its history out of runs, so no run
// pays details that were not yet in use.
//
// The rows are written as their final state, with their own times, past the
// triggers that would stamp now() on them and ask for an open session. The
// approval workflow is stored as Payments ships it, which a test in
// apps/api checks against modules/finance.

import { createHash, randomUUID } from 'node:crypto';

import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import type { PartWriter } from '../wave1/write.ts';
import {
  BANK_TRIGGERS,
  fingerprintForDemo,
  approversOf,
  holder,
  sealForDemo,
  writeBankVersion,
} from './bank.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** How far back the runs go. */
const HISTORY_DAYS = 280;

/** Payments' approval of a payment run, as modules/finance/src/contracts/workflows.ts ships it. */
export const shippedPaymentRunWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'finance.payment_run',
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'submitted', label: 'Waiting for approval' },
      { id: 'approved', label: 'Approved', terminal: true },
    ],
    initial: 'submitted',
    transitions: [
      {
        from: 'submitted',
        to: 'approved',
        label: 'Approve payment run',
        permission: 'finance.payment_runs.approve',
        approval: 'approve_run',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_run',
        label: 'Approve a payment run',
        approveLabel: 'Approve payment run',
        rejectLabel: 'Reject payment run',
        permission: 'finance.payment_runs.approve',
        approvers: 2,
        minApprovers: 1,
        movesMoney: true,
      },
    ],
  }),
);

/** Payments' approval of a change to bank details, as modules/finance ships it. */
export const shippedBankDetailsWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'finance.bank_details',
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'proposed', label: 'Waiting for approval' },
      { id: 'approved', label: 'Approved', terminal: true },
    ],
    initial: 'proposed',
    transitions: [
      {
        from: 'proposed',
        to: 'approved',
        label: 'Approve bank details',
        permission: 'finance.bank_details.approve',
        approval: 'approve_change',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_change',
        label: 'Approve a change to bank details',
        approveLabel: 'Approve bank details',
        rejectLabel: 'Reject bank details',
        permission: 'finance.bank_details.approve',
        approvers: 2,
        minApprovers: 1,
        movesMoney: true,
      },
    ],
  }),
);

interface Paid {
  id: string;
  organisation_id: string;
  name: string;
  amount_minor: string;
  due_on: string;
  paid_on: string;
}

/** A time on the day `date` (YYYY-MM-DD) moved by `days`, at `hour` UTC. */
const at = (date: string, days: number, hour: number): Date =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY + hour * HOUR);

/** The Monday of the week holding `date` (YYYY-MM-DD). */
function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const back = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - back * DAY).toISOString().slice(0, 10);
}

/** Run after writeArchive(): the runs pay the archive's recent instalments too. */
export async function writePaymentRuns(writer: PartWriter, secret: string): Promise<void> {
  const { client, insert, tenantId } = writer;
  const from = new Date(Date.now() - HISTORY_DAYS * DAY).toISOString().slice(0, 10);
  const { rows: paid } = await client.query<Paid>(
    `SELECT p.id, a.organisation_id, o.name, p.amount_minor,
            p.due_on::text AS due_on, p.paid_on::text AS paid_on
       FROM grants.payment p
       JOIN grants.application a ON a.id = p.application_id
       JOIN grants.round r ON r.id = a.round_id
       JOIN party.organisation o ON o.id = a.organisation_id
      WHERE p.tenant_id = $1
        AND p.paid_on >= $2
        AND r.currency = 'GBP'
        AND NOT EXISTS (SELECT FROM finance.bank_account_version v
                         WHERE v.payee_party_id = a.organisation_id)
      ORDER BY p.paid_on, o.name, p.id`,
    [tenantId, from],
  );
  if (paid.length === 0) throw new Error('The demo funder has paid no instalment to make runs of.');

  const preparer = await holder(writer, 'payments_preparer');
  const releaser = await holder(writer, 'payments_releaser');
  const approvers = await approversOf(writer);
  const { rows: policy } = await client.query<{ days: number }>(
    `SELECT days FROM app.retention_policy WHERE tenant_id = $1 AND policy = 'audit'`,
    [tenantId],
  );
  const auditDays = policy[0]?.days ?? 0;
  /** As the database keeps a closed request or a decision: the audit period, and a year at least. */
  const keptFrom = (when: Date) => new Date(when.getTime() + Math.max(365, auditDays) * DAY + DAY);

  // Bank details, entered six weeks before each payee's first run.
  const versions = new Map<string, string>();
  await backdated(client, BANK_TRIGGERS, async () => {
    const { rows: counted } = await client.query<{ count: string }>(
      'SELECT count(*) AS count FROM finance.bank_account_version WHERE tenant_id = $1',
      [tenantId],
    );
    let index = Number(counted[0]?.count ?? 0);
    for (const row of paid) {
      if (versions.has(row.organisation_id)) continue;
      const version = await writeBankVersion(writer, secret, {
        payee: { party_id: row.organisation_id, name: row.name },
        index,
        entered: at(row.paid_on, -42, 10),
        enteredBy: preparer,
        verifiedBy: approvers,
      });
      versions.set(row.organisation_id, version.id);
      // The second and third payees share a treasurer, and so an account, for
      // Due Diligence to ask about (#396).
      if (versions.size !== 2) index += 1;
    }
  });

  // One run a week, paid on the last day the week's instalments were paid.
  const byWeek = new Map<string, Paid[]>();
  for (const row of paid) {
    const week = mondayOf(row.paid_on);
    byWeek.set(week, [...(byWeek.get(week) ?? []), row]);
  }
  const byDay = new Map(
    [...byWeek.values()].map((rows) => [
      rows.reduce((last, row) => (row.paid_on > last ? row.paid_on : last), ''),
      rows,
    ]),
  );

  await backdated(
    client,
    [
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
      ['finance.payment_request', 'check_payment_request_insert'],
      ['finance.payment_request', 'check_payment_request_again'],
      ['finance.payment_run', 'check_payment_run_insert'],
      ['finance.payment_run_item', 'check_payment_run_item_insert'],
      ['finance.payment_run_approval', 'check_approval_link'],
      ['finance.payment_run_approval', 'check_payment_run_approval'],
      // Else the instalment reads as sent to Payments when the seed ran.
      ['grants.payment', 'check_payment_change'],
    ],
    async () => {
      const first = paid[0]?.paid_on ?? from;
      const stored = at(first, -60, 9);
      const definitionId = await insert('app.workflow_definition', {
        tenant_id: tenantId,
        key: shippedPaymentRunWorkflow.key,
        created_by: preparer,
        created_at: stored,
      });
      const versionId = await insert('app.workflow_definition_version', {
        tenant_id: tenantId,
        definition_id: definitionId,
        version: 1,
        document: JSON.stringify(shippedPaymentRunWorkflow),
        created_by: preparer,
        created_at: stored,
      });

      const used = new Set<string>();
      // The last payment made comes back from the bank: its payee closed the account and
      // has new details waiting for approval (below), so it waits to be paid again (#285).
      const comesBack = paid.at(-1);
      const today = new Date().toISOString().slice(0, 10);
      for (const [day, rows] of byDay) {
        const made = at(day, -4, 10);
        const submitted = at(day, -4, 11);
        const approvedFirst = at(day, -3, 9.5);
        const approvedSecond = at(day, -3, 11);
        const released = at(day, -2, 14);
        const runId = await insert('finance.payment_run', {
          tenant_id: tenantId,
          status: 'paid',
          created_by: preparer,
          created_at: made,
          submitted_at: submitted,
          released_by: releaser,
          released_at: released,
          release_count: 1,
          file_sha256: createHash('sha256').update(`demo payment file ${day}`).digest(),
          paid_on: day,
          paid_by: releaser,
          paid_at: at(day, 0, 16),
          currency: 'GBP',
        });
        const requestId = await insert('app.approval_request', {
          tenant_id: tenantId,
          definition_version_id: versionId,
          definition_key: shippedPaymentRunWorkflow.key,
          step_id: 'approve_run',
          required_approvals: 2,
          status: 'approved',
          requested_by: preparer,
          requested_at: submitted,
          closed_by: approvers[1],
          closed_at: approvedSecond,
          updated_at: approvedSecond,
          retain_until: keptFrom(approvedSecond),
        });
        for (const [index, approver] of approvers.entries()) {
          const decided = index === 0 ? approvedFirst : approvedSecond;
          await insert('app.approval_decision', {
            tenant_id: tenantId,
            request_id: requestId,
            decided_by: approver,
            outcome: 'approve',
            decided_at: decided,
            retain_until: keptFrom(decided),
          });
        }
        await insert('finance.payment_run_approval', {
          tenant_id: tenantId,
          payment_run_id: runId,
          approval_request_id: requestId,
        });
        for (const row of rows) {
          const asked = at(day, -7, 9);
          const returnedOn =
            row === comesBack
              ? ([at(day, 3, 0).toISOString().slice(0, 10), today].sort()[0] ?? today)
              : null;
          const paymentRequestId = await insert('finance.payment_request', {
            tenant_id: tenantId,
            payee_party_id: row.organisation_id,
            amount_minor: row.amount_minor,
            currency: 'GBP',
            due_on: row.due_on,
            source_module: 'grants',
            source_kind: 'award_payment',
            source_id: row.id,
            status: returnedOn === null ? 'paid' : 'returned',
            requested_by: preparer,
            requested_at: asked,
            paid_on: day,
            ...(returnedOn === null
              ? {}
              : {
                  returned_on: returnedOn,
                  returned_reason: 'account_closed',
                  returned_note: 'Bank says the account closed last month',
                  returned_by: releaser,
                  returned_at: at(returnedOn, 0, 10),
                }),
          });
          if (returnedOn !== null) {
            await insert('finance.payment_request', {
              tenant_id: tenantId,
              payee_party_id: row.organisation_id,
              amount_minor: row.amount_minor,
              currency: 'GBP',
              due_on: returnedOn,
              source_module: 'grants',
              source_kind: 'award_payment',
              source_id: row.id,
              status: 'requested',
              requested_by: releaser,
              requested_at: at(returnedOn, 0, 10),
              again_of: paymentRequestId,
            });
          }
          // Sent to Payments, an instalment keeps no paid date of its own: grants reads
          // the date the bank paid from Payments (migration 0146).
          await client.query(
            'UPDATE grants.payment SET requested_at = $2, requested_by = $3, paid_on = NULL WHERE id = $1',
            [row.id, asked, preparer],
          );
          const versionOf = versions.get(row.organisation_id) ?? '';
          await insert('finance.payment_run_item', {
            tenant_id: tenantId,
            run_id: runId,
            request_id: paymentRequestId,
            bank_account_version_id: versionOf,
            payee_party_id: row.organisation_id,
            amount_minor: row.amount_minor,
            currency: 'GBP',
            new_account: !used.has(versionOf),
          });
          used.add(versionOf);
        }
      }
    },
  );

  // One payee has just moved bank: its new details wait for the two approvers.
  const payee = paid.at(-1);
  if (payee !== undefined) {
    await writePendingChange(writer, secret, {
      payee: { party_id: payee.organisation_id, name: payee.name },
      enteredBy: preparer,
      index: versions.size + 50,
    });
  }
}

/**
 * New bank details for `payee`, entered two days ago by whoever prepares
 * payments and waiting for both approvers, so Approvals has a request in it
 * and a persona can check the details and approve them.
 */
async function writePendingChange(
  writer: PartWriter,
  secret: string,
  {
    payee,
    enteredBy,
    index,
  }: {
    payee: { party_id: string; name: string };
    enteredBy: string;
    index: number;
  },
): Promise<void> {
  const { client, insert, tenantId } = writer;
  const entered = new Date(Date.now() - 2 * DAY);
  await backdated(
    client,
    [
      ...BANK_TRIGGERS,
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['finance.bank_account_version_approval', 'check_approval_link'],
      ['finance.bank_account_version_approval', 'check_bank_account_version_approval'],
    ],
    async () => {
      const stored = new Date(entered.getTime() - 200 * DAY);
      const definitionId = await insert('app.workflow_definition', {
        tenant_id: tenantId,
        key: shippedBankDetailsWorkflow.key,
        created_by: enteredBy,
        created_at: stored,
      });
      const definitionVersion = await insert('app.workflow_definition_version', {
        tenant_id: tenantId,
        definition_id: definitionId,
        version: 1,
        document: JSON.stringify(shippedBankDetailsWorkflow),
        created_by: enteredBy,
        created_at: stored,
      });
      const versionId = randomUUID();
      const sortCode = `0099${String((index % 99) + 1).padStart(2, '0')}`;
      const accountNumber = String(12_345_678 + index);
      const seal = (column: 'account_name' | 'sort_code' | 'account_number', value: string) =>
        sealForDemo(secret, { column, versionId, tenantId }, value);
      await insert('finance.bank_account_version', {
        tenant_id: tenantId,
        id: versionId,
        payee_party_id: payee.party_id,
        account_name: seal('account_name', payee.name),
        sort_code: seal('sort_code', sortCode),
        account_number: seal('account_number', accountNumber),
        key_version: 1,
        account_last4: accountNumber.slice(-4),
        fingerprint: fingerprintForDemo(secret, tenantId, sortCode, accountNumber),
        cop_result: 'match',
        status: 'proposed',
        proposed_by: enteredBy,
        proposed_at: entered,
      });
      const requestId = await insert('app.approval_request', {
        tenant_id: tenantId,
        definition_version_id: definitionVersion,
        definition_key: shippedBankDetailsWorkflow.key,
        step_id: 'approve_change',
        required_approvals: 2,
        status: 'pending',
        requested_by: enteredBy,
        requested_at: entered,
        updated_at: entered,
      });
      await insert('finance.bank_account_version_approval', {
        tenant_id: tenantId,
        version_id: versionId,
        approval_request_id: requestId,
      });
    },
  );
}
