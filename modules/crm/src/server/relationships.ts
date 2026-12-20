// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Relationships with dates between people and organisations (issue 204,
// migration 0301). A link runs from a person or an organisation to an
// organisation, of a shipped kind or one of the funder's own. Both parties
// are checked through party's read contract in the caller's tenant, so
// another tenant's party reads as not found, and a merged or erased one
// takes no new link. Listing a record's links is a read of the record and
// writes `crm.party.viewed`, as the record does. Each change writes its
// audit event with ids, the kind and dates only.

import { organisationSummaries, peopleByIds } from '@pixel-scientists/party/server';

import {
  relationshipKinds,
  relationshipMessages,
  shippedRelationshipKinds,
  type Relationship,
  type RelationshipDates,
  type RelationshipInput,
  type RelationshipKind,
  type RelationshipKindInput,
  type RelationshipKindList,
  type RelationshipList,
  type ShippedRelationshipKind,
} from '../contracts/index.ts';
import {
  crmDb,
  funderToday,
  iso,
  isTaken,
  type Args,
  type CrmDependencies,
  type Tx,
} from './context.ts';

type RelationshipTables = {
  'crm.relationship_kind': {
    tenant_id: string;
    id: { __select__: string; __insert__: undefined; __update__: never };
    label: string;
    from_kind: 'person' | 'organisation' | 'any';
    archived_at: Date | null;
    created_by: string;
    updated_by: string;
  };
  'crm.relationship': {
    tenant_id: string;
    id: { __select__: string; __insert__: undefined; __update__: never };
    kind: ShippedRelationshipKind | 'custom';
    custom_kind_id: string | null;
    from_party_id: string;
    from_kind: 'person' | 'organisation';
    to_party_id: string;
    to_kind: {
      __select__: 'organisation';
      __insert__: 'organisation' | undefined;
      __update__: never;
    };
    starts_on: string | null;
    ends_on: string | null;
    updated_at: { __select__: Date; __insert__: undefined; __update__: never };
    created_by: string;
    updated_by: string;
  };
};

const db = (tx: Tx) => tx.$extendTables<RelationshipTables>();

type Row = {
  id: string;
  kind: ShippedRelationshipKind | 'custom';
  custom_kind_id: string | null;
  from_party_id: string;
  from_kind: 'person' | 'organisation';
  to_party_id: string;
  starts_on: string | null;
  ends_on: string | null;
  updated_at: Date;
};

const COLUMNS = [
  'id',
  'kind',
  'custom_kind_id',
  'from_party_id',
  'from_kind',
  'to_party_id',
  'starts_on',
  'ends_on',
  'updated_at',
] as const;

const isShipped = (kind: string): kind is ShippedRelationshipKind =>
  (shippedRelationshipKinds as readonly string[]).includes(kind);

const dateText = (value: string | Date | null): string | null =>
  value === null ? null : typeof value === 'string' ? value.slice(0, 10) : iso(value).slice(0, 10);

