// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's awards after the decision (ADR 0051, v0.3.0): a budget
// for every application sent, as staff key it in from the form's budget
// table, and for each award a payment schedule and the progress reports it
// owes. The Early 2026 awards are half way through, so between them they
// show every step of the overdue ladder: a report accepted, one due soon,
// one overdue, one to escalate, one waiting for review and one sent back,
// with payments made, due and waiting on a report. Brantmoor Digital Den's
// first report is overdue, as history.ts has the programme manager chasing
// it. Every date is counted from the day the seed runs.

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';
import { costTypes } from './form.ts';

const DAY = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
const dateFromNow = (days: number) => daysFromNow(days).toISOString().slice(0, 10);

/** A payment: share of the award, days from seeding it is due, and either the day it was paid or its condition. */
type Payment = readonly [
  share: number,
  due: number,
  made: { readonly paid: number } | { readonly when: string } | 'liability',
];

/** A progress report: title, days from seeding it is due, and what has happened to it. */
type ReportPlan = readonly [title: string, due: number, state: ReportState];

type ReportState =
  | { readonly state: 'due'; readonly reminded?: readonly number[] }
  | { readonly state: 'submitted'; readonly sent: number; readonly text: string }
  | {
      readonly state: 'accepted';
      readonly sent: number;
      readonly reviewed: number;
      readonly text: string;
    }
  | {
      readonly state: 'returned';
      readonly sent: number;
      readonly reviewed: number;
      readonly text: string;
      readonly why: string;
    };

interface AwardPlan {
  readonly payments: readonly Payment[];
  readonly reports: readonly ReportPlan[];
  /** How much of each budget line has been spent, as a share of what was contracted. */
  readonly spent?: number;
}

const due = (reminded?: readonly number[]): ReportState =>
  reminded === undefined ? { state: 'due' } : { state: 'due', reminded };

/** By group. */
const awards: Readonly<Record<string, AwardPlan>> = {
  'Hollinsea Men’s Shed': {
    spent: 0.6,
    payments: [
      [0.5, -219, { paid: -219 }],
      [0.25, -40, { paid: -38 }],
      [0.25, 25, { when: 'When the end of grant report is accepted' }],
    ],
    reports: [
      [
        'Six-month report',
        -45,
        {
          state: 'accepted',
          sent: -47,
          reviewed: -40,
          text: 'Thirty-four devices handed over since the café opened, and 27 of their owners came back for a second session. The Saturday slot fills by ten, so we have added a Wednesday evening from next month.',
        },
      ],
      ['End of grant report', 10, due()],
    ],
  },
  'Low Fellgate Young Carers': {
    spent: 0.45,
    payments: [
      [0.5, -219, { paid: -219 }],
      [0.25, -30, { when: 'When the second quarter report is accepted' }],
      [0.25, 60, 'liability'],
    ],
    reports: [
      [
        'First quarter report',
        -135,
        {
          state: 'accepted',
          sent: -138,
          reviewed: -131,
          text: 'All forty tablets are with young carers, and 31 come to the Tuesday club most weeks. Two schools have told us homework is coming in on time more often.',
        },
      ],
      ['Second quarter report', -45, due([-38, -24, -10])],
      ['Third quarter report', 45, due()],
    ],
  },
  'Brantmoor Women’s Network': {
    spent: 0.5,
    payments: [
      [0.5, -219, { paid: -219 }],
      [0.5, 14, 'liability'],
    ],
    reports: [
      [
        'Six-month report',
        -20,
        {
          state: 'submitted',
          sent: -3,
          text: 'Two courses done, 23 women finished them and 15 have applied for jobs online since. The crèche made the difference: most could not have come without it. Sorry this is late, our coordinator was off sick for a fortnight.',
        },
      ],
      ['Final report', 140, due()],
    ],
  },
  'Coldwell Staithes Mission Hall Trust': {
    spent: 0.55,
    payments: [
      [0.5, -219, { paid: -219 }],
      [0.25, 35, 'liability'],
      [0.25, 165, { when: 'When the final report is accepted' }],
    ],
    reports: [
      [
        'Six-month report',
        -8,
        {
          state: 'returned',
          sent: -9,
          reviewed: -4,
          text: 'The drop-in is busy and the Wi-Fi is in. Crews like the tablets.',
          why: 'Thanks for this. Could you add how many people came to the drop-in, how many licence or benefit claims you helped with, and how many times the tablets went to sea? Then send it again.',
        },
      ],
      ['Final report', 150, due()],
    ],
  },
  'Brantmoor Digital Den': {
    spent: 0.15,
    payments: [
      [0.5, -24, { paid: -24 }],
      [0.25, 80, 'liability'],
      [0.25, 180, { when: 'When the final report is accepted' }],
    ],
    reports: [
      ['First quarter report', -14, due([-5])],
      ['Second quarter report', 76, due()],
      ['Final report', 166, due()],
    ],
  },
  // The prize and the challenge's winners (prizes.ts): a prize paid in one go, and a pilot paid in two halves.
  'Coldwell Coders': {
    payments: [[1, -30, { paid: -28 }]],
    reports: [],
  },
  'Staithes Tidal Energy Club': {
    payments: [
      [0.5, -45, { paid: -44 }],
      [0.5, 75, { when: 'When the pilot report is accepted' }],
    ],
    reports: [['Pilot report', 70, due()]],
  },
  // Recorded, not yet released: the schedule is drafted, nothing is paid and no report is due yet.
  'Edderby Colliery Learning Partnership': {
    payments: [
      [0.6, 21, 'liability'],
      [0.4, 200, { when: 'When the six-month report is accepted' }],
    ],
    reports: [['Six-month report', 190, due()]],
  },
};

