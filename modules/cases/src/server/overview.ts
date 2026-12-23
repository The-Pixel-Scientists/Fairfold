// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The first page, the figures and what the forms offer (ADR 0081). The first
// page counts only what the member can open. The figures come from the
// database's two counting functions, which cover every case and give back
// numbers alone.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { funderToday } from '@pixel-scientists/db';

import {
  formBoxes,
  outcomeResults,
  type CaseFigures,
  type CaseFiguresQuery,
  type CaseOptions,
  type CaseOverview,
  type OutcomeResult,
  type WaitingResponses,
} from '../contracts/index.ts';
import {
  casesDb,
  iso,
  type Args,
  type CaseContext,
  type CaseDependencies,
  type FormResponse,
  type Tx,
} from './context.ts';
import { takesIn } from './intake.ts';
import { asRows, casesFrom, count, hasFlag, isLate, listed, nameOf, within } from './rows.ts';
import { fieldsIn } from './settings.ts';

const SHOWN = 8;
const RESPONSES = 25;

/** The last `count` months as `YYYY-MM`, oldest first, ending with the one `today` is in. */
export function monthsTo(today: string, howMany: number): string[] {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return Array.from({ length: howMany }, (_, index) =>
    new Date(Date.UTC(year, month - howMany + index, 1)).toISOString().slice(0, 7),
  );
}

/** The middle of numbers held as how many times each came up, to one decimal place. */
export function middle(times: ReadonlyMap<number, number>): number | null {
  const total = [...times.values()].reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  const sorted = [...times].sort(([a], [b]) => a - b);
  const at = (index: number) => {
    let seen = 0;
    for (const [value, n] of sorted) {
      seen += n;
      if (index < seen) return value;
    }
    return 0;
  };
  const low = at(Math.floor((total - 1) / 2));
  const high = at(Math.floor(total / 2));
  return Math.round(((low + high) / 2) * 10) / 10;
}

/** An answer as the plain text a box on the referral form takes. */
function plain({ answers }: FormResponse, question: string | null, most: number): string {
  const answer = question === null ? undefined : answers[question];
  const text = typeof answer === 'string' || typeof answer === 'number' ? String(answer) : '';
  return text
    .replace(/[^\P{C}\n]/gu, ' ')
    .trim()
    .slice(0, most)
    .trim();
}

