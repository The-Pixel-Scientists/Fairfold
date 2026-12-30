// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's funds (ADR 0072): where the money behind each award
// comes from, so Fund Accounting opens on six years of budgets and not an
// empty page. Every released award draws on a fund, as its programme and
// the year it was made suggest; a few draw on two. Budgets are set for each
// financial year from what was then spent and promised, so the finished
// years sit a little under budget, and one fund is over this year.
//
// It leaves work to do: the newest awards have no fund yet, one award's
// funds fall short, a fund's last day to spend is coming up with an award
// that runs past it, and a move between budgets waits for Hannah Bell, who
// approves them. Callum Armstrong looks after the funds.
//
// The rows are written as the API would leave them, with their own times,
// past the triggers that stamp now(). Run last: it reads awards and
// payments as the other parts left them. The approval workflow is stored as
// Fund Accounting ships it, which a test in apps/api checks.

import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import { addOrganisation } from '../wave1/write.ts';
import type { Organisation, PartWriter } from '../wave1/write.ts';
import type { DemoProjectKey } from './activities-data.ts';
import { holder } from './bank.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;

/** The approval of a move between budgets, as modules/funds/src/contracts/moves.ts ships it. */
export const shippedBudgetMoveWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'funds.budget_move',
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
        label: 'Approve move',
        permission: 'funds.moves.approve',
        approval: 'approve_move',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_move',
        label: 'Approve a move between budgets',
        approveLabel: 'Approve move',
        rejectLabel: 'Reject move',
        permission: 'funds.moves.approve',
        approvers: 1,
        movesMoney: true,
      },
    ],
  }),
);

/** The organisation's own words for its kinds of fund: the four the accounts use, and one of its own. */
export const demoFundTypes = [
  {
    key: 'unrestricted',
    label: 'Unrestricted',
    treatment: 'unrestricted',
    description: 'The trustees may spend it on anything the foundation is for.',
    archived: false,
  },
  {
    key: 'designated',
    label: 'Designated',
    treatment: 'designated',
    description: 'Our own money, set aside by the trustees for a purpose.',
    archived: false,
  },
  {
    key: 'restricted',
    label: 'Restricted',
    treatment: 'restricted',
    description: 'The donor said what it is for, so it can only be spent on that.',
    archived: false,
  },
  {
    key: 'named_fund',
    label: 'Named fund',
    treatment: 'restricted',
    description: 'Set up with a family or a business, with its own purpose and its own name.',
    archived: false,
  },
  {
    key: 'endowment',
    label: 'Endowment',
    treatment: 'endowment',
    description: 'Capital we keep and invest. We may spend only what the gift allows.',
    archived: false,
  },
] as const;

interface DemoFund {
  readonly key: string;
  readonly name: string;
  readonly code: string;
  readonly type: (typeof demoFundTypes)[number]['key'];
  readonly description: string;
  readonly restriction: string;
  readonly donor?: Organisation;
  readonly uses?: readonly ('grants' | 'activities' | 'costs')[];
  /** The programme it is for, by its title. */
  readonly programme?: string;
  /** Days from seeding to its last day to spend. */
  readonly spendBy?: number;
  /** Budget over what was spent and promised, in each year. */
  readonly room: number;
  /** The same for this year alone, where it differs. */
  readonly roomThisYear?: number;
  readonly closed?: boolean;
}

