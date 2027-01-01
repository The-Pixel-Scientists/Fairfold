// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes an agent proposes and a person decides (ADR 0082, issue #376).
//
// An agent's call keeps what it asked for beside how that part of the
// record stood, and changes nothing. Someone who may make the change
// themselves reads each part as it was and as it would become, and makes it
// or declines it. Making it runs the change's own route in the same
// transaction, with that person's permission and in their name, so its
// checks, its audit events and its history are the ones it always has.
//
// The record is read again as the change is made. If any part the change
// touches has moved on since it was proposed, nothing is made: the person
// decided on what they saw, and it is no longer so.
//
// Who sees what: a member sees the changes they could make themselves, and
// the ones their own agents proposed. The values are shown only once the
// change's own route would let them make it. The database holds the rest:
// one decision for each, by the transaction's own member, in time, and by
// someone else where the tenant asks for a second person.

import type { ProposedValues } from '@pixel-scientists/domain/api';
import { LANGUAGE, wallClock } from '@pixel-scientists/domain/platform';

import {
  DEFAULT_KEEP_PROPOSALS_DAYS,
  DEFAULT_PROPOSAL_DAYS,
  MAX_PROPOSAL_REASON,
  MAX_WAITING_PROPOSALS,
  PROPOSALS_PAGE,
  PROPOSAL_ENDING_DAYS,
  PROPOSAL_MONTHS,
  connectRefusals,
  type Proposal,
  type ProposalBlock,
  type ProposalDecisionInput,
  type ProposalDetail,
  type ProposalOverview,
  type ProposalPage,
  type ProposalQuery,
  type ProposalRow,
  type ProposalSettings,
  type ProposalSettingsInput,
  type ProposalState,
  type Proposed,
} from '../contracts/index.ts';
import { toolsOn } from './agents.ts';
import {
  connectDb,
  iso,
  isoOrNull,
  type Args,
  type ChangeGate,
  type ConnectContext,
  type ConnectDependencies,
  type Tx,
} from './context.ts';

const PROPOSAL = 'connect.agent_proposal';
const SETTINGS = 'connect.agent_settings';
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** The most decisions the middle time is worked out from, the newest first. */
const MEDIAN_OF = 1000;

/** A value with its keys in order, so two that mean the same read the same. */
function settled(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(settled);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, inner]) => [key, settled(inner)]),
  );
}

const print = (value: unknown): string => JSON.stringify(settled(value ?? null));

/** Whether two values of one part are the same, whatever order their keys are in. */
export const sameValue = (a: unknown, b: unknown): boolean => print(a) === print(b);

/** The parts of a record a change would really alter, of those a person is shown. */
export function touched(
  fields: Readonly<Record<string, string>>,
  now: ProposedValues,
  becomes: ProposedValues,
): string[] {
  return Object.keys(fields).filter(
    (field) => Object.hasOwn(becomes, field) && !sameValue(now[field], becomes[field]),
  );
}

/** A refusal by the change's own route, rather than a fault: no permission, not there, or closed. */
const isRefusal = (error: unknown): boolean =>
  [403, 404, 409].includes((error as { status?: unknown }).status as number);

