// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An email a member drops onto a record or a grant (ADR 0110). The platform
// reads the file and says who it is between; this suggests the records, and
// files the email where the member says. It goes with the emails copied to
// the logging address (ADR 0062) and is read, erased and exported as they
// are, marked as dropped. It is always on somebody's record: a grant brings
// its applicant, so erasure and subject access reach every one. The same
// email dropped again, by its Message-ID, gains the records it lacks and is
// not kept twice.

import {
  splitIds,
  type EmailPreview,
  type FileEmailQuery,
  type LoggedEmail,
} from '../contracts/index.ts';
import { crmDb, iso, type CrmContext, type CrmDependencies, type Tx } from './context.ts';
import type { mailLogHandlers } from './mail-log.ts';

/** An attachment as the email's list of files keeps it: stored, or refused. */
export interface FiledAttachment {
  readonly position: number;
  readonly name: string;
  readonly file_id: string | null;
  readonly refusal: string | null;
}

/** An email read from a file, in the shape crm.logged_email keeps it. */
export interface ReadEmail {
  readonly columns: {
    readonly message_id: string | null;
    readonly subject: string;
    readonly sent_at: Date;
    readonly from_name: string | null;
    readonly from_address: string;
    readonly to_addresses: string[];
    readonly cc_addresses: string[];
    readonly body: string;
    readonly body_cut: boolean;
  };
  /** Whether the email says when it was sent; `sent_at` is now where it does not. */
  readonly dated: boolean;
  readonly sentByTeam: boolean;
  readonly files: readonly { readonly name: string; readonly bytes: number }[];
  readonly people: readonly { readonly id: string; readonly role: 'from' | 'to' | 'cc' }[];
  readonly organisations: readonly string[];
  readonly grants: ReadonlyMap<string, 'link' | 'reference' | 'only_grant'>;
  readonly notInRecords: readonly string[];
  /** Checks and stores what came attached, in the request's transaction. */
  store(): Promise<readonly FiledAttachment[]>;
}

export interface DroppedEmailDependencies<Context> {
  /** Reads the file, or throws a refusal that says what to do. */
  readonly read: (tx: Tx, context: Context, bytes: Uint8Array) => Promise<ReadEmail>;
  /** The party each submitted application is from, by its id; any other id is left out. */
  readonly applicants: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  readonly grantLabels: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
}

type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type Tables = {
  'crm.logged_email': {
    tenant_id: string;
    id: Generated<string>;
    logged_by: string;
    direction: string;
    source: string;
  } & { -readonly [K in keyof ReadEmail['columns']]: ReadEmail['columns'][K] };
  'crm.logged_email_file': {
    tenant_id: string;
    email_id: string;
  } & { -readonly [K in keyof FiledAttachment]: FiledAttachment[K] };
  'crm.logged_email_record': {
    tenant_id: string;
    email_id: string;
    entity_type: string;
    entity_id: string;
    matched_by: string;
    added_by: string | null;
  };
};

/** crm.interaction as a logged email's own rows are written. */
type TimelineTables = {
  'crm.interaction': {
    tenant_id: string;
    party_id: string;
    kind: string;
    occurred_at: Date;
    source_module: string;
    summary: string;
    recorded_by: string;
    logged_email_id: string;
  };
};

const GRANT = 'grants.application';
const MAX_SUMMARY = 2000;