const demoFunds: readonly DemoFund[] = [
  {
    key: 'general',
    name: 'General fund',
    code: '100',
    type: 'unrestricted',
    description: 'What we raise with no strings attached.',
    restriction: '',
    room: 1.12,
    // More than most years, so there is some to move where it is short.
    roomThisYear: 1.2,
  },
  {
    key: 'neighbourhood',
    name: 'Neighbourhood grants reserve',
    code: '210',
    type: 'designated',
    description: 'Topped up each spring when the trustees agree the budget.',
    restriction:
      'Set aside by the trustees for the Neighbourhood Fund, so that a poor year for income does not stop a round.',
    uses: ['grants'],
    programme: 'Neighbourhood Fund',
    room: 1.06,
  },
  {
    key: 'endowment',
    name: 'Harbour Endowment',
    code: '900',
    type: 'endowment',
    description: 'Invested since the foundation began. We spend its income and part of its growth.',
    restriction:
      'The capital is to be kept. Up to 4% of its value may be spent each year on grants to groups within five miles of the harbour.',
    uses: ['grants'],
    room: 1.09,
  },
  {
    key: 'family',
    name: 'Tolsgarth Family Fund',
    code: '905',
    type: 'endowment',
    description: 'We look after it for the family, and send them a statement twice a year.',
    restriction:
      'For families and young people in Low Fellgate and the villages inland. The capital is to be kept. The family would like to hear about each award before it is made.',
    donor: {
      name: 'Tolsgarth Family Trust',
      legalForm: 'registered_charity',
      addressLine1: 'Care of Rutter and Lamb, 3 Signal Street',
      town: 'Hollinsea',
      postcode: 'ZZ99 3SS',
    },
    uses: ['grants'],
    room: 1.1,
  },
  {
    key: 'young',
    name: 'Fellgate Young People’s Fund',
    code: '315',
    type: 'named_fund',
    description: 'Renewed every three years.',
    restriction:
      'For groups run for or by people under 25. Not to be spent on building work or on the foundation’s own costs.',
    donor: {
      name: 'Fellgate Shipwrights Guild',
      legalForm: 'unincorporated_group',
      addressLine1: '4 Slipway Row',
      town: 'Low Fellgate',
      postcode: 'ZZ99 4SR',
    },
    uses: ['grants'],
    programme: 'Neighbourhood Fund',
    room: 1.05,
    roomThisYear: 0.94,
  },
  {
    key: 'digital',
    name: 'Tideline Digital Skills Fund',
    code: '330',
    type: 'restricted',
    description: 'One gift over two years, with a report due when it ends.',
    restriction:
      'To help people over 16 on the coast get online: kit, connections, and people to teach them. Anything unspent on the last day goes back to the donor.',
    donor: {
      name: 'Tideline Telecoms Charitable Trust',
      legalForm: 'registered_charity',
      addressLine1: 'Signal House, Quay Street',
      town: 'Hollinsea',
      postcode: 'ZZ99 1QS',
    },
    uses: ['grants', 'activities'],
    programme: 'Digital Inclusion Fund',
    spendBy: 62,
    room: 1.35,
  },
  {
    key: 'coast',
    name: 'Clean Coast Fund',
    code: '340',
    type: 'restricted',
    description: 'Pays for the Net Zero Coast Challenge.',
    restriction: 'For work that cuts carbon or cleans up the shore between Hollinsea and Coldwell.',
    donor: {
      name: 'North Shore Wind Community Benefit Company',
      legalForm: 'community_interest_company',
      addressLine1: 'Unit 9, Harbour Way',
      town: 'Coldwell Staithes',
      postcode: 'ZZ99 7HW',
    },
    uses: ['grants', 'activities'],
    spendBy: 465,
    room: 2.1,
  },
  {
    key: 'recovery',
    name: 'Community Recovery Fund',
    code: '290',
    type: 'restricted',
    description: 'An appeal, now spent in full.',
    restriction: 'For groups getting going again after the lockdowns.',
    uses: ['grants'],
    room: 1,
    closed: true,
  },
];

const FALLBACK_REASON =
  'The donor agreed that the last instalment may be paid after the fund’s end date. Their email is on the grant.';

const isoDay = (time: Date) => time.toISOString().slice(0, 10);

/**
 * The funds each project draws on, as parts of what it is worth (ADR 0074).
 * The research project has none yet, and the shore cleaning went over its
 * budget after its fund was chosen, so its fund falls short.
 */
