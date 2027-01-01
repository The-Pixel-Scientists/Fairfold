// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The question bank (issue 196, migration 0288). The policy has already
// checked `platform.questions.manage`. A question is checked by the form
// engine's own rules before it is saved, kept without conditions, and never
// deleted; its type and answers stay as saved, which the database holds it
// to as well. Each change locks the row and names the version it changed, so
// two people's edits never cross. Audit events carry the wording only.

import type { DB } from '@pixel-scientists/db/generated/app';
import { fieldSchema, type Question } from '@pixel-scientists/domain/forms';
import {
  asBanked,
  bankMessages,
  changeBankQuestion,
  getBankQuestion,
  listBankQuestions,
  MAX_BANK_QUESTIONS,
  questionProblems,
  restoreBankQuestion,
  retireBankQuestion,
  saveBankQuestion,
  type BankQuestion,
} from '@pixel-scientists/domain/platform/questions';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import { route, type Handler } from '../../routes/register.ts';
import { changeOf } from '../../routes/stale.ts';
import { questionUses, useCounts, type UseCounts } from './uses.ts';

const bankTables = (tx: TenantTransaction) => tx.$extendTables<Pick<DB, 'app.question_bank'>>();

const columns = ['id', 'question', 'topic', 'version', 'retired_at', 'updated_at'] as const;

type Row = {
  id: string;
  question: unknown;
  topic: string | null;
  version: number;
  retired_at: Date | string | null;
  updated_at: Date | string;
};

const noUses: UseCounts = { applicationForms: 0, reportForms: 0, surveys: 0 };

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

/** The stored question, which was checked as a form question before it was saved. */
function questionOf(stored: unknown): Question {
  const field = fieldSchema.parse(stored);
  if (field.type === 'content') throw new Error('A banked question holds text, not a question.');
  return field;
}

function shape(row: Row, uses: UseCounts = noUses): BankQuestion {
  return {
    id: row.id,
    question: questionOf(row.question),
    topic: row.topic,
    version: row.version,
    retired: row.retired_at !== null,
    updatedAt: new Date(row.updated_at).toISOString(),
    uses,
  };
}

async function find(tx: TenantTransaction, id: string, lock = false): Promise<Row> {
  const query = bankTables(tx).selectFrom('app.question_bank').select(columns).where('id', '=', id);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  if (row === undefined) throw notFound();
  return row;
}

export const listBankQuestionsHandler: Handler<typeof listBankQuestions> = async ({ tx }) => {
  const rows = await bankTables(tx)
    .selectFrom('app.question_bank')
    .select(columns)
    .orderBy((eb) => eb.fn('lower', ['label']))
    .orderBy('id')
    .limit(MAX_BANK_QUESTIONS * 2)
    .execute();
  const { byQuestion, forms } = await useCounts(tx);
  const questions = rows.map((row) => shape(row, byQuestion.get(row.id)));
  const active = questions.filter((question) => !question.retired);
  const used = (uses: UseCounts) => uses.applicationForms + uses.reportForms + uses.surveys > 0;
  return {
    questions,
    topics: [
      ...new Set(
        questions.flatMap((question) => (question.topic === null ? [] : [question.topic])),
      ),
    ].sort((a, b) => a.localeCompare(b, LANGUAGE)),
    figures: {
      saved: active.length,
      inUse: active.filter((question) => used(question.uses)).length,
      retired: questions.length - active.length,
      forms,
    },
  };
};

export const getBankQuestionHandler: Handler<typeof getBankQuestion> = async ({
  tx,
  context,
  input,
}) => {
  const row = await find(tx, input.params.questionId);
  const { byQuestion } = await useCounts(tx);
  const question = shape(row, byQuestion.get(row.id));
  const { permissions } = context.membership;
  const usedIn = await questionUses(tx, row.id, question.question, {
    grants: permissions.has('grants.applications.read'),
    forms: permissions.has('forms.responses.read'),
  });
  return { question, usedIn };
};

