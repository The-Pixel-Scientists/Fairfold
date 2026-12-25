// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's emails (issue 423, migration 0458), sent by the worker.
//
// Every quarter of an hour the scan looks, in each tenant with forms on, for
// watchers with something to hear: soon, whenever responses have come in
// since they were last told; daily, from DAILY_HOUR in the funder's time
// zone, once that day. It sends one job for each, which counts again, emails
// the count and moves told_until in one transaction. So a mail server that
// is down is tried again with whatever has come in since, and nobody is told
// of the same response twice. A member who can no longer read responses, and
// a form that is archived, are left alone.
//
// Someone who signed in to answer is sent a receipt where the form sends
// them, and an email when they are given a place that they waited for.
// Party's check decides whether they may be written to, as for every email
// about someone's own business (ADR 0033).
//
// Jobs hold one id each, and no email holds an answer.

import type { ExpressionBuilder } from '@pixel-scientists/db';
import { funderFormats } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/forms';
import { defineQueue, JobError, sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { wallClock } from '@pixel-scientists/domain/platform';
import { myResponsePath } from '@pixel-scientists/forms/contracts';
import {
  newResponsesEmail,
  placeEmail,
  receiptEmail,
  type ResponseDependencies,
} from '@pixel-scientists/forms/server';
import { contactDetails, emailRecipient, mayContact } from '@pixel-scientists/party/server';
import { z } from 'zod';

import type { TenantTransaction } from '../database.ts';
import { membersWith } from '../platform/members.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import type { ModuleJob } from '../worker/registry.ts';
import type { Mail } from './types.ts';

const READ = 'forms.responses.read';

/** When a daily email goes out: at the first scan from this hour, in the funder's time zone. */
export const DAILY_HOUR = '08:00:00';

/**
 * A response counts from a minute after it arrived. Its time is when its
 * transaction began, so one still being written when the scan runs would
 * otherwise fall between two emails and never be told.
 */
const SETTLE_MS = 60_000;

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

export const noticeScanQueue = defineQueue(
  'forms.notice_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const noticeSendQueue = defineQueue(
  'forms.notice_send',
  'tenant',
  z.strictObject({ watcherId: idSchema }),
);

export const receiptSendQueue = defineQueue(
  'forms.receipt_send',
  'tenant',
  z.strictObject({ responseId: idSchema }),
);

export const placeSendQueue = defineQueue(
  'forms.place_send',
  'tenant',
  z.strictObject({ responseId: idSchema }),
);

type Tables = Pick<DB, 'forms.form' | 'forms.form_watcher' | 'forms.response'> & {
  'app.tenant': { name: string; slug: string; timezone: string };
  'app.tenant_module': { module: string; enabled: boolean };
};

const db = (tx: TenantTransaction) => tx.$extendTables<Tables>();

async function formsOn(tx: TenantTransaction): Promise<boolean> {
  const row = await db(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'forms')
    .executeTakeFirst();
  return row?.enabled === true;
}

const funder = (tx: TenantTransaction) =>
  db(tx).selectFrom('app.tenant').select(['name', 'slug', 'timezone']).executeTakeFirstOrThrow();

/** Whether a watcher's email is due: always for soon, and for daily once the hour has passed that day. */
export function noticeDue(
  howOften: string,
  toldUntil: Date,
  cutoff: Date,
  timeZone: string,
): boolean {
  if (howOften !== 'daily') return true;
  const now = wallClock(cutoff, timeZone);
  const hour = `${now.slice(0, 10)}T${DAILY_HOUR}`;
  return now >= hour && wallClock(toldUntil, timeZone) < hour;
}

/** The responses a watcher has not been told of: submitted since, by the cutoff, and not marked as spam. */
const untold =
  (cutoff: Date) => (eb: ExpressionBuilder<Tables & { w: Tables['forms.form_watcher'] }, 'w'>) =>
    eb
      .selectFrom('forms.response as r')
      .whereRef('r.form_id', '=', 'w.form_id')
      .where('r.status', '=', 'submitted')
      .where('r.spam_reason', 'is', null)
      .whereRef('r.submitted_at', '>', 'w.told_until')
      .where('r.submitted_at', '<=', cutoff);

/** The way a handler queues an email about one response: its job joins the request's transaction. */
export function queueAbout(
  queue: typeof receiptSendQueue | typeof placeSendQueue,
  sender: JobSender,
): NonNullable<ResponseDependencies<TenantTransaction>['queueReceipt']> {
  return async (tx, responseId, by) => {
    await sendJob(
      tx,
      queue,
      { responseId },
      { sender, requestId: by.requestId, causingUserId: by.membershipId },
      { singletonOn: ['responseId'] },
    );
  };
}

/** What an email about one response can say. */
type About = Omit<Parameters<typeof receiptEmail>[0], 'waiting'> & { readonly place: string };

export function formsEmailJobs(mail: Mail, now: () => Date = () => new Date()): ModuleJob[] {
  const scan: ModuleJob = {
    queue: noticeScanQueue,
    handler: async (trx, job) => {
      if (!noticeScanQueue.data.safeParse(job.data).success) throw new JobError('invalid_payload');
      if (!(await formsOn(trx))) return;
      const cutoff = new Date(now().getTime() - SETTLE_MS);
      const watchers = await db(trx)
        .selectFrom('forms.form_watcher as w')
        .innerJoin('forms.form as f', 'f.id', 'w.form_id')
        .select(['w.id', 'w.membership_id', 'w.how_often', 'w.told_until'])
        .where('f.archived_at', 'is', null)
        .where((eb) => eb.exists(untold(cutoff)(eb).select('r.id')))
        .orderBy('w.id')
        .execute();
      if (watchers.length === 0) return;
      const { timezone } = await funder(trx);
      const readers = new Set(await membersWith(trx, READ));
      for (const watcher of watchers) {
        if (!readers.has(watcher.membership_id)) continue;
        if (!noticeDue(watcher.how_often, watcher.told_until, cutoff, timezone)) continue;
        await sendJob(trx, noticeSendQueue, { watcherId: watcher.id }, job.context, {
          singletonOn: ['watcherId'],
        });
      }
    },
  };

  const send: ModuleJob = {
    queue: noticeSendQueue,
    handler: async (trx, job) => {
      const payload = noticeSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const cutoff = new Date(now().getTime() - SETTLE_MS);
      const watcher = await db(trx)
        .selectFrom('forms.form_watcher as w')
        .innerJoin('forms.form as f', 'f.id', 'w.form_id')
        .select(['w.id', 'w.form_id', 'w.membership_id', 'w.how_often', 'f.title'])
        .select((eb) =>
          untold(cutoff)(eb)
            .select((count) => count.fn.countAll<string>().as('responses'))
            .as('responses'),
        )
        .where('w.id', '=', payload.data.watcherId)
        .where('f.archived_at', 'is', null)
        .forUpdate('w')
        .executeTakeFirst();
      // Stopped watching, or archived, since the scan: there is nobody to tell.
      const count = Number(watcher?.responses ?? 0);
      if (watcher === undefined || count === 0) return;
      const contact = await memberContact(trx, watcher.membership_id, READ);
      if (contact !== null && contact.email !== '') {
        const email = newResponsesEmail({
          form: watcher.title,
          count,
          howOften: watcher.how_often === 'daily' ? 'daily' : 'soon',
          givenName: contact.givenName,
          link: await consoleLink(
            trx,
            mail.consoleAddress ?? null,
            `/forms/${watcher.form_id}/responses`,
          ),
          formats: await funderFormats(trx),
        });
        const { requestId } = job.context;
        const sent = await mail.sender.send({ to: contact.email, ...email, requestId });
        if (!sent.sent && TRANSIENT.has(sent.code)) throw new JobError('internal');
      }
      await db(trx)
        .updateTable('forms.form_watcher')
        .set({ told_until: cutoff })
        .where('id', '=', watcher.id)
        .execute();
    },
  };

  /** Emails whoever signed in to send a response, if they may be written to. */
  async function writeTo(
    trx: TenantTransaction,
    responseId: string,
    requestId: string,
    words: (about: About) => { readonly subject: string; readonly text: string } | null,
  ): Promise<void> {
    const response = await db(trx)
      .selectFrom('forms.response as r')
      .innerJoin('forms.form as f', 'f.id', 'r.form_id')
      .select(['r.id', 'r.respondent_person_id', 'r.submitted_at', 'r.place'])
      .select(['f.title', 'f.confirmation_message'])
      .where('r.id', '=', responseId)
      .where('r.status', '=', 'submitted')
      .executeTakeFirst();
    if (response === undefined) throw new JobError('not_found');
    const { respondent_person_id: personId, submitted_at: submittedAt } = response;
    if (personId === null || submittedAt === null) return;
    const may = await mayContact(trx, {
      personId,
      channel: 'email',
      message: { kind: 'transactional' },
    });
    const to = may.allowed ? await emailRecipient(trx, personId) : null;
    if (to === null) return;
    const { name, slug, timezone } = await funder(trx);
    const email = words({
      form: response.title,
      funder: name,
      submittedAt,
      timeZone: timezone,
      givenName: (await contactDetails(trx, personId))?.givenName ?? null,
      confirmationMessage: response.confirmation_message,
      place: response.place,
      link: `${mail.portalOrigin}/${slug}${myResponsePath(response.id)}`,
      formats: await funderFormats(trx),
    });
    if (email === null) return;
    const sent = await mail.sender.send({ to: to.address, ...email, requestId });
    if (!sent.sent && TRANSIENT.has(sent.code)) throw new JobError('internal');
  }

  const receipt: ModuleJob = {
    queue: receiptSendQueue,
    handler: async (trx, job) => {
      const payload = receiptSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      await writeTo(
        trx,
        payload.data.responseId,
        job.context.requestId,
        ({ place: standing, ...about }) =>
          receiptEmail({ ...about, waiting: standing === 'waiting' }),
      );
    },
  };

  const place: ModuleJob = {
    queue: placeSendQueue,
    handler: async (trx, job) => {
      const payload = placeSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      // Given up again before this ran: there is nothing to tell.
      await writeTo(
        trx,
        payload.data.responseId,
        job.context.requestId,
        ({ place: standing, form, funder: from, givenName, confirmationMessage, link }) =>
          standing === 'held'
            ? placeEmail({ form, funder: from, givenName, confirmationMessage, link })
            : null,
      );
    },
  };

  return [scan, send, receipt, place];
}
