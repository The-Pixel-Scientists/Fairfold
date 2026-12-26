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
import { fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { shippedConsoleRoleSchema } from '@pixel-scientists/domain/platform/team';
import { randomUUID } from 'node:crypto';

import { recordAudit } from '../../audit/writer.ts';
import type { FileService } from '../../platform/files/index.ts';
import { ApiError } from '../../problems.ts';
import { jobActor } from '../../worker/job-actor.ts';
import type { ModuleJob } from '../../worker/registry.ts';
import {
  parseMessage,
  readMailboxes,
  UnreadableMessage,
  type Mailbox,
  type ParsedMessage,
} from './mime.ts';
import { mailLogQueue } from './receive.ts';

/** Messages one run logs; a fuller inbox sends the next run. */
const BATCH = 20;
/** Attachments stored from one email; the rest are listed as too many. */
const MAX_STORED = 20;
const MAX_ADDRESSES = 200;
const MAX_BODY = 200_000;
const MAX_SUBJECT = 998;
const MAX_SUMMARY = 2000;

type Column<S, I = S> = { readonly __select__: S; readonly __insert__: I; readonly __update__: S };
type Generated<T> = Column<T, T | undefined>;

type Tables = {
  'app.tenant_module': { tenant_id: string; module: string; enabled: boolean };
  'app.membership': {
    tenant_id: string;
    id: string;
    user_id: string;
    roles: string[];
    status: string;
  };
  'app.file': { id: string; linked_at: Date | null };
  'party.party': { tenant_id: string; id: string; kind: string; status: string };
  'party.person': { tenant_id: string; id: string; email: string | null; user_id: string | null };
  'party.relationship': {
    tenant_id: string;
    subject_id: string;
    object_id: string;
    type: string;
    ends_on: string | null;
  };
  'grants.application': {
    tenant_id: string;
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    external_reference: string | null;
  };
  'grants.decision': {
    tenant_id: string;
    application_id: string;
    outcome: string;
    released_at: Date | null;
  };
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

type Db = ReturnType<typeof tablesOf>;
const tablesOf = (trx: Transaction<unknown>) => trx.$extendTables<Tables>();

type Problem = 'not_a_member' | 'unreadable' | 'nobody_matched' | 'logging_off';
type Outcome =
  | { readonly status: 'logged' | 'repeated'; readonly emailId: string }
  | { readonly status: 'refused'; readonly problem: Problem };

const SHIPPED_ROLES: readonly string[] = shippedConsoleRoleSchema.options;
const holdsConsoleRole = (roles: readonly string[]) =>
  roles.some((role) => SHIPPED_ROLES.includes(role) || role.startsWith('custom_'));

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const FORWARD_SUBJECT = /^\s*(?:fwd?|fw)\s*:/i;
/** "From:", "To:" and "Cc:" lines a mail program writes above a message it forwards or quotes. */
const QUOTED_HEADER = /^[ \t>]*(from|to|cc)[ \t]*:[ \t]*(.+)$/gim;

/** One line of plain text the database's text checks take: no control or format characters, trimmed. */
export function plainLine(value: string, max: number): string {
  const line = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  // Code points, as the database's length checks count them.
  return Array.from(line).slice(0, max).join('').trim();
}

/** Text the database keeps: no NUL, cut to `max` characters. */
function storable(value: string, max: number): { text: string; cut: boolean } {
  const text = value.replaceAll('\u0000', '');
  const chars = Array.from(text);
  return chars.length <= max
    ? { text, cut: false }
    : { text: chars.slice(0, max).join(''), cut: true };
}

/** The mailboxes in "From:", "To:" and "Cc:" lines of the text, by the role their line names. */
export function quotedMailboxes(text: string): { from: Mailbox[]; others: Mailbox[] } {
  const from: Mailbox[] = [];
  const others: Mailbox[] = [];
  for (const match of text.slice(0, MAX_BODY).matchAll(QUOTED_HEADER)) {
    const [, field = '', value = ''] = match;
    // Outlook writes "From: Name <a@b>" and also "From: Name [mailto:a@b]".
    const found = readMailboxes(value.replace(/\[mailto:([^\]\s]+)\]/gi, '<$1>'));
    (field.toLowerCase() === 'from' ? from : others).push(...found);
  }
  return { from, others };
}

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

/** The membership of the team member who sent from `address`, or null. */
async function memberFor(db: Db, address: string): Promise<string | null> {
  const rows = await db
    .selectFrom('party.person as p')
    .innerJoin('app.membership as m', 'm.user_id', 'p.user_id')
    .select(['m.id', 'm.roles'])
    .where((eb) => eb(eb.fn('lower', ['p.email']), '=', address))
    .where('m.status', '=', 'active')
    .execute();
  return rows.find((row) => holdsConsoleRole(row.roles))?.id ?? null;
}

/** The lower-case addresses of every member of the team with an account, so they are never matched as contacts. */
async function teamAddresses(db: Db): Promise<Set<string>> {
  const rows = await db
    .selectFrom('party.person as p')
    .innerJoin('app.membership as m', 'm.user_id', 'p.user_id')
    .select(['p.email', 'm.roles'])
    .where('m.status', '<>', 'removed')
    .execute();
  return new Set(
    rows.flatMap((row) =>
      row.email !== null && holdsConsoleRole(row.roles) ? [row.email.toLowerCase()] : [],
    ),
  );
}

async function logOne(
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  deps: MailLogJobDependencies,
  bytes: Uint8Array,
  receivedAt: Date,
): Promise<Outcome> {
  const db = tablesOf(trx);
  let parsed: ParsedMessage;
  try {
    parsed = parseMessage(bytes);
  } catch (error) {
    if (error instanceof UnreadableMessage) return { status: 'refused', problem: 'unreadable' };
    throw error;
  }
  if (parsed.from === null) return { status: 'refused', problem: 'unreadable' };
  const member = await memberFor(db, parsed.from.address);
  if (member === null) return { status: 'refused', problem: 'not_a_member' };

  const messageId = parsed.messageId === null ? null : plainLine(parsed.messageId, MAX_SUBJECT);
  if (messageId !== null && messageId !== '') {
    const first = await db
      .selectFrom('crm.logged_email')
      .select('id')
      .where('message_id', '=', messageId)
      .executeTakeFirst();
    if (first !== undefined) return { status: 'repeated', emailId: first.id };
  }

  const quoted = quotedMailboxes(parsed.text);
  const forwardedFrom = [...parsed.forwarded.slice(0, 1), ...quoted.from];
  const isForward = parsed.forwarded.length > 0 || FORWARD_SUBJECT.test(parsed.subject);
  const team = await teamAddresses(db);
  const outside = (mailbox: Mailbox) =>
    !team.has(mailbox.address) &&
    (deps.domain === undefined || !mailbox.address.endsWith(`@${deps.domain}`));

  // Each outside address with the first role it was named in.
  const roles = new Map<string, 'from' | 'to' | 'cc'>();
  const add = (mailboxes: readonly Mailbox[], role: 'from' | 'to' | 'cc') => {
    for (const mailbox of mailboxes.filter(outside)) {
      if (!roles.has(mailbox.address)) roles.set(mailbox.address, role);
    }
  };
  add([parsed.from], 'from');
  add(isForward ? forwardedFrom : [], 'from');
  add(parsed.to, 'to');
  add(parsed.cc, 'cc');
  add(parsed.forwarded, 'cc');
  add([...quoted.from, ...quoted.others], 'cc');
  const addresses = [...roles.keys()].slice(0, 500);
  const people =
    addresses.length === 0
      ? []
      : await db
          .selectFrom('party.person as p')
          .innerJoin('party.party as pp', 'pp.id', 'p.id')
          .select(['p.id', 'p.email'])
          .where((eb) => eb(eb.fn('lower', ['p.email']), 'in', addresses))
          .where('pp.status', 'in', ['active', 'archived'])
          .execute();
  if (people.length === 0) return { status: 'refused', problem: 'nobody_matched' };
  const today = new Date().toISOString().slice(0, 10);
  const organisations = await db
    .selectFrom('party.relationship as r')
    .innerJoin('party.party as o', 'o.id', 'r.object_id')
    .select('r.object_id')
    .distinct()
    .where('r.type', '=', 'contact_for')
    .where(
      'r.subject_id',
      'in',
      people.map((person) => person.id),
    )
    .where((eb) => eb.or([eb('r.ends_on', 'is', null), eb('r.ends_on', '>=', today)]))
    .where('o.status', 'in', ['active', 'archived'])
    .execute();

  const sender = isForward ? (forwardedFrom.find(outside) ?? parsed.from) : parsed.from;
  const body = storable(parsed.text, MAX_BODY);
  const subject = plainLine(parsed.subject, MAX_SUBJECT);
  const listed = (mailboxes: readonly Mailbox[]) =>
    mailboxes.slice(0, MAX_ADDRESSES).map((mailbox) => mailbox.address);
  const sentAt = parsed.date ?? receivedAt;
  const tenant = await db
    .selectFrom('crm.mail_log_address')
    .select('tenant_id')
    .executeTakeFirstOrThrow();
  const { id: emailId } = await db
    .insertInto('crm.logged_email')
    .values({
      tenant_id: tenant.tenant_id,
      message_id: messageId === '' ? null : messageId,
      logged_by: member,
      direction: isForward ? 'received' : 'sent',
      subject,
      sent_at: sentAt,
      from_name: sender.name === null ? null : plainLine(sender.name, 200) || null,
      from_address: sender.address.slice(0, 320),
      to_addresses: listed(parsed.to),
      cc_addresses: listed(parsed.cc),
      body: body.text,
      body_cut: body.cut,
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  const parties = new Map<string, string>();
  for (const person of people) {
    parties.set(person.id, roles.get(person.email?.toLowerCase() ?? '') ?? 'cc');
  }
  for (const { object_id } of organisations) {
    if (!parties.has(object_id)) parties.set(object_id, 'organisation');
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
        occurred_at: sentAt,
        source_module: 'crm',
        summary: plainLine(subject, MAX_SUMMARY) || '(no subject)',
        recorded_by: member,
        logged_email_id: emailId,
      })),
    )
    .execute();

  await matchGrants(db, tenant.tenant_id, emailId, `${parsed.subject}\n${parsed.text}`, [
    ...parties.keys(),
  ]);
  await storeAttachments(trx, job, deps, tenant.tenant_id, member, emailId, parsed);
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

/** Attaches the grants the email names, or else the one awarded grant of those it is about. */
async function matchGrants(
  db: Db,
  tenant: string,
  emailId: string,
  text: string,
  partyIds: readonly string[],
): Promise<void> {
  const found = new Map<string, 'link' | 'reference' | 'only_grant'>();
  const ids = [
    ...new Set([...text.slice(0, MAX_BODY).matchAll(UUID)].map(([id]) => id.toLowerCase())),
  ];
  if (ids.length > 0) {
    const linked = await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', 'in', ids.slice(0, 100))
      .execute();
    for (const { id } of linked) found.set(id, 'link');
  }
  const referenced = await db
    .selectFrom('grants.application')
    .select('id')
    .where('external_reference', 'is not', null)
    .where((eb) => eb(eb.fn('char_length', ['external_reference']), '>=', 4))
    .where((eb) =>
      eb(eb.fn('strpos', [eb.val(text.slice(0, MAX_BODY)), eb.ref('external_reference')]), '>', 0),
    )
    .limit(20)
    .execute();
  for (const { id } of referenced) if (!found.has(id)) found.set(id, 'reference');
  if (found.size === 0 && partyIds.length > 0) {
    const awarded = await db
      .selectFrom('grants.application as a')
      .innerJoin('grants.decision as d', 'd.application_id', 'a.id')
      .select('a.id')
      .distinct()
      .where('d.outcome', '=', 'accepted')
      .where('d.released_at', 'is not', null)
      .where((eb) =>
        eb.or([
          eb('a.organisation_id', 'in', partyIds),
          eb.and([
            eb('a.organisation_id', 'is', null),
            eb('a.applicant_person_id', 'in', partyIds),
          ]),
        ]),
      )
      .limit(2)
      .execute();
    if (awarded.length === 1 && awarded[0] !== undefined) found.set(awarded[0].id, 'only_grant');
  }
  if (found.size === 0) return;
  await db
    .insertInto('crm.logged_email_record')
    .values(
      [...found].slice(0, 20).map(([id, matchedBy]) => ({
        tenant_id: tenant,
        email_id: emailId,
        entity_type: 'grants.application',
        entity_id: id,
        matched_by: matchedBy,
      })),
    )
    .execute();
}

/** Stores each attachment as an upload is stored, scanned first, and lists every one. */
async function storeAttachments(
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  deps: MailLogJobDependencies,
  tenant: string,
  member: string,
  emailId: string,
  parsed: ParsedMessage,
): Promise<void> {
  const db = tablesOf(trx);
  const files = deps.files({
    tx: trx,
    tenant,
    membershipId: member,
    audit: {
      record: (event) => recordAudit(trx, jobActor(job), event),
      read: (event) => recordAudit(trx, jobActor(job), event),
    },
    afterCommit: () => undefined,
  });
  const rows: Tables['crm.logged_email_file'][] = [];
  for (const [position, attachment] of parsed.attachments.entries()) {
    const name = plainLine(attachment.name, 255) || `attachment-${position + 1}`;
    const listed = { tenant_id: tenant, email_id: emailId, position, name };
    if (position >= MAX_STORED) {
      rows.push({ ...listed, file_id: null, refusal: 'too_many' });
      continue;
    }
    let stored;
    try {
      stored = await files.store({
        name,
        bytes: attachment.bytes,
        allowedTypes: fileTypes,
        maxBytes: MAX_FILE_BYTES,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        // With no scanner (ADR 0094) the email is still filed, and lists what came with it.
        const refusal = error.reason === 'scanner_off' ? 'not_checked' : 'bad_file_name';
        rows.push({ ...listed, file_id: null, refusal });
        continue;
      }
      throw error;
    }
    if ('refusal' in stored) {
      // A busy scanner is a scan that did not happen.
      const refusal = stored.refusal === 'scanner_busy' ? 'not_checked' : stored.refusal;
      rows.push({ ...listed, file_id: null, refusal });
      continue;
    }
    await db
      .updateTable('app.file')
      .set({ linked_at: new Date() })
      .where('id', '=', stored.file.id)
      .execute();
    rows.push({ ...listed, file_id: stored.file.id, refusal: null });
  }
  if (rows.length > 0) await db.insertInto('crm.logged_email_file').values(rows).execute();
}
