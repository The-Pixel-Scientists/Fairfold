// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Drafts an agent writes for the member it acts for (issue #127, ADR 0048).
//
// The drafting tool is the one tool that writes, and all it writes is a
// draft: a note, an email or a summary, in the agent's words, waiting for
// one named person, the member whose connection wrote it. Nothing here
// touches another record, and no tool reaches the member's routes below:
// those are console routes the member calls, never marked `outside`. The
// member reads a draft, then marks it used or discards it. The database
// refuses a draft from a connection that has ended and keeps a settled one
// as it is.

import {
  LISTED_DRAFTS,
  agentDraftInputSchema,
  connectRefusals,
  type AgentDraft,
  type DraftKind,
  type DraftState,
  type MyDrafts,
} from '../contracts/index.ts';
import {
  connectDb,
  iso,
  isoOrNull,
  type Args,
  type ConnectDependencies,
  type Tx,
} from './context.ts';

const DRAFT = 'connect.agent_draft';

/** The drafting tool's own name: connect's, so an administrator switches it on like any other. */
export const DRAFT_TOOL = 'connect_save_draft';

const selectDrafts = (tx: Tx) =>
  connectDb(tx)
    .selectFrom(`${DRAFT} as d`)
    .innerJoin('connect.agent_connection as n', 'n.id', 'd.connection_id')
    .innerJoin('connect.agent_client as c', 'c.id', 'n.agent_client_id')
    .select([
      'd.id',
      'd.kind',
      'd.title',
      'd.body',
      'd.record_id',
      'd.connection_id',
      'd.membership_id',
      'd.state',
      'd.settled_at',
      'd.created_at',
      'c.id as agent_id',
      'c.name as agent_name',
    ])
    .orderBy('d.created_at', 'desc')
    .orderBy('d.id');

type DraftRow = Awaited<ReturnType<ReturnType<typeof selectDrafts>['executeTakeFirstOrThrow']>>;

const toDraft = (row: DraftRow): AgentDraft => ({
  id: row.id,
  kind: row.kind as DraftKind,
  title: row.title,
  body: row.body,
  recordId: row.record_id,
  agent: { id: row.agent_id, name: row.agent_name },
  connectionId: row.connection_id,
  state: row.state as DraftState,
  createdAt: iso(row.created_at),
  settledAt: isoOrNull(row.settled_at),
});

/** What the drafting tool needs to know of its caller. */
export interface Drafter {
  readonly tenantId: string;
  readonly connectionId: string;
  readonly membershipId: string;
}

/** What the drafting tool answers: the draft's id, or the problem with its arguments. */
export type DraftOutcome =
  | { readonly status: 200; readonly body: { readonly id: string; readonly state: 'waiting' } }
  | { readonly status: 400; readonly body: { readonly title: string; readonly detail: string } };

/**
 * Saves a draft for the caller's member, in the caller's tenant
 * transaction. Arguments that do not fit are answered with what to fix,
 * naming the argument and never echoing a value.
 */
export async function saveDraft(tx: Tx, caller: Drafter, args: unknown): Promise<DraftOutcome> {
  const parsed = agentDraftInputSchema.safeParse(args);
  if (!parsed.success) {
    const names = [
      ...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? 'arguments'))),
    ];
    return {
      status: 400,
      body: {
        title: 'Bad request',
        detail: `Check ${names.join(', ')}: give a kind of note, email or summary, a title of up to 200 characters and a body of up to 20,000.`,
      },
    };
  }
  const input = parsed.data;
  const { id } = await connectDb(tx)
    .insertInto(DRAFT)
    .values({
      tenant_id: caller.tenantId,
      connection_id: caller.connectionId,
      membership_id: caller.membershipId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      record_id: input.recordId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { status: 200, body: { id, state: 'waiting' } };
}

export function draftHandlers(deps: Pick<ConnectDependencies, 'notFound' | 'refuse'>) {
  async function listMyAgentDrafts({ tx, context }: Args<unknown>): Promise<MyDrafts> {
    const rows = await selectDrafts(tx)
      .where('d.membership_id', '=', context.membership.id)
      .limit(LISTED_DRAFTS)
      .execute();
    return { drafts: rows.map(toDraft) };
  }

  async function settle(
    { tx, context, input }: Args<{ params: { draftId: string } }>,
    state: 'used' | 'discarded',
  ): Promise<AgentDraft> {
    const read = () =>
      selectDrafts(tx)
        .where('d.id', '=', input.params.draftId)
        .where('d.membership_id', '=', context.membership.id)
        .executeTakeFirst();
    const row = await read();
    // Another member's draft reads exactly as a missing one.
    if (row === undefined) throw deps.notFound();
    if (row.state !== 'waiting') throw deps.refuse(409, connectRefusals.draftSettled);
    await connectDb(tx).updateTable(DRAFT).set({ state }).where('id', '=', row.id).execute();
    await context.audit.record({
      action: 'connect.agent_draft.settled',
      entityId: row.id,
      changes: { [`${DRAFT}.state`]: { before: 'waiting', after: state } },
    });
    const after = await read();
    if (after === undefined) throw deps.notFound();
    return toDraft(after);
  }

  return {
    listMyAgentDrafts,
    markMyAgentDraftUsed: (args: Args<{ params: { draftId: string } }>) => settle(args, 'used'),
    discardMyAgentDraft: (args: Args<{ params: { draftId: string } }>) => settle(args, 'discarded'),
  };
}
