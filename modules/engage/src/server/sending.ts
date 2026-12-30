// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The handlers that send: an estimate of who a mailing would reach, queueing
// it for its audience, cancelling it, and reading what became of each
// delivery (ADR 0033).
//
// Queueing works out the audience once, in the request, and adds one waiting
// delivery for each person, whether or not they have agreed: the consent
// check is the sender's, at the moment of sending, and its answer is kept on
// the delivery. An erased person is the one exception: nothing new is
// written about them, so they get no delivery. So a person left out is on record with the reason, and a
// person who withdraws between queueing and sending is not written to.

import { idSchema } from '@pixel-scientists/domain';
import type { ConsentPurpose } from '@pixel-scientists/party/contracts';

import {
  MAX_PERSON_DELIVERIES,
  MAX_RECIPIENTS,
  MAX_RETRIES,
  withinRetryWindow,
  retryableFailures,
  MAX_SEND_AHEAD_DAYS,
  MIN_SEND_AHEAD_MINUTES,
  engageRefusals,
  type AudienceEstimate,
  type NamedDelivery,
  type DeliveryPage,
  type DeliveryState,
  type PersonDeliveryList,
  type Mailing,
  type SendInput,
} from '../contracts/index.ts';
import {
  engageDb,
  iso,
  type Args,
  type EngageDependencies,
  type MailingParams,
  type Tx,
} from './context.ts';
import { HELD, heldBack } from './mailing-service/held.ts';
import { audienceOf, readMailingRow, toMailing, type MailingRow } from './read.ts';

/** Deliveries on a page. */
const PAGE = 50;
/** Deliveries added in one statement. */
const INSERTED = 1000;

