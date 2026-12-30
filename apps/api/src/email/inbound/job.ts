// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The job that logs a tenant's waiting messages (#212, ADR 0062). It runs as
// app_mail_log, a role app_worker may only SET, which may read the people,
// contact links and grants the matching needs and write the logged email,
// its links and its attachments, and nothing else.
//
// For each message, oldest first and at most BATCH a run:
// - logging switched off, or crm off: refused, `logging_off`;
// - not a readable email: refused, `unreadable`;
// - the From address is not a member of the team with a console role:
//   refused, `not_a_member` (the relay vouched for the address's domain);
// - a Message-ID already logged: `repeated`, pointing at the first copy;
// - nobody in it, other than the team, is a person in the records:
//   refused, `nobody_matched`.
// Otherwise the email is kept with each person it names and the
// organisations they are a contact for, an email on each of their
// timelines, the grants it names (a grant's id in a link, or its reference)
// or, failing those, the one awarded grant of the people and organisations
// matched, and its attachments, scanned and stored as uploads are. The raw
// message is wiped in every outcome. A storage or scanner outage fails the
// job, which pg-boss retries; the message waits.

import { attempt, asMailLogger, type Transaction } from '@pixel-scientists/db';
import { JobError, sendJob, type RunningJob } from '@pixel-scientists/db/jobs';
import { randomUUID } from 'node:crypto';

import { recordAudit } from '../../audit/writer.ts';
import type { FileService } from '../../platform/files/index.ts';
import { ApiError } from '../../problems.ts';
import { jobActor } from '../../worker/job-actor.ts';
import type { ModuleJob } from '../../worker/registry.ts';
import { jobFiles, plainLine, storeAttachments } from './attachments.ts';
import {
  addressesIn,
  grantsNamed,
  loggedColumns,
  matchingDb,
  MAX_SUBJECT,
  memberFor,
  organisationsOf,
  peopleWith,
  quotedMailboxes,
  teamOf,
} from './matching.ts';
import { parseMessage, UnreadableMessage, type Mailbox, type ParsedMessage } from './mime.ts';
import { mailLogQueue } from './receive.ts';

/** Messages one run logs; a fuller inbox sends the next run. */
const BATCH = 20;
const MAX_SUMMARY = 2000;
const FORWARD_SUBJECT = /^\s*(?:fwd?|fw)\s*:/i;

type Column<S, I = S> = { readonly __select__: S; readonly __insert__: I; readonly __update__: S };
type Generated<T> = Column<T, T | undefined>;

type Tables = {
  'app.tenant_module': { tenant_id: string; module: string; enabled: boolean };
  'crm.mail_log_address': { tenant_id: string; enabled: boolean };
  'crm.mail_inbox': {
    tenant_id: string;
    id: string;
    received_at: Date;
    message: Buffer | null;
    status: string;
    problem: string | null;
    logged_email_id: string | null;
    finished_at: Date | null;
  };
  'crm.logged_email': {
    tenant_id: string;
    id: Generated<string>;
    message_id: string | null;
    logged_by: string;
    source: Generated<string>;
    direction: string;
    subject: string;
    sent_at: Date;
    from_name: string | null;
    from_address: string;
    to_addresses: string[];
    cc_addresses: string[];
    body: string;
    body_cut: boolean;
  };
  'crm.logged_email_party': { tenant_id: string; email_id: string; party_id: string; role: string };
  'crm.logged_email_record': {
    tenant_id: string;
    email_id: string;
    entity_type: string;
    entity_id: string;
    matched_by: string;
  };
  'crm.logged_email_file': {
    tenant_id: string;
    email_id: string;
    position: number;
    name: string;
    file_id: string | null;
    refusal: string | null;
  };
  'crm.interaction': {
    tenant_id: string;
    id: Generated<string>;
    party_id: string;
    kind: string;
    occurred_at: Date;
    source_module: string;
    summary: string;
    recorded_by: string;
    logged_email_id: string;
  };
};

const tablesOf = (trx: Transaction<unknown>) => trx.$extendTables<Tables>();

type Problem = 'not_a_member' | 'unreadable' | 'nobody_matched' | 'logging_off';
type Outcome =
  | { readonly status: 'logged' | 'repeated'; readonly emailId: string }
  | { readonly status: 'refused'; readonly problem: Problem };

export interface MailLogJobDependencies {
  /** The worker's file service, which stores each attachment as an upload is stored. */
  readonly files: FileService;
  /** The domain logging addresses are on, so those addresses are never matched as people. */
  readonly domain: string | undefined;
}

export function mailLogJob(deps: MailLogJobDependencies): ModuleJob {
  return {
    queue: mailLogQueue,
    handler: async (trx, job) => {
      const payload = mailLogQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      // Read as app_worker, before the role changes.
      const crm = await tablesOf(trx)
        .selectFrom('app.tenant_module')
        .select('enabled')
        .where('module', '=', 'crm')
        .executeTakeFirst();
      const more = await asMailLogger(trx, (tx) =>
        logWaiting(tx, job, deps, crm?.enabled === true),
      );
      if (more) {
        await sendJob(
          trx,
          mailLogQueue,
          { slot: randomUUID() },
          { sender: job.context.sender, requestId: job.context.requestId, causingUserId: null },
        );
      }
    },
  };
}

