// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's part of a send (ADR 0009, ADR 0033). Each run takes one
// batch of a mailing's waiting deliveries, in the payload's tenant, and for
// each asks the platform's consent-checked sender to send the mailing to
// that person. The sender asks party at that moment, reads the address
// itself and answers sent, skipped with party's code, or failed with its
// own; the answer is kept on the delivery and never tried again by itself.
// A run that leaves deliveries waiting asks for another, so a long mailing
// never holds one long transaction, and a cancelled one stops at the next
// batch.

import type { ConsentPurpose, MessageKind } from '@pixel-scientists/party/contracts';

import { engageDb, type Tx } from './context.ts';
import { readMailingRow } from './read.ts';

/** Deliveries tried in one run, and so in one transaction. */
export const SEND_BATCH = 25;

/** The platform's checked send, which the API's wiring supplies. */
export type SendChecked = (
  tx: Tx,
  input: {
    readonly personId: string;
    readonly message: MessageKind;
    readonly subject: string;
    readonly text: string;
    readonly portalSlug?: string;
    /** The form the mailing asks people to answer: the email ends with a link to it. */
    readonly formId?: string;
    readonly requestId?: string;
  },
) => Promise<
  | { readonly sent: true }
  | { readonly sent: false; readonly skipped: boolean; readonly code: string }
>;

/**
 * `more` asks for another run. `done` has nothing left to do. `off` found
 * engage switched off, which keeps everything and sends nothing (ADR 0024).
 */
export type SendOutcome = 'more' | 'done' | 'off' | 'missing';

const CODE = /^[a-z][a-z_]{0,39}$/;

export function mailingSender(sendChecked: SendChecked) {
  return async (
    tx: Tx,
    job: { readonly mailingId: string; readonly requestId: string },
  ): Promise<SendOutcome> => {
    const db = engageDb(tx);
    const engage = await db
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'engage')
      .executeTakeFirst();
    if (engage?.enabled !== true) return 'off';

    // Locked, so a cancel waits for this batch and the next run sees it.
    const mailing = await readMailingRow(tx, job.mailingId, true);
    if (mailing === undefined) return 'missing';
    if (mailing.state !== 'queued' && mailing.state !== 'sending') return 'done';
    if (mailing.purpose === null) return 'done';
    if (mailing.state === 'queued') {
      await db
        .updateTable('engage.mailing')
        .set({ state: 'sending' })
        .where('id', '=', mailing.id)
        .execute();
    }

    // The funder's address, for the visible unsubscribe link (migration 0193 lets the worker read it).
    const { slug: portalSlug } = await tx
      .$extendTables<{ 'app.tenant': { slug: string } }>()
      .selectFrom('app.tenant')
      .select('slug')
      .executeTakeFirstOrThrow();

    const waiting = await db
      .selectFrom('engage.delivery')
      .select(['id', 'person_id'])
      .where('mailing_id', '=', mailing.id)
      .where('state', '=', 'pending')
      .orderBy('id')
      .limit(SEND_BATCH + 1)
      .execute();
    for (const delivery of waiting.slice(0, SEND_BATCH)) {
      const result = await sendChecked(tx, {
        personId: delivery.person_id,
        message: { kind: 'marketing', purpose: mailing.purpose as ConsentPurpose },
        subject: mailing.subject,
        text: mailing.body,
        portalSlug,
        ...(mailing.form_id === null ? {} : { formId: mailing.form_id }),
        requestId: job.requestId,
      });
      await db
        .updateTable('engage.delivery')
        .set(
          result.sent
            ? { state: 'sent' }
            : {
                state: result.skipped ? 'skipped' : 'failed',
                code: CODE.test(result.code) ? result.code : 'failed',
              },
        )
        .where('id', '=', delivery.id)
        .execute();
    }
    if (waiting.length > SEND_BATCH) return 'more';
    await db
      .updateTable('engage.mailing')
      .set({ state: 'sent' })
      .where('id', '=', mailing.id)
      .execute();
    return 'done';
  };
}