export function sendingHandlers(deps: EngageDependencies) {
  /** The people the mailing's audience holds now; refused when it has none, is gone or is too big. */
  async function audiencePeople(
    tx: Tx,
    row: MailingRow,
    incomplete: string,
  ): Promise<{ people: readonly string[]; purpose: ConsentPurpose }> {
    const audience = audienceOf(row);
    if (audience === null || row.purpose === null) throw deps.refuse(409, incomplete);
    const purpose = row.purpose;
    const people = await deps.audiences.people(tx, audience, purpose, MAX_RECIPIENTS + 1);
    if (people === null) throw deps.refuse(409, engageRefusals.audienceGone);
    if (people.length > MAX_RECIPIENTS) throw deps.refuse(409, engageRefusals.tooMany);
    if (row.form_id === null) return { people, purpose };
    // A mailing that asks people to answer a form leaves out those who already have, so a reminder reaches only the rest.
    const answered = await deps.forms.answered(tx, row.form_id, people);
    return { people: people.filter((personId) => !answered.has(personId)), purpose };
  }

  async function estimateAudience({ tx, input }: Args<MailingParams>): Promise<AudienceEstimate> {
    const row = await readMailingRow(tx, input.params.mailingId);
    if (row === undefined) throw deps.notFound();
    const { people, purpose } = await audiencePeople(tx, row, engageRefusals.noAudience);
    const answers = await deps.mayContactEach(tx, {
      personIds: people,
      channel: 'email',
      message: { kind: 'marketing', purpose },
    });
    const held = await heldBack(tx, deps.agreedAt, people, purpose);
    const skipped = new Map<string, number>();
    let allowed = 0;
    for (const personId of people) {
      const answer = answers.get(personId);
      if (answer?.allowed === true && !held.has(personId)) allowed += 1;
      else {
        const code = answer?.allowed === true ? HELD : (answer?.code ?? 'no_consent');
        skipped.set(code, (skipped.get(code) ?? 0) + 1);
      }
    }
    return {
      people: people.length,
      allowed,
      skipped: [...skipped]
        .map(([code, count]) => ({ code, people: count }))
        .sort((a, b) => b.people - a.people || a.code.localeCompare(b.code)),
    };
  }

  /** The time a mailing sent later starts, checked against the window it may start in. */
  function startTime(sendAt: string | null): Date | null {
    if (sendAt === null) return null;
    const at = new Date(sendAt);
    const now = (deps.now ?? (() => new Date()))().getTime();
    const problem =
      at.getTime() < now + MIN_SEND_AHEAD_MINUTES * 60_000
        ? engageRefusals.sendAtPast
        : at.getTime() > now + MAX_SEND_AHEAD_DAYS * 86_400_000
          ? engageRefusals.sendAtFar
          : null;
    if (problem !== null) {
      throw deps.refuse(400, problem, [{ field: 'body.sendAt', message: problem }]);
    }
    return at;
  }

  async function sendMailing({
    tx,
    context,
    input,
  }: Args<MailingParams & { body: SendInput }>): Promise<Mailing> {
    const { mailingId } = input.params;
    const sendAfter = startTime(input.body.sendAt);
    const row = await readMailingRow(tx, mailingId, true);
    if (row === undefined) throw deps.notFound();
    if (row.state !== 'draft') throw deps.refuse(409, engageRefusals.notDraft);
    if (row.subject === '' || row.body === '') throw deps.refuse(409, engageRefusals.incomplete);
    const { people: found, purpose } = await audiencePeople(tx, row, engageRefusals.incomplete);
    if (!deps.canSend) throw deps.refuse(409, engageRefusals.notSetUp);
    // Nothing new is written about an erased person, so none gets a delivery (ADR 0027).
    const answers = await deps.mayContactEach(tx, {
      personIds: found,
      channel: 'email',
      message: { kind: 'marketing', purpose },
    });
    const people = found.filter((personId) => {
      const answer = answers.get(personId);
      return answer !== undefined && (answer.allowed || answer.code !== 'person_erased');
    });
    if (people.length === 0) throw deps.refuse(409, engageRefusals.noOne);

    const db = engageDb(tx);
    await db
      .updateTable('engage.mailing')
      .set({
        state: 'queued',
        queued_by: context.membership.id,
        send_after: sendAfter,
        updated_by: context.membership.id,
      })
      .where('id', '=', mailingId)
      .execute();
    for (let start = 0; start < people.length; start += INSERTED) {
      await db
        .insertInto('engage.delivery')
        .values((eb) =>
          people.slice(start, start + INSERTED).map((personId) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            mailing_id: mailingId,
            person_id: personId,
          })),
        )
        .execute();
    }
    await deps.queueSend(tx, mailingId, {
      membershipId: context.membership.id,
      requestId: context.requestId,
      ...(sendAfter === null ? {} : { startAfter: sendAfter }),
    });
    await context.audit.record({
      action: 'engage.mailing.queued',
      entityId: mailingId,
      changes: {
        'engage.mailing.state': { before: 'draft', after: 'queued' },
        ...(sendAfter === null
          ? {}
          : { 'engage.mailing.send_after': { after: sendAfter.toISOString() } }),
      },
    });
    const queued = await readMailingRow(tx, mailingId);
    if (queued === undefined) throw deps.notFound();
    return toMailing(tx, queued);
  }

  async function cancelMailing({ tx, context, input }: Args<MailingParams>): Promise<Mailing> {
    const { mailingId } = input.params;
    const row = await readMailingRow(tx, mailingId, true);
    if (row === undefined) throw deps.notFound();
    if (row.state !== 'queued' && row.state !== 'sending') {
      throw deps.refuse(409, engageRefusals.notSending);
    }
    const db = engageDb(tx);
    await db
      .updateTable('engage.delivery')
      .set({ state: 'skipped', code: 'cancelled' })
      .where('mailing_id', '=', mailingId)
      .where('state', '=', 'pending')
      .execute();
    await db
      .updateTable('engage.mailing')
      .set({ state: 'cancelled', updated_by: context.membership.id })
      .where('id', '=', mailingId)
      .execute();
    await context.audit.record({
      action: 'engage.mailing.cancelled',
      entityId: mailingId,
      changes: { 'engage.mailing.state': { before: row.state, after: 'cancelled' } },
    });
    const cancelled = await readMailingRow(tx, mailingId);
    if (cancelled === undefined) throw deps.notFound();
    return toMailing(tx, cancelled);
  }

  /**
   * Puts a sent mailing's failed deliveries back to waiting and asks the
   * worker to send them again. Only failures trying again could fix go back;
   * the consent check runs again for each person as it sends, so someone who
   * withdrew since is left out with the reason.
   */
  async function retryMailing({ tx, context, input }: Args<MailingParams>): Promise<Mailing> {
    const { mailingId } = input.params;
    const row = await readMailingRow(tx, mailingId, true);
    if (row === undefined) throw deps.notFound();
    if (row.state !== 'sent') throw deps.refuse(409, engageRefusals.notFinished);
    if (row.retries >= MAX_RETRIES) throw deps.refuse(409, engageRefusals.retriedEnough);
    if (!withinRetryWindow(row.completed_at, (deps.now ?? (() => new Date()))())) {
      throw deps.refuse(409, engageRefusals.tooLate);
    }
    const db = engageDb(tx);
    const failed = await db
      .selectFrom('engage.delivery')
      .select(['id', 'retries'])
      .where('mailing_id', '=', mailingId)
      .where('state', '=', 'failed')
      .where('code', 'in', [...retryableFailures])
      .execute();
    if (failed.length === 0) throw deps.refuse(409, engageRefusals.nothingFailed);
    if (!deps.canSend) throw deps.refuse(409, engageRefusals.notSetUp);

    await db
      .updateTable('engage.mailing')
      .set({ state: 'sending', retries: row.retries + 1, updated_by: context.membership.id })
      .where('id', '=', mailingId)
      .execute();
    await db
      .updateTable('engage.delivery')
      .set((eb) => ({ state: 'pending', code: null, retries: eb('retries', '+', 1) }))
      .where('mailing_id', '=', mailingId)
      .where('state', '=', 'failed')
      .where('code', 'in', [...retryableFailures])
      .where('retries', '<', MAX_RETRIES)
      .execute();
    await deps.queueSend(tx, mailingId, {
      membershipId: context.membership.id,
      requestId: context.requestId,
    });
    await context.audit.record({
      action: 'engage.mailing.retried',
      entityId: mailingId,
      changes: {
        'engage.mailing.state': { before: 'sent', after: 'sending' },
        'engage.mailing.retries': { before: row.retries, after: row.retries + 1 },
      },
    });
    const retried = await readMailingRow(tx, mailingId);
    if (retried === undefined) throw deps.notFound();
    return toMailing(tx, retried);
  }

  async function listDeliveries({
    tx,
    input,
  }: Args<
    MailingParams & {
      query: { state?: DeliveryState | undefined; cursor?: string | undefined };
    }
  >): Promise<DeliveryPage> {
    const { mailingId } = input.params;
    const { state, cursor } = input.query;
    // A page's cursor is the id of its last delivery.
    if (cursor !== undefined && !idSchema.safeParse(cursor).success) {
      throw deps.refuse(400, engageRefusals.page);
    }
    if ((await readMailingRow(tx, mailingId)) === undefined) throw deps.notFound();
    const rows = await engageDb(tx)
      .selectFrom('engage.delivery')
      .select(['id', 'person_id', 'state', 'code', 'attempted_at', 'retries'])
      .where('mailing_id', '=', mailingId)
      .$if(state !== undefined, (query) => query.where('state', '=', state as string))
      .$if(cursor !== undefined, (query) => query.where('id', '>', cursor as string))
      .orderBy('id')
      .limit(PAGE + 1)
      .execute();
    const page = rows.slice(0, PAGE);
    // Names from the shared record (ADR 0016), read for this page only.
    const names = await deps.people(tx, [...new Set(page.map((row) => row.person_id))]);
    const deliveries: NamedDelivery[] = page.map((row) => {
      const label = names.get(row.person_id);
      return {
        id: row.id,
        personId: row.person_id,
        state: row.state as DeliveryState,
        code: row.code,
        attemptedAt: row.attempted_at === null ? null : iso(row.attempted_at),
        retries: row.retries,
        name: label?.name ?? null,
        current: label?.current ?? false,
      };
    });
    return { deliveries, nextCursor: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null };
  }

  /** What was sent, or meant, to one person, newest first: drafts never reach anyone. */
  async function listPersonDeliveries({
    tx,
    input,
  }: Args<{ query: { person: string } }>): Promise<PersonDeliveryList> {
    const rows = await engageDb(tx)
      .selectFrom('engage.delivery as d')
      .innerJoin('engage.mailing as m', 'm.id', 'd.mailing_id')
      .select([
        'd.id',
        'd.mailing_id',
        'd.state',
        'd.code',
        'd.attempted_at',
        'm.name',
        'm.subject',
      ])
      .where('d.person_id', '=', input.query.person)
      .orderBy('d.created_at', 'desc')
      .orderBy('d.id', 'desc')
      .limit(MAX_PERSON_DELIVERIES)
      .execute();
    return {
      deliveries: rows.map((row) => ({
        id: row.id,
        mailingId: row.mailing_id,
        mailingName: row.name,
        subject: row.subject,
        state: row.state as DeliveryState,
        code: row.code,
        attemptedAt: row.attempted_at === null ? null : iso(row.attempted_at),
      })),
    };
  }

  return {
    estimateAudience,
    sendMailing,
    cancelMailing,
    retryMailing,
    listDeliveries,
    listPersonDeliveries,
  };
}
