// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bids. What a bid asks for and says changes only while it is being
// prepared, and not while somebody is being asked to sign it off. Moving it
// to a stage with the funder is a member saying that they have sent it.

import { formatMoney, type Currency } from '@pixel-scientists/domain/platform';

import {
  finderMessages,
  BOARD_COLUMN,
  MAX_QUESTIONS,
  type Bid,
  type BidFileInput,
  type BidInput,
  type BidList,
  type BidMove,
  type BidNoteInput,
  type BidReportInput,
  type BidResult,
  type BidsQuery,
  type Board,
  type BoardQuery,
  type BudgetInput,
  type NewQuestions,
  type Order,
  type QuestionUpdate,
  type SignOffDecision,
  type StageKind,
} from '../contracts/index.ts';
import { bidRows, summaries } from './bid-rows.ts';
import { putForward, readBid, readBudget, readQuestions } from './bid-view.ts';
import {
  blank,
  changesBetween,
  containing,
  earlierWords,
  fieldProblem,
  finderDb,
  moneyIn,
  num,
  type Args,
  type FinderDependencies,
  type Reading,
  type Tx,
} from './context.ts';
import { fileReady } from './files.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import { readStages } from './setup.ts';
import { latestRequest, requestSignOff } from './sign-off.ts';

type OnBid<B = unknown> = Args<{ params: { bidId: string }; body: B }>;

const OPEN: readonly StageKind[] = ['preparing', 'sent'];
/** Who pays for a cost, as the history says it. */
const PAYERS = {
  funder: 'paid by this funder',
  us: 'paid by us',
  others: 'paid by somebody else',
} as const;
const OVER: readonly StageKind[] = ['won', 'lost', 'dropped'];