/** Logs up to BATCH waiting messages; true when there may be more. */
async function logWaiting(
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  deps: MailLogJobDependencies,
  crmOn: boolean,
): Promise<boolean> {
  const db = tablesOf(trx);
  const address = await db.selectFrom('crm.mail_log_address').select('enabled').executeTakeFirst();
  const live = crmOn && address?.enabled === true;
  const waiting = await db
    .selectFrom('crm.mail_inbox')
    .select(['id', 'message', 'received_at'])
    .where('status', '=', 'waiting')
    .orderBy('received_at')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of waiting) {
    let outcome = { status: 'refused', problem: 'logging_off' } as Outcome;
    if (live && row.message !== null) {
      let failure: unknown;
      const done = await attempt(trx, async () => {
        try {
          outcome = await logOne(trx, job, deps, row.message ?? Buffer.alloc(0), row.received_at);
        } catch (error) {
          failure = error;
          throw error;
        }
      });
      if (!done) {
        // An outage is retried with the message still waiting; anything else is a message Fairfold cannot read.
        if (failure instanceof ApiError && failure.status === 503) throw failure;
        job.recordsFailure?.('unreadable', failure);
        outcome = { status: 'refused', problem: 'unreadable' };
      }
    }
    await db
      .updateTable('crm.mail_inbox')
      .set({
        message: null,
        status: outcome.status,
        problem: outcome.status === 'refused' ? outcome.problem : null,
        logged_email_id: outcome.status === 'refused' ? null : outcome.emailId,
        finished_at: new Date(),
      })
      .where('id', '=', row.id)
      .execute();
  }
  return waiting.length === BATCH;
}

async function logOne(
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  deps: MailLogJobDependencies,
  bytes: Uint8Array,
  receivedAt: Date,
): Promise<Outcome> {
  const db = tablesOf(trx);
  const records = matchingDb(trx);
  let parsed: ParsedMessage;
  try {
    parsed = parseMessage(bytes);
  } catch (error) {
    if (error instanceof UnreadableMessage) return { status: 'refused', problem: 'unreadable' };
    throw error;
  }
  if (parsed.from === null) return { status: 'refused', problem: 'unreadable' };
  const member = await memberFor(records, parsed.from.address);
  if (member === null) return { status: 'refused', problem: 'not_a_member' };

  const messageId = parsed.messageId === null ? null : plainLine(parsed.messageId, MAX_SUBJECT);
  if (messageId !== null && messageId !== '') {
    const first = await db
      .selectFrom('crm.logged_email')
      .select('id')
      .where('message_id', '=', messageId)
      // A copy somebody dropped says only what whoever made the file wrote, so it never stands in for this one.
      .where('source', '=', 'copied')
      .executeTakeFirst();
    if (first !== undefined) return { status: 'repeated', emailId: first.id };
  }

  const quoted = quotedMailboxes(parsed.text);
  const forwardedFrom = [...parsed.forwarded.slice(0, 1), ...quoted.from];
  const isForward = parsed.forwarded.length > 0 || FORWARD_SUBJECT.test(parsed.subject);
  const team = await teamOf(records);
  const outside = (mailbox: Mailbox) =>
    !team.addresses.has(mailbox.address) &&
    (deps.domain === undefined || !mailbox.address.endsWith(`@${deps.domain}`));

  const roles = addressesIn(parsed, { outside, passedOnFrom: isForward ? forwardedFrom : [] });
  const people = await peopleWith(records, roles, team);
  if (people.length === 0) return { status: 'refused', problem: 'nobody_matched' };
  const organisations = await organisationsOf(
    records,
    people.map((person) => person.id),
  );

  const sender = isForward ? (forwardedFrom.find(outside) ?? parsed.from) : parsed.from;
  const columns = loggedColumns(parsed, sender, receivedAt);
  const tenant = await db
    .selectFrom('crm.mail_log_address')
    .select('tenant_id')
    .executeTakeFirstOrThrow();
  const { id: emailId } = await db
    .insertInto('crm.logged_email')
    .values({
      tenant_id: tenant.tenant_id,
      logged_by: member,
      direction: isForward ? 'received' : 'sent',
      ...columns,
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  const parties = new Map<string, string>();
  for (const person of people) parties.set(person.id, person.role);
  for (const organisation of organisations) {
    if (!parties.has(organisation)) parties.set(organisation, 'organisation');
  }
  await db
    .insertInto('crm.logged_email_party')
    .values(
      [...parties].map(([partyId, role]) => ({
        tenant_id: tenant.tenant_id,
        email_id: emailId,
        party_id: partyId,
        role,
      })),
    )
    .execute();
  await db
    .insertInto('crm.interaction')
    .values(
      [...parties.keys()].map((partyId) => ({
        tenant_id: tenant.tenant_id,
        party_id: partyId,
        kind: 'email',
        occurred_at: columns.sent_at,
        source_module: 'crm',
        summary: plainLine(columns.subject, MAX_SUMMARY) || '(no subject)',
        recorded_by: member,
        logged_email_id: emailId,
      })),
    )
    .execute();

  const grants = await grantsNamed(records, parsed, [...parties.keys()]);
  if (grants.size > 0) {
    await db
      .insertInto('crm.logged_email_record')
      .values(
        [...grants].map(([id, matchedBy]) => ({
          tenant_id: tenant.tenant_id,
          email_id: emailId,
          entity_type: 'grants.application',
          entity_id: id,
          matched_by: matchedBy,
        })),
      )
      .execute();
  }
  const files = await storeAttachments(
    jobFiles(trx, job, deps.files, tenant.tenant_id, member),
    parsed,
  );
  if (files.length > 0) {
    await db
      .insertInto('crm.logged_email_file')
      .values(files.map((file) => ({ tenant_id: tenant.tenant_id, email_id: emailId, ...file })))
      .execute();
  }
  await recordAudit(trx, jobActor(job), {
    action: 'crm.logged_email.logged',
    entityId: emailId,
    changes: {
      'crm.logged_email.logged_by': { after: member },
      'crm.logged_email.direction': { after: isForward ? 'received' : 'sent' },
    },
  });
  return { status: 'logged', emailId };
}
