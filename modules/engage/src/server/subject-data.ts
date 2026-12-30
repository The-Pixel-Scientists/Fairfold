// SPDX-License-Identifier: AGPL-3.0-or-later
//
// engage's contribution to subject access (ADR 0016, ADR 0027): the
// person's deliveries, which say which mailings they were sent or left out
// of and why, their consents to be in stories, the pictures they can be
// recognised in with what each says it shows, and their part in events, and whether they were
// sent to the funder's mailing service. The
// lists below copy the classification map, which a module may not import; a test keeps them in step, and the platform checks every
// cell against the map again before writing it. Read in the caller's
// transaction, so row-level security leaves out any other tenant, and
// whether or not engage is switched on for it.

import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import { engageDb, type Tx } from './context.ts';

type Cell = SubjectDataRow[string];

/** Each table, the column that holds the subject's party id, and its columns, all internal but those named personal. */
export const subjectTables: Readonly<
  Record<
    string,
    { subjectColumn: string; columns: readonly string[]; personal?: readonly string[] }
  >
> = {
  'engage.delivery': {
    subjectColumn: 'person_id',
    columns: [
      'tenant_id',
      'id',
      'mailing_id',
      'person_id',
      'state',
      'code',
      'attempted_at',
      'retries',
      'created_at',
      'updated_at',
    ],
  },
  'engage.story_consent': {
    subjectColumn: 'person_id',
    columns: [
      'tenant_id',
      'id',
      'story_id',
      'person_id',
      'given_on',
      'given_how',
      'covers_pictures',
      'withdrawn_on',
      'withdrawal_reason',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ],
  },
  'engage.event_attendee': {
    subjectColumn: 'person_id',
    columns: [
      'tenant_id',
      'id',
      'event_id',
      'person_id',
      'organisation_id',
      'status',
      'source',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ],
  },
  'engage.service_person': {
    subjectColumn: 'person_id',
    // It is made from their address.
    personal: ['external_id'],
    columns: [
      'tenant_id',
      'id',
      'link_id',
      'person_id',
      'external_id',
      'state',
      'code',
      'share_ids',
      'wanted_ids',
      'todo',
      'sent_at',
      'checked_at',
      'created_at',
      'updated_at',
    ],
  },
};

/** Who can be recognised in a picture, reached through their consent. */
export const pictureTable = {
  table: 'engage.story_picture_person',
  columns: ['tenant_id', 'id', 'story_id', 'picture_id', 'consent_id', 'created_at'],
  /** What the picture says it shows, from the picture itself. */
  words: ['alt_text', 'caption'],
} as const;

/** What was sent to the mailing service went to whom: read beside each `engage.service_person` row. */
export const recipientColumns = ['service', 'account_name', 'audience_name', 'purpose'] as const;

type Tables = Record<string, Record<string, unknown>>;

/** The cell for a stored value; a timestamp is its ISO text, and ids are listed. */
const cellValue = (value: unknown): Cell['value'] =>
  value instanceof Date
    ? value.toISOString()
    : Array.isArray(value)
      ? value.join(', ')
      : ((value ?? null) as Cell['value']);

async function picturesShowing(tx: Tx, subjectPartyId: string): Promise<SubjectDataRow[]> {
  const rows = await engageDb(tx)
    .selectFrom('engage.story_picture_person as shown')
    .innerJoin('engage.story_consent as consent', 'consent.id', 'shown.consent_id')
    .innerJoin('engage.story_picture as picture', 'picture.id', 'shown.picture_id')
    .select(pictureTable.columns.map((column) => `shown.${column}` as const))
    .select(pictureTable.words.map((column) => `picture.${column}` as const))
    .where('consent.person_id', '=', subjectPartyId)
    .orderBy('shown.id')
    .execute();
  return rows.map((row) => ({
    ...Object.fromEntries(
      pictureTable.columns.map((column) => [
        `${pictureTable.table}.${column}`,
        { value: cellValue(row[column]), sensitivity: 'internal' as const },
      ]),
    ),
    ...Object.fromEntries(
      pictureTable.words.map((column) => [
        `engage.story_picture.${column}`,
        { value: cellValue(row[column]), sensitivity: 'internal' as const },
      ]),
    ),
  }));
}

/** Names the service, the account and the audience each address went to, and the tags it has there. */
async function withRecipient(tx: Tx, rows: readonly SubjectDataRow[]): Promise<SubjectDataRow[]> {
  if (rows.length === 0) return [];
  const db = engageDb(tx);
  const links = await db
    .selectFrom('engage.service_link')
    .select(['id', ...recipientColumns])
    .execute();
  const shares = await db.selectFrom('engage.service_share').select(['id', 'tag']).execute();
  const cell = (value: unknown) => ({ value: cellValue(value), sensitivity: 'internal' as const });
  return rows.map((row) => {
    const link = links.find(({ id }) => id === row['engage.service_person.link_id']?.value);
    const listed = row['engage.service_person.share_ids']?.value;
    const ids = typeof listed === 'string' ? listed.split(', ') : [];
    return {
      ...row,
      ...Object.fromEntries(
        recipientColumns.map((column) => [`engage.service_link.${column}`, cell(link?.[column])]),
      ),
      'engage.service_share.tag': cell(
        shares.flatMap(({ id, tag }) => (ids.includes(id) ? [tag] : [])).join(', '),
      ),
    };
  });
}

export const engageSubjectData: SubjectDataContribution<'engage', Tx> = {
  module: 'engage',
  async subjectData(tx, subjectPartyId) {
    const db = tx.$extendTables<Tables>();
    const data: SubjectData = {};
    for (const [table, { subjectColumn, columns, personal = [] }] of Object.entries(
      subjectTables,
    )) {
      const rows = await db
        .selectFrom(table)
        .select([...columns])
        .where(subjectColumn, '=', subjectPartyId)
        .orderBy('id')
        .execute();
      data[table] = rows.map((row) =>
        Object.fromEntries(
          columns.map((column) => [
            `${table}.${column}`,
            {
              value: cellValue(row[column]),
              sensitivity: personal.includes(column)
                ? ('personal' as const)
                : ('internal' as const),
            },
          ]),
        ),
      );
    }
    data['engage.service_person'] = await withRecipient(tx, data['engage.service_person'] ?? []);
    data[pictureTable.table] = await picturesShowing(tx, subjectPartyId);
    return data;
  },
};
