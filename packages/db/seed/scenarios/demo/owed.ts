// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed back to the demo funder (ADR 0073), so Payments has two years
// of it to show: grants not all spent, overpayments, conditions not met and
// recoverable grants paid back in instalments. Most came in as agreed. What
// is left is work to do: two to chase, one chased this week, and a
// write-off Callum Armstrong asked for that Hannah Bell or Maeve Robson can
// decide.
//
// The money is owed by grantees on grants that finished. What came in on a
// grant is recorded there too, as the API does it in one step. The two
// recoverable grants were made before Fairfold, so they name no grant here.
//
// The rows are written as the API would leave them, with their own times,
// past the triggers that stamp now(). The approval workflow is stored as
// Payments ships it, which a test in apps/api checks.

import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import type { PartWriter } from '../wave1/write.ts';
import { holder } from './bank.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;

/** The approval of a write-off, as modules/finance/src/contracts/workflows.ts ships it. */
export const shippedWriteOffWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'finance.owed_write_off',
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'requested', label: 'Waiting for approval' },
      { id: 'approved', label: 'Approved', terminal: true },
    ],
    initial: 'requested',
    transitions: [
      {
        from: 'requested',
        to: 'approved',
        label: 'Approve write-off',
        permission: 'finance.write_offs.approve',
        approval: 'approve_write_off',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_write_off',
        label: 'Approve writing off money owed',
        approveLabel: 'Approve write-off',
        rejectLabel: 'Reject write-off',
        permission: 'finance.write_offs.approve',
        approvers: 1,
        movesMoney: true,
      },
    ],
  }),
);

/** Days from seeding, and pounds. */
type Dated = readonly [days: number, pounds: number];

interface Chase {
  readonly days: number;
  readonly way: 'email' | 'letter' | 'call';
  readonly note?: string;
}

interface DemoOwed {
  readonly kind: 'unspent' | 'overpaid' | 'recoverable' | 'clawback' | 'other';
  readonly pounds: number;
  /** Days from seeding to the day it was agreed. */
  readonly agreed: number;
  readonly reason: string;
  /** False for one that came from no grant in Fairfold. */
  readonly grant?: false;
  readonly dates: readonly Dated[];
  /** New dates agreed later, and why. */
  readonly again?: {
    readonly days: number;
    readonly why: string;
    readonly dates: readonly Dated[];
  };
  readonly received?: readonly Dated[];
  readonly chased?: readonly Chase[];
  readonly writeOff?: { readonly days: number; readonly why: string; readonly approved: boolean };
  readonly cancelled?: { readonly days: number; readonly why: string };
}

/** `count` payments of `pounds` each, `every` days apart from `first`. */
const instalments = (first: number, count: number, pounds: number, every = 30.4): Dated[] =>
  Array.from({ length: count }, (_, index) => [Math.round(first + index * every), pounds] as const);

