// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The directory of members who chose to be found. A function in the
// database (migration 0451) decides who is in it, so what members see on the
// portal and what anyone sees where it is open come from one list. Someone
// who agreed to be found by other members is not shown to anyone else until
// they agree to that too.

import type { ExpressionBuilder, Kysely } from '@pixel-scientists/db';

import type {
  DirectoryPage,
  DirectoryQuery,
  GradeKind,
  PublicMembership,
} from '../contracts/index.ts';
import { PAGE, type Tx } from './context.ts';

/** What a read of the directory runs on: a request's transaction, or the pool for the public. */
type Source = Tx | Kysely<unknown>;

export interface DirectoryRow {
  member_id: string;
  name: string;
  organisation: boolean;
  grade: string;
  post_nominals: string;
  about: string;
  place: string;
  link: string;
  email: string | null;
  interests: string[];
  total: string;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A page of the directory ends at a name and an id, which its cursor carries. */
const encode = (name: string, id: string): string =>
  Buffer.from(`${id}${name}`, 'utf8').toString('base64url');

function decode(cursor: string | undefined): { name: string; id: string } | null | undefined {
  if (cursor === undefined) return null;
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const id = text.slice(0, 36);
  return UUID.test(id) && text.length > 36 ? { id, name: text.slice(36) } : undefined;
}

function toDirectoryPage(rows: readonly DirectoryRow[]): DirectoryPage {
  const shown = rows.slice(0, PAGE);
  const last = shown.at(-1);
  return {
    items: shown.map((row) => ({
      id: row.member_id,
      name: row.name,
      organisation: row.organisation,
      grade: row.grade,
      postNominals: row.post_nominals,
      about: row.about,
      place: row.place,
      link: row.link,
      email: row.email,
      interests: row.interests,
    })),
    total: Number(shown[0]?.total ?? 0),
    nextCursor: rows.length > PAGE && last !== undefined ? encode(last.name, last.member_id) : null,
  };
}

/** What both functions take after the tenant, or null for a cursor nothing here wrote. */
function wanted({ words, interest, cursor }: DirectoryQuery) {
  const after = decode(cursor);
  if (after === undefined) return null;
  return (eb: ExpressionBuilder<unknown, never>) => [
    eb.val(words ?? ''),
    eb.val(interest ?? null),
    eb.val(after?.name ?? null),
    eb.val(after?.id ?? null),
    eb.val(PAGE + 1),
  ];
}

const directoryColumns = [
  'member_id',
  'name',
  'organisation',
  'grade',
  'post_nominals',
  'about',
  'place',
  'link',
  'email',
  'interests',
  'total',
] as const;

/**
 * One page of the caller's own organisation's directory, or null for a page
 * that is not one. Entries kept to members are left out unless `isMember`.
 */
export async function membersDirectory(
  tx: Tx,
  query: DirectoryQuery,
  isMember: boolean,
): Promise<DirectoryPage | null> {
  const rest = wanted(query);
  if (rest === null) return null;
  const rows = await tx
    .selectFrom((eb) =>
      eb
        .fn<DirectoryRow>('membership.directory_page', [
          eb.fn('app.current_tenant_id', []),
          ...rest(eb),
          eb.val(!isMember),
        ])
        .as('found'),
    )
    .select([...directoryColumns])
    .execute();
  return toDirectoryPage(rows);
}

/** One page of a directory its organisation opened to anyone. It is empty for any other. */
export async function publicDirectory(
  db: Source,
  slug: string,
  query: DirectoryQuery,
): Promise<DirectoryPage | null> {
  const rest = wanted(query);
  if (rest === null) return null;
  const rows = await db
    .selectFrom((eb) =>
      eb.fn<DirectoryRow>('membership.public_directory', [eb.val(slug), ...rest(eb)]).as('found'),
    )
    .select([...directoryColumns])
    .execute();
  return toDirectoryPage(rows);
}

interface GradeRow {
  grade_id: string | null;
  name: string;
  who: GradeKind;
  summary: string;
  criteria: string;
  post_nominals: string;
  price_minor: string;
  joining_minor: string;
  months: number | null;
  currency: string;
  intro: string;
  directory_open: boolean;
}

/** What anyone reads of an organisation's membership, or null where there is none to read. */
export async function publicMembership(db: Source, slug: string): Promise<PublicMembership | null> {
  const rows = await db
    .selectFrom((eb) => eb.fn<GradeRow>('membership.public_grades', [eb.val(slug)]).as('grade'))
    .select([
      'grade_id',
      'name',
      'who',
      'summary',
      'criteria',
      'post_nominals',
      'price_minor',
      'joining_minor',
      'months',
      'currency',
      'intro',
      'directory_open',
    ])
    .execute();
  const [first] = rows;
  if (first === undefined) return null;
  return {
    intro: first.intro,
    currency: first.currency,
    directory: first.directory_open,
    grades: rows.flatMap((row) =>
      row.grade_id === null
        ? []
        : [
            {
              id: row.grade_id,
              name: row.name,
              who: row.who,
              summary: row.summary,
              criteria: row.criteria,
              postNominals: row.post_nominals,
              priceMinor: Number(row.price_minor),
              joiningMinor: Number(row.joining_minor),
              months: row.months,
            },
          ],
    ),
  };
}