const projectFunds: readonly (readonly [
  project: DemoProjectKey,
  fund: string,
  part: number,
  of: 'worth' | 'budget',
])[] = [
  ['hub', 'digital', 0.6, 'worth'],
  ['hub', 'general', 0.4, 'worth'],
  ['skillsWeek', 'general', 1, 'worth'],
  ['lastWeek', 'general', 1, 'worth'],
  ['shore', 'coast', 1, 'budget'],
  ['network', 'general', 1, 'worth'],
  ['boathouse', 'general', 1, 'worth'],
  ['crafts', 'general', 1, 'worth'],
];

const PROJECT_REASON =
  'The donor agreed in September that the hub may use the fund until it closes. The letter is with the project.';

/** What each project had spent and agreed on a day: its costs, and its contracts' payments. */
const projectFlows = `
  SELECT c.project_id, c.spent_on AS day, c.amount_minor FROM dca.cost c
   WHERE c.tenant_id = $1 AND c.status = 'recorded'
  UNION ALL
  SELECT k.project_id, coalesce(cp.paid_on, cp.due_on), cp.amount_minor
    FROM dca.contract_payment cp JOIN dca.contract k ON k.id = cp.contract_id
   WHERE cp.tenant_id = $1`;

export async function writeFunds(
  writer: PartWriter,
  projects: ReadonlyMap<DemoProjectKey, string>,
): Promise<void> {
  const { client, insert, tenantId } = writer;
  const clerk = await holder(writer, 'funds_manager');
  const approver = await holder(writer, 'funds_approver');
  const now = new Date();
  const thisYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const firstDay = new Date(Date.UTC(thisYear - 5, 3, 1));

  const stamps = ['settings', 'period', 'fund', 'budget', 'allocation', 'budget_move'].flatMap(
    (table) =>
      (
        ({
          settings: ['set_updated_at'],
          period: ['set_created_at', 'set_updated_at'],
          fund: ['set_created_at', 'set_updated_at', 'check_fund'],
          budget: ['set_created_at', 'set_updated_at'],
          allocation: ['set_created_at'],
          budget_move: ['set_created_at', 'check_approval_link'],
        }) as Readonly<Record<string, readonly string[]>>
      )[table]?.map((trigger) => [`funds.${table}`, trigger] as const) ?? [],
  );

  await backdated(
    client,
    [
      ...stamps,
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
    ],
    async () => {
      const by = { created_by: clerk, updated_by: clerk };
      const from = (time: Date) => ({ created_at: time, updated_at: time });
      await insert('funds.settings', {
        tenant_id: tenantId,
        types: JSON.stringify(demoFundTypes),
        warn_days: 90,
        updated_by: clerk,
        updated_at: firstDay,
      });

      // Five financial years up to this one, and the next to plan.
      const periods: { id: string; year: number }[] = [];
      for (let year = thisYear - 5; year <= thisYear + 1; year += 1) {
        const id = await insert('funds.period', {
          tenant_id: tenantId,
          name: `${String(year)} to ${String(year + 1)}`,
          starts_on: `${String(year)}-04-01`,
          ends_on: `${String(year + 1)}-03-31`,
          ...by,
          ...from(new Date(Date.UTC(year, 1, 20, 10))),
        });
        periods.push({ id, year });
      }
      const current = periods.find(({ year }) => year === thisYear)?.id ?? '';
      const next = periods.find(({ year }) => year === thisYear + 1)?.id ?? '';

      const { rows: programmes } = await client.query<{ id: string; title: string }>(
        'SELECT id, title FROM grants.programme WHERE tenant_id = $1',
        [tenantId],
      );
      const ids = new Map<string, string>();
      for (const fund of demoFunds) {
        const id = await insert('funds.fund', {
          tenant_id: tenantId,
          name: fund.name,
          code: fund.code,
          type_key: fund.type,
          currency: 'GBP',
          description: fund.description,
          restriction: fund.restriction,
          donor_party_id:
            fund.donor === undefined ? null : await addOrganisation(writer, fund.donor),
          uses: fund.uses ?? ['grants', 'activities', 'costs'],
          spend_by:
            fund.spendBy === undefined
              ? null
              : isoDay(new Date(now.getTime() + fund.spendBy * DAY)),
          ...by,
          ...from(firstDay),
        });
        ids.set(fund.key, id);
        const programme = programmes.find(({ title }) => title === fund.programme);
        if (programme !== undefined) {
          await client.query(
            'INSERT INTO funds.fund_programme (tenant_id, fund_id, programme_id) VALUES ($1, $2, $3)',
            [tenantId, id, programme.id],
          );
        }
      }
      const fundId = (key: string) => ids.get(key) ?? '';

      await writeAllocations(writer, fundId, clerk, thisYear);
      for (const [project, fund, part, of] of projectFunds) {
        await client.query(
          `WITH flow AS (${projectFlows}), worth AS (
             SELECT p.id, p.created_at, p.ends_on,
                    coalesce((SELECT sum(b.amount_minor) FROM dca.budget_line b
                               WHERE b.project_id = p.id), 0) AS budget,
                    coalesce((SELECT sum(amount_minor) FROM flow WHERE project_id = p.id), 0) AS used
               FROM dca.project p WHERE p.tenant_id = $1 AND p.id = $2
           )
           INSERT INTO funds.allocation
             (tenant_id, fund_id, source_module, source_kind, source_id, amount_minor, currency,
              warnings, reason, created_at, created_by)
           SELECT $1, f.id, 'dca', 'project', w.id,
                  round((CASE WHEN $5 = 'budget' THEN w.budget ELSE greatest(w.budget, w.used) END)
                        * $4::numeric),
                  'GBP',
                  CASE WHEN w.ends_on > f.spend_by THEN ARRAY['after_end'] ELSE ARRAY[]::text[] END,
                  CASE WHEN w.ends_on > f.spend_by THEN $6 ELSE '' END,
                  w.created_at + interval '1 day', $7
             FROM worth w JOIN funds.fund f ON f.tenant_id = $1 AND f.id = $3`,
          [tenantId, projects.get(project), fundId(fund), part, of, PROJECT_REASON, clerk],
        );
      }

      // Each year's budget, from what each fund then spent and promised, to the nearest £500 up.
      for (const fund of demoFunds) {
        await client.query(
          `WITH spent AS (
             SELECT p.id AS period_id, p.starts_on,
                    gp.amount_minor * al.amount_minor / award.total AS minor
               FROM funds.period p
               JOIN funds.allocation al ON al.tenant_id = p.tenant_id AND al.fund_id = $2
               JOIN LATERAL (SELECT d.amount_minor AS total FROM grants.decision d
                              WHERE d.tenant_id = al.tenant_id AND d.application_id = al.source_id
                            ) award ON true
               JOIN grants.payment gp ON gp.tenant_id = p.tenant_id
                AND gp.application_id = al.source_id
                AND coalesce(gp.paid_on, gp.due_on) BETWEEN p.starts_on AND p.ends_on
              WHERE p.tenant_id = $1 AND p.id <> $5
              UNION ALL
             SELECT p.id, p.starts_on,
                    flow.amount_minor * al.amount_minor
                      / (SELECT sum(every.amount_minor) FROM funds.allocation every
                          WHERE every.tenant_id = al.tenant_id AND every.source_module = 'dca'
                            AND every.source_id = al.source_id)
               FROM funds.period p
               JOIN (${projectFlows}) flow ON flow.day BETWEEN p.starts_on AND p.ends_on
               JOIN funds.allocation al ON al.tenant_id = p.tenant_id AND al.fund_id = $2
                AND al.source_module = 'dca' AND al.source_id = flow.project_id
              WHERE p.tenant_id = $1 AND p.id <> $5
           ), used AS (
             SELECT period_id, starts_on, sum(minor) AS minor FROM spent GROUP BY 1, 2
           )
           INSERT INTO funds.budget
             (tenant_id, fund_id, period_id, amount_minor, currency, note,
              created_at, created_by, updated_at, updated_by)
           SELECT $1, $2, period_id, ceil(minor * (CASE WHEN period_id = $6 THEN $7::numeric ELSE $3::numeric END) / 50000) * 50000, 'GBP',
                  'Agreed by the trustees with the year''s plan.',
                  starts_on - interval '20 days', $4, starts_on - interval '20 days', $4
             FROM used`,
          [
            tenantId,
            fundId(fund.key),
            fund.room,
            clerk,
            next,
            current,
            fund.roomThisYear ?? fund.room,
          ],
        );
      }
      // Next year is half planned: the reserve and the endowment are set.
      for (const [key, amount] of [
        ['neighbourhood', 420_000_00],
        ['endowment', 130_000_00],
      ] as const) {
        await insert('funds.budget', {
          tenant_id: tenantId,
          fund_id: fundId(key),
          period_id: next,
          amount_minor: amount,
          currency: 'GBP',
          note: 'First draft, for the trustees in February.',
          ...by,
          ...from(new Date(now.getTime() - 9 * DAY)),
        });
      }

      const definitionId = await insert('app.workflow_definition', {
        tenant_id: tenantId,
        key: shippedBudgetMoveWorkflow.key,
        created_by: clerk,
        created_at: firstDay,
      });
      const versionId = await insert('app.workflow_definition_version', {
        tenant_id: tenantId,
        definition_id: definitionId,
        version: 1,
        document: JSON.stringify(shippedBudgetMoveWorkflow),
        created_by: clerk,
        created_at: firstDay,
      });
      const move = async (values: {
        from: string;
        to: string;
        amount: number;
        reason: string;
        daysAgo: number;
        approved: boolean;
        warnings?: readonly string[];
      }) => {
        const asked = new Date(now.getTime() - values.daysAgo * DAY);
        const settled = values.approved ? new Date(asked.getTime() + 2 * DAY) : null;
        const kept =
          settled === null
            ? {}
            : { retain_until: isoDay(new Date(settled.getTime() + 2557 * DAY)) };
        const requestId = await insert('app.approval_request', {
          tenant_id: tenantId,
          definition_version_id: versionId,
          definition_key: shippedBudgetMoveWorkflow.key,
          step_id: 'approve_move',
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
        await insert('funds.budget_move', {
          tenant_id: tenantId,
          from_fund_id: fundId(values.from),
          from_period_id: current,
          to_fund_id: fundId(values.to),
          to_period_id: current,
          amount_minor: values.amount,
          currency: 'GBP',
          reason: values.reason,
          warnings: values.warnings ?? [],
          approval_request_id: requestId,
          created_by: clerk,
          created_at: asked,
          ...(settled === null
            ? {}
            : { status: 'applied', settled_at: settled, settled_by: approver }),
        });
      };
      await move({
        from: 'general',
        to: 'neighbourhood',
        amount: 7_500_00,
        reason:
          'The summer round had more strong applications than the reserve could pay for. The trustees agreed to add to it at their July meeting.',
        daysAgo: 118,
        approved: true,
      });
      await move({
        from: 'general',
        to: 'young',
        amount: 6_000_00,
        reason:
          'The Fellgate fund is over its budget for the year because two youth groups moved their last payments forward. General fund income is ahead of plan and can cover it.',
        daysAgo: 3,
        approved: false,
      });

      // Closed once everything about them is written: a closed year's budgets, and a closed fund, never change.
      await client.query(
        `UPDATE funds.period SET closed_at = (ends_on + 120)::timestamptz
          WHERE tenant_id = $1 AND ends_on < $2::date`,
        [tenantId, `${String(thisYear - 1)}-04-30`],
      );
      await client.query('UPDATE funds.fund SET closed_at = $2 WHERE tenant_id = $1 AND id = $3', [
        tenantId,
        new Date(Date.UTC(thisYear - 2, 5, 30, 15)),
        fundId('recovery'),
      ]);
    },
  );
}

/**
 * Shares every released award between the funds. Which fund an award of the
 * Neighbourhood Fund draws on comes from a hash of its id, so it is spread
 * evenly and is the same for every reader of one seed.
 */
async function writeAllocations(
  writer: PartWriter,
  fundId: (key: string) => string,
  clerk: string,
  thisYear: number,
): Promise<void> {
  const { client, tenantId } = writer;
  await client.query(
    `WITH awards AS (
       SELECT d.application_id AS id, d.amount_minor::bigint AS minor, d.currency, d.released_at,
              p.title, abs(hashtext(d.application_id::text)) % 100 AS draw,
              row_number() OVER (ORDER BY d.released_at DESC, d.amount_minor, d.application_id) AS newest,
              (SELECT max(gp.due_on) FROM grants.payment gp
                WHERE gp.tenant_id = d.tenant_id AND gp.application_id = d.application_id) AS last_due
         FROM grants.decision d
         JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
         JOIN grants.round r ON r.tenant_id = a.tenant_id AND r.id = a.round_id
         JOIN grants.programme p ON p.tenant_id = r.tenant_id AND p.id = r.programme_id
        WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
          AND d.amount_minor IS NOT NULL AND d.currency = 'GBP'
     ), placed AS (
       SELECT *,
              CASE
                WHEN title = 'Digital Inclusion Fund' THEN $4::uuid
                WHEN title IN ('Net Zero Coast Challenge', 'Coast Code Prize') THEN $5::uuid
                WHEN released_at < make_date($9, 4, 1) AND draw < 45 THEN $8::uuid
                WHEN draw < 60 THEN $3::uuid
                -- Whole awards alone, so that this fund's statement reads without parts of awards.
                WHEN draw BETWEEN 66 AND 73 AND draw % 9 <> 0 THEN $12::uuid
                WHEN draw < 74 THEN $6::uuid
                WHEN draw < 86 THEN $7::uuid
                ELSE $2::uuid
              END AS fund_id
         FROM awards
        -- The two newest of the general round have no fund yet.
        WHERE title <> 'Coast Code Prize' AND newest NOT IN (4, 5)
     ), shares AS (
       SELECT placed.*,
              CASE
                -- One award's funds fall short, because it was raised after they were chosen.
                WHEN newest = 6 THEN minor * 3 / 4
                WHEN title = 'Neighbourhood Fund' AND draw % 9 = 0 AND fund_id <> $2::uuid
                  THEN minor * 3 / 5
                ELSE minor
              END AS part
         FROM placed
     ), split AS (
       SELECT id, currency, released_at, last_due, fund_id, part FROM shares
       UNION ALL
       SELECT id, currency, released_at, last_due, $2::uuid, minor - part FROM shares
        WHERE part < minor AND newest <> 6
     )
     INSERT INTO funds.allocation
       (tenant_id, fund_id, source_module, source_kind, source_id, amount_minor, currency,
        warnings, reason, created_at, created_by)
     SELECT $1, s.fund_id, 'grants', 'award', s.id, s.part, s.currency,
            CASE WHEN s.last_due > f.spend_by THEN ARRAY['after_end'] ELSE ARRAY[]::text[] END,
            CASE WHEN s.last_due > f.spend_by THEN $10 ELSE '' END,
            least(s.released_at + interval '1 day', now()), $11
       FROM split s JOIN funds.fund f ON f.tenant_id = $1 AND f.id = s.fund_id`,
    [
      tenantId,
      fundId('general'),
      fundId('neighbourhood'),
      fundId('digital'),
      fundId('coast'),
      fundId('endowment'),
      fundId('young'),
      fundId('recovery'),
      thisYear - 3,
      FALLBACK_REASON,
      clerk,
      fundId('family'),
    ],
  );
}