export function relationshipHandlers(deps: CrmDependencies) {
  async function party(tx: Tx, partyId: string, statuses: readonly string[]) {
    const [found] = await deps.parties.facts(tx, [partyId]);
    if (found === undefined || !statuses.includes(found.status)) throw deps.notFound();
    return found;
  }

  async function customKinds(tx: Tx, ids?: readonly string[]) {
    let query = db(tx)
      .selectFrom('crm.relationship_kind')
      .select(['id', 'label', 'from_kind', 'archived_at']);
    if (ids !== undefined) {
      if (ids.length === 0) return [];
      query = query.where('id', 'in', [...ids]);
    }
    return query.orderBy('label').execute();
  }

  /** Each row as seen from `partyId`, with the other party's name. */
  async function view(tx: Tx, partyId: string, rows: readonly Row[]): Promise<Relationship[]> {
    const others = rows.map((row) =>
      row.from_party_id === partyId
        ? { id: row.to_party_id, kind: 'organisation' as const }
        : { id: row.from_party_id, kind: row.from_kind },
    );
    const organisations = new Map(
      (
        await organisationSummaries(
          tx,
          others.filter((other) => other.kind === 'organisation').map((other) => other.id),
        )
      ).map((summary) => [summary.id, summary.name]),
    );
    const people = await peopleByIds(
      tx,
      others.filter((other) => other.kind === 'person').map((other) => other.id),
    );
    const custom = new Map(
      (
        await customKinds(
          tx,
          rows.flatMap((row) => (row.custom_kind_id === null ? [] : [row.custom_kind_id])),
        )
      ).map((kind) => [kind.id, kind.label]),
    );
    const day = await funderToday(crmDb(tx), new Date(deps.now?.() ?? Date.now()));
    return rows.map((row, index) => {
      const other = others[index] ?? { id: row.to_party_id, kind: 'organisation' as const };
      const startsOn = dateText(row.starts_on);
      const endsOn = dateText(row.ends_on);
      return {
        id: row.id,
        kind: row.custom_kind_id ?? row.kind,
        kindLabel:
          row.custom_kind_id === null
            ? isShipped(row.kind)
              ? relationshipKinds[row.kind].label
              : row.kind
            : (custom.get(row.custom_kind_id) ?? ''),
        side: row.from_party_id === partyId ? 'from' : 'to',
        other: {
          id: other.id,
          kind: other.kind,
          name:
            other.kind === 'organisation'
              ? (organisations.get(other.id) ?? null)
              : (people.get(other.id)?.name ?? null),
        },
        startsOn,
        endsOn,
        current: (startsOn === null || startsOn <= day) && (endsOn === null || endsOn >= day),
        updatedAt: iso(row.updated_at),
      };
    });
  }

  async function listRelationshipKinds({ tx }: Args<unknown>): Promise<RelationshipKindList> {
    const own = await customKinds(tx);
    return {
      kinds: [
        ...shippedRelationshipKinds.map((key) => ({
          id: key,
          label: relationshipKinds[key].label,
          from: relationshipKinds[key].from,
          shipped: true,
          archived: false,
        })),
        ...own.map((kind) => ({
          id: kind.id,
          label: kind.label,
          from: kind.from_kind,
          shipped: false,
          archived: kind.archived_at !== null,
        })),
      ],
    };
  }

  async function addRelationshipKind({
    tx,
    context,
    input,
  }: Args<{ body: RelationshipKindInput }>): Promise<RelationshipKind> {
    const { label, from } = input.body;
    const shippedName = shippedRelationshipKinds.some(
      (key) => relationshipKinds[key].label.toLowerCase() === label.trim().toLowerCase(),
    );
    if (shippedName) throw deps.refuse(409, relationshipMessages.labelTaken);
    let row;
    try {
      row = await db(tx)
        .insertInto('crm.relationship_kind')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          label: label.trim(),
          from_kind: from,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning(['id', 'label', 'from_kind'])
        .executeTakeFirstOrThrow();
    } catch (error) {
      throw isTaken(error) ? deps.refuse(409, relationshipMessages.labelTaken) : error;
    }
    await context.audit.record({
      action: 'crm.relationship_kind.added',
      entityId: row.id,
      changes: {
        'crm.relationship_kind.label': { after: row.label },
        'crm.relationship_kind.from_kind': { after: row.from_kind },
      },
    });
    return { id: row.id, label: row.label, from: row.from_kind, shipped: false, archived: false };
  }

  async function archiveRelationshipKind({
    tx,
    context,
    input,
  }: Args<{ params: { kindId: string } }>): Promise<RelationshipKind> {
    const row = await db(tx)
      .updateTable('crm.relationship_kind')
      .set((eb) => ({ archived_at: eb.fn<Date>('now', []), updated_by: context.membership.id }))
      .where('id', '=', input.params.kindId)
      .where('archived_at', 'is', null)
      .returning(['id', 'label', 'from_kind'])
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'crm.relationship_kind.archived',
      entityId: row.id,
      changes: { 'crm.relationship_kind.archived_at': { before: null } },
    });
    return { id: row.id, label: row.label, from: row.from_kind, shipped: false, archived: true };
  }

  async function rowsOf(tx: Tx, partyId: string): Promise<Row[]> {
    return db(tx)
      .selectFrom('crm.relationship')
      .select(COLUMNS)
      .where((eb) => eb.or([eb('from_party_id', '=', partyId), eb('to_party_id', '=', partyId)]))
      .orderBy('ends_on', (order) => order.desc().nullsFirst())
      .orderBy('starts_on', (order) => order.desc().nullsLast())
      .orderBy('id')
      .execute();
  }

  async function listRelationships({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string } }>): Promise<RelationshipList> {
    const { partyId } = input.params;
    await party(tx, partyId, ['active', 'archived', 'merged']);
    await context.audit.read({
      action: 'crm.party.viewed',
      entityId: partyId,
      subjectPartyId: partyId,
    });
    const relationships = await view(tx, partyId, await rowsOf(tx, partyId));
    // Current first, then those ended, then those not yet started.
    const rank = (relationship: Relationship) =>
      relationship.current ? 0 : relationship.endsOn === null ? 2 : 1;
    return { relationships: relationships.sort((a, b) => rank(a) - rank(b)) };
  }

  async function addRelationship({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string }; body: RelationshipInput }>): Promise<Relationship> {
    const { partyId } = input.params;
    const { kind, organisationId, startsOn = null, endsOn = null } = input.body;
    if (partyId === organisationId) throw deps.refuse(400, relationshipMessages.same);
    const from = await party(tx, partyId, ['active', 'archived']);
    const to = await party(tx, organisationId, ['active', 'archived']);
    if (to.kind !== 'organisation') throw deps.refuse(400, relationshipMessages.notOrganisation);

    let shipped: ShippedRelationshipKind | 'custom';
    let customKindId: string | null = null;
    if (isShipped(kind)) {
      const fits = relationshipKinds[kind].from;
      if (fits !== 'any' && fits !== from.kind) {
        throw deps.refuse(400, relationshipMessages.doesNotFit);
      }
      shipped = kind;
    } else {
      const [own] = await customKinds(tx, [kind]);
      if (own === undefined || own.archived_at !== null) throw deps.notFound();
      if (own.from_kind !== 'any' && own.from_kind !== from.kind) {
        throw deps.refuse(400, relationshipMessages.doesNotFit);
      }
      shipped = 'custom';
      customKindId = own.id;
    }

    let row: Row;
    try {
      row = await db(tx)
        .insertInto('crm.relationship')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          kind: shipped,
          custom_kind_id: customKindId,
          from_party_id: partyId,
          from_kind: from.kind,
          to_party_id: organisationId,
          starts_on: startsOn,
          ends_on: endsOn,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();
    } catch (error) {
      throw isTaken(error) ? deps.refuse(409, relationshipMessages.open) : error;
    }
    await context.audit.record({
      action: 'crm.relationship.added',
      entityId: row.id,
      subjectPartyId: partyId,
      changes: {
        'crm.relationship.kind': { after: shipped },
        'crm.relationship.custom_kind_id': { after: customKindId },
        'crm.relationship.to_party_id': { after: organisationId },
        'crm.relationship.starts_on': { after: startsOn },
        'crm.relationship.ends_on': { after: endsOn },
      },
    });
    const [made] = await view(tx, partyId, [row]);
    if (made === undefined) throw deps.notFound();
    return made;
  }

  async function changeRelationshipDates({
    tx,
    context,
    input,
  }: Args<{
    params: { partyId: string; relationshipId: string };
    body: RelationshipDates;
  }>): Promise<Relationship> {
    const { partyId, relationshipId } = input.params;
    await party(tx, partyId, ['active', 'archived']);
    const before = await db(tx)
      .selectFrom('crm.relationship')
      .select(COLUMNS)
      .where('id', '=', relationshipId)
      .where((eb) => eb.or([eb('from_party_id', '=', partyId), eb('to_party_id', '=', partyId)]))
      .forNoKeyUpdate()
      .executeTakeFirst();
    if (before === undefined) throw deps.notFound();
    const { startsOn, endsOn } = input.body;
    let row: Row;
    try {
      row = await db(tx)
        .updateTable('crm.relationship')
        .set({ starts_on: startsOn, ends_on: endsOn, updated_by: context.membership.id })
        .where('id', '=', relationshipId)
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();
    } catch (error) {
      throw isTaken(error) ? deps.refuse(409, relationshipMessages.open) : error;
    }
    await context.audit.record({
      action: 'crm.relationship.dates_changed',
      entityId: row.id,
      subjectPartyId: partyId,
      changes: {
        'crm.relationship.starts_on': { before: dateText(before.starts_on), after: startsOn },
        'crm.relationship.ends_on': { before: dateText(before.ends_on), after: endsOn },
      },
    });
    const [made] = await view(tx, partyId, [row]);
    if (made === undefined) throw deps.notFound();
    return made;
  }

  /** What a replay of `addRelationship` answers: the link as it reads now from the party. */
  async function replayRelationship({ tx, id, partyId }: { tx: Tx; id: string; partyId: string }) {
    const row = await db(tx)
      .selectFrom('crm.relationship')
      .select(COLUMNS)
      .where('id', '=', id)
      .executeTakeFirst();
    const [made] = row === undefined ? [] : await view(tx, partyId, [row]);
    if (made === undefined) throw deps.notFound();
    return made;
  }

  /** What a replay of `addRelationshipKind` answers. */
  async function replayRelationshipKind({ tx, id }: { tx: Tx; id: string }) {
    const [row] = await customKinds(tx, [id]);
    if (row === undefined) throw deps.notFound();
    return {
      id: row.id,
      label: row.label,
      from: row.from_kind,
      shipped: false,
      archived: row.archived_at !== null,
    };
  }

  return {
    replayRelationship,
    replayRelationshipKind,
    listRelationshipKinds,
    addRelationshipKind,
    archiveRelationshipKind,
    listRelationships,
    addRelationship,
    changeRelationshipDates,
  };
}