const demoOwed: readonly DemoOwed[] = [
  {
    kind: 'recoverable',
    pounds: 12_000,
    agreed: -702,
    grant: false,
    reason:
      'Working capital while they wait for a public contract to start paying. All of it is to be paid back, with no interest and no fees.',
    dates: instalments(-610, 8, 1_500, 91),
    received: instalments(-611, 7, 1_500, 91),
  },
  {
    kind: 'clawback',
    pounds: 1_200,
    agreed: -521,
    reason: 'The minibus the grant paid for was sold before the three years agreed.',
    dates: [[-490, 1_200]],
    chased: [
      { days: -470, way: 'email' },
      { days: -430, way: 'letter' },
      { days: -380, way: 'call', note: 'The treasurer says the group has closed its account.' },
    ],
    writeOff: {
      days: -310,
      why: 'The group has closed and there is no money left to pay it. Going to court would cost more than we are owed.',
      approved: true,
    },
  },
  {
    kind: 'unspent',
    pounds: 1_850,
    agreed: -402,
    reason: 'Two of the ten workshops did not run. They sent the final figures with their report.',
    dates: [[-370, 1_850]],
    received: [[-365, 1_850]],
  },
  {
    kind: 'recoverable',
    pounds: 6_000,
    agreed: -334,
    grant: false,
    reason:
      'Half the cost of a new kitchen for the community café. It is paid back from the café’s takings, with no interest and no fees.',
    dates: instalments(-300, 12, 500),
    received: instalments(-299, 8, 500),
    chased: [
      { days: -45, way: 'email' },
      {
        days: -20,
        way: 'call',
        note: 'Takings are down since the bridge closed. They hope to pay both by the end of the month.',
      },
    ],
  },
  {
    kind: 'unspent',
    pounds: 3_640,
    agreed: -281,
    reason: 'The youth worker left early, so four months of salary were not needed.',
    dates: [[-250, 3_640]],
    received: [
      [-252, 2_000],
      [-201, 1_640],
    ],
    chased: [{ days: -228, way: 'email' }],
  },
  {
    kind: 'recoverable',
    pounds: 20_000,
    agreed: -262,
    grant: false,
    reason:
      'Towards buying the old lifeboat station. To be paid back once the heritage grant they have been promised arrives.',
    dates: instalments(-170, 4, 5_000, 91),
    again: {
      days: -101,
      why: 'The heritage grant is coming in monthly stages, so they asked to pay us back the same way.',
      dates: [[-170, 5_000], ...instalments(-70, 10, 1_500)],
    },
    received: [
      [-168, 5_000],
      [-69, 1_500],
      [-39, 1_500],
      [-8, 1_500],
    ],
  },
  {
    kind: 'unspent',
    pounds: 5_000,
    agreed: -212,
    reason:
      'Building work came in under budget. Agreed in two halves so they could keep some cash.',
    dates: [
      [-180, 3_000],
      [-90, 2_000],
    ],
    received: [
      [-178, 3_000],
      [-83, 2_000],
    ],
  },
  {
    kind: 'clawback',
    pounds: 4_500,
    agreed: -152,
    reason:
      'The project moved out of our area after the second payment, which the grant agreement does not allow.',
    dates: [[-95, 4_500]],
    chased: [
      { days: -70, way: 'email' },
      { days: -40, way: 'letter' },
      { days: -12, way: 'call', note: 'Their chair confirmed the charity is being wound up.' },
    ],
    writeOff: {
      days: -5,
      why: 'The charity is being wound up and its other debts come before ours. The insolvency adviser does not expect us to get anything.',
      approved: false,
    },
  },
  {
    kind: 'overpaid',
    pounds: 275.5,
    agreed: -131,
    reason: 'An invoice was claimed twice, in May and again in June.',
    dates: [[-100, 275.5]],
    received: [[-101, 275.5]],
  },
  {
    kind: 'unspent',
    pounds: 1_125,
    agreed: -76,
    reason: 'The summer trip was cancelled and the coach company refunded them.',
    dates: [[-9, 1_125]],
    chased: [{ days: -3, way: 'email' }],
  },
  {
    kind: 'overpaid',
    pounds: 640,
    agreed: -61,
    reason: 'We paid the last instalment before their final figures showed it was not all needed.',
    dates: [[-32, 640]],
  },
  {
    kind: 'unspent',
    pounds: 2_310,
    agreed: -44,
    reason: 'They found the equipment second-hand and spent less than planned.',
    dates: [[12, 2_310]],
  },
  {
    kind: 'overpaid',
    pounds: 980,
    agreed: -25,
    reason: 'Their final report showed less spent than we had paid.',
    dates: [[5, 980]],
    cancelled: {
      days: -20,
      why: 'Two receipts were missing from the report. With them, it was all spent as agreed.',
    },
  },
  {
    kind: 'other',
    pounds: 450,
    agreed: -14,
    reason: 'Their half of the cost of the evaluation we commissioned together.',
    dates: [[16, 450]],
  },
];

const words = {
  subject: 'A payment to Hollinsea Community Foundation is late',
  body: (payer: string, reference: string) =>
    [
      `Dear ${payer},`,
      '',
      'We expected a payment from you and have not had it yet.',
      '',
      `If you have already paid, thank you, and please ignore this. If not, please pay it as soon as you can and quote ${reference}.`,
      '',
      'If you cannot pay it now, reply to this email so we can agree what to do.',
      '',
      'Kind regards,',
      'Hollinsea Community Foundation',
    ].join('\n'),
};

