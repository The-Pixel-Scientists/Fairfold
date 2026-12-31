// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The handlers for reading and writing mailings. Only a draft is changed or
// removed. Audit events name the mailing and the fields changed, never a
// subject line or the message's words, which its own history shows.

import type {
  AudienceOptions,
  FormReplies,
  Mailing,
  MailingInput,
  MailingList,
} from '../contracts/index.ts';
import { engageRefusals } from '../contracts/index.ts';
import {
  changesTo,
  engageDb,
  type Args,
  type EngageDependencies,
  type MailingParams,
  type Tx,
} from './context.ts';
import {
  audienceOf,
  countDeliveries,
  mailingColumns,
  readMailingRow,
  toMailing,
  toSummary,
  type MailingRow,
} from './read.ts';

/** The most mailings a list answers; a funder sends a few a month. */
const LISTED = 500;

const audienceColumns = (audience: MailingInput['audience']) => ({
  audience_kind: audience?.kind ?? null,
  audience_id: audience === null || audience.kind === 'everyone' ? null : audience.id,
});

const sameAudience = (row: MailingRow, audience: MailingInput['audience']): boolean => {
  const before = audienceOf(row);
  if (before === null || audience === null) return before === audience;
  return (
    before.kind === audience.kind &&
    (before.kind === 'everyone' || (audience.kind !== 'everyone' && before.id === audience.id))
  );
};

/** What a change touched. Its name, subject and message never reach the log. */
function changedFields(row: MailingRow, input: MailingInput) {
  const audience = sameAudience(row, input.audience)
    ? {}
    : {
        audience_kind: input.audience?.kind ?? null,
        audience_id:
          input.audience === null || input.audience.kind === 'everyone' ? null : input.audience.id,
      };
  return changesTo(
    'engage.mailing',
    { ...row },
    {
      name: input.name,
      subject: input.subject,
      body: input.body,
      ...audience,
      purpose: input.purpose,
      form_id: input.formId,
    },
    { words: ['name', 'subject', 'body'], ids: ['audience_id', 'form_id'] },
  );
}

export function mailingHandlers(deps: EngageDependencies) {
  async function listMailings({ tx }: Args<unknown>): Promise<MailingList> {
    // One more than a list holds, to know whether it is cut short.
    const found = await engageDb(tx)
      .selectFrom('engage.mailing')
      .select(mailingColumns)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(LISTED + 1)
      .execute();
    const rows = found.slice(0, LISTED);
    const counts = await countDeliveries(
      tx,
      rows.map((row) => row.id),
    );
    return {
      mailings: rows.map((row) => toSummary(row, counts.get(row.id))),
      truncated: found.length > LISTED,
    };
  }

  async function listAudienceOptions({ tx }: Args<unknown>): Promise<AudienceOptions> {
    const [audiences, forms, purposes] = await Promise.all([
      deps.audiences.options(tx),
      deps.forms.options(tx),
      deps.audiences.purposes(tx),
    ]);
    return {
      ...audiences,
      forms: [...forms],
      purposes: purposes.map(({ key, label, archived }) => ({ key, label, archived })),
    };
  }

  /** Refuses a purpose people can no longer agree to. */
  async function checkPurpose(tx: Tx, purpose: string | null): Promise<void> {
    if (purpose === null) return;
    const found = (await deps.audiences.purposes(tx)).find(({ key }) => key === purpose);
    if (found !== undefined && !found.archived) return;
    throw deps.refuse(400, engageRefusals.purposeNotOffered, [
      { field: 'body.purpose', message: engageRefusals.purposeNotOffered },
    ]);
  }

  /** Refuses a form a mailing may not ask people to answer. */
  async function checkForm(tx: Tx, formId: string | null): Promise<void> {
    if (formId === null || (await deps.forms.takes(tx, formId))) return;
    throw deps.refuse(400, engageRefusals.formNotOpen, [
      { field: 'body.formId', message: engageRefusals.formNotOpen },
    ]);
  }

  async function getFormReplies({ tx, input }: Args<MailingParams>): Promise<FormReplies> {
    const row = await readMailingRow(tx, input.params.mailingId);
    if (row === undefined) throw deps.notFound();
    if (row.form_id === null) throw deps.refuse(409, engageRefusals.noForm);
    const sent = await engageDb(tx)
      .selectFrom('engage.delivery')
      .select('person_id')
      .where('mailing_id', '=', row.id)
      .where('state', '=', 'sent')
      .execute();
    const people = sent.map((delivery) => delivery.person_id);
    const answered = await deps.forms.answered(tx, row.form_id, people);
    return {
      formId: row.form_id,
      title: await deps.forms.title(tx, row.form_id),
      sent: people.length,
      answered: answered.size,
    };
  }

  async function getMailing({ tx, input }: Args<MailingParams>): Promise<Mailing> {
    const row = await readMailingRow(tx, input.params.mailingId);
    if (row === undefined) throw deps.notFound();
    return toMailing(tx, row);
  }

  async function createMailing({
    tx,
    context,
    input,
  }: Args<{ body: MailingInput }>): Promise<Mailing> {
    const { name, subject, body, audience, purpose, formId } = input.body;
    await checkForm(tx, formId);
    await checkPurpose(tx, purpose);
    const row = await engageDb(tx)
      .insertInto('engage.mailing')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        name,
        subject,
        body,
        ...audienceColumns(audience),
        purpose,
        form_id: formId,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning(mailingColumns)
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'engage.mailing.created', entityId: row.id });
    return toMailing(tx, row);
  }

  async function updateMailing({
    tx,
    context,
    input,
  }: Args<MailingParams & { body: MailingInput }>): Promise<Mailing> {
    const { mailingId } = input.params;
    const before = await readMailingRow(tx, mailingId, true);
    if (before === undefined) throw deps.notFound();
    if (before.state !== 'draft') throw deps.refuse(409, engageRefusals.notDraft);
    const changed = changedFields(before, input.body);
    if (Object.keys(changed.changes).length === 0) return toMailing(tx, before);
    const { name, subject, body, audience, purpose, formId } = input.body;
    if (formId !== before.form_id) await checkForm(tx, formId);
    if (purpose !== before.purpose) await checkPurpose(tx, purpose);
    const row = await engageDb(tx)
      .updateTable('engage.mailing')
      .set({
        name,
        subject,
        body,
        ...audienceColumns(audience),
        purpose,
        form_id: formId,
        updated_by: context.membership.id,
      })
      .where('id', '=', mailingId)
      .returning(mailingColumns)
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'engage.mailing.changed',
      entityId: mailingId,
      ...changed,
    });
    return toMailing(tx, row);
  }

  async function removeMailing({ tx, context, input }: Args<MailingParams>): Promise<undefined> {
    const { mailingId } = input.params;
    const row = await readMailingRow(tx, mailingId, true);
    if (row === undefined) throw deps.notFound();
    if (row.state !== 'draft') throw deps.refuse(409, engageRefusals.notDraft);
    await engageDb(tx).deleteFrom('engage.mailing').where('id', '=', mailingId).execute();
    await context.audit.record({ action: 'engage.mailing.removed', entityId: mailingId });
    return undefined;
  }

  return {
    listMailings,
    listAudienceOptions,
    getMailing,
    getFormReplies,
    createMailing,
    updateMailing,
    removeMailing,
  };
}