export function overviewHandlers<Context extends CaseContext>(deps: CaseDependencies<Context>) {
  /** The services in use whose form referrals come to this member. */
  async function fromForms(tx: Tx, context: Context) {
    const rows = await casesDb(tx)
      .selectFrom('cases.service')
      .select(['id', 'name', 'form_id', 'form_fields', 'opens_to', 'intake_team_id'])
      .where('form_id', 'is not', null)
      .where('archived_at', 'is', null)
      .orderBy('name')
      .execute();
    if (rows.length === 0) return [];
    const teams = await deps.teams(tx);
    return rows.filter((service) => takesIn(context, service, teams));
  }

  const formIds = (rows: readonly { form_id: string | null }[]) => [
    ...new Set(rows.flatMap(({ form_id: id }) => (id === null ? [] : [id]))),
  ];

  async function getCaseOverview({ tx, context }: Args<Context, unknown>): Promise<CaseOverview> {
    const today = await funderToday(tx);
    const me = context.membership.id;
    const reachable = () => within(casesFrom(tx), deps.reach(context, 'reachable'));
    const mine = () => within(reachable(), deps.reach(context, 'caseload'));
    const referred = () =>
      reachable()
        .where('cases.case.state', '=', 'referred')
        .where('cases.case.erased_at', 'is', null);
    const lateMine = () =>
      mine()
        .where('cases.case.erased_at', 'is', null)
        .where((eb) => isLate(eb, today));

    const tallied = await reachable()
      .select((eb) => ['cases.case.state', eb.cast<number>(eb.fn.countAll(), 'integer').as('n')])
      .where('cases.case.state', 'in', ['referred', 'waiting', 'open'])
      .where('cases.case.erased_at', 'is', null)
      .groupBy('cases.case.state')
      .execute();
    const tally = (state: string) => tallied.find((row) => row.state === state)?.n ?? 0;

    const actionRows = () =>
      reachable()
        .innerJoin('cases.action as t', 't.case_id', 'cases.case.id')
        .where('t.membership_id', '=', me)
        .where('t.done_on', 'is', null)
        .where('cases.case.state', 'in', ['referred', 'waiting', 'open'])
        .where('cases.case.erased_at', 'is', null);
    const { n: actionCount } = await actionRows()
      .select((eb) => eb.cast<number>(eb.fn.countAll(), 'integer').as('n'))
      .executeTakeFirstOrThrow();
    const actions = await actionRows()
      .select((eb) => [
        't.id',
        't.title',
        eb.cast<string | null>('t.due_on', 'text').as('due_on'),
        'cases.case.id as case_id',
        'cases.case.reference',
        'cases.client.given_name',
        'cases.client.family_name',
        'cases.client.known_as',
      ])
      .orderBy('t.due_on', (order) => order.asc().nullsLast())
      .orderBy('t.id')
      .limit(SHOWN)
      .execute();

    const weekOn = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const appointments = await reachable()
      .innerJoin('cases.appointment as p', 'p.case_id', 'cases.case.id')
      .where('p.membership_id', '=', me)
      .where('p.state', '=', 'booked')
      .where('cases.case.erased_at', 'is', null)
      .where((eb) => eb('p.starts_at', '<', eb.cast<Date>(eb.val(weekOn), 'timestamptz')))
      .select([
        'p.id',
        'p.kind',
        'p.starts_at',
        'p.minutes',
        'p.place',
        'p.note',
        'cases.case.id as case_id',
        'cases.case.reference',
        'cases.client.given_name',
        'cases.client.family_name',
        'cases.client.known_as',
      ])
      .orderBy('p.starts_at')
      .orderBy('p.id')
      .limit(30)
      .execute();
    const names = await deps.memberNames(tx, [me]);

    const copies = await reachable()
      .innerJoin('cases.copy_request as r', 'r.case_id', 'cases.case.id')
      .where('r.state', '=', 'waiting')
      .where('cases.case.erased_at', 'is', null)
      .select((eb) => [
        eb.cast<string>('r.due_on', 'text').as('due_on'),
        'cases.case.id as case_id',
        'cases.case.reference',
        'cases.client.given_name',
        'cases.client.family_name',
        'cases.client.known_as',
      ])
      .orderBy('r.due_on')
      .limit(50)
      .execute();

    const toDecide = await asRows(referred(), today)
      .orderBy('cases.case.referred_on')
      .orderBy('cases.case.id')
      .limit(SHOWN)
      .execute();
    const late = await asRows(lateMine(), today)
      .orderBy('cases.case.referred_on')
      .orderBy('cases.case.id')
      .limit(SHOWN)
      .execute();
    const services = await fromForms(tx, context);

    const ofCase = (row: {
      case_id: string;
      reference: string;
      given_name: string;
      family_name: string;
      known_as: string;
    }) => ({ id: row.case_id, reference: row.reference, clientName: nameOf(row) });

    const shown = new Set([...toDecide, ...late].map(({ id }) => id));
    // A name beside an action or an appointment is a reading of that case too.
    for (const id of new Set([...actions, ...appointments, ...copies].map((row) => row.case_id))) {
      if (!shown.has(id)) await context.audit.read({ action: 'cases.case.listed', entityId: id });
    }
    return {
      toDecide: await listed(deps, tx, context, toDecide),
      toDecideCount: tally('referred'),
      waitingCount: tally('waiting'),
      openCount: tally('open'),
      mineCount: await count(
        mine().where('cases.case.state', 'in', ['referred', 'waiting', 'open']),
      ),
      lateCount: await count(lateMine()),
      seriousCount: await count(
        reachable()
          .where('cases.case.state', 'in', ['referred', 'waiting', 'open'])
          .where((eb) => hasFlag(eb, 'serious')),
      ),
      formCount: services.length === 0 ? 0 : await deps.countWaiting(tx, formIds(services)),
      copiesWaiting: copies.map((row) => ({ ...ofCase(row), dueOn: row.due_on })),
      actions: actions.map((row) => ({
        id: row.id,
        title: row.title,
        dueOn: row.due_on,
        case: ofCase(row),
      })),
      actionCount,
      appointments: appointments.map((row) => ({
        id: row.id,
        kind: row.kind,
        startsAt: iso(row.starts_at),
        minutes: row.minutes,
        place: row.place,
        member: { id: me, name: names.get(me) ?? null },
        note: row.note,
        state: 'booked' as const,
        case: ofCase(row),
      })),
      late: await listed(deps, tx, context, late),
    };
  }

  async function getCaseOptions({ tx }: Args<Context, unknown>): Promise<CaseOptions> {
    const db = casesDb(tx);
    const services = await db
      .selectFrom('cases.service')
      .select(['id', 'name', 'framework_id', 'wait_days', 'contact_days', 'review_days'])
      .where('archived_at', 'is', null)
      .orderBy((eb) => eb.fn('lower', ['name']))
      .orderBy('id')
      .execute();
    const frameworks = new Map(
      (await deps.frameworks(tx)).filter(({ inUse }) => inUse).map((one) => [one.id, one]),
    );
    const members = await deps.membersWith(tx, 'cases.cases.read');
    const names = await deps.memberNames(tx, members);
    const teams = await deps.teams(tx);
    const forms = await db
      .selectFrom('cases.assessment_form as f')
      .select(['f.id', 'f.name'])
      .where('f.archived_at', 'is', null)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('cases.assessment_version as v')
            .select('v.id')
            .whereRef('v.form_id', '=', 'f.id')
            .where('v.published_at', 'is not', null),
        ),
      )
      .orderBy((eb) => eb.fn('lower', ['f.name']))
      .execute();
    return {
      services: services.map((service) => ({
        id: service.id,
        name: service.name,
        outcomes: (frameworks.get(service.framework_id ?? '')?.outcomes ?? []).map(
          ({ id, name }) => ({ id, name }),
        ),
        waitDays: service.wait_days,
        contactDays: service.contact_days,
        reviewDays: service.review_days,
      })),
      members: members
        .map((id) => ({ id, name: names.get(id) ?? null }))
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', LANGUAGE)),
      teams: teams
        .filter(({ inUse, members: people }) => inUse && people.length > 0)
        .map(({ id, name }) => ({ id, name })),
      assessmentForms: forms,
    };
  }

  async function listWaitingResponses({
    tx,
    context,
  }: Args<Context, unknown>): Promise<WaitingResponses> {
    const services = await fromForms(tx, context);
    if (services.length === 0) return { responses: [], more: false, takesAny: false };
    const found = await deps.waitingResponses(tx, context, formIds(services), RESPONSES + 1);
    return {
      takesAny: true,
      more: found.length > RESPONSES,
      responses: found.slice(0, RESPONSES).flatMap((response) => {
        // Two services may share a form; the first by name is offered, and can be changed.
        const service = services.find(({ form_id: form }) => form === response.formId);
        if (service === undefined) return [];
        const fields = fieldsIn(service.form_fields);
        const most = {
          givenName: 100,
          familyName: 100,
          email: 254,
          phone: 40,
          reason: 5000,
          referrer: 200,
        };
        const boxes = Object.fromEntries(
          formBoxes.map((box) => [box, plain(response, fields[box], most[box])]),
        ) as Record<(typeof formBoxes)[number], string>;
        return [
          {
            id: response.id,
            service: { id: service.id, name: service.name },
            submittedAt: iso(response.submittedAt),
            boxes,
          },
        ];
      }),
    };
  }

  async function getCaseFigures({
    tx,
    input,
  }: Args<Context, { query: CaseFiguresQuery }>): Promise<CaseFigures> {
    const howMany = Number(input.query.months ?? '12');
    const { serviceId } = input.query;
    const months = monthsTo(await funderToday(tx), howMany);
    const db = casesDb(tx);
    const ours = <T extends { service_id: string }>(rows: readonly T[]) =>
      serviceId === undefined ? rows : rows.filter((row) => row.service_id === serviceId);
    const counts = ours(
      await db
        .selectFrom((eb) =>
          eb
            .fn<{
              service_id: string;
              month: Date;
              referred: number;
              opened: number;
              closed: number;
              declined: number;
              waiting: number;
              open: number;
            }>('cases.counts', [eb.val(howMany)])
            .as('c'),
        )
        .select((eb) => [
          'c.service_id',
          eb.fn<string>('to_char', ['c.month', eb.val('YYYY-MM')]).as('month'),
          'c.referred',
          'c.opened',
          'c.closed',
          'c.declined',
          'c.waiting',
          'c.open',
        ])
        .execute(),
    );
    const parts = ours(
      await db
        .selectFrom((eb) =>
          eb
            .fn<{
              service_id: string;
              month: Date;
              kind: string;
              code: string;
              result: string | null;
              cases: number;
            }>('cases.breakdown', [eb.val(howMany)])
            .as('b'),
        )
        .select((eb) => [
          'b.service_id',
          eb.fn<string>('to_char', ['b.month', eb.val('YYYY-MM')]).as('month'),
          'b.kind',
          'b.code',
          'b.result',
          'b.cases',
        ])
        .execute(),
    );
    const services = await db
      .selectFrom('cases.service')
      .select(['id', 'name'])
      .orderBy((eb) => eb.fn('lower', ['name']))
      .execute();

    const sum = (
      month: string,
      of: 'referred' | 'opened' | 'closed' | 'declined' | 'waiting' | 'open',
    ) => counts.filter((row) => row.month === month).reduce((total, row) => total + row[of], 0);
    const waits = (month: string) => {
      const times = new Map<number, number>();
      for (const row of parts) {
        if (row.kind !== 'wait' || row.month !== month) continue;
        times.set(Number(row.code), (times.get(Number(row.code)) ?? 0) + row.cases);
      }
      return middle(times);
    };
    const byCode = (kind: 'source' | 'end_reason') => {
      const totals = new Map<string, number>();
      for (const row of parts) {
        if (row.kind === kind) totals.set(row.code, (totals.get(row.code) ?? 0) + row.cases);
      }
      return [...totals]
        .map(([code, n]) => ({ code, count: n }))
        .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
    };

    const holders = new Map<string, { kind: 'member' | 'team'; months: Map<string, number> }>();
    for (const row of parts) {
      if (row.kind !== 'member' && row.kind !== 'team') continue;
      const holder = holders.get(row.code) ?? { kind: row.kind, months: new Map<string, number>() };
      holder.months.set(row.month, (holder.months.get(row.month) ?? 0) + row.cases);
      holders.set(row.code, holder);
    }
    const memberNames = await deps.memberNames(
      tx,
      [...holders].flatMap(([id, { kind }]) => (kind === 'member' ? [id] : [])),
    );
    const teamNames = new Map((await deps.teams(tx)).map(({ id, name }) => [id, name]));
    const outcomeNames = new Map(
      (await deps.frameworks(tx)).flatMap(({ outcomes }) =>
        outcomes.map(({ id, name }) => [id, name] as const),
      ),
    );
    const outcomes = new Map<string, Record<OutcomeResult, number>>();
    for (const row of parts) {
      if (row.kind !== 'outcome') continue;
      const results = outcomes.get(row.code) ?? { reached: 0, partly: 0, not_reached: 0 };
      const result = outcomeResults.find((one) => one === row.result);
      if (result !== undefined) results[result] += row.cases;
      outcomes.set(row.code, results);
    }

    return {
      services,
      months: months.map((month) => ({
        month,
        referred: sum(month, 'referred'),
        opened: sum(month, 'opened'),
        closed: sum(month, 'closed'),
        declined: sum(month, 'declined'),
        waiting: sum(month, 'waiting'),
        open: sum(month, 'open'),
        waitDays: waits(month),
      })),
      caseloads: [...holders]
        .map(([id, holder]) => ({
          id,
          kind: holder.kind,
          name: (holder.kind === 'member' ? memberNames : teamNames).get(id) ?? null,
          byMonth: months.map((month) => holder.months.get(month) ?? 0),
        }))
        .sort(
          (a, b) => (b.byMonth.at(-1) ?? 0) - (a.byMonth.at(-1) ?? 0) || a.id.localeCompare(b.id),
        ),
      sources: byCode('source'),
      endReasons: byCode('end_reason'),
      outcomes: [...outcomes]
        .map(([id, results]) => ({ id, name: outcomeNames.get(id) ?? '', results }))
        .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE) || a.id.localeCompare(b.id)),
    };
  }

  return { getCaseOverview, getCaseOptions, listWaitingResponses, getCaseFigures };
}
