// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails logged against records (#212, ADR 0062): the console's side. The
// logging address is the server's mail domain with the tenant's own token,
// so a new token stops the old address working at once. The settings read
// shows counts and outcomes of the last 30 days, never a message. A logged
// email is read in full only on its own page, which writes
// `crm.logged_email.viewed` for each person it is about; lists write
// `crm.logged_email.listed` against the record they are for. The relay's
// route and the job that logs a message are the platform's
// (apps/api/src/email/inbound); nothing here reads a raw message.

import {
  crmReadAudits,
  mailLogProblems,
  type LoggedEmail,
  type LoggedEmailGrants,
  type LoggedEmailPage,
  type LoggedEmailQuery,
  type LoggedEmailSummary,
  type MailLogChange,
  type MailLogProblem,
  type MailLogSettings,
} from '../contracts/index.ts';
import {
  iso,
  nextCursor,
  PAGE,
  readCursor,
  type Args,
  type CrmDependencies,
  type Tx,
} from './context.ts';

type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type Tables = {
  'crm.mail_log_address': {
    tenant_id: string;
    id: Generated<string>;
    token: string;
    enabled: Generated<boolean>;
    created_by: string;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'crm.mail_inbox': {
    tenant_id: string;
    id: string;
    received_at: Date;
    status: string;
    problem: string | null;
    logged_email_id: string | null;
  };
  'crm.logged_email': {
    tenant_id: string;
    id: string;
    logged_by: string;
    source: string;
    direction: string;
    subject: string;
    sent_at: Date;
    from_name: string | null;
    from_address: string;
    to_addresses: string[];
    cc_addresses: string[];
    body: string;
    body_cut: boolean;
    erased_at: Date | null;
    created_at: Date;
    grants_changed_at: Date | null;
  };
  'crm.logged_email_party': {
    tenant_id: string;
    email_id: string;
    party_id: string;
    role: string;
  };
  'crm.logged_email_record': {
    tenant_id: string;
    email_id: string;
    entity_type: string;
    entity_id: string;
    matched_by: string;
    added_by: string | null;
    added_at: Generated<Date>;
  };
  'crm.logged_email_file': {
    tenant_id: string;
    email_id: string;
    position: number;
    name: string;
    file_id: string | null;
    refusal: string | null;
  };
};

const mailDb = (tx: Tx) => tx.$extendTables<Tables>();

/** What the platform passes in for logged email. */
export interface MailLogDependencies {
  /** The server's logging domain and local part; undefined while it takes no logged email. */
  readonly address: { readonly domain: string; readonly localPart: string } | undefined;
  /** Each grant's label ("Organisation, Round"), by application id; an id not there is left out. */
  readonly grantLabels: (
    tx: Tx,
    applicationIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** A member's name, or null when there is none to show. */
  readonly memberName: (tx: Tx, membershipId: string) => Promise<string | null>;
}

/** The days the settings page counts over. */
const DAYS = 30;
const RECENT = 20;
const TOKEN_LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
const ERASED_NAME = 'Erased';

/** A new address token: 16 base32 letters, 80 random bits. */
export function newMailLogToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => TOKEN_LETTERS[byte & 31]).join('');
}

/** The full logging address for a token. */
export const mailLogAddress = (address: { domain: string; localPart: string }, token: string) =>
  `${address.localPart}+${token}@${address.domain}`;

type EmailRow = Pick<
  Tables['crm.logged_email'],
  'id' | 'subject' | 'sent_at' | 'direction' | 'from_name' | 'from_address' | 'erased_at'
>;

function toSummary(row: EmailRow, attachments: number): LoggedEmailSummary {
  return {
    id: row.id,
    subject: row.subject,
    sentAt: iso(row.sent_at),
    direction: row.direction as LoggedEmailSummary['direction'],
    from: { name: row.from_name, address: row.from_address },
    attachments,
    erased: row.erased_at !== null,
  };
}