export const saveBankQuestionHandler: Handler<typeof saveBankQuestion> = async ({
  tx,
  context,
  input,
}) => {
  // The body's schema has refused text for applicants to read already.
  const question = asBanked(input.body.question);
  if (questionProblems(question).length > 0) {
    throw new ApiError(422, bankMessages.notValid, { reason: 'question_not_valid' });
  }
  const held = await bankTables(tx)
    .selectFrom('app.question_bank')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('retired_at', 'is', null)
    .executeTakeFirstOrThrow();
  if (Number(held.count) >= MAX_BANK_QUESTIONS) {
    throw new ApiError(409, bankMessages.full, { reason: 'bank_full' });
  }
  const by = context.membership.id;
  const row = await bankTables(tx)
    .insertInto('app.question_bank')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      question: JSON.stringify(question),
      question_type: question.type,
      label: question.label,
      topic: input.body.topic,
      created_by: by,
      updated_by: by,
    }))
    .returning(columns)
    .executeTakeFirstOrThrow();
  await context.audit.record({
    action: 'platform.question.saved',
    entityId: row.id,
    changes: {
      'app.question_bank.label': { after: question.label },
      'app.question_bank.question_type': { after: question.type },
      'app.question_bank.topic': { after: input.body.topic },
    },
  });
  return shape(row);
};

export const changeBankQuestionHandler: Handler<typeof changeBankQuestion> = async ({
  tx,
  context,
  input,
}) => {
  const row = await find(tx, input.params.questionId, true);
  if (row.retired_at !== null) {
    throw new ApiError(409, bankMessages.retired, { reason: 'question_retired' });
  }
  if (input.body.version !== undefined && row.version !== input.body.version) {
    throw new ApiError(
      409,
      'Someone else changed this question since you opened it. Reload it to see their change.',
      { reason: 'question_changed' },
    );
  }
  const before = questionOf(row.question);
  const { label, hint, topic } = input.body;
  // Changed in what is stored, not in what is read: reading fills in defaults
  // a question saved before them lacks, and the database would refuse those.
  // With no hint, `undefined` leaves the key out of the JSON.
  const after = { ...(row.question as Question), label, hint: hint ?? undefined };
  const worded = before.label !== label || (before.hint ?? null) !== hint;
  if (!worded && row.topic === topic)
    return shape(row, (await useCounts(tx)).byQuestion.get(row.id));
  const changed = await bankTables(tx)
    .updateTable('app.question_bank')
    .set({
      ...(worded ? { question: JSON.stringify(after), label, version: row.version + 1 } : {}),
      topic,
      updated_by: context.membership.id,
    })
    .where('id', '=', row.id)
    .returning(columns)
    .executeTakeFirstOrThrow();
  await context.audit.record({
    action: 'platform.question.changed',
    entityId: row.id,
    changes: {
      ...(before.label === label
        ? {}
        : { 'app.question_bank.label': { before: before.label, after: label } }),
      ...(row.topic === topic
        ? {}
        : { 'app.question_bank.topic': { before: row.topic, after: topic } }),
      ...(worded
        ? { 'app.question_bank.version': { before: row.version, after: changed.version } }
        : {}),
    },
    // Of the question itself, only its hint can change beside the label, which is kept above.
    earlier:
      (before.hint ?? null) === hint ? {} : { 'app.question_bank.question': before.hint ?? null },
  });
  return shape(changed, (await useCounts(tx)).byQuestion.get(row.id));
};

/** Retires or restores the question; doing it twice changes nothing more. */
async function setRetired(
  { tx, context, input }: Parameters<Handler<typeof retireBankQuestion>>[0],
  retire: boolean,
): Promise<BankQuestion> {
  const row = await find(tx, input.params.questionId, true);
  const uses = async () => (await useCounts(tx)).byQuestion.get(row.id);
  if ((row.retired_at !== null) === retire) return shape(row, await uses());
  const changed = await bankTables(tx)
    .updateTable('app.question_bank')
    .set((eb) =>
      retire
        ? {
            retired_at: eb.fn<Date>('now', []),
            retired_by: context.membership.id,
            updated_by: context.membership.id,
          }
        : { retired_at: null, retired_by: null, updated_by: context.membership.id },
    )
    .where('id', '=', row.id)
    .returning(columns)
    .executeTakeFirstOrThrow();
  await context.audit.record({
    action: retire ? 'platform.question.retired' : 'platform.question.restored',
    entityId: row.id,
  });
  return shape(changed, await uses());
}

export const questionBankRoutes = [
  route(listBankQuestions, listBankQuestionsHandler),
  route(getBankQuestion, getBankQuestionHandler),
  route(saveBankQuestion, saveBankQuestionHandler, {
    // A repeated save answers the question it made, as it reads now.
    replay: async ({ tx, id }) => {
      if (id === null) throw notFound();
      return shape(await find(tx, id), (await useCounts(tx)).byQuestion.get(id));
    },
  }),
  route(changeBankQuestion, changeBankQuestionHandler, {
    ...changeOf('app.question_bank', 'questionId'),
  }),
  route(retireBankQuestion, (args) => setRetired(args, true)),
  route(restoreBankQuestion, (args) => setRetired(args, false)),
];