const costLabel = new Map<string, string>(costTypes.map(([value, label]) => [value, label]));

/** Split `total` pence in the given shares, in whole pounds, the last taking what rounding leaves. */
function split(total: number, shares: readonly number[]): number[] {
  const parts = shares.map((share) => Math.round((total * share) / 100) * 100);
  const rest = total - parts.reduce((sum, part) => sum + part, 0);
  parts[parts.length - 1] = (parts.at(-1) ?? 0) + rest;
  return parts;
}

interface Row {
  id: string;
  name: string;
  applicant_person_id: string;
  submitted_at: Date;
  budget: { c_item: string; c_type: string; c_cost: { amountMinor: number } }[] | null;
  outcome: string | null;
  amount_minor: string | null;
  thread_id: string | null;
}

export async function writeAwards(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');

  const { rows } = await client.query<Row>(
    `SELECT a.id, o.name, a.applicant_person_id, a.submitted_at, a.answers -> 'f_budget' AS budget,
            d.outcome, d.amount_minor, m.thread_id
       FROM grants.application a
       JOIN party.organisation o ON o.id = a.organisation_id
       LEFT JOIN grants.decision d ON d.application_id = a.id
       LEFT JOIN grants.application_message m ON m.application_id = a.id
      WHERE a.status = 'submitted'
      ORDER BY a.submitted_at`,
  );

  // A budget for every application sent: the form's budget table, by type of cost, in the year it was sent.
  for (const row of rows) {
    const plan = awards[row.name];
    const lines = new Map<string, number>();
    for (const { c_type, c_cost } of row.budget ?? []) {
      const category = costLabel.get(c_type) ?? 'Something else';
      lines.set(category, (lines.get(category) ?? 0) + c_cost.amountMinor);
    }
    const planned = [...lines.values()];
    const asked = planned.reduce((sum, value) => sum + value, 0);
    const award = row.outcome === 'accepted' ? Number(row.amount_minor) : null;
    const contracted =
      award === null || asked === 0
        ? null
        : split(
            award,
            planned.map((value) => value / asked),
          );
    for (const [index, [category, plannedMinor]] of [...lines.entries()].entries()) {
      const contractedMinor = contracted?.[index] ?? null;
      await insert('grants.budget_line', {
        tenant_id: tenantId,
        application_id: row.id,
        category,
        year: row.submitted_at.getUTCFullYear(),
        planned_minor: plannedMinor,
        contracted_minor: contractedMinor,
        actual_minor:
          contractedMinor === null || plan?.spent === undefined
            ? null
            : Math.round((contractedMinor * plan.spent) / 100) * 100,
        position: index + 1,
        created_by: manager,
      });
    }
    // What the grantee reported it had spent over time, ending where the
    // lines stand now: about a third, then two thirds, then all of it, a
    // few weeks apart, as the portal's spending page keeps each save.
    if (contracted !== null && plan?.spent !== undefined) {
      const { rows: grantee } = await client.query<{ membership: string }>(
        `SELECT m.id AS membership
           FROM party.person pe
           JOIN app.membership m ON m.user_id = pe.user_id AND m.tenant_id = $2
          WHERE pe.id = $1 AND 'applicant' = ANY (m.roles)`,
        [row.applicant_person_id, tenantId],
      );
      const reporter = grantee[0]?.membership;
      if (reporter !== undefined) {
        const year = row.submitted_at.getUTCFullYear();
        const categories = [...lines.keys()];
        await backdated(
          client,
          [
            ['grants.spend_report', 'set_created_at'],
            ['grants.spend_report', 'set_updated_at'],
          ],
          async () => {
            for (const [days, share] of [
              [-50, 0.35],
              [-28, 0.7],
              [-8, 1],
            ] as const) {
              const reported = categories.map((category, index) => {
                const committedMinor = contracted[index] ?? 0;
                return {
                  category,
                  year,
                  quarter: null,
                  committedMinor,
                  actualMinor: Math.round((committedMinor * (plan.spent ?? 0) * share) / 100) * 100,
                };
              });
              const sentAt = daysFromNow(days + 1);
              await insert('grants.spend_report', {
                tenant_id: tenantId,
                application_id: row.id,
                period_end: dateFromNow(days),
                actual_minor: reported.reduce((sum, line) => sum + line.actualMinor, 0),
                committed_minor: reported.reduce((sum, line) => sum + line.committedMinor, 0),
                lines: JSON.stringify(reported),
                reported_by: reporter,
                created_at: sentAt,
                updated_at: sentAt,
              });
            }
          },
        );
      }
    }
    // The demo funder's grants are all in the UK, worked and felt there.
    for (const role of ['work', 'benefit']) {
      await insert('grants.application_country', {
        tenant_id: tenantId,
        application_id: row.id,
        role,
        country_code: 'GB',
        position: 1,
        created_by: manager,
      });
    }
  }

  const application = (name: string) => {
    const found = rows.find((row) => row.name === name);
    if (found?.outcome !== 'accepted') {
      throw new Error(`The demo funder has no award to ${name}.`);
    }
    return found;
  };

  await backdated(
    client,
    [
      ['app.message_thread', 'set_created_at'],
      ['app.message', 'set_created_at'],
      ['grants.application_message', 'set_created_at'],
    ],
    async () => {
      // The threads made here, which no one had read before.
      const newThreads = new Set<string>();
      for (const [name, plan] of Object.entries(awards)) {
        const row = application(name);
        const amounts = split(
          Number(row.amount_minor),
          plan.payments.map(([share]) => share),
        );
        for (const [index, [, dueIn, made]] of plan.payments.entries()) {
          await insert('grants.payment', {
            tenant_id: tenantId,
            application_id: row.id,
            due_on: dateFromNow(dueIn),
            amount_minor: amounts[index],
            basis: typeof made === 'object' && 'when' in made ? 'contingent' : 'liability',
            condition: typeof made === 'object' && 'when' in made ? made.when : '',
            paid_on: typeof made === 'object' && 'paid' in made ? dateFromNow(made.paid) : null,
            position: index + 1,
            created_by: manager,
          });
        }

        // A sent report is the applicant's message in the application's thread.
        let threadId = row.thread_id;
        const thread = async (first: Date): Promise<string> => {
          if (threadId !== null) return threadId;
          threadId = await insert('app.message_thread', { tenant_id: tenantId, created_at: first });
          newThreads.add(threadId);
          await insert('grants.application_message', {
            tenant_id: tenantId,
            application_id: row.id,
            thread_id: threadId,
            created_at: first,
          });
          return threadId;
        };
        const message = async (side: 'applicant' | 'staff', at: Date, body: string) =>
          insert('app.message', {
            tenant_id: tenantId,
            thread_id: await thread(at),
            side,
            body,
            author_membership_id: side === 'staff' ? manager : null,
            author_person_id: side === 'applicant' ? row.applicant_person_id : null,
            created_at: at,
          });

        let staffRead: Date | null = null;
        const scheduled = daysFromNow(Math.min(plan.payments[0]?.[1] ?? -2, -2));
        for (const [title, dueIn, report] of plan.reports) {
          const reminded = report.state === 'due' ? (report.reminded ?? []) : [];
          let sent: { at: Date; id: string } | null = null;
          if (report.state !== 'due') {
            const at = daysFromNow(report.sent);
            sent = {
              at,
              id: await message('applicant', at, `Progress report: ${title}\n\n${report.text}`),
            };
          }
          const reviewedAt =
            report.state === 'accepted' || report.state === 'returned'
              ? daysFromNow(report.reviewed)
              : null;
          if (report.state === 'returned' && reviewedAt !== null) {
            await message('staff', reviewedAt, report.why);
          }
          if (reviewedAt !== null) staffRead = reviewedAt;
          await insert('grants.progress_report', {
            tenant_id: tenantId,
            application_id: row.id,
            title,
            due_on: dateFromNow(dueIn),
            state: report.state,
            submitted_at: sent?.at ?? null,
            submitted_message_id: sent?.id ?? null,
            reviewed_at: reviewedAt,
            reviewed_by: reviewedAt === null ? null : manager,
            reminders: reminded.length,
            reminded_at: reminded.length === 0 ? null : daysFromNow(Math.max(...reminded)),
            created_at: scheduled,
            created_by: manager,
          });
        }

        // Staff have read everything up to the last report they reviewed; one waiting for review is unread.
        if (threadId !== null && newThreads.has(threadId) && staffRead !== null) {
          await client.query('UPDATE app.message_thread SET staff_read_at = $2 WHERE id = $1', [
            threadId,
            staffRead,
          ]);
        }
      }
    },
  );
}
