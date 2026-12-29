// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Answers kept to use again. Changing what one says adds a version beside
// the old, so a bid that started from version two still says so. Material is
// everything there is to start an answer from: these, and what the
// Organisation Profile says of the organisation.

import { searchKey } from '@pixel-scientists/domain/platform';
import { countWords } from '@pixel-scientists/domain/forms';

import {
  finderMessages,
  type Answer,
  type AnswerInput,
  type AnswerList,
  type AnswersQuery,
  type AnswerSummary,
  type AnswerUpdate,
  type Material,
  type MaterialQuery,
} from '../contracts/index.ts';
import {
  changesBetween,
  containing,
  fieldProblem,
  finderDb,
  iso,
  num,
  takenBy,
  type Args,
  type FinderDependencies,
  type Tx,
} from './context.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';

/** How many kept answers and lines of the profile the finder offers at once. */
const MATERIAL = 30;

const answerRows = (tx: Tx) =>
  finderDb(tx)
    .selectFrom('finder.answer as a')
    .leftJoin('finder.choice as t', 't.id', 'a.topic_id')
    // An answer is added with its first version, and numbers never have gaps.
    .innerJoinLateral(
      (eb) =>
        eb
          .selectFrom('finder.answer_version as v')
          .select(['v.id as version_id', 'v.number', 'v.body', 'v.created_at as written_at'])
          .whereRef('v.answer_id', '=', 'a.id')
          .orderBy('v.number', 'desc')
          .limit(1)
          .as('newest'),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      'a.id',
      'a.title',
      'a.topic_id',
      't.name as topic',
      eb.cast<string | null>('a.review_on', 'text').as('review_on'),
      'a.archived_at',
      'a.updated_at',
      'newest.version_id',
      'newest.number',
      'newest.body',
      'newest.written_at',
      eb
        .selectFrom('finder.bid_question as q')
        .innerJoin('finder.answer_version as used', 'used.id', 'q.answer_version_id')
        .select((of) => of.fn.count<string>('q.bid_id').distinct().as('bids'))
        .whereRef('used.answer_id', '=', 'a.id')
        .as('used_in'),
    ]);
type Row = Awaited<ReturnType<ReturnType<typeof answerRows>['execute']>>[number];

const isDue = (row: Pick<Row, 'review_on' | 'archived_at'>, today: string) =>
  row.archived_at === null && row.review_on !== null && row.review_on <= today;

const summaryOf =
  (today: string) =>
  (row: Row): AnswerSummary => ({
    id: row.id,
    title: row.title,
    topic: row.topic_id === null ? null : { id: row.topic_id, name: row.topic ?? '' },
    words: countWords(row.body),
    reviewOn: row.review_on,
    reviewDue: isDue(row, today),
    archived: row.archived_at !== null,
    usedIn: num(row.used_in),
    writtenAt: iso(row.written_at),
  });