export function mailLogHandlers(deps: CrmDependencies, mail: MailLogDependencies) {
  async function settings(tx: Tx): Promise<MailLogSettings> {
    const db = mailDb(tx);
    const row = await db
      .selectFrom('crm.mail_log_address')
      .select(['token', 'enabled', 'updated_at'])
      .executeTakeFirst();
    const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000);
    const counts = await db
      .selectFrom('crm.mail_inbox')
      .select((eb) => ['status', 'problem', eb.fn.countAll<string>().as('count')])
      .where('received_at', '>=', since)
      .groupBy(['status', 'problem'])
      .execute();
    const count = (status: string, problem: string | null = null) =>
      Number(
        counts.find((entry) => entry.status === status && entry.problem === problem)?.count ?? 0,
      );
    const recent = await db
      .selectFrom('crm.mail_inbox')
      .select(['received_at', 'status', 'problem', 'logged_email_id'])
      .orderBy('received_at', 'desc')
      .orderBy('id', 'desc')
      .limit(RECENT)
      .execute();
    return {
      available: mail.address !== undefined,
      address:
        mail.address === undefined || row === undefined
          ? null
          : mailLogAddress(mail.address, row.token),
      enabled: row?.enabled ?? false,
      updatedAt: row === undefined ? null : iso(row.updated_at),
      lastDays: {
        logged: count('logged'),
        repeated: count('repeated'),
        waiting: count('waiting'),
        refused: Object.fromEntries(
          mailLogProblems.map((problem) => [problem, count('refused', problem)]),
        ) as Record<MailLogProblem, number>,
      },
      recent: recent.map((entry) => ({
        receivedAt: iso(entry.received_at),
        status: entry.status as MailLogSettings['recent'][number]['status'],
        problem: entry.problem as MailLogProblem | null,
        emailId: entry.logged_email_id,
      })),
    };
  }

  async function getMailLog({ tx }: Args<unknown>): Promise<MailLogSettings> {
    return settings(tx);
  }

  async function changeMailLog({
    tx,
    context,
    input,
  }: Args<{ body: MailLogChange }>): Promise<MailLogSettings> {
    if (mail.address === undefined) {
      throw deps.refuse(
        409,
        'This server does not take logged email yet. Ask whoever runs Fairfold to set up the mail relay.',
      );
    }
    const { enabled, newAddress } = input.body;
    const db = mailDb(tx);
    const before = await db
      .selectFrom('crm.mail_log_address')
      .select(['id', 'enabled'])
      .forUpdate()
      .executeTakeFirst();
    const member = context.membership.id;
    let id: string;
    if (before === undefined) {
      const made = await db
        .insertInto('crm.mail_log_address')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          token: newMailLogToken(),
          enabled,
          created_by: member,
          updated_by: member,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      id = made.id;
    } else {
      id = before.id;
      if (before.enabled === enabled && !newAddress) return settings(tx);
      await db
        .updateTable('crm.mail_log_address')
        .set({ enabled, updated_by: member, ...(newAddress ? { token: newMailLogToken() } : {}) })
        .where('id', '=', id)
        .execute();
    }
    await context.audit.record({
      action: 'crm.mail_log.changed',
      entityId: id,
      changes: {
        'crm.mail_log_address.enabled': { before: before?.enabled ?? null, after: enabled },
        ...(before === undefined || newAddress ? { 'crm.mail_log_address.token': {} } : {}),
      },
    });
    return settings(tx);
  }

  async function attachmentCounts(
    tx: Tx,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await mailDb(tx)
      .selectFrom('crm.logged_email_file')
      .select((eb) => ['email_id', eb.fn.countAll<string>().as('count')])
      .where('email_id', 'in', ids)
      .where('file_id', 'is not', null)
      .groupBy('email_id')
      .execute();
    return new Map(rows.map((row) => [row.email_id, Number(row.count)]));
  }

  async function emailPage(
    tx: Tx,
    offset: number,
    among: { readonly party: string } | { readonly application: string },
  ): Promise<LoggedEmailPage> {
    const db = mailDb(tx);
    const rows = await db
      .selectFrom('crm.logged_email as e')
      .select([
        'e.id',
        'e.subject',
        'e.sent_at',
        'e.direction',
        'e.from_name',
        'e.from_address',
        'e.erased_at',
      ])
      .where('e.id', 'in', (eb) =>
        'party' in among
          ? eb
              .selectFrom('crm.logged_email_party')
              .select('email_id')
              .where('party_id', '=', among.party)
          : eb
              .selectFrom('crm.logged_email_record')
              .select('email_id')
              .where('entity_type', '=', 'grants.application')
              .where('entity_id', '=', among.application),
      )
      .orderBy('e.sent_at', 'desc')
      .orderBy('e.id', 'desc')
      .limit(PAGE + 1)
      .offset(offset)
      .execute();
    const page = rows.slice(0, PAGE);
    const counts = await attachmentCounts(
      tx,
      page.map((row) => row.id),
    );
    return {
      emails: page.map((row) => toSummary(row, counts.get(row.id) ?? 0)),
      nextCursor: nextCursor(offset, rows.length),
    };
  }

  async function listPartyEmails({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string }; query: LoggedEmailQuery }>): Promise<LoggedEmailPage> {
    const { partyId } = input.params;
    const offset = readCursor(input.query.cursor, deps);
    const [found] = await deps.parties.facts(tx, [partyId]);
    if (found === undefined) throw deps.notFound();
    await context.audit.read({
      action: crmReadAudits.listPartyEmails,
      entityId: partyId,
      subjectPartyId: partyId,
    });
    return emailPage(tx, offset, { party: partyId });
  }

  async function listGrantEmails({
    tx,
    context,
    input,
  }: Args<{
    params: { applicationId: string };
    query: LoggedEmailQuery;
  }>): Promise<LoggedEmailPage> {
    const { applicationId } = input.params;
    const offset = readCursor(input.query.cursor, deps);
    if (!(await mail.grantLabels(tx, [applicationId])).has(applicationId)) throw deps.notFound();
    await context.audit.read({ action: crmReadAudits.listGrantEmails, entityId: applicationId });
    return emailPage(tx, offset, { application: applicationId });
  }

  /** The email whole, as it reads now; null when it is not in the tenant. */
  async function readEmail(tx: Tx, emailId: string): Promise<LoggedEmail | null> {
    const db = mailDb(tx);
    const row = await db
      .selectFrom('crm.logged_email')
      .selectAll()
      .where('id', '=', emailId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const erased = row.erased_at !== null;
    const files = erased
      ? []
      : await db
          .selectFrom('crm.logged_email_file')
          .select(['position', 'name', 'file_id', 'refusal'])
          .where('email_id', '=', emailId)
          .orderBy('position')
          .execute();
    const links = await db
      .selectFrom('crm.logged_email_party')
      .select(['party_id', 'role'])
      .where('email_id', '=', emailId)
      .execute();
    const ids = links.map((link) => link.party_id);
    const found =
      ids.length === 0
        ? []
        : await deps.parties.search(tx, {
            term: '',
            kinds: ['organisation', 'person'],
            statuses: ['active', 'archived', 'merged', 'erased'],
            among: ids,
            limit: ids.length,
          });
    const byId = new Map(found.map((party) => [party.id, party]));
    const records = await db
      .selectFrom('crm.logged_email_record')
      .select(['entity_id', 'matched_by'])
      .where('email_id', '=', emailId)
      .where('entity_type', '=', 'grants.application')
      .orderBy('added_at')
      .execute();
    const labels = await mail.grantLabels(
      tx,
      records.map((record) => record.entity_id),
    );
    const order = { from: 0, to: 1, cc: 2, chosen: 3, organisation: 4 } as Record<string, number>;
    return {
      ...toSummary(row, files.filter((file) => file.file_id !== null).length),
      to: row.to_addresses,
      cc: row.cc_addresses,
      body: row.body,
      bodyCut: row.body_cut,
      source: row.source as LoggedEmail['source'],
      loggedBy: { id: row.logged_by, name: await mail.memberName(tx, row.logged_by) },
      loggedAt: iso(row.created_at),
      files: files.map((file) => ({
        position: file.position,
        name: file.name,
        fileId: file.file_id,
        refusal: file.refusal as LoggedEmail['files'][number]['refusal'],
      })),
      parties: links
        .flatMap((link) => {
          const party = byId.get(link.party_id);
          if (party === undefined) return [];
          return [
            {
              id: party.mergedInto ?? party.id,
              kind: party.kind,
              name: party.status === 'erased' ? ERASED_NAME : party.label,
              role: link.role as LoggedEmail['parties'][number]['role'],
            },
          ];
        })
        .sort(
          (a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || a.name.localeCompare(b.name),
        ),
      grants: records.map((record) => ({
        applicationId: record.entity_id,
        label: labels.get(record.entity_id) ?? null,
        matchedBy: record.matched_by as LoggedEmail['grants'][number]['matchedBy'],
      })),
      grantsUpdatedAt: iso(row.grants_changed_at ?? row.created_at),
    };
  }

  /** Writes a read event for the email and one for each person it is about. */
  async function auditView(context: Args<unknown>['context'], email: LoggedEmail) {
    await context.audit.read({ action: crmReadAudits.getLoggedEmail, entityId: email.id });
    for (const party of email.parties.filter(({ kind }) => kind === 'person')) {
      await context.audit.read({
        action: crmReadAudits.getLoggedEmail,
        entityId: email.id,
        subjectPartyId: party.id,
      });
    }
  }

  async function getLoggedEmail({
    tx,
    context,
    input,
  }: Args<{ params: { emailId: string } }>): Promise<LoggedEmail> {
    const email = await readEmail(tx, input.params.emailId);
    if (email === null) throw deps.notFound();
    await auditView(context, email);
    return email;
  }

  async function setLoggedEmailGrants({
    tx,
    context,
    input,
  }: Args<{ params: { emailId: string }; body: LoggedEmailGrants }>): Promise<LoggedEmail> {
    const { emailId } = input.params;
    const wanted = input.body.applicationIds;
    const db = mailDb(tx);
    const email = await db
      .selectFrom('crm.logged_email')
      .select(['id', 'erased_at'])
      .where('id', '=', emailId)
      .executeTakeFirst();
    if (email === undefined) throw deps.notFound();
    const labels = await mail.grantLabels(tx, wanted);
    if (wanted.some((id) => !labels.has(id))) {
      throw deps.refuse(400, 'One of these grants could not be found. Choose the grants again.');
    }
    const current = await db
      .selectFrom('crm.logged_email_record')
      .select('entity_id')
      .where('email_id', '=', emailId)
      .where('entity_type', '=', 'grants.application')
      .execute();
    const had = current.map((row) => row.entity_id);
    const removed = had.filter((id) => !wanted.includes(id));
    const added = wanted.filter((id) => !had.includes(id));
    if (removed.length > 0) {
      await db
        .deleteFrom('crm.logged_email_record')
        .where('email_id', '=', emailId)
        .where('entity_type', '=', 'grants.application')
        .where('entity_id', 'in', removed)
        .execute();
    }
    if (added.length > 0) {
      await db
        .insertInto('crm.logged_email_record')
        .values(
          added.map((id) => ({
            tenant_id: context.session.tenant,
            email_id: emailId,
            entity_type: 'grants.application',
            entity_id: id,
            matched_by: 'staff',
            added_by: context.membership.id,
          })),
        )
        .execute();
    }
    if (removed.length > 0 || added.length > 0) {
      // On the email, since taking a grant off leaves nothing behind to say when.
      await db
        .updateTable('crm.logged_email')
        .set((eb) => ({ grants_changed_at: eb.fn<Date>('now') }))
        .where('id', '=', emailId)
        .execute();
      await context.audit.record({
        action: 'crm.logged_email.grants_changed',
        entityId: emailId,
        changes: {
          'crm.logged_email_record.entity_id': { before: had, after: wanted },
        },
      });
    }
    const read = await readEmail(tx, emailId);
    if (read === null) throw deps.notFound();
    await auditView(context, read);
    return read;
  }

  /** Whether the file is a stored attachment of the email, which is not erased. */
  async function loggedEmailFile(tx: Tx, emailId: string, fileId: string): Promise<boolean> {
    const row = await mailDb(tx)
      .selectFrom('crm.logged_email_file as f')
      .innerJoin('crm.logged_email as e', 'e.id', 'f.email_id')
      .select('f.file_id')
      .where('f.email_id', '=', emailId)
      .where('f.file_id', '=', fileId)
      .where('e.erased_at', 'is', null)
      .executeTakeFirst();
    return row !== undefined;
  }

  return {
    readEmail,
    auditView,
    getMailLog,
    changeMailLog,
    listPartyEmails,
    listGrantEmails,
    getLoggedEmail,
    setLoggedEmailGrants,
    loggedEmailFile,
  };
}