export function droppedEmailHandlers<Context extends CrmContext>(
  deps: CrmDependencies,
  mailing: Pick<ReturnType<typeof mailLogHandlers>, 'readEmail' | 'auditView'>,
  dropped: DroppedEmailDependencies<Context>,
) {
  type Drop<I> = { readonly tx: Tx; readonly context: Context; readonly input: I };
  type File = { readonly body: { readonly bytes: Uint8Array } };

  const emails = (tx: Tx) => crmDb(tx).$extendTables<Tables>();

  /** The same email, by its Message-ID, where it is filed already. */
  async function filed(tx: Tx, email: ReadEmail): Promise<string | null> {
    if (email.columns.message_id === null) return null;
    const row = await emails(tx)
      .selectFrom('crm.logged_email')
      .select('id')
      .where('message_id', '=', email.columns.message_id)
      .executeTakeFirst();
    return row?.id ?? null;
  }

  async function readDroppedEmail({ tx, context, input }: Drop<File>): Promise<EmailPreview> {
    const email = await dropped.read(tx, context, input.body.bytes);
    const roles = new Map<string, EmailPreview['parties'][number]['role']>([
      ...email.organisations.map((id) => [id, 'organisation'] as const),
      ...email.people.map(({ id, role }) => [id, role] as const),
    ]);
    const found =
      roles.size === 0
        ? []
        : await deps.parties.search(tx, {
            term: '',
            kinds: ['organisation', 'person'],
            statuses: ['active', 'archived'],
            among: [...roles.keys()],
            limit: roles.size,
          });
    for (const person of found.filter(({ kind }) => kind === 'person')) {
      await context.audit.read({
        action: 'crm.party.found',
        entityId: person.id,
        subjectPartyId: person.id,
      });
    }
    // An application nobody has sent yet is never shown to the team, so it is not suggested.
    const sent = await dropped.applicants(tx, [...email.grants.keys()]);
    const labels = await dropped.grantLabels(tx, [...sent.keys()]);
    const { columns } = email;
    return {
      subject: columns.subject,
      sentAt: email.dated ? iso(columns.sent_at) : null,
      direction: email.sentByTeam ? 'sent' : 'received',
      from: { name: columns.from_name, address: columns.from_address },
      to: columns.to_addresses,
      cc: columns.cc_addresses,
      body: columns.body,
      bodyCut: columns.body_cut,
      files: email.files.map(({ name, bytes }) => ({ name, bytes })),
      parties: found.map(({ id, kind, label }) => ({
        id,
        kind,
        name: label,
        role: roles.get(id) ?? 'cc',
      })),
      grants: [...email.grants].flatMap(([applicationId, matchedBy]) => {
        const label = labels.get(applicationId);
        return label === undefined ? [] : [{ applicationId, label, matchedBy }];
      }),
      notInRecords: [...email.notInRecords],
      filedAs: await filed(tx, email),
    };
  }

  /** The records chosen, with each grant's applicant, and how each is in the email. */
  async function chosen(tx: Tx, email: ReadEmail, query: FileEmailQuery) {
    const applicationIds = splitIds(query.applicationIds);
    const applicants = await dropped.applicants(tx, applicationIds);
    const partyIds = [...new Set([...splitIds(query.partyIds), ...applicants.values()])];
    const facts = await deps.parties.facts(tx, partyIds);
    const usable = facts.filter(({ status }) => status === 'active' || status === 'archived');
    if (applicants.size < applicationIds.length || usable.length < partyIds.length) {
      throw deps.refuse(
        400,
        'One of the records you chose is no longer there. Drop the email again and choose from what it suggests.',
      );
    }
    const inIt = new Map(email.people.map(({ id, role }) => [id, role] as const));
    return {
      applicationIds,
      parties: usable.map(({ id, kind }) => ({
        id,
        role: inIt.get(id) ?? (kind === 'organisation' ? 'organisation' : 'chosen'),
      })),
    };
  }

  async function fileDroppedEmail({
    tx,
    context,
    input,
  }: Drop<File & { readonly query: FileEmailQuery }>): Promise<LoggedEmail> {
    const email = await dropped.read(tx, context, input.body.bytes);
    const { applicationIds, parties } = await chosen(tx, email, input.query);
    const db = emails(tx);
    const tenant = context.session.tenant;
    const member = context.membership.id;
    // Two people may drop the same email at once: the second waits, then finds the first's.
    if (email.columns.message_id !== null) {
      await tx
        .selectNoFrom((eb) =>
          eb
            .fn('pg_advisory_xact_lock', [
              eb.fn('hashtextextended', [
                eb.val(`crm.logged_email:${tenant}:${email.columns.message_id ?? ''}`),
                eb.val(0),
              ]),
            ])
            .as('locked'),
        )
        .execute();
    }
    const before = await filed(tx, email);
    const emailId = before ?? (await add());

    async function add(): Promise<string> {
      const { id } = await db
        .insertInto('crm.logged_email')
        .values({
          tenant_id: tenant,
          logged_by: member,
          direction: email.sentByTeam ? 'sent' : 'received',
          source: 'dropped',
          ...email.columns,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const files = await email.store();
      if (files.length > 0) {
        await db
          .insertInto('crm.logged_email_file')
          .values(files.map((file) => ({ tenant_id: tenant, email_id: id, ...file })))
          .execute();
      }
      return id;
    }

    const on = new Set(
      (
        await db
          .selectFrom('crm.logged_email_party')
          .select('party_id')
          .where('email_id', '=', emailId)
          .execute()
      ).map((row) => row.party_id),
    );
    const newParties = parties.filter(({ id }) => !on.has(id));
    if (newParties.length > 0) {
      await db
        .insertInto('crm.logged_email_party')
        .values(
          newParties.map(({ id, role }) => ({
            tenant_id: tenant,
            email_id: emailId,
            party_id: id,
            role,
          })),
        )
        .execute();
      const { subject, sent_at: sentAt } = await db
        .selectFrom('crm.logged_email')
        .select(['subject', 'sent_at'])
        .where('id', '=', emailId)
        .executeTakeFirstOrThrow();
      await tx
        .$extendTables<TimelineTables>()
        .insertInto('crm.interaction')
        .values(
          newParties.map(({ id }) => ({
            tenant_id: tenant,
            party_id: id,
            kind: 'email',
            occurred_at: sentAt,
            source_module: 'crm',
            summary: subject.slice(0, MAX_SUMMARY) || '(no subject)',
            recorded_by: member,
            logged_email_id: emailId,
          })),
        )
        .execute();
    }

    const attached = new Set(
      (
        await db
          .selectFrom('crm.logged_email_record')
          .select('entity_id')
          .where('email_id', '=', emailId)
          .where('entity_type', '=', GRANT)
          .execute()
      ).map((row) => row.entity_id),
    );
    const newGrants = applicationIds.filter((id) => !attached.has(id));
    if (newGrants.length > 0) {
      await db
        .insertInto('crm.logged_email_record')
        .values(
          newGrants.map((id) => ({
            tenant_id: tenant,
            email_id: emailId,
            entity_type: GRANT,
            entity_id: id,
            matched_by: 'staff',
            added_by: member,
          })),
        )
        .execute();
    }

    if (before === null || newParties.length > 0 || newGrants.length > 0) {
      await context.audit.record({
        action: 'crm.logged_email.filed',
        entityId: emailId,
        changes: {
          ...(before === null ? { 'crm.logged_email.source': { after: 'dropped' } } : {}),
          'crm.logged_email_party.party_id': { after: newParties.map(({ id }) => id) },
          'crm.logged_email_record.entity_id': { after: newGrants },
        },
      });
    }
    return replayDroppedEmail({ tx, context, id: emailId });
  }

  /** What filing answered, as the email reads now. */
  async function replayDroppedEmail({
    tx,
    context,
    id,
  }: {
    readonly tx: Tx;
    readonly context: Context;
    readonly id: string;
  }): Promise<LoggedEmail> {
    const email = await mailing.readEmail(tx, id);
    if (email === null) throw deps.notFound();
    await mailing.auditView(context, email);
    return email;
  }

  return { readDroppedEmail, fileDroppedEmail, replayDroppedEmail };
}