export function answerHandlers(deps: FinderDependencies) {
  const problem = fieldProblem(deps);

  const naming = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (takenBy(error) !== 'answer_title') throw error;
      throw deps.refuse(409, finderMessages.nameTaken, [
        { field: 'body.title', message: finderMessages.nameTaken },
      ]);
    }
  };

  const checkTopic = async (tx: Tx, topicId: string | null) => {
    if (topicId === null) return;
    const topic = await finderDb(tx)
      .selectFrom('finder.choice')
      .select('id')
      .where('id', '=', topicId)
      .where('list', '=', 'answer_topic')
      .executeTakeFirst();
    if (topic === undefined) throw problem('topicId', finderMessages.choice);
  };

  const addVersion = async (tx: Tx, by: string, answerId: string, number: number, body: string) =>
    finderDb(tx)
      .insertInto('finder.answer_version')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        answer_id: answerId,
        number,
        body,
        created_by: by,
      }))
      .execute();

  const readAnswer = async (tx: Tx, answerId: string): Promise<Answer> => {
    const row = await answerRows(tx).where('a.id', '=', answerId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const versions = await finderDb(tx)
      .selectFrom('finder.answer_version')
      .select(['id', 'number', 'body', 'created_by', 'created_at'])
      .where('answer_id', '=', answerId)
      .orderBy('number', 'desc')
      .execute();
    const bids = await finderDb(tx)
      .selectFrom('finder.bid_question as q')
      .innerJoin('finder.answer_version as v', 'v.id', 'q.answer_version_id')
      .innerJoin('finder.bid as b', 'b.id', 'q.bid_id')
      .select((eb) => ['b.id', 'b.title as name', eb.fn.max('v.number').as('version')])
      .where('v.answer_id', '=', answerId)
      .groupBy(['b.id', 'b.title', 'b.created_at'])
      .orderBy('b.created_at', 'desc')
      .limit(50)
      .execute();
    const names = await deps.members(tx, [...new Set(versions.map((row) => row.created_by))]);
    return {
      ...summaryOf(await deps.today(tx))(row),
      updatedAt: iso(row.updated_at),
      versions: versions.map((version) => ({
        id: version.id,
        number: version.number,
        body: version.body,
        by: names.get(version.created_by) ?? null,
        at: iso(version.created_at),
      })),
      bids,
    };
  };

  return {
    readAnswer,

    listAnswers: async ({ tx, input }: Args<{ query: AnswersQuery }>): Promise<AnswerList> => {
      const { search, topic, show = 'current', cursor } = input.query;
      const offset = decodeCursor(cursor);
      if (offset === null) throw problem('cursor', finderMessages.choice);
      const today = await deps.today(tx);
      const matching = answerRows(tx).where((eb) =>
        eb.and([
          eb('a.archived_at', show === 'archived' ? 'is not' : 'is', null),
          ...(show === 'review'
            ? [eb('a.review_on', '<=', eb.cast<Date>(eb.val(today), 'date'))]
            : []),
          ...(topic === undefined ? [] : [eb('a.topic_id', '=', topic)]),
          ...(search === undefined || search === ''
            ? []
            : [
                eb.or([
                  eb('a.title', 'ilike', containing(search)),
                  eb('newest.body', 'ilike', containing(search)),
                ]),
              ]),
        ]),
      );
      const { total } = await matching
        .clearSelect()
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow();
      const rows = await matching
        .orderBy('a.title')
        .orderBy('a.id')
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      return { ...toPage(rows.map(summaryOf(today)), offset), total: num(total) };
    },

    getAnswer: ({ tx, input }: Args<{ params: { answerId: string } }>) =>
      readAnswer(tx, input.params.answerId),

    addAnswer: async ({ tx, context, input }: Args<{ body: AnswerInput }>): Promise<Answer> => {
      const { title, topicId, reviewOn, body } = input.body;
      const by = context.membership.id;
      await checkTopic(tx, topicId);
      const { id } = await naming(() =>
        finderDb(tx)
          .insertInto('finder.answer')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            title,
            topic_id: topicId,
            review_on: reviewOn,
            created_by: by,
            updated_by: by,
          }))
          .returning('id')
          .executeTakeFirstOrThrow(),
      );
      await addVersion(tx, by, id, 1, body);
      await context.audit.record({ action: 'finder.answer.added', entityId: id });
      return readAnswer(tx, id);
    },

    updateAnswer: async ({
      tx,
      context,
      input,
    }: Args<{ params: { answerId: string }; body: AnswerUpdate }>): Promise<Answer> => {
      const { answerId } = input.params;
      const { title, topicId, reviewOn, body, archived } = input.body;
      const by = context.membership.id;
      // Locked first, so two people saving at once make two versions and not one number twice.
      await finderDb(tx)
        .selectFrom('finder.answer')
        .select('id')
        .where('id', '=', answerId)
        .forUpdate()
        .execute();
      const before = await answerRows(tx).where('a.id', '=', answerId).executeTakeFirst();
      if (before === undefined) throw deps.notFound();
      if (topicId !== before.topic_id) await checkTopic(tx, topicId);
      const after = { title, topic_id: topicId, review_on: reviewOn };
      await naming(() =>
        finderDb(tx)
          .updateTable('finder.answer')
          .set((eb) => ({
            ...after,
            archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
            updated_by: by,
          }))
          .where('id', '=', answerId)
          .execute(),
      );
      const changes = changesBetween(
        'finder.answer',
        {
          title: before.title,
          topic_id: before.topic_id,
          review_on: before.review_on,
          archived_at: before.archived_at !== null,
        },
        { ...after, archived_at: archived },
        ['review_on'],
      );
      if (body !== before.body) {
        await addVersion(tx, by, answerId, before.number + 1, body);
        changes['finder.answer_version.number'] = {
          before: before.number,
          after: before.number + 1,
        };
      }
      if (Object.keys(changes).length > 0) {
        await context.audit.record({
          action: 'finder.answer.changed',
          entityId: answerId,
          changes,
        });
      }
      return readAnswer(tx, answerId);
    },

    findMaterial: async ({ tx, input }: Args<{ query: MaterialQuery }>): Promise<Material> => {
      const search = input.query.search ?? '';
      const today = await deps.today(tx);
      let found = answerRows(tx).where('a.archived_at', 'is', null);
      if (search !== '') {
        found = found.where((eb) =>
          eb.or([
            eb('a.title', 'ilike', containing(search)),
            eb('t.name', 'ilike', containing(search)),
            eb('newest.body', 'ilike', containing(search)),
          ]),
        );
      }
      const rows = await found.orderBy('a.title').orderBy('a.id').limit(MATERIAL).execute();
      const wanted = searchKey(search);
      const profile = await deps.profile(tx);
      return {
        answers: rows.map((row) => ({
          versionId: row.version_id,
          title: row.title,
          topic: row.topic,
          body: row.body,
          reviewDue: isDue(row, today),
        })),
        profile:
          profile
            ?.filter(({ label, text }) => searchKey(`${label}\n${text}`).includes(wanted))
            .slice(0, MATERIAL) ?? null,
      };
    },
  };
}