export function bidHandlers(deps: FinderDependencies) {
  const problem = fieldProblem(deps);

  /** The bid's own row, held so that nothing about it moves while this request changes it. */
  const lockBid = async (tx: Tx, bidId: string) => {
    const row = await finderDb(tx)
      .selectFrom('finder.bid')
      .select((eb) => [
        'id',
        'title',
        'funder_id',
        'fund_id',
        'stage_id',
        'state',
        'owner_id',
        'summary',
        'currency',
        'asked_minor',
        eb.cast<string | null>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        eb.cast<string | null>('deadline_on', 'text').as('deadline_on'),
        eb.cast<string | null>('expected_on', 'text').as('expected_on'),
        eb.cast<string | null>('sent_on', 'text').as('sent_on'),
        eb.cast<string | null>('decided_on', 'text').as('decided_on'),
        'awarded_minor',
        'reason_id',
        'feedback',
        'learned',
      ])
      .where('id', '=', bidId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return {
      ...row,
      state: row.state as StageKind,
      asked_minor: row.asked_minor === null ? null : num(row.asked_minor),
      awarded_minor: row.awarded_minor === null ? null : num(row.awarded_minor),
    };
  };
  type Held = Awaited<ReturnType<typeof lockBid>>;

  const refuseWaiting = async (tx: Tx, bidId: string) => {
    if ((await latestRequest(tx, bidId))?.status === 'pending') {
      throw deps.refuse(409, finderMessages.signOffLocked);
    }
  };

  /** The bid, held, while what it says can still change. */
  const lockWriting = async (tx: Tx, bidId: string): Promise<Held> => {
    const bid = await lockBid(tx, bidId);
    if (bid.state !== 'preparing') throw deps.refuse(409, finderMessages.bidFixed);
    await refuseWaiting(tx, bidId);
    return bid;
  };

  const checkLinks = async (tx: Tx, body: BidInput, now: Held | null) => {
    if (body.funderId !== now?.funder_id) {
      const funder = await finderDb(tx)
        .selectFrom('finder.funder')
        .select('id')
        .where('id', '=', body.funderId)
        .executeTakeFirst();
      if (funder === undefined) throw problem('funderId', finderMessages.funder);
    }
    if (body.fundId !== null) {
      const fund = await finderDb(tx)
        .selectFrom('finder.fund')
        .select('id')
        .where('id', '=', body.fundId)
        .where('funder_id', '=', body.funderId)
        .executeTakeFirst();
      if (fund === undefined) throw problem('fundId', finderMessages.fund);
    }
    if (body.ownerId !== now?.owner_id && !(await deps.owners(tx)).includes(body.ownerId)) {
      throw problem('ownerId', finderMessages.owner);
    }
  };

  const columnsOf = (body: BidInput) => ({
    title: body.title,
    funder_id: body.funderId,
    fund_id: body.fundId,
    owner_id: body.ownerId,
    summary: blank(body.summary),
    currency: body.currency,
    asked_minor: body.askedMinor,
    starts_on: body.startsOn,
    ends_on: body.endsOn,
    deadline_on: body.deadlineOn,
    expected_on: body.expectedOn,
  });

  /** The day given, or the day the fund closes where none is, so that a bid to a fund is never without one. */
  const deadlineOf = async (tx: Tx, { deadlineOn, fundId }: BidInput): Promise<string | null> => {
    if (deadlineOn !== null || fundId === null) return deadlineOn;
    const fund = await finderDb(tx)
      .selectFrom('finder.fund')
      .select((eb) => eb.cast<string | null>('closes_on', 'text').as('closes_on'))
      .where('id', '=', fundId)
      .executeTakeFirst();
    return fund?.closes_on ?? null;
  };

  const checkReason = async (tx: Tx, reasonId: string | null, now: string | null) => {
    if (reasonId === null || reasonId === now) return;
    const reason = await finderDb(tx)
      .selectFrom('finder.choice')
      .select('id')
      .where('id', '=', reasonId)
      .where('list', '=', 'result_reason')
      .executeTakeFirst();
    if (reason === undefined) throw problem('reasonId', finderMessages.choice);
  };

  /** What a bid that is over says of how it went, checked against the day it was sent. */
  const resultOf = async (
    tx: Tx,
    kind: StageKind,
    result: BidResult,
    sentOn: string | null,
    reasonNow: string | null,
  ) => {
    const today = await deps.today(tx);
    // Dropping a bid is the organisation's own decision, made today unless it says otherwise.
    const decidedOn = result.decidedOn ?? (kind === 'dropped' ? today : null);
    if (decidedOn === null || decidedOn > today || (sentOn !== null && decidedOn < sentOn)) {
      throw problem('decidedOn', finderMessages.decidedOn);
    }
    if (kind === 'won' && result.awardedMinor === null) {
      throw problem('awardedMinor', finderMessages.awarded);
    }
    // It would count as won in every figure, beside no money.
    if (kind === 'won' && result.awardedMinor === 0) {
      throw problem('awardedMinor', finderMessages.awardedNothing);
    }
    await checkReason(tx, result.reasonId, reasonNow);
    return {
      decided_on: decidedOn,
      awarded_minor: kind === 'won' ? result.awardedMinor : null,
      reason_id: result.reasonId,
      feedback: blank(result.feedback),
      learned: blank(result.learned),
    };
  };
  const noResult = {
    decided_on: null,
    awarded_minor: null,
    reason_id: null,
    feedback: null,
    learned: null,
  } as const;

  /** Whether a bid may leave the organisation as it stands. */
  const checkCanSend = async (args: Pick<Args<unknown>, 'tx' | 'context'>, bid: Held) => {
    const { tx } = args;
    await refuseWaiting(tx, bid.id);
    if (bid.asked_minor === null) throw deps.refuse(409, finderMessages.noAmount);
    const { required, state } = (await refresh(args, bid.id)).signOff;
    if (required && state !== 'signed_off') throw deps.refuse(409, finderMessages.needsSignOff);
  };

  const refresh = ({ tx, context }: Pick<Args<unknown>, 'tx' | 'context'>, bidId: string) =>
    readBid(tx, deps, context.membership, bidId);

  /** Records a change to one of the parts of a bid that are rows of their own, by its number of rows. */
  const partsChanged = (
    { context }: Pick<Args<unknown>, 'context'>,
    action: 'finder.bid.questions_changed' | 'finder.bid.budget_changed',
    bidId: string,
    changes: Record<string, { before?: unknown; after?: unknown }> = {},
    earlier: Record<string, string | null> = {},
  ) => context.audit.record({ action, entityId: bidId, changes, earlier });

  /** Which question a change was to, as it is now, or as it was where it has gone. */
  const questionWords = (before: string, after: string | null) => ({
    'finder.bid_question.question': before === after ? { after } : { before, after },
  });

  /** A budget as text, a line for each cost: the rows are written afresh, so nothing else keeps it. */
  const budgetWords = (lines: Awaited<ReturnType<typeof readBudget>>, currency: string): string =>
    lines
      .map(({ heading, what, year, paidBy, amountMinor }) =>
        [
          ...(heading === null ? [] : [heading.name]),
          what,
          `year ${String(year)}`,
          PAYERS[paidBy],
          formatMoney({ amountMinor, currency: currency as Currency }),
        ].join(', '),
      )
      .join('\n');

  const findQuestion = async (tx: Tx, bidId: string, questionId: string) => {
    const row = await finderDb(tx)
      .selectFrom('finder.bid_question')
      .select(['id', 'answer_version_id', 'question', 'answer'])
      .where('id', '=', questionId)
      .where('bid_id', '=', bidId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  };

  /** Says that the bid's list of questions is not the one somebody else may have open (ADR 0089). */
  const questionsMoved = (tx: Tx, bidId: string) =>
    finderDb(tx)
      .updateTable('finder.bid')
      .set((eb) => ({ questions_changed_at: eb.fn<Date>('now', []) }))
      .where('id', '=', bidId)
      .execute();

  const notInFuture = async (tx: Tx, day: string | null, message: string) => {
    if (day !== null && day > (await deps.today(tx))) {
      throw deps.refuse(400, message, [{ field: 'body.sentOn', message }]);
    }
  };

  return {
    readBid: (args: Pick<Args<unknown>, 'tx' | 'context'>, bidId: string) => refresh(args, bidId),

    listBids: async ({ tx, input }: Args<{ query: BidsQuery }>): Promise<BidList> => {
      const { search, show = 'open', stage, funder, owner, cursor } = input.query;
      const offset = decodeCursor(cursor);
      if (offset === null) throw problem('cursor', finderMessages.choice);
      const sort =
        input.query.sort ?? (show === 'open' || show === 'preparing' ? 'deadline' : 'newest');
      const matching = bidRows(tx).where((eb) =>
        eb.and([
          ...(show === 'all'
            ? []
            : [show === 'open' ? eb('b.state', 'in', [...OPEN]) : eb('b.state', '=', show)]),
          ...(stage === undefined ? [] : [eb('b.stage_id', '=', stage)]),
          ...(funder === undefined ? [] : [eb('b.funder_id', '=', funder)]),
          ...(owner === undefined ? [] : [eb('b.owner_id', '=', owner)]),
          ...(search === undefined || search === ''
            ? []
            : [
                eb.or([
                  eb('b.title', '~*', containing(search)),
                  eb('r.name', '~*', containing(search)),
                  eb('f.name', '~*', containing(search)),
                ]),
              ]),
        ]),
      );
      const { total } = await matching
        .clearSelect()
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow();
      const ordered = {
        // Ones being written first, soonest first; then ones with the funder, by when it will answer.
        deadline: matching
          .orderBy((eb) => eb('b.state', '<>', 'preparing'))
          .orderBy(
            (eb) =>
              eb
                .case()
                .when('b.state', '=', 'preparing')
                .then(eb.ref('b.deadline_on'))
                .else(eb.ref('b.expected_on'))
                .end(),
            (order) => order.asc().nullsLast(),
          ),
        newest: matching,
        asked: matching.orderBy('b.asked_minor', (order) => order.desc().nullsLast()),
      }[sort];
      const rows = await ordered
        .orderBy('b.created_at', 'desc')
        .orderBy('b.id')
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      return { ...toPage(await summaries(tx, deps, rows), offset), total: num(total) };
    },

    getBoard: async ({ tx, input }: Args<{ query: BoardQuery }>): Promise<Board> => {
      const { owner } = input.query;
      const { currency, minor, missingRates } = await moneyIn(deps, tx);
      const stages = (await readStages(tx)).filter(({ kind }) => OPEN.includes(kind));
      const columns: Board['columns'] = [];
      for (const { id, name, kind, archived } of stages) {
        let within = bidRows(tx).where('b.stage_id', '=', id);
        if (owner !== undefined) within = within.where('b.owner_id', '=', owner);
        const sums = await within
          .clearSelect()
          .select((eb) => [
            'b.currency',
            eb.fn.countAll<string>().as('bids'),
            eb.fn.sum<string>('b.asked_minor').as('asked'),
          ])
          .groupBy('b.currency')
          .execute();
        if (archived && sums.length === 0) continue;
        const rows = await within
          .orderBy(kind === 'preparing' ? 'b.deadline_on' : 'b.expected_on', (order) =>
            order.asc().nullsLast(),
          )
          .orderBy('b.created_at')
          .orderBy('b.id')
          .limit(BOARD_COLUMN)
          .execute();
        columns.push({
          stage: { id, name, kind },
          total: sums.reduce((total, { bids }) => total + num(bids), 0),
          askedMinor: sums.reduce((sum, row) => sum + minor(row.asked, row.currency), 0),
          bids: await summaries(tx, deps, rows),
        });
      }
      return { columns, currency, missingRates: missingRates() };
    },

    listBidOwners: async ({ tx }: Reading) => {
      const ids = await deps.owners(tx);
      const names = await deps.members(tx, ids);
      return {
        owners: ids
          .map((id) => ({ id, name: names.get(id) ?? null }))
          .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id)),
      };
    },

    getBid: (args: Args<{ params: { bidId: string } }>) => refresh(args, args.input.params.bidId),

    addBid: async (args: Args<{ body: BidInput }>): Promise<Bid> => {
      const { tx, context, input } = args;
      await checkLinks(tx, input.body, null);
      const first = (await readStages(tx)).find(
        ({ kind, archived }) => kind === 'preparing' && !archived,
      );
      if (first === undefined) throw deps.refuse(409, finderMessages.stageLast);
      const by = context.membership.id;
      const deadline = await deadlineOf(tx, input.body);
      const { id } = await finderDb(tx)
        .insertInto('finder.bid')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...columnsOf(input.body),
          deadline_on: deadline,
          stage_id: first.id,
          state: first.kind,
          created_by: by,
          updated_by: by,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({ action: 'finder.bid.added', entityId: id });
      return refresh(args, id);
    },

    updateBid: async (args: OnBid<BidInput>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      const before = await lockBid(tx, bidId);
      const after = {
        ...columnsOf(input.body),
        // One that has gone to the funder has met its deadline, whatever it was.
        ...(before.state === 'preparing' ? { deadline_on: await deadlineOf(tx, input.body) } : {}),
      };
      const asks = (['funder_id', 'fund_id', 'currency', 'asked_minor'] as const).some(
        (column) => before[column] !== after[column],
      );
      if (asks && before.state !== 'preparing') throw deps.refuse(409, finderMessages.bidFixed);
      if (asks) await refuseWaiting(tx, bidId);
      await checkLinks(tx, input.body, before);
      const changes = changesBetween('finder.bid', before, after, [
        'title',
        'funder_id',
        'fund_id',
        'owner_id',
        'currency',
        'asked_minor',
        'starts_on',
        'ends_on',
        'deadline_on',
        'expected_on',
      ]);
      if (Object.keys(changes).length > 0) {
        await finderDb(tx)
          .updateTable('finder.bid')
          .set({ ...after, updated_by: context.membership.id })
          .where('id', '=', bidId)
          .execute();
        await context.audit.record({
          action: 'finder.bid.changed',
          entityId: bidId,
          changes,
          earlier: earlierWords('finder.bid', before, after, ['summary']),
        });
      }
      return refresh(args, bidId);
    },

    moveBid: async (args: OnBid<BidMove>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      const { stageId, sentOn, expectedOn, ...result } = input.body;
      const before = await lockBid(tx, bidId);
      const stage = (await readStages(tx)).find(({ id }) => id === stageId);
      if (stage === undefined || (stage.archived && stageId !== before.stage_id)) {
        throw problem('stageId', finderMessages.stage);
      }
      const { kind } = stage;
      let sent = before.sent_on;
      if (kind === 'preparing') sent = null;
      else if (kind === 'dropped') await refuseWaiting(tx, bidId);
      else {
        // One dropped before it was sent has not been through this, whatever its stage says now.
        if (before.sent_on === null) await checkCanSend(args, before);
        sent = sentOn ?? before.sent_on;
        if (sent === null || sent > (await deps.today(tx))) {
          throw problem('sentOn', finderMessages.sentOn);
        }
      }
      const after = {
        stage_id: stageId,
        state: kind,
        sent_on: sent,
        expected_on: kind === 'sent' ? expectedOn : before.expected_on,
        ...(OVER.includes(kind)
          ? await resultOf(tx, kind, result, sent, before.reason_id)
          : noResult),
      };
      const changes = changesBetween('finder.bid', before, after, [
        'stage_id',
        'state',
        'sent_on',
        'expected_on',
        'decided_on',
        'awarded_minor',
        'reason_id',
      ]);
      if (Object.keys(changes).length > 0) {
        await finderDb(tx)
          .updateTable('finder.bid')
          .set({ ...after, updated_by: context.membership.id })
          .where('id', '=', bidId)
          .execute();
        await context.audit.record({
          action: 'finder.bid.moved',
          entityId: bidId,
          changes,
          earlier: earlierWords('finder.bid', before, after, ['feedback', 'learned']),
        });
      }
      return refresh(args, bidId);
    },

    setBidResult: async (args: OnBid<BidResult>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      const before = await lockBid(tx, bidId);
      if (!OVER.includes(before.state)) throw deps.refuse(409, finderMessages.bidNotOver);
      const after = await resultOf(tx, before.state, input.body, before.sent_on, before.reason_id);
      const changes = changesBetween('finder.bid', before, after, [
        'decided_on',
        'awarded_minor',
        'reason_id',
      ]);
      if (Object.keys(changes).length > 0) {
        await finderDb(tx)
          .updateTable('finder.bid')
          .set({ ...after, updated_by: context.membership.id })
          .where('id', '=', bidId)
          .execute();
        await context.audit.record({
          action: 'finder.bid.result_changed',
          entityId: bidId,
          changes,
          earlier: earlierWords('finder.bid', before, after, ['feedback', 'learned']),
        });
      }
      return refresh(args, bidId);
    },

    addBidQuestions: async (args: OnBid<NewQuestions>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      await lockWriting(tx, bidId);
      const db = finderDb(tx);
      const { held, last } = await db
        .selectFrom('finder.bid_question')
        .select((eb) => [
          eb.fn.countAll<string>().as('held'),
          eb.fn.max<number | null>('position').as('last'),
        ])
        .where('bid_id', '=', bidId)
        .executeTakeFirstOrThrow();
      const { questions } = input.body;
      if (num(held) + questions.length > MAX_QUESTIONS) {
        throw deps.refuse(409, finderMessages.questionsFull);
      }
      const by = context.membership.id;
      const from = last === null ? 0 : num(last) + 1;
      await db
        .insertInto('finder.bid_question')
        .values((eb) =>
          questions.map(({ question, limit }, index) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            bid_id: bidId,
            position: Math.min(from + index, 999),
            question,
            limit_kind: limit?.kind ?? null,
            limit_count: limit?.count ?? null,
            created_by: by,
            updated_by: by,
          })),
        )
        .execute();
      await questionsMoved(tx, bidId);
      await partsChanged(args, 'finder.bid.questions_changed', bidId);
      return refresh(args, bidId);
    },

    updateBidQuestion: async (
      args: Args<{ params: { bidId: string; questionId: string }; body: QuestionUpdate }>,
    ): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId, questionId } = input.params;
      const { question, limit, answer, ready, fromVersionId } = input.body;
      await lockWriting(tx, bidId);
      const before = await findQuestion(tx, bidId, questionId);
      if (fromVersionId !== null && fromVersionId !== before.answer_version_id) {
        const version = await finderDb(tx)
          .selectFrom('finder.answer_version')
          .select('id')
          .where('id', '=', fromVersionId)
          .executeTakeFirst();
        if (version === undefined) throw problem('fromVersionId', finderMessages.choice);
      }
      await finderDb(tx)
        .updateTable('finder.bid_question')
        .set({
          question,
          limit_kind: limit?.kind ?? null,
          limit_count: limit?.count ?? null,
          answer: blank(answer),
          ready,
          answer_version_id: fromVersionId,
          updated_by: context.membership.id,
        })
        .where('id', '=', questionId)
        .execute();
      await partsChanged(
        args,
        'finder.bid.questions_changed',
        bidId,
        questionWords(before.question, question),
        before.answer === null || before.answer === answer
          ? {}
          : { 'finder.bid_question.answer': before.answer },
      );
      return refresh(args, bidId);
    },

    removeBidQuestion: async (
      args: Args<{ params: { bidId: string; questionId: string } }>,
    ): Promise<undefined> => {
      const { bidId, questionId } = args.input.params;
      await lockWriting(args.tx, bidId);
      const before = await findQuestion(args.tx, bidId, questionId);
      await finderDb(args.tx)
        .deleteFrom('finder.bid_question')
        .where('id', '=', questionId)
        .execute();
      await questionsMoved(args.tx, bidId);
      await partsChanged(
        args,
        'finder.bid.questions_changed',
        bidId,
        questionWords(before.question, null),
        before.answer === null ? {} : { 'finder.bid_question.answer': before.answer },
      );
      return undefined;
    },

    orderBidQuestions: async (args: OnBid<Order>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      await lockWriting(tx, bidId);
      const held = new Set((await readQuestions(tx, bidId)).map(({ id }) => id));
      const { ids } = input.body;
      if (ids.some((id) => !held.has(id))) throw deps.notFound();
      for (const [position, id] of ids.entries()) {
        await finderDb(tx)
          .updateTable('finder.bid_question')
          .set({ position, updated_by: context.membership.id })
          .where('id', '=', id)
          .where('position', '<>', position)
          .execute();
      }
      await questionsMoved(tx, bidId);
      await partsChanged(args, 'finder.bid.questions_changed', bidId);
      return refresh(args, bidId);
    },

    setBudget: async (args: OnBid<BudgetInput>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      const { lines } = input.body;
      const { currency } = await lockWriting(tx, bidId);
      const db = finderDb(tx);
      const headings = new Set(
        (
          await db
            .selectFrom('finder.choice')
            .select('id')
            .where('list', '=', 'budget_heading')
            .execute()
        ).map(({ id }) => id),
      );
      const wrong = lines.findIndex(
        ({ headingId }) => headingId !== null && !headings.has(headingId),
      );
      if (wrong !== -1) throw problem(`lines.${String(wrong)}.headingId`, finderMessages.choice);
      const total = (from: readonly { amountMinor: number }[]) =>
        from.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
      const was = await readBudget(tx, bidId);
      await db.deleteFrom('finder.budget_line').where('bid_id', '=', bidId).execute();
      if (lines.length > 0) {
        await db
          .insertInto('finder.budget_line')
          .values((eb) =>
            lines.map((line, position) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              bid_id: bidId,
              position,
              heading_id: line.headingId,
              what: line.what,
              year: line.year,
              paid_by: line.paidBy,
              amount_minor: line.amountMinor,
              created_by: context.membership.id,
            })),
          )
          .execute();
      }
      const wasWords = budgetWords(was, currency);
      const same = wasWords === budgetWords(await readBudget(tx, bidId), currency);
      await partsChanged(
        args,
        'finder.bid.budget_changed',
        bidId,
        { 'finder.budget_line.amount_minor': { before: total(was), after: total(lines) } },
        same || wasWords === '' ? {} : { 'finder.budget_line.what': wasWords },
      );
      return refresh(args, bidId);
    },

    askSignOff: async (args: Args<{ params: { bidId: string } }>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      await lockBid(tx, bidId);
      const bid = await refresh(args, bidId);
      if (bid.stage.kind !== 'preparing') throw deps.refuse(409, finderMessages.bidFixed);
      if (bid.signOff.state === 'waiting') throw deps.refuse(409, finderMessages.signOffWaiting);
      if (bid.signOff.state === 'signed_off') throw deps.refuse(409, finderMessages.signOffDone);
      const now = putForward(bid, bid.questions, bid.budget);
      if (now === null) throw deps.refuse(409, finderMessages.noAmount);
      await requestSignOff(tx, context, bidId, now);
      await context.audit.record({
        action: 'finder.bid.sign_off_asked',
        entityId: bidId,
        changes: { 'finder.bid.asked_minor': { after: now.askedMinor } },
      });
      return refresh(args, bidId);
    },

    decideSignOff: async (args: OnBid<SignOffDecision>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      await lockBid(tx, bidId);
      const request = await latestRequest(tx, bidId);
      if (request?.status !== 'pending') throw deps.refuse(409, finderMessages.signOffNone);
      const { body } = input;
      await context.workflow.decide(
        request.id,
        body.outcome === 'sign_off'
          ? { outcome: 'approve' }
          : { outcome: 'reject', reasonCode: body.reasonCode },
      );
      await context.audit.record({
        action: body.outcome === 'sign_off' ? 'finder.bid.signed_off' : 'finder.bid.turned_back',
        entityId: bidId,
      });
      return refresh(args, bidId);
    },

    withdrawSignOff: async (args: Args<{ params: { bidId: string } }>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      await lockBid(tx, bidId);
      const request = await latestRequest(tx, bidId);
      if (request?.status !== 'pending') throw deps.refuse(409, finderMessages.signOffNone);
      await context.workflow.withdraw(request.id, 'changes_needed');
      await context.audit.record({ action: 'finder.bid.sign_off_withdrawn', entityId: bidId });
      return refresh(args, bidId);
    },

    addBidNote: async (args: OnBid<BidNoteInput>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      await lockBid(tx, bidId);
      await finderDb(tx)
        .insertInto('finder.bid_note')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          bid_id: bidId,
          body: input.body.body,
          created_by: context.membership.id,
        }))
        .execute();
      await context.audit.record({ action: 'finder.bid.note_added', entityId: bidId });
      return refresh(args, bidId);
    },

    addBidFile: async (args: OnBid<BidFileInput>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      const { fileId, what } = input.body;
      await lockBid(tx, bidId);
      const by = context.membership.id;
      if (!(await fileReady(tx, fileId, by))) throw problem('fileId', finderMessages.file);
      await finderDb(tx)
        .insertInto('finder.bid_file')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          bid_id: bidId,
          file_id: fileId,
          what,
          created_by: by,
          updated_by: by,
        }))
        .execute();
      await context.audit.record({
        action: 'finder.bid.file_added',
        entityId: bidId,
        changes: { 'finder.bid_file.file_id': { after: fileId } },
      });
      return refresh(args, bidId);
    },

    removeBidFile: async ({
      tx,
      context,
      input,
    }: Args<{ params: { bidId: string; fileId: string } }>): Promise<undefined> => {
      const { bidId, fileId } = input.params;
      const removed = await finderDb(tx)
        .updateTable('finder.bid_file')
        .set((eb) => ({ removed_at: eb.fn<Date>('now', []), updated_by: context.membership.id }))
        .where('id', '=', fileId)
        .where('bid_id', '=', bidId)
        .where('removed_at', 'is', null)
        .returning('file_id')
        .executeTakeFirst();
      if (removed === undefined) throw deps.notFound();
      await context.audit.record({
        action: 'finder.bid.file_removed',
        entityId: bidId,
        changes: { 'finder.bid_file.file_id': { before: removed.file_id } },
      });
      return undefined;
    },

    addBidReport: async (args: OnBid<BidReportInput>): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId } = input.params;
      const { name, dueOn, sentOn } = input.body;
      if ((await lockBid(tx, bidId)).state !== 'won') {
        throw deps.refuse(409, finderMessages.reportOnlyWon);
      }
      await notInFuture(tx, sentOn, finderMessages.reportSent);
      const by = context.membership.id;
      const { id } = await finderDb(tx)
        .insertInto('finder.bid_report')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          bid_id: bidId,
          name,
          due_on: dueOn,
          sent_on: sentOn,
          created_by: by,
          updated_by: by,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'finder.bid_report.added',
        entityId: id,
        changes: {
          'finder.bid_report.bid_id': { after: bidId },
          'finder.bid_report.name': { before: null, after: name },
          'finder.bid_report.due_on': { before: null, after: dueOn },
          ...(sentOn === null
            ? {}
            : { 'finder.bid_report.sent_on': { before: null, after: sentOn } }),
        },
      });
      return refresh(args, bidId);
    },

    updateBidReport: async (
      args: Args<{ params: { bidId: string; reportId: string }; body: BidReportInput }>,
    ): Promise<Bid> => {
      const { tx, context, input } = args;
      const { bidId, reportId } = input.params;
      const { name, dueOn, sentOn } = input.body;
      const before = await finderDb(tx)
        .selectFrom('finder.bid_report')
        .select((eb) => [
          'name',
          eb.cast<string>('due_on', 'text').as('due_on'),
          eb.cast<string | null>('sent_on', 'text').as('sent_on'),
        ])
        .where('id', '=', reportId)
        .where('bid_id', '=', bidId)
        .forUpdate()
        .executeTakeFirst();
      if (before === undefined) throw deps.notFound();
      await notInFuture(tx, sentOn, finderMessages.reportSent);
      const after = { name, due_on: dueOn, sent_on: sentOn };
      const changes = changesBetween('finder.bid_report', before, after, [
        'name',
        'due_on',
        'sent_on',
      ]);
      if (Object.keys(changes).length > 0) {
        await finderDb(tx)
          .updateTable('finder.bid_report')
          .set({ ...after, updated_by: context.membership.id })
          .where('id', '=', reportId)
          .execute();
        await context.audit.record({
          action: 'finder.bid_report.changed',
          entityId: reportId,
          changes,
        });
      }
      return refresh(args, bidId);
    },

    removeBidReport: async ({
      tx,
      context,
      input,
    }: Args<{ params: { bidId: string; reportId: string } }>): Promise<undefined> => {
      const { bidId, reportId } = input.params;
      const removed = await finderDb(tx)
        .deleteFrom('finder.bid_report')
        .where('id', '=', reportId)
        .where('bid_id', '=', bidId)
        .returning((eb) => [
          'name',
          eb.cast<string>('due_on', 'text').as('due_on'),
          eb.cast<string | null>('sent_on', 'text').as('sent_on'),
        ])
        .executeTakeFirst();
      if (removed === undefined) throw deps.notFound();
      const { name, due_on: dueOn, sent_on: sentOn } = removed;
      await context.audit.record({
        action: 'finder.bid_report.removed',
        entityId: reportId,
        changes: {
          'finder.bid_report.bid_id': { before: bidId },
          'finder.bid_report.name': { before: name, after: null },
          'finder.bid_report.due_on': { before: dueOn, after: null },
          ...(sentOn === null
            ? {}
            : { 'finder.bid_report.sent_on': { before: sentOn, after: null } }),
        },
      });
      return undefined;
    },
  };
}

/** The file behind a bid's file row, for a download; null when it is not there or was taken off. */
export async function bidFile(tx: Tx, bidId: string, fileId: string): Promise<string | null> {
  const row = await finderDb(tx)
    .selectFrom('finder.bid_file')
    .select('file_id')
    .where('id', '=', fileId)
    .where('bid_id', '=', bidId)
    .where('removed_at', 'is', null)
    .executeTakeFirst();
  return row?.file_id ?? null;
}
