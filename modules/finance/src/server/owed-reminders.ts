// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chasing money owed. A member writes to one of the payer's contacts, from
// the organisation's own wording filled in, or notes a call or a letter.
// Nothing chases by itself. The email is a row first and the worker sends
// it once the request commits, reading the address then (ADR 0033): the
// row never holds one, and what happened is recorded on it.

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { currencyOf, formatDay, formatMoney } from '@pixel-scientists/domain/platform';

import {
  fillTemplate,
  financeMessages,
  withoutLate,
  type OwedChaseNote,
  type OwedDetail,
  type OwedReminder,
  type OwedReminderChoices,
} from '../contracts/index.ts';
import {
  fieldProblem,
  financeDb,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
} from './context.ts';
import type { OwedParams, owedRows } from './owed.ts';
import { readOwedSettings } from './owed-settings.ts';

type Answer = (tx: Tx, context: FinanceContext, owedId: string) => Promise<OwedDetail>;

export function owedReminderHandlers(
  deps: FinanceDependencies,
  rows: ReturnType<typeof owedRows>,
  answer: Answer,
) {
  const field = fieldProblem(deps);

  async function getOwedReminderChoices({
    tx,
    context,
    input,
  }: Args<OwedParams>): Promise<OwedReminderChoices> {
    const owed = await answer(tx, context, input.params.owedId);
    // The payer reads this, so it follows the organisation's formats, not the member's.
    const formats = await funderFormats(tx);
    const money = (amountMinor: number) =>
      formatMoney({ amountMinor, currency: currencyOf(owed.currency) }, formats);
    const due = owed.lateSince ?? owed.nextDueOn;
    const values = {
      payer: owed.payer.name,
      amount: money(owed.leftMinor),
      late: money(owed.lateMinor),
      due: due === null ? '' : formatDay(due, undefined, formats),
      reference: owed.reference,
      organisation: await deps.organisationName(tx),
    };
    const { templates } = await readOwedSettings(tx);
    // Wording for late money can be chosen before any is late: it does not say "£0 is late".
    const words = (text: string) =>
      fillTemplate(owed.lateMinor > 0 ? text : withoutLate(text), values);
    return {
      people: [...(await deps.people.of(tx, owed.payer.id))],
      templates: templates.map((template) => ({
        ...template,
        subject: words(template.subject).slice(0, 200),
        body: words(template.body),
      })),
    };
  }

  async function add(
    tx: Tx,
    context: FinanceContext,
    { owedId, payerId }: { readonly owedId: string; readonly payerId: string },
    chase: {
      way: string;
      chased_on: string;
      status: 'noted' | 'waiting';
      body: string;
      person_id?: string;
      template_key?: string | null;
      subject?: string;
    },
  ): Promise<string> {
    const { id } = await financeDb(tx)
      .insertInto('finance.owed_chase')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        owed_id: owedId,
        payer_party_id: payerId,
        ...chase,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'finance.owed.chased',
      entityId: owedId,
      changes: {
        'finance.owed_chase.id': { after: id },
        'finance.owed_chase.way': { after: chase.way },
        'finance.owed_chase.chased_on': { after: chase.chased_on },
      },
    });
    return id;
  }

  async function noteOwedChase({
    tx,
    context,
    input,
  }: Args<OwedParams & { body: OwedChaseNote }>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const { way, chasedOn, note } = input.body;
    const { payer_party_id: payerId } = await rows.open(tx, owedId);
    if (chasedOn > (await funderToday(tx))) throw field('chasedOn', financeMessages.owedChasedOn);
    await add(
      tx,
      context,
      { owedId, payerId },
      { way, chased_on: chasedOn, status: 'noted', body: note },
    );
    return answer(tx, context, owedId);
  }

  async function sendOwedReminder({
    tx,
    context,
    input,
  }: Args<OwedParams & { body: OwedReminder }>): Promise<OwedDetail> {
    const { owedId } = input.params;
    const { personId, templateKey, subject, body } = input.body;
    const row = await rows.stillOwed(tx, owedId);
    const people = await deps.people.of(tx, row.payer_party_id);
    if (people.length === 0) throw rows.refuse('owedNoEmail');
    if (!people.some((person) => person.id === personId && person.canEmail)) {
      throw field('personId', financeMessages.owedPerson);
    }
    const chaseId = await add(
      tx,
      context,
      { owedId, payerId: row.payer_party_id },
      {
        way: 'email',
        chased_on: await funderToday(tx),
        status: 'waiting',
        person_id: personId,
        template_key: templateKey,
        subject,
        body,
      },
    );
    await deps.people.queue(tx, context, chaseId);
    return answer(tx, context, owedId);
  }

  return { getOwedReminderChoices, noteOwedChase, sendOwedReminder };
}

/** What came of sending one email, as the platform's checked sender tells it. */
export type SendOutcome =
  | { readonly sent: true }
  | { readonly sent: false; readonly skipped: boolean; readonly code: string };

export interface ReminderJobDependencies {
  readonly send: (
    tx: Tx,
    email: { personId: string; subject: string; text: string; requestId?: string },
  ) => Promise<SendOutcome>;
  /** Records the event with the job as its actor. */
  readonly audit: (event: {
    readonly action: 'finance.owed.reminder_sent' | 'finance.owed.reminder_not_sent';
    readonly entityId: string;
    readonly changes: Record<string, { before?: unknown; after?: unknown }>;
  }) => Promise<void>;
}

/** Sends one waiting reminder. One already sent, or refused, is left alone. */
export async function sendOwedEmail(
  tx: Tx,
  deps: ReminderJobDependencies,
  chaseId: string,
  requestId: string,
): Promise<'missing' | 'done'> {
  const db = financeDb(tx);
  const row = await db
    .selectFrom('finance.owed_chase')
    .select(['id', 'owed_id', 'person_id', 'subject', 'body', 'status'])
    .where('id', '=', chaseId)
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) return 'missing';
  const { owed_id: owedId, person_id: personId, subject, body } = row;
  if (row.status !== 'waiting') return 'done';
  // An erased person's reminder lost its words, and is not sent.
  const outcome: SendOutcome =
    personId === null || subject === null || body === null
      ? { sent: false, skipped: true, code: 'no_contact_point' }
      : await deps.send(tx, { personId, subject, text: body, requestId });
  const status = outcome.sent ? 'sent' : outcome.skipped ? 'skipped' : 'failed';
  await db
    .updateTable('finance.owed_chase')
    .set({ status, outcome_code: outcome.sent ? null : outcome.code })
    .where('id', '=', chaseId)
    .execute();
  await deps.audit({
    action: outcome.sent ? 'finance.owed.reminder_sent' : 'finance.owed.reminder_not_sent',
    entityId: owedId,
    changes: {
      'finance.owed_chase.id': { after: chaseId },
      'finance.owed_chase.status': { before: 'waiting', after: status },
    },
  });
  return 'done';
}