const only = (values: ProposedValues, fields: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(fields.map((field) => [field, settled(values[field] ?? null)]));

/** The agent's connection behind a proposal. */
export interface Proposer {
  readonly tenantId: string;
  readonly connectionId: string;
}

export interface ProposalDependencies<Context extends ConnectContext> extends Pick<
  ConnectDependencies,
  'notFound' | 'refuse' | 'tools'
> {
  readonly changes: ChangeGate<Context>;
  readonly memberNames: (
    tx: Tx,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
  readonly timeZone: (tx: Tx, context: Context) => Promise<string>;
  readonly now: () => Date;
}

type Id = { params: { proposalId: string } };

export function proposalHandlers<Context extends ConnectContext>(
  deps: ProposalDependencies<Context>,
) {
  type In<I> = Omit<Args<I>, 'context'> & { readonly context: Context };

  const byName = () => new Map(deps.changes.tools().map((tool) => [tool.name, tool]));

  async function readSettings(tx: Tx): Promise<ProposalSettings> {
    const row = await connectDb(tx)
      .selectFrom(SETTINGS)
      .select(['proposal_days', 'second_person', 'keep_proposals_days', 'updated_at'])
      .executeTakeFirst();
    return {
      proposalDays: row?.proposal_days ?? DEFAULT_PROPOSAL_DAYS,
      secondPerson: row?.second_person ?? false,
      keepDays: row?.keep_proposals_days ?? DEFAULT_KEEP_PROPOSALS_DAYS,
      updatedAt: isoOrNull(row?.updated_at ?? null),
    };
  }

  /** The tools whose change the member may make themselves. */
  const makeable = (context: Context): string[] =>
    deps.changes
      .tools()
      .filter(({ permission }) => context.membership.permissions.has(permission))
      .map(({ name }) => name);

  /** The proposals the member may see: those they could make, and their own agents'. */
  const visible = (tx: Tx, context: Context) => {
    const tools = makeable(context);
    return connectDb(tx)
      .selectFrom(`${PROPOSAL} as p`)
      .innerJoin('connect.agent_connection as n', 'n.id', 'p.connection_id')
      .innerJoin('connect.agent_client as c', 'c.id', 'n.agent_client_id')
      .where((eb) =>
        eb.or([
          eb('p.membership_id', '=', context.membership.id),
          ...(tools.length === 0 ? [] : [eb('p.tool', 'in', tools)]),
        ]),
      );
  };

  const listed = (tx: Tx, context: Context) =>
    visible(tx, context).select([
      'p.id',
      'p.tool',
      'p.label',
      'p.agent_reason',
      'p.membership_id',
      'p.state',
      'p.created_at',
      'p.expires_at',
      'p.settled_at',
      'p.settled_by',
      'c.id as agent_id',
      'c.name as agent_name',
    ]);

  type Listed = Awaited<ReturnType<ReturnType<typeof listed>['executeTakeFirstOrThrow']>>;

  /** A waiting change past its time has run out, whether or not the nightly job has said so yet. */
  const stateOf = (row: Pick<Listed, 'state' | 'expires_at'>): ProposalState =>
    row.state === 'waiting' && row.expires_at <= deps.now()
      ? 'expired'
      : (row.state as ProposalState);

  async function toProposals(
    tx: Tx,
    context: Context,
    rows: readonly Listed[],
  ): Promise<Proposal[]> {
    const names = await deps.memberNames(
      tx,
      rows.flatMap((row) => [
        row.membership_id,
        ...(row.settled_by === null ? [] : [row.settled_by]),
      ]),
    );
    const person = (id: string) => ({ id, name: names.get(id) ?? null });
    const tools = byName();
    return rows.map((row) => ({
      id: row.id,
      tool: row.tool,
      title: tools.get(row.tool)?.title ?? 'A change agents can no longer propose',
      label: row.label,
      reason: row.agent_reason,
      agent: { id: row.agent_id, name: row.agent_name },
      member: person(row.membership_id),
      mine: row.membership_id === context.membership.id,
      state: stateOf(row),
      createdAt: iso(row.created_at),
      expiresAt: iso(row.expires_at),
      settledAt: isoOrNull(row.settled_at),
      settledBy: row.settled_by === null ? null : person(row.settled_by),
    }));
  }

  async function listProposals({
    tx,
    context,
    input,
  }: In<{ query: ProposalQuery }>): Promise<ProposalPage> {
    const { view = 'waiting', mine, tool, state, cursor } = input.query;
    const now = deps.now();
    const wanted = <T extends ReturnType<typeof visible>>(from: T) => {
      let query = from.where((eb) => {
        const open = eb.and([eb('p.state', '=', 'waiting'), eb('p.expires_at', '>', now)]);
        return view === 'waiting' ? open : eb.not(open);
      });
      if (mine !== undefined) query = query.where('p.membership_id', '=', context.membership.id);
      if (tool !== undefined) query = query.where('p.tool', '=', tool);
      if (state === 'expired') {
        query = query.where((eb) =>
          eb.or([
            eb('p.state', '=', 'expired'),
            eb.and([eb('p.state', '=', 'waiting'), eb('p.expires_at', '<=', now)]),
          ]),
        );
      } else if (state !== undefined) {
        query = query.where('p.state', '=', state);
      }
      return query as T;
    };
    const { total } = await wanted(visible(tx, context))
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    // Waiting changes read oldest first, since the oldest runs out first; settled ones newest first.
    const oldestFirst = view === 'waiting';
    let query = wanted(listed(tx, context) as never) as unknown as ReturnType<typeof listed>;
    if (cursor !== undefined) {
      const after = await connectDb(tx)
        .selectFrom(PROPOSAL)
        .select('id')
        .where((eb) => eb(eb.cast<string>('id', 'text'), '=', cursor))
        .executeTakeFirst();
      if (after === undefined)
        return { proposals: [], total: Number(total), nextCursor: null, tools: [] };
      query = query.where((eb) =>
        eb(
          eb.refTuple('p.created_at', 'p.id'),
          oldestFirst ? '>' : '<',
          // Compared in the database, which keeps finer times than a Date holds.
          eb
            .selectFrom(`${PROPOSAL} as a`)
            .select(['a.created_at', 'a.id'])
            .where('a.id', '=', after.id)
            .$asTuple('created_at', 'id'),
        ),
      );
    }
    const direction = oldestFirst ? 'asc' : 'desc';
    const rows = await query
      .orderBy('p.created_at', direction)
      .orderBy('p.id', direction)
      .limit(PROPOSALS_PAGE + 1)
      .execute();
    const page = rows.slice(0, PROPOSALS_PAGE);
    const used = await visible(tx, context).select('p.tool').distinct().execute();
    const tools = byName();
    return {
      proposals: await toProposals(tx, context, page),
      total: Number(total),
      nextCursor: rows.length > PROPOSALS_PAGE ? (page.at(-1)?.id ?? null) : null,
      tools: used
        .flatMap(({ tool: name }) => {
          const known = tools.get(name);
          return known === undefined ? [] : [{ name, title: known.title }];
        })
        .sort((a, b) => a.title.localeCompare(b.title, LANGUAGE)),
    };
  }

  /** One proposal the member may see, held for this transaction where it is about to be settled. */
  async function one(tx: Tx, context: Context, id: string, hold: boolean) {
    if (hold) {
      await connectDb(tx)
        .selectFrom(PROPOSAL)
        .select('id')
        .where('id', '=', id)
        .forUpdate()
        .execute();
    }
    const row = await listed(tx, context)
      .select(['p.path', 'p.params', 'p.change', 'p.was', 'p.becomes', 'p.note'])
      .where('p.id', '=', id)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  type One = Awaited<ReturnType<typeof one>>;

  /** The parts the change touches as they stand now, or why the member cannot be shown them. */
  async function stands(
    tx: Tx,
    context: Context,
    row: One,
  ): Promise<{ now: ProposedValues } | { block: ProposalBlock }> {
    const tool = byName().get(row.tool);
    if (tool === undefined) return { block: 'tool_off' };
    if (!context.membership.permissions.has(tool.permission)) return { block: 'no_permission' };
    if (!(await toolsOn(tx, deps.tools())).some(({ name }) => name === row.tool)) {
      return { block: 'tool_off' };
    }
    try {
      const { now } = await deps.changes.open({ tx, context, tool: row.tool, params: row.params });
      return { now };
    } catch (error) {
      // A record that has been removed, merged or closed since. Anything else is a fault.
      if (isRefusal(error)) return { block: 'unavailable' };
      throw error;
    }
  }

  const values = (stored: unknown): ProposedValues =>
    typeof stored === 'object' && stored !== null ? (stored as ProposedValues) : {};

  async function toDetail(tx: Tx, context: Context, row: One): Promise<ProposalDetail> {
    const [summary] = await toProposals(tx, context, [row]);
    if (summary === undefined) throw deps.notFound();
    const tool = byName().get(row.tool);
    const was = values(row.was);
    const becomes = values(row.becomes);
    const waiting = summary.state === 'waiting';
    const holds = tool !== undefined && context.membership.permissions.has(tool.permission);
    const found = holds && waiting ? await stands(tx, context, row) : null;
    const moved =
      found !== null && 'now' in found
        ? Object.keys(was).filter((field) => !sameValue(found.now[field], was[field]))
        : [];

    let rows: ProposalRow[] | null = null;
    let path = holds ? row.path : null;
    if (holds && Object.keys(becomes).length > 0) {
      const say = (given: ProposedValues) =>
        deps.changes.words({ tx, context, tool: row.tool, params: row.params, values: given });
      try {
        const [before, after, today] = [
          await say(was),
          await say(becomes),
          moved.length > 0 && found !== null && 'now' in found
            ? await say(only(found.now, moved))
            : {},
        ];
        rows = Object.entries(tool.fields).flatMap(([field, label]) =>
          Object.hasOwn(becomes, field)
            ? [
                {
                  field,
                  label,
                  was: before[field] ?? null,
                  becomes: after[field] ?? null,
                  now: moved.includes(field) ? { value: today[field] ?? null } : null,
                },
              ]
            : [],
        );
      } catch (error) {
        // The change's own tool is switched off, so its values stay hidden. The proposal can still be read and settled.
        if (!isRefusal(error)) throw error;
        path = null;
      }
    }

    const { secondPerson } = await readSettings(tx);
    let blocked: ProposalBlock | null = null;
    if (!waiting) blocked = 'settled';
    else if (!holds) blocked = 'no_permission';
    else if (found !== null && 'block' in found) blocked = found.block;
    else if (moved.length > 0) blocked = 'changed';
    else if (secondPerson && summary.mine) blocked = 'second_person';
    const undecided = row.state === 'waiting';
    return {
      ...summary,
      path,
      rows,
      blocked,
      canDecline: undecided && holds,
      canWithdraw: undecided && waiting && summary.mine,
      note: row.note,
    };
  }

  async function getProposal({ tx, context, input }: In<Id>): Promise<ProposalDetail> {
    const row = await one(tx, context, input.params.proposalId, false);
    const detail = await toDetail(tx, context, row);
    // The values are the record's own, so reading them is a read of whom it is about.
    if (detail.rows !== null) {
      await context.audit.read({ action: 'connect.agent_proposal.viewed', entityId: row.id });
    }
    return detail;
  }

  async function settle(
    tx: Tx,
    context: Context,
    row: One,
    state: 'made' | 'declined' | 'withdrawn',
    note: string | null,
  ): Promise<ProposalDetail> {
    await connectDb(tx)
      .updateTable(PROPOSAL)
      .set({ state, note })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'connect.agent_proposal.settled',
      entityId: row.id,
      changes: { [`${PROPOSAL}.state`]: { before: 'waiting', after: state } },
    });
    return toDetail(tx, context, await one(tx, context, row.id, false));
  }

  async function decideProposal({
    tx,
    context,
    input,
  }: In<Id & { body: ProposalDecisionInput }>): Promise<ProposalDetail> {
    const row = await one(tx, context, input.params.proposalId, true);
    if (row.state !== 'waiting') throw deps.refuse(409, connectRefusals.proposalSettled);
    const tool = byName().get(row.tool);
    // A member's own agent may have proposed a change they can no longer make: they may only withdraw it.
    if (tool === undefined || !context.membership.permissions.has(tool.permission)) {
      throw deps.notFound();
    }
    const note = input.body.note ?? null;
    if (input.body.decision === 'decline') return settle(tx, context, row, 'declined', note);

    if (stateOf(row) === 'expired') throw deps.refuse(409, connectRefusals.proposalExpired);
    const { secondPerson } = await readSettings(tx);
    if (secondPerson && row.membership_id === context.membership.id) {
      throw deps.refuse(409, connectRefusals.proposalSecondPerson);
    }
    if (!(await toolsOn(tx, deps.tools())).some(({ name }) => name === row.tool)) {
      throw deps.refuse(409, connectRefusals.proposalToolOff);
    }
    // Fails as the change's own route would, for a record that is gone or closed.
    const { now } = await deps.changes.open({ tx, context, tool: row.tool, params: row.params });
    const was = values(row.was);
    if (Object.keys(was).some((field) => !sameValue(now[field], was[field]))) {
      throw deps.refuse(409, connectRefusals.proposalChanged);
    }
    await deps.changes.make({
      tx,
      context,
      tool: row.tool,
      params: row.params,
      now,
      change: row.change,
    });
    return settle(tx, context, row, 'made', note);
  }

  async function withdrawProposal({ tx, context, input }: In<Id>): Promise<ProposalDetail> {
    const row = await one(tx, context, input.params.proposalId, true);
    if (row.membership_id !== context.membership.id) throw deps.notFound();
    if (row.state !== 'waiting') throw deps.refuse(409, connectRefusals.proposalSettled);
    return settle(tx, context, row, 'withdrawn', null);
  }

  async function getProposalOverview({ tx, context }: In<unknown>): Promise<ProposalOverview> {
    const now = deps.now();
    const zone = await deps.timeZone(tx, context);
    const open = visible(tx, context)
      .where('p.state', '=', 'waiting')
      .where('p.expires_at', '>', now);
    const { waiting, ending, oldest } = await open
      .select((eb) => [
        eb.fn.countAll<string>().as('waiting'),
        eb.fn
          .countAll<string>()
          .filterWhere(
            'p.expires_at',
            '<=',
            new Date(now.getTime() + PROPOSAL_ENDING_DAYS * DAY_MS),
          )
          .as('ending'),
        eb.fn.min<Date | null>('p.created_at').as('oldest'),
      ])
      .executeTakeFirstOrThrow();

    const names = monthsTo(now, zone, PROPOSAL_MONTHS);
    const first = names[0] ?? '';
    const recent = visible(tx, context).where((eb) =>
      eb(
        eb.fn<string>('to_char', [
          eb.fn<Date>('timezone', [eb.val(zone), 'p.created_at']),
          eb.val('YYYY-MM'),
        ]),
        '>=',
        first,
      ),
    );
    const months = await recent
      .select((eb) => [
        eb
          .fn<string>('to_char', [
            eb.fn<Date>('timezone', [eb.val(zone), 'p.created_at']),
            eb.val('YYYY-MM'),
          ])
          .as('month'),
        'p.state',
        eb.fn.countAll<string>().as('many'),
      ])
      .groupBy(['month', 'p.state'])
      .execute();
    const agents = await recent
      .select((eb) => [
        'c.id',
        'c.name',
        eb.fn.countAll<string>().as('proposed'),
        eb.fn.countAll<string>().filterWhere('p.state', '=', 'made').as('made'),
        eb.fn.countAll<string>().filterWhere('p.state', '=', 'declined').as('declined'),
      ])
      .groupBy(['c.id', 'c.name'])
      .orderBy('proposed', 'desc')
      .orderBy('c.name')
      .limit(20)
      .execute();
    const decided = await recent
      .select(['p.created_at', 'p.settled_at'])
      .where('p.state', 'in', ['made', 'declined'])
      .orderBy('p.created_at', 'desc')
      .limit(MEDIAN_OF)
      .execute();
    const of = (month: string, ...states: readonly string[]) =>
      months
        .filter((row) => row.month === month && (states.length === 0 || states.includes(row.state)))
        .reduce((sum, row) => sum + Number(row.many), 0);
    return {
      waiting: Number(waiting),
      endingSoon: Number(ending),
      oldestWaitingAt: isoOrNull(oldest),
      medianHours: median(
        decided.flatMap((row) =>
          row.settled_at === null
            ? []
            : [(row.settled_at.getTime() - row.created_at.getTime()) / HOUR_MS],
        ),
      ),
      months: names.map((month) => ({
        month,
        proposed: of(month),
        made: of(month, 'made'),
        declined: of(month, 'declined'),
        dropped: of(month, 'withdrawn', 'expired'),
      })),
      agents: agents.map((row) => ({
        id: row.id,
        name: row.name,
        proposed: Number(row.proposed),
        made: Number(row.made),
        declined: Number(row.declined),
      })),
    };
  }

  const getProposalSettings = ({ tx }: In<unknown>): Promise<ProposalSettings> => readSettings(tx);

  async function setProposalSettings({
    tx,
    context,
    input,
  }: In<{ body: ProposalSettingsInput }>): Promise<ProposalSettings> {
    const db = connectDb(tx);
    const { proposalDays, secondPerson, keepDays } = input.body;
    const held = await db.selectFrom(SETTINGS).select('id').forUpdate().executeTakeFirst();
    const before = await readSettings(tx);
    if (
      before.proposalDays === proposalDays &&
      before.secondPerson === secondPerson &&
      before.keepDays === keepDays
    ) {
      return before;
    }
    const written = {
      proposal_days: proposalDays,
      second_person: secondPerson,
      keep_proposals_days: keepDays,
      updated_by: context.membership.id,
    };
    const { id } =
      held === undefined
        ? await db
            .insertInto(SETTINGS)
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              enabled: false,
              ...written,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable(SETTINGS)
            .set(written)
            .where('id', '=', held.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'connect.agent_proposal_settings.changed',
      entityId: id,
      changes: {
        [`${SETTINGS}.proposal_days`]: { before: before.proposalDays, after: proposalDays },
        [`${SETTINGS}.second_person`]: { before: before.secondPerson, after: secondPerson },
        [`${SETTINGS}.keep_proposals_days`]: { before: before.keepDays, after: keepDays },
      },
    });
    return readSettings(tx);
  }

  /**
   * Keeps what an agent proposes, for a person to decide on. `context` is
   * the member's, reached through the agent's connection: the change's own
   * checks have to pass for them now, and pass again for whoever decides.
   * The agent learns that it waits and until when, and nothing of the
   * record.
   */
  async function propose(
    tx: Tx,
    context: Context,
    proposer: Proposer,
    asked: {
      readonly tool: string;
      readonly params: unknown;
      readonly change: unknown;
      readonly reason: string;
    },
  ): Promise<Proposed> {
    const db = connectDb(tx);
    const tool = byName().get(asked.tool);
    if (tool === undefined) throw deps.notFound();
    // An agent leaves nothing its own member could neither see nor take back.
    if (!context.membership.permissions.has('connect.proposals.decide')) {
      throw deps.refuse(409, connectRefusals.proposalNotYours);
    }
    const { record, now } = await deps.changes.open({
      tx,
      context,
      tool: asked.tool,
      params: asked.params,
    });
    const becomes = deps.changes.becomes(asked.tool, now, asked.change);
    const fields = touched(tool.fields, now, becomes);
    if (fields.length === 0) {
      throw deps.refuse(409, 'The record already says this, so there is nothing to propose.');
    }
    if (!deps.changes.fits(asked.tool, now, asked.change)) {
      throw deps.refuse(
        409,
        'The record could not be saved with this change alone. A person has to put the rest of it right first.',
      );
    }
    const [seen, next] = [only(now, fields), only(becomes, fields)];
    const waiting = await db
      .selectFrom(PROPOSAL)
      .select(['id', 'tool', 'record_id', 'connection_id', 'was', 'becomes', 'expires_at'])
      .where('state', '=', 'waiting')
      .where('expires_at', '>', deps.now())
      .where((eb) =>
        eb.or([
          eb('connection_id', '=', proposer.connectionId),
          eb.and([eb('record_id', '=', record.id), eb('tool', '=', asked.tool)]),
        ]),
      )
      .execute();
    const same = waiting.find(
      (row) =>
        row.tool === asked.tool &&
        row.record_id === record.id &&
        sameValue(row.becomes, next) &&
        sameValue(row.was, seen),
    );
    // Asked twice, by one agent or two, it waits once. One asked before the record moved on can
    // only be refused, so it does not stand in for this one.
    if (same !== undefined) {
      return { id: same.id, state: 'waiting', decideBy: iso(same.expires_at) };
    }
    if (
      waiting.filter((row) => row.connection_id === proposer.connectionId).length >=
      MAX_WAITING_PROPOSALS
    ) {
      throw deps.refuse(
        409,
        `This connection already has ${String(MAX_WAITING_PROPOSALS)} changes waiting for a person. Wait until some are decided.`,
      );
    }
    const { id, expires_at } = await db
      .insertInto(PROPOSAL)
      .values({
        tenant_id: proposer.tenantId,
        connection_id: proposer.connectionId,
        membership_id: context.membership.id,
        tool: asked.tool,
        record_id: record.id,
        subject_party_id: record.partyId,
        label: record.label.slice(0, 300),
        path: record.path,
        params: JSON.stringify(asked.params ?? {}),
        change: JSON.stringify(asked.change),
        was: JSON.stringify(seen),
        becomes: JSON.stringify(next),
        agent_reason: asked.reason.slice(0, MAX_PROPOSAL_REASON),
      })
      .returning(['id', 'expires_at'])
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'connect.agent_proposal.created',
      entityId: id,
      changes: {
        [`${PROPOSAL}.tool`]: { after: asked.tool },
        [`${PROPOSAL}.record_id`]: { after: record.id },
      },
    });
    return { id, state: 'waiting', decideBy: iso(expires_at) };
  }

  return {
    propose,
    getProposalOverview,
    listProposals,
    getProposal,
    decideProposal,
    withdrawProposal,
    getProposalSettings,
    setProposalSettings,
  };
}

/** The last `many` months up to the one `now` is in, in the zone, oldest first, as `2026-12`. */
export function monthsTo(now: Date, zone: string, many: number): string[] {
  const [year = 0, month = 0] = wallClock(now, zone).split('-').map(Number);
  const last = year * 12 + month - 1;
  return Array.from({ length: many }, (_, index) => {
    const month = last - (many - 1 - index);
    return `${String(Math.floor(month / 12))}-${String((month % 12) + 1).padStart(2, '0')}`;
  });
}

function median(hours: readonly number[]): number | null {
  if (hours.length === 0) return null;
  const sorted = [...hours].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle] ?? 0;
  const value = sorted.length % 2 === 1 ? high : ((sorted[middle - 1] ?? high) + high) / 2;
  return Math.round(value * 10) / 10;
}
