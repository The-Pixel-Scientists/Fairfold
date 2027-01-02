// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether a person may be contacted, and where (ADR 0033). It runs in the
// sender's tenant transaction, at the moment of sending, and only reads. A
// marketing message needs the latest consent for its purpose and channel to
// be given, with no suppression in force; the one query reads both through
// party.current_consent. A record merged into another is sent no marketing:
// the person is written to, or not, as the record that was kept says. A transactional message needs no consent, but an
// erased person or one with no address is still refused. Anything the check
// cannot tell is refused, never allowed. Known gap (ADR 0033 says more):
// suppressions are matched by person only. A `bounced` suppression, which
// party.current_consent leaves out, and an unsubscribe or complaint on the
// same address hash under another person, are not yet checked. Matching
// needs the suppression key and the bounce release table, so it is
// deferred; check.integration.test.ts pins today's answers. Only email is sent today, and the
// worker reads no other contact point.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/party';

import {
  mayContactInputSchema,
  type MayContact,
  type MayContactInput,
} from '../../contracts/index.ts';

type Tx = Transaction<unknown>;

const partyDb = (tx: Tx) => tx.$extendTables<Omit<DB, never>>();

const refuse = (code: Extract<MayContact, { allowed: false }>['code']): MayContact => ({
  allowed: false,
  code,
});

interface CheckRow {
  readonly email: string | null;
  readonly state: string | null;
  readonly suppressed: boolean | null;
  readonly erased: boolean;
  readonly status: string;
}

type Checked = Pick<MayContactInput, 'channel' | 'message'>;

/** Each person's row for the check, by id: one query, whoever many are asked about. */
async function checkRows(
  tx: Tx,
  personIds: readonly string[],
  { channel, message }: Checked,
): Promise<ReadonlyMap<string, CheckRow>> {
  if (personIds.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.person as p')
    .innerJoin('party.party as record', 'record.id', 'p.id')
    .leftJoin('party.current_consent as c', (join) =>
      join
        .onRef('c.person_id', '=', 'p.id')
        .on('c.channel', '=', channel)
        .on('c.purpose', '=', message.kind === 'marketing' ? message.purpose : null),
    )
    .select((eb) => [
      'p.id',
      'p.email',
      'record.status',
      'c.state',
      'c.suppressed',
      eb
        .fn<boolean>('party.is_erased', [eb.fn('app.current_tenant_id', []), eb.ref('p.id')])
        .as('erased'),
    ])
    .where('p.id', 'in', [...personIds])
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

/** The answer for one person's row; no row is another tenant's person or none, read as erased. */
function answer(row: CheckRow | undefined, { channel, message }: Checked): MayContact {
  if (row === undefined || row.erased) return refuse('person_erased');
  if (channel !== 'email' || row.email === null || row.email === '')
    return refuse('no_contact_point');
  if (message.kind === 'transactional') return { allowed: true };
  if (row.suppressed === true) return refuse('suppressed');
  if (row.state === 'withdrawn') return refuse('consent_withdrawn');
  // Nowhere to write to on this record: their address is the kept record's now.
  if (row.status === 'merged') return refuse('no_contact_point');
  return row.state === 'given' ? { allowed: true } : refuse('no_consent');
}

/**
 * Not allowed with `no_consent` when the input is not valid, and with
 * `person_erased` when the person is not in the transaction's tenant, so
 * the answer for another tenant's person is the same as for an erased one.
 */
export async function mayContact(tx: Tx, input: MayContactInput): Promise<MayContact> {
  const parsed = mayContactInputSchema.safeParse(input);
  if (!parsed.success) return refuse('no_consent');
  const { personId } = parsed.data;
  return answer((await checkRows(tx, [personId], parsed.data)).get(personId), parsed.data);
}

/** People asked about in one query, so an estimate for a large audience is a few queries. */
const BATCH = 1000;

/**
 * `mayContact()` for many people at once, with the same answers, for an
 * estimate of who a message would reach (ADR 0033). The send path still
 * asks about each person again at the moment of sending.
 */
export async function mayContactEach(
  tx: Tx,
  input: Checked & { readonly personIds: readonly string[] },
): Promise<ReadonlyMap<string, MayContact>> {
  const answers = new Map<string, MayContact>();
  const ids = [...new Set(input.personIds)];
  const valid = ids.filter(
    (personId) =>
      mayContactInputSchema.safeParse({ personId, channel: input.channel, message: input.message })
        .success,
  );
  for (const personId of ids) answers.set(personId, refuse('no_consent'));
  for (let start = 0; start < valid.length; start += BATCH) {
    const batch = valid.slice(start, start + BATCH);
    const rows = await checkRows(tx, batch, input);
    for (const personId of batch) answers.set(personId, answer(rows.get(personId), input));
  }
  return answers;
}

/** The address and tenant a message to this person goes to, never taken from the caller; null if none. */
export async function emailRecipient(
  tx: Tx,
  personId: string,
): Promise<{ tenantId: string; address: string } | null> {
  const row = await partyDb(tx)
    .selectFrom('party.person')
    .select(['tenant_id', 'email'])
    .where('id', '=', personId)
    .executeTakeFirst();
  return row === undefined || row.email === null
    ? null
    : { tenantId: row.tenant_id, address: row.email };
}