interface Payer {
  application_id: string;
  organisation_id: string;
  person_id: string;
  name: string;
}

const minorOf = (pounds: number) => Math.round(pounds * 100);

export async function writeMoneyOwed(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const clerk = await holder(writer, 'payments_preparer');
  const approver = await holder(writer, 'payments_approver');
  const time = (days: number, hour = 10) => {
    const day = new Date(Date.now() + days * DAY);
    day.setUTCHours(hour, 20, 0, 0);
    return day;
  };
  const date = (days: number) => time(days).toISOString().slice(0, 10);
  const used: string[] = [];

  /** A grantee paid enough on a grant some weeks before the money was agreed to be owed. */
  const payerFor = async ({ pounds, agreed, grant }: DemoOwed): Promise<Payer> => {
    const { rows } = await client.query<Payer>(
      `SELECT a.id AS application_id, a.organisation_id, a.applicant_person_id AS person_id, o.name
         FROM grants.application a
         JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
         JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
         JOIN LATERAL (
           SELECT sum(p.amount_minor) AS minor, max(p.paid_on) AS last, bool_and(p.paid_on IS NOT NULL) AS done
             FROM grants.payment p WHERE p.tenant_id = a.tenant_id AND p.application_id = a.id
         ) paid ON paid.done AND paid.minor >= $2::bigint AND paid.last < $3::date - 14
        WHERE a.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
          AND d.currency = 'GBP' AND a.organisation_id <> ALL ($4::uuid[])
        ORDER BY paid.last DESC, o.name, a.id
        LIMIT 1`,
      // A recoverable grant from before Fairfold is not one of these, so any size will do.
      [tenantId, grant === false ? 0 : minorOf(pounds) * 1.5, date(agreed), used],
    );
    const payer = rows[0];
    if (payer === undefined) throw new Error('The demo funder has no grantee to owe money back.');
    used.push(payer.organisation_id);
    return payer;
  };

  await backdated(
    client,
    [
      ['finance.owed', 'set_created_at'],
      ['finance.owed', 'set_updated_at'],
      ['finance.owed', 'check_owed_change'],
      ['finance.owed_plan', 'set_created_at'],
      ['finance.owed_receipt', 'set_created_at'],
      ['finance.owed_write_off', 'set_created_at'],
      ['finance.owed_write_off', 'check_approval_link'],
      ['finance.owed_chase', 'set_created_at'],
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
    ],
    async () => {
      const definitionId = await insert('app.workflow_definition', {
        tenant_id: tenantId,
        key: shippedWriteOffWorkflow.key,
        created_by: clerk,
        created_at: time(-720),
      });
      const versionId = await insert('app.workflow_definition_version', {
        tenant_id: tenantId,
        definition_id: definitionId,
        version: 1,
        document: JSON.stringify(shippedWriteOffWorkflow),
        created_by: clerk,
        created_at: time(-720),
      });

      for (const [index, owed] of demoOwed.entries()) {
        const payer = await payerFor(owed);
        const reference = `BACK-${String(index + 101)}`;
        const latest = Math.max(
          owed.agreed,
          ...(owed.received ?? []).map(([days]) => days),
          owed.again?.days ?? owed.agreed,
        );
        const owedId = await insert('finance.owed', {
          tenant_id: tenantId,
          reference,
          payer_party_id: payer.organisation_id,
          kind_key: owed.kind,
          amount_minor: minorOf(owed.pounds),
          currency: 'GBP',
          agreed_on: date(owed.agreed),
          reason: owed.reason,
          ...(owed.grant === false
            ? {}
            : { source_module: 'grants', source_kind: 'award', source_id: payer.application_id }),
          created_at: time(owed.agreed),
          created_by: clerk,
          updated_at: time(latest),
          updated_by: clerk,
        });

        const plan = async (
          version: number,
          days: number,
          why: string,
          dates: readonly Dated[],
        ) => {
          const planId = await insert('finance.owed_plan', {
            tenant_id: tenantId,
            owed_id: owedId,
            version,
            reason: why,
            created_at: time(days),
            created_by: clerk,
          });
          for (const [due, pounds] of dates) {
            await insert('finance.owed_due', {
              tenant_id: tenantId,
              plan_id: planId,
              due_on: date(due),
              amount_minor: minorOf(pounds),
            });
          }
        };
        await plan(1, owed.agreed, '', owed.dates);
        if (owed.again !== undefined) {
          await plan(2, owed.again.days, owed.again.why, owed.again.dates);
        }

        for (const [at, [days, pounds]] of (owed.received ?? []).entries()) {
          const money = {
            tenant_id: tenantId,
            amount_minor: minorOf(pounds),
            received_on: date(days),
            reference: at === 0 ? reference : `${reference}-${String(at + 1)}`,
            created_at: time(days + 1, 9),
            created_by: clerk,
          };
          // On the grant as well, which is where its spending is worked out.
          const linked =
            owed.grant === false
              ? null
              : await insert('grants.repayment', {
                  ...money,
                  application_id: payer.application_id,
                });
          await insert('finance.owed_receipt', { ...money, owed_id: owedId, linked_id: linked });
        }

        for (const { days, way, note } of owed.chased ?? []) {
          await insert('finance.owed_chase', {
            tenant_id: tenantId,
            owed_id: owedId,
            payer_party_id: payer.organisation_id,
            way,
            chased_on: date(days),
            created_at: time(days, 14),
            created_by: clerk,
            ...(way === 'email'
              ? {
                  person_id: payer.person_id,
                  template_key: 'first_reminder',
                  subject: words.subject,
                  body: words.body(payer.name, reference),
                  status: 'sent',
                }
              : { status: 'noted', body: note ?? null }),
          });
        }

        if (owed.writeOff !== undefined) {
          const { days, why, approved } = owed.writeOff;
          const asked = time(days, 11);
          const settled = approved ? time(days + 3, 15) : null;
          const kept =
            settled === null
              ? {}
              : {
                  retain_until: new Date(settled.getTime() + 2557 * DAY).toISOString().slice(0, 10),
                };
          const requestId = await insert('app.approval_request', {
            tenant_id: tenantId,
            definition_version_id: versionId,
            definition_key: shippedWriteOffWorkflow.key,
            step_id: 'approve_write_off',
            required_approvals: 1,
            requested_by: clerk,
            requested_at: asked,
            updated_at: settled ?? asked,
            ...(settled === null
              ? {}
              : { status: 'approved', closed_by: approver, closed_at: settled, ...kept }),
          });
          if (settled !== null) {
            await insert('app.approval_decision', {
              tenant_id: tenantId,
              request_id: requestId,
              decided_by: approver,
              outcome: 'approve',
              decided_at: settled,
              ...kept,
            });
          }
          await insert('finance.owed_write_off', {
            tenant_id: tenantId,
            owed_id: owedId,
            amount_minor: minorOf(owed.pounds),
            reason: why,
            approval_request_id: requestId,
            created_at: asked,
            created_by: clerk,
            ...(settled === null
              ? {}
              : { status: 'applied', settled_at: settled, settled_by: approver }),
          });
          if (settled !== null)
            await close(client, tenantId, owedId, 'written_off', why, settled, approver);
        }
        if (owed.cancelled !== undefined) {
          const { days, why } = owed.cancelled;
          await close(client, tenantId, owedId, 'cancelled', why, time(days, 16), clerk);
        }
      }
      // The dates of each plan are added up now, before its triggers are switched back on.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
    },
  );
}

async function close(
  client: PartWriter['client'],
  tenantId: string,
  owedId: string,
  status: 'cancelled' | 'written_off',
  why: string,
  at: Date,
  by: string,
): Promise<void> {
  await client.query(
    `UPDATE finance.owed
        SET status = $3, close_reason = $4, closed_at = $5, closed_by = $6, updated_at = $5, updated_by = $6
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, owedId, status, why, at, by],
  );
}
