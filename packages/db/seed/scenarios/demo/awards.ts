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
// it, and has saved half a draft of it. Each round with awards asks its
// reports on the funder's own report form (migration 0231), and a payment
// that waits for a report has a condition met when that report is accepted.
// Every date is counted from the day the seed runs.

import { longDay } from './colleagues.ts';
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
    spent: 0.95,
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
    spent: 0.6,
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
    spent: 0.93,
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
    spent: 0.8,
    payments: [
      [0.5, -219, { paid: -219 }],
      // Due while the report went back and forth, and nobody has sent it on.
      [0.25, -12, 'liability'],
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
    spent: 0.29,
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
  // The twin town's group (ADR 0063): paid in one go, to a Dutch IBAN, once Payments pays it.
  'Stichting Vrienden van Hollinsea': {
    payments: [[1, 10, 'liability']],
    reports: [['End of grant report', 140, due()]],
  },
  // The prize and the challenge's winners (prizes.ts): a prize paid in one go, and a pilot paid in two halves.
  'Coldwell Coders': {
    payments: [[1, -20, { paid: -22 }]],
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

const choices = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

/** The demo funder's progress report form, which every round with awards asks. */
export const reportForm = {
  sections: [
    {
      id: 's_progress',
      title: 'Your progress',
      fields: [
        {
          id: 'f_ontrack',
          type: 'single_choice',
          label: 'Is the work on track?',
          required: true,
          classification: 'internal',
          options: choices([
            ['yes', 'Yes, it is on track'],
            ['mostly', 'Mostly, with some delays'],
            ['no', 'No, we would like to talk to you about it'],
          ]),
        },
        {
          id: 'f_difference',
          type: 'single_choice',
          label: 'The people we work with can see a difference because of this grant.',
          required: false,
          classification: 'internal',
          scale: true,
          options: choices([
            ['strongly_agree', 'Strongly agree'],
            ['agree', 'Agree'],
            ['neither', 'Neither agree nor disagree'],
            ['disagree', 'Disagree'],
            ['strongly_disagree', 'Strongly disagree'],
          ]),
        },
        {
          id: 'f_people',
          type: 'number',
          label: 'How many people have taken part since your last report?',
          required: true,
          classification: 'internal',
          wholeNumber: true,
          min: 0,
          max: 100_000,
        },
        {
          id: 'f_goingwell',
          type: 'long_text',
          label: 'What has gone well?',
          hint: 'A story or two is worth more than a list. Leave out anyone’s name unless they have said yes.',
          required: true,
          classification: 'personal',
          maxWords: 400,
        },
        {
          id: 'f_harder',
          type: 'long_text',
          label: 'What has been harder than you expected, and what are you doing about it?',
          required: false,
          classification: 'personal',
          maxWords: 300,
        },
      ],
    },
  ],
};

/** A made-up but steady head count for a report. */
const peopleIn = (name: string, title: string) => 8 + ((name.length * 7 + title.length * 3) % 41);

const costLabel = new Map<string, string>(costTypes.map(([value, label]) => [value, label]));

/** Split `total` pence in the given shares, in whole pounds, the last taking what rounding leaves. */
interface Period {
  year: number;
  quarter: number | null;
}

interface BudgetPart extends Period {
  category: string;
  plannedMinor: number;
  contractedMinor: number | null;
}

/** `count` calendar quarters, starting with the one `from` falls in. */
function quartersFrom(from: Date, count: number): Period[] {
  const first = from.getUTCFullYear() * 4 + Math.floor(from.getUTCMonth() / 3);
  return Array.from({ length: count }, (_, k) => ({
    year: Math.floor((first + k) / 4),
    quarter: ((first + k) % 4) + 1,
  }));
}

function split(total: number, shares: readonly number[]): number[] {
  const parts = shares.map((share) => Math.round((total * share) / 100) * 100);
  const rest = total - parts.reduce((sum, part) => sum + part, 0);
  parts[parts.length - 1] = (parts.at(-1) ?? 0) + rest;
  return parts;
}

/**
 * How much of each line has been spent, where `spent` is the share of them all:
 * some costs come early and others late, so no two lines keep step, and the
 * whole still comes to `spent`.
 */
export function paceOf(lines: readonly number[], spent: number): number[] {
  const early = [1.3, 0.85, 0.6, 1.1, 0.75];
  const total = lines.reduce((sum, value) => sum + value, 0);
  const weighted = lines.reduce(
    (sum, value, index) => sum + value * (early[index % early.length] ?? 1),
    0,
  );
  if (weighted === 0) return lines.map(() => 0);
  return lines.map((_, index) =>
    Math.min(1, ((early[index % early.length] ?? 1) * spent * total) / weighted),
  );
}

interface Row {
  id: string;
  name: string;
  applicant_person_id: string;
  submitted_at: Date;
  budget: { c_item: string; c_type: string; c_cost: { amountMinor: number } }[] | null;
  outcome: string | null;
  amount_minor: string | null;
  round_id: string;
}

export async function writeAwards(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');

  const { rows } = await client.query<Row>(
    `SELECT a.id, o.name, a.applicant_person_id, a.submitted_at, a.answers -> 'f_budget' AS budget,
            d.outcome, d.amount_minor, a.round_id
       FROM grants.application a
       JOIN party.organisation o ON o.id = a.organisation_id
       LEFT JOIN grants.decision d ON d.application_id = a.id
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
    // A funded group plans its spending over the three quarters the grant runs,
    // from the quarter it applied in; an unfunded one by the year it applied.
    const periods: readonly Period[] =
      contracted === null
        ? [{ year: row.submitted_at.getUTCFullYear(), quarter: null }]
        : quartersFrom(row.submitted_at, 3);
    const shares = periods.map(() => 1 / periods.length);
    const byCategory = [...lines.entries()].map(([category, plannedMinor], index) => {
      const contractedMinor = contracted?.[index] ?? null;
      return {
        category,
        planned: split(plannedMinor, shares),
        contracted: contractedMinor === null ? null : split(contractedMinor, shares),
      };
    });
    // Quarter by quarter, so each quarter's lines sit together.
    const budget: BudgetPart[] = periods.flatMap((period, at) =>
      byCategory.map(({ category, planned, contracted: parts }) => ({
        category,
        ...period,
        plannedMinor: planned[at] ?? 0,
        contractedMinor: parts?.[at] ?? null,
      })),
    );
    // Spending fills each category's earliest quarters first.
    const pace = paceOf(contracted ?? [], plan?.spent ?? 0);
    const spentBy = (share: number): (number | null)[] => {
      const left = new Map<string, number>();
      for (const part of budget) {
        left.set(part.category, (left.get(part.category) ?? 0) + (part.contractedMinor ?? 0));
      }
      for (const [index, [category, total]] of [...left].entries()) {
        left.set(category, Math.round((total * (pace[index] ?? 0) * share) / 100) * 100);
      }
      return budget.map((part) => {
        if (part.contractedMinor === null || plan?.spent === undefined) return null;
        const here = Math.min(part.contractedMinor, left.get(part.category) ?? 0);
        left.set(part.category, (left.get(part.category) ?? 0) - here);
        return here;
      });
    };
    // A quarter not yet started has nothing reported against it.
    const started = (part: Period) =>
      part.quarter === null ||
      new Date(Date.UTC(part.year, (part.quarter - 1) * 3, 1)).getTime() <= Date.now();
    const actual = spentBy(1).map((value, index) =>
      started(budget[index] ?? { year: 0, quarter: null }) ? value : null,
    );
    for (const [index, part] of budget.entries()) {
      await insert('grants.budget_line', {
        tenant_id: tenantId,
        application_id: row.id,
        category: part.category,
        year: part.year,
        quarter: part.quarter,
        planned_minor: part.plannedMinor,
        contracted_minor: part.contractedMinor,
        actual_minor: actual[index] ?? null,
        position: index + 1,
        created_by: manager,
      });
    }
    // What the grantee reported it had spent over time, ending where the
    // lines stand now: about a third, then two thirds, then all of it, a
    // week apart since the first payment 24 days ago, as the portal's
    // spending page keeps each save.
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
        await backdated(
          client,
          [
            ['grants.spend_report', 'set_created_at'],
            ['grants.spend_report', 'set_updated_at'],
          ],
          async () => {
            for (const [days, share] of [
              [-21, 0.35],
              [-15, 0.7],
              [-8, 1],
            ] as const) {
              const spent = spentBy(share);
              const reported = budget.map((part, index) => ({
                category: part.category,
                year: part.year,
                quarter: part.quarter,
                committedMinor: part.contractedMinor ?? 0,
                actualMinor: spent[index] ?? 0,
              }));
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

  // Every round with awards asks its reports on the funder's own form.
  const formRounds = new Set(
    Object.entries(awards)
      .filter(([, plan]) => plan.reports.length > 0)
      .map(([name]) => application(name).round_id),
  );
  for (const roundId of formRounds) {
    await client.query('UPDATE grants.round SET report_form = $2 WHERE id = $1', [
      roundId,
      JSON.stringify(reportForm),
    ]);
  }

  await backdated(
    client,
    [
      ['app.message_thread', 'set_created_at'],
      ['app.message', 'set_created_at'],
      ['grants.application_message', 'set_created_at'],
    ],
    async () => {
      for (const [name, plan] of Object.entries(awards)) {
        const row = application(name);
        const paymentIds: string[] = [];
        const amounts = split(
          Number(row.amount_minor),
          plan.payments.map(([share]) => share),
        );
        for (const [index, [, dueIn, made]] of plan.payments.entries()) {
          const paymentId = await insert('grants.payment', {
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
          paymentIds.push(paymentId);
        }

        // Each report has a conversation of its own, where its reminders, the report and any reply go.
        const conversation = async (
          report: { readonly id: string; readonly title: string },
          messages: readonly {
            readonly side: 'applicant' | 'staff';
            readonly at: Date;
            readonly body: string;
            /** Written by Fairfold, not by a member of staff. */
            readonly automatic?: true;
          }[],
          staffRead: Date | null,
        ): Promise<string[]> => {
          const [first] = messages;
          if (first === undefined) return [];
          const threadId = await insert('app.message_thread', {
            tenant_id: tenantId,
            subject: `Progress report: ${report.title}`,
            staff_read_at: staffRead,
            created_at: first.at,
          });
          await insert('grants.application_message', {
            tenant_id: tenantId,
            application_id: row.id,
            thread_id: threadId,
            about: 'report',
            progress_report_id: report.id,
            created_at: first.at,
          });
          const ids = [];
          for (const { side, at, body, automatic } of messages) {
            ids.push(
              await insert('app.message', {
                tenant_id: tenantId,
                thread_id: threadId,
                side,
                body,
                author_membership_id: side === 'staff' && automatic !== true ? manager : null,
                author_person_id: side === 'applicant' ? row.applicant_person_id : null,
                created_at: at,
              }),
            );
          }
          return ids;
        };

        const reportIds = new Map<
          string,
          { id: string; accepted: Date | null; report: ReportState }
        >();
        const scheduled = daysFromNow(Math.min(plan.payments[0]?.[1] ?? -2, -2));
        for (const [title, dueIn, report] of plan.reports) {
          const reminded = report.state === 'due' ? (report.reminded ?? []) : [];
          const sentAt = report.state === 'due' ? null : daysFromNow(report.sent);
          const reviewedAt =
            report.state === 'accepted' || report.state === 'returned'
              ? daysFromNow(report.reviewed)
              : null;
          const people = peopleIn(name, title);
          // Brantmoor Digital Den's late first report is half written, saved three days ago.
          const draft =
            name === 'Brantmoor Digital Den' && report.state === 'due' && dueIn < 0
              ? {
                  answers: {
                    f_ontrack: 'mostly',
                    f_people: people,
                    f_goingwell:
                      'The Tuesday drop-in is full most weeks, and the school has asked us to run a session for parents in the spring.',
                  },
                  savedAt: daysFromNow(-3),
                }
              : null;
          const answers =
            report.state === 'due'
              ? (draft?.answers ?? {})
              : {
                  f_ontrack: report.state === 'returned' ? 'mostly' : 'yes',
                  f_difference: report.state === 'returned' ? 'agree' : 'strongly_agree',
                  f_people: people,
                  f_goingwell: report.text,
                };
          const reportId = await insert('grants.progress_report', {
            tenant_id: tenantId,
            application_id: row.id,
            definition: formRounds.has(row.round_id) ? JSON.stringify(reportForm) : null,
            answers: JSON.stringify(answers),
            answers_saved_at: draft?.savedAt ?? sentAt,
            title,
            due_on: dateFromNow(dueIn),
            reminders: reminded.length,
            reminded_at: reminded.length === 0 ? null : daysFromNow(Math.max(...reminded)),
            created_at: scheduled,
            created_by: manager,
          });
          const due = longDay(dateFromNow(dueIn));
          const written = await conversation(
            { id: reportId, title },
            [
              ...(sentAt === null
                ? []
                : [
                    {
                      side: 'applicant' as const,
                      at: sentAt,
                      body: `Progress report sent: ${title}. The funder reads it under Progress reports.`,
                    },
                  ]),
              ...(report.state === 'returned' && reviewedAt !== null
                ? [{ side: 'staff' as const, at: reviewedAt, body: report.why }]
                : []),
              ...reminded
                .toSorted((a, b) => a - b)
                .map((days) => ({
                  side: 'staff' as const,
                  at: daysFromNow(days),
                  automatic: true as const,
                  body:
                    days < dueIn
                      ? `Your progress report, ${title}, is due on ${due}.`
                      : `Your progress report, ${title}, was due on ${due} and has not reached us yet.`,
                })),
            ],
            // Staff have read a report they reviewed; one waiting for review is unread.
            reviewedAt,
          );
          if (sentAt !== null) {
            await client.query(
              `UPDATE grants.progress_report
                  SET state = $2, submitted_at = $3, submitted_message_id = $4, reviewed_at = $5,
                      reviewed_by = $6
                WHERE id = $1`,
              [
                reportId,
                report.state,
                sentAt,
                written[0],
                reviewedAt,
                reviewedAt === null ? null : manager,
              ],
            );
          }
          reportIds.set(title.toLowerCase(), { id: reportId, accepted: reviewedAt, report });
        }

        // A payment that waits for a report has a condition met when the funder accepts it.
        let position = 0;
        for (const [index, [, , made]] of plan.payments.entries()) {
          if (typeof made !== 'object' || !('when' in made)) continue;
          const waitsFor = [...reportIds.entries()].find(([title]) =>
            made.when.toLowerCase().includes(title),
          );
          if (waitsFor === undefined) continue;
          const [, { id: reportId, accepted, report }] = waitsFor;
          const met = report.state === 'accepted' ? accepted : null;
          position += 1;
          await insert('grants.award_condition', {
            tenant_id: tenantId,
            application_id: row.id,
            title: made.when.replace(/^When the /, 'The '),
            payment_id: paymentIds[index],
            report_id: reportId,
            state: met === null ? 'open' : 'met',
            decided_at: met,
            decided_by: met === null ? null : manager,
            position,
            created_by: manager,
          });
        }
      }
    },
  );
}
