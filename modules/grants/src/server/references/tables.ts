// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables references use (migration 0532), and who and what an
// application is about. `tenant_id` comes from `app.current_tenant_id()`,
// never from a value.

import type { DB } from '@pixel-scientists/db/generated/grants';

import { contactDetails, partiesGone } from '@pixel-scientists/party/server';

import type { Tx } from '../programme/tables.ts';

type ReferenceTables = Pick<
  DB,
  | 'grants.reference_setting'
  | 'grants.named_referee'
  | 'grants.reference'
  | 'grants.reference_answer'
  | 'grants.round_entry'
  | 'grants.round'
  | 'grants.programme'
  | 'grants.application'
  | 'grants.application_colleague'
  | 'grants.decision'
> &
  Record<'app.tenant', { status: string; name: string; slug: string; timezone: string }>;

export const referenceDb = (tx: Tx) => tx.$extendTables<ReferenceTables>();

export interface About {
  readonly id: string;
  readonly status: string;
  readonly organisation_id: string | null;
  readonly applicant_person_id: string;
  readonly programme: string;
  /** How many referees its round asks for. */
  readonly wanted: number;
  /** Whether it was turned down, and the applicant has been told. */
  readonly over: boolean;
  /** Whether the person who applied has been erased, after which nothing more is written about them. */
  readonly erased: boolean;
}

/** One application, with what its round asks for. */
export async function aboutOf(tx: Tx, applicationId: string): Promise<About | undefined> {
  const row = await referenceDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .leftJoin('grants.round_entry as e', 'e.round_id', 'a.round_id')
    .leftJoin('grants.decision as d', (join) =>
      join
        .onRef('d.application_id', '=', 'a.id')
        .on('d.outcome', '=', 'declined')
        .on('d.released_at', 'is not', null),
    )
    .select([
      'a.id',
      'a.status',
      'a.organisation_id',
      'a.applicant_person_id',
      'p.title as programme',
      'e.referees_wanted',
      'd.id as declined',
    ])
    .where('a.id', '=', applicationId)
    .executeTakeFirst();
  if (row === undefined) return undefined;
  const { referees_wanted: wanted, declined, ...about } = row;
  const gone = await partiesGone(tx, [about.applicant_person_id]);
  return { ...about, wanted: wanted ?? 0, over: declined !== null, erased: gone.size > 0 };
}

/** Whether a referee can still be asked about it, or answer: it was sent, and it is not over. */
export const canBeAsked = (about: About): boolean =>
  about.status === 'submitted' && !about.over && !about.erased;

/** Whether its applicant can still change who they name. */
export const canName = (about: About): boolean =>
  (about.status === 'draft' || about.status === 'submitted') && !about.over && !about.erased;

/** How many people the round asks an applicant to name, and how many this one has. */
export async function refereesOf(
  tx: Tx,
  roundId: string,
  applicationId: string,
): Promise<{ wanted: number; named: number }> {
  const db = referenceDb(tx);
  const entry = await db
    .selectFrom('grants.round_entry')
    .select('referees_wanted')
    .where('round_id', '=', roundId)
    .executeTakeFirst();
  const { named } = await db
    .selectFrom('grants.named_referee')
    .select((eb) => eb.fn.countAll<string>().as('named'))
    .where('application_id', '=', applicationId)
    .executeTakeFirstOrThrow();
  return { wanted: entry?.referees_wanted ?? 0, named: Number(named) };
}

export interface Named {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly capacity: string;
  readonly askFirst: boolean;
  /** Whether we have written to them. */
  readonly asked: boolean;
  /** What came of it, once they have answered. */
  readonly answer: 'given' | 'declined' | null;
}

/** Who an applicant has named, in the order they named them. */
export async function namedOn(tx: Tx, applicationId: string): Promise<Named[]> {
  const db = referenceDb(tx);
  const rows = await db
    .selectFrom('grants.named_referee as n')
    .select((eb) => [
      'n.id',
      'n.name',
      'n.email',
      'n.capacity',
      'n.ask_first',
      // An address is asked once about an application.
      eb
        .selectFrom('grants.reference as r')
        .select('r.status')
        .whereRef('r.application_id', '=', 'n.application_id')
        .where((of) => of(of.fn('lower', ['r.email']), '=', of.fn('lower', ['n.email'])))
        .limit(1)
        .as('state'),
    ])
    .where('n.application_id', '=', applicationId)
    .orderBy('n.created_at')
    .orderBy('n.id')
    .execute();
  return rows.map(({ id, name, email, capacity, ask_first: askFirst, state }) => ({
    id,
    name,
    email,
    capacity,
    askFirst,
    asked: state !== null,
    answer: state === 'given' || state === 'declined' ? state : null,
  }));
}

/** One mailbox, however its address is written: in small letters, and without anything after a plus. */
export const mailboxOf = (address: string): string =>
  address.toLowerCase().replace(/\+[^@]*(?=@)/, '');

/** The mailboxes of everyone who works on it: none of them can speak for it. */
export async function mailboxesOn(tx: Tx, about: About): Promise<ReadonlySet<string>> {
  const applicant = await contactDetails(tx, about.applicant_person_id);
  const colleagues = await referenceDb(tx)
    .selectFrom('grants.application_colleague')
    .select(['email', 'person_id'])
    .where('application_id', '=', about.id)
    .where('ending', 'is', null)
    .execute();
  // Someone who has accepted may use another address by now.
  const now = await Promise.all(
    colleagues.flatMap(({ person_id: id }) => (id === null ? [] : [contactDetails(tx, id)])),
  );
  return new Set(
    [applicant?.email, ...colleagues.map(({ email }) => email), ...now.map((one) => one?.email)]
      .filter((email) => typeof email === 'string')
      .map(mailboxOf),
  );
}

/** Who the applicant named by this address, if anyone. */
export const namedAs = async (tx: Tx, applicationId: string, address: string) =>
  (await namedOn(tx, applicationId)).find(
    ({ email }) => email.toLowerCase() === address.toLowerCase(),
  );
