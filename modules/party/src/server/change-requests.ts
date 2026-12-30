// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisation change requests (#197), matched with their contracts in
// apps/api/src/modules.ts. An organisation that has applied (it holds a
// snapshot) changes its details only through an ask that staff approve; an
// approval writes the change as a staff change does, with value history.
// Audit events name field ids only, never a value.

import {
  MAX_LISTED_CHANGE_REQUESTS,
  changeRequestMessages,
  type ChangeRequest,
  type ChangeRequestList,
  type ChangeRequestQuery,
  type ChangeRequestState,
  type ChangeRequestSummary,
  type DeclineInput,
  type OrganisationChangeField,
  type OrganisationDetails,
  type OrganisationDetailsInput,
  type PortalChangeRequest,
  type PortalChangeStatus,
} from '../contracts/index.ts';
import type { PartyContext } from './handlers.ts';
import { fieldChanges } from './history.ts';
import { organisationColumns } from './organisations.ts';
import { changedFieldIds, changeOrganisation, partyState } from './records.ts';
import { partyDb, type Tx } from './tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type ChangeTables = {
  'party.organisation_change_request': {
    id: Generated<string>;
    tenant_id: string;
    organisation_id: string;
    proposed: OrganisationDetailsInput | null;
    changed_fields: string[];
    state: Generated<string>;
    reason: Generated<string>;
    requested_by: string;
    decided_by: string | null;
    decided_at: Date | null;
    created_at: Generated<Date>;
  };
  'party.organisation_snapshot': { id: string; organisation_id: string };
};

const changeDb = (tx: Tx) => partyDb(tx).$extendTables<ChangeTables>();

interface Args<I> {
  readonly tx: Tx;
  readonly context: PartyContext;
  readonly input: I;
}

type Own = { params: { organisationId: string } };
type One = { params: { requestId: string } };

export interface ChangeRequestDependencies {
  readonly notFound: () => Error;
  readonly refuse: (status: 400 | 409, detail: string) => Error;
}

const columns = [
  'id',
  'organisation_id',
  'proposed',
  'changed_fields',
  'state',
  'reason',
  'requested_by',
  'decided_by',
  'decided_at',
  'created_at',
] as const;

type Row = {
  id: string;
  organisation_id: string;
  proposed: OrganisationDetailsInput | null;
  changed_fields: string[];
  state: string;
  reason: string;
  requested_by: string;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
};

/** The details as a request shows them, from what was asked for. */
const detailsOf = (input: OrganisationDetailsInput): OrganisationDetails => ({
  name: input.name,
  legalForm: input.legalForm,
  registeredAddress: {
    line1: input.registeredAddress.line1,
    line2: input.registeredAddress.line2 || null,
    town: input.registeredAddress.town,
    postcode: input.registeredAddress.postcode,
    countryCode: input.registeredAddress.countryCode,
  },
  website: input.website || null,
});

const fieldsOf = (row: Row) => row.changed_fields as OrganisationChangeField[];

/** Whether an organisation has applied: a change to it then waits for staff. */
export async function changesNeedApproval(tx: Tx, organisationId: string): Promise<boolean> {
  const snapshot = await changeDb(tx)
    .selectFrom('party.organisation_snapshot')
    .select('id')
    .where('organisation_id', '=', organisationId)
    .limit(1)
    .executeTakeFirst();
  return snapshot !== undefined;
}

export function changeRequestHandlers({ notFound, refuse }: ChangeRequestDependencies) {
  async function latest(tx: Tx, organisationId: string): Promise<Row | undefined> {
    return changeDb(tx)
      .selectFrom('party.organisation_change_request')
      .select(columns)
      .where('organisation_id', '=', organisationId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();
  }

  async function status(tx: Tx, organisationId: string): Promise<PortalChangeStatus> {
    const row = await latest(tx, organisationId);
    const portal: PortalChangeRequest | null =
      row === undefined
        ? null
        : {
            id: row.id,
            state: row.state as ChangeRequestState,
            changedFields: fieldsOf(row),
            proposed: row.proposed === null ? null : detailsOf(row.proposed),
            reason: row.state === 'declined' ? row.reason : '',
            requestedAt: row.created_at.toISOString(),
            decidedAt: row.decided_at?.toISOString() ?? null,
          };
    return { needsApproval: await changesNeedApproval(tx, organisationId), latest: portal };
  }

  /** Mark the organisation's waiting ask withdrawn, if it has one; its id, or null. */
  async function withdrawPending(tx: Tx, organisationId: string, membershipId: string) {
    const withdrawn = await changeDb(tx)
      .updateTable('party.organisation_change_request')
      .set({ state: 'withdrawn', decided_by: membershipId, decided_at: new Date() })
      .where('organisation_id', '=', organisationId)
      .where('state', '=', 'pending')
      .returning('id')
      .executeTakeFirst();
    return withdrawn?.id ?? null;
  }

  async function getMyOrganisationChange({ tx, input }: Args<Own>): Promise<PortalChangeStatus> {
    return status(tx, input.params.organisationId);
  }

  async function askForOrganisationChange({
    tx,
    context,
    input,
  }: Args<Own & { body: OrganisationDetailsInput }>): Promise<PortalChangeStatus> {
    const { organisationId } = input.params;
    if ((await partyState(partyDb(tx), organisationId, 'organisation')) !== 'open') {
      throw notFound();
    }
    const next = organisationColumns(input.body);
    const current = await partyDb(tx)
      .selectFrom('party.organisation')
      .select(Object.keys(next) as (keyof typeof next)[])
      .where('id', '=', organisationId)
      .executeTakeFirstOrThrow();
    const changes = fieldChanges('organisation', current, next);
    if (changes.length === 0) throw refuse(400, changeRequestMessages.nothingChanged);
    const replaced = await withdrawPending(tx, organisationId, context.membership.id);
    if (replaced !== null) {
      await context.audit.record({
        action: 'party.organisation.change_withdrawn',
        entityId: organisationId,
        changes: { 'party.organisation_change_request.id': { before: replaced } },
      });
    }
    const added = await changeDb(tx)
      .insertInto('party.organisation_change_request')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        organisation_id: organisationId,
        proposed: input.body,
        changed_fields: changes.map(({ field }) => field),
        requested_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'party.organisation.change_requested',
      entityId: organisationId,
      changes: {
        'party.organisation_change_request.id': { after: added.id },
        ...changedFieldIds(changes),
      },
    });
    return status(tx, organisationId);
  }

  async function withdrawOrganisationChange({
    tx,
    context,
    input,
  }: Args<Own>): Promise<PortalChangeStatus> {
    const { organisationId } = input.params;
    const withdrawn = await withdrawPending(tx, organisationId, context.membership.id);
    if (withdrawn === null) throw refuse(409, changeRequestMessages.noneWaiting);
    await context.audit.record({
      action: 'party.organisation.change_withdrawn',
      entityId: organisationId,
      changes: { 'party.organisation_change_request.id': { before: withdrawn } },
    });
    return status(tx, organisationId);
  }

  /** Names of members by membership id, from their person in this tenant. */
  async function memberNames(tx: Tx, ids: readonly string[]) {
    if (ids.length === 0) return new Map<string, string | null>();
    const rows = await partyDb(tx)
      .selectFrom('app.membership as m')
      .leftJoin('party.person as p', 'p.user_id', 'm.user_id')
      .select(['m.id', 'p.given_name', 'p.family_name'])
      .where('m.id', 'in', [...new Set(ids)])
      .execute();
    return new Map(
      rows.map((row) => [
        row.id,
        [row.given_name, row.family_name].filter((part) => part).join(' ') || null,
      ]),
    );
  }

  async function summaries(tx: Tx, rows: readonly Row[]): Promise<ChangeRequestSummary[]> {
    const organisationIds = [...new Set(rows.map((row) => row.organisation_id))];
    const [names, organisations, parties] = await Promise.all([
      memberNames(
        tx,
        rows.flatMap((row) => [
          row.requested_by,
          ...(row.decided_by === null ? [] : [row.decided_by]),
        ]),
      ),
      organisationIds.length === 0
        ? []
        : partyDb(tx)
            .selectFrom('party.organisation')
            .select(['id', 'name'])
            .where('id', 'in', organisationIds)
            .execute(),
      organisationIds.length === 0
        ? []
        : partyDb(tx)
            .selectFrom('party.party')
            .select(['id', 'status'])
            .where('id', 'in', organisationIds)
            .execute(),
    ]);
    const orgName = new Map(organisations.map(({ id, name }) => [id, name]));
    const open = new Map(
      parties.map(({ id, status }) => [id, status !== 'merged' && status !== 'erased']),
    );
    return rows.map((row) => ({
      id: row.id,
      organisation: {
        id: row.organisation_id,
        name: orgName.get(row.organisation_id) ?? '',
        current: open.get(row.organisation_id) ?? false,
      },
      state: row.state as ChangeRequestState,
      changedFields: fieldsOf(row),
      requestedBy: { membershipId: row.requested_by, name: names.get(row.requested_by) ?? null },
      requestedAt: row.created_at.toISOString(),
      decidedBy:
        row.decided_by === null
          ? null
          : { membershipId: row.decided_by, name: names.get(row.decided_by) ?? null },
      decidedAt: row.decided_at?.toISOString() ?? null,
    }));
  }

  async function oneRow(tx: Tx, requestId: string, lock = false): Promise<Row> {
    const query = changeDb(tx)
      .selectFrom('party.organisation_change_request')
      .select(columns)
      .where('id', '=', requestId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw notFound();
    return row;
  }

  async function view(tx: Tx, row: Row): Promise<ChangeRequest> {
    const [summary] = await summaries(tx, [row]);
    const current = await partyDb(tx)
      .selectFrom('party.organisation')
      .select([
        'name',
        'legal_form',
        'address_line1',
        'address_line2',
        'address_town',
        'address_postcode',
        'address_country_code',
        'website',
      ])
      .where('id', '=', row.organisation_id)
      .executeTakeFirstOrThrow();
    if (summary === undefined) throw notFound();
    return {
      ...summary,
      current: {
        name: current.name,
        legalForm: current.legal_form,
        registeredAddress: {
          line1: current.address_line1,
          line2: current.address_line2,
          town: current.address_town,
          postcode: current.address_postcode,
          countryCode: current.address_country_code,
        },
        website: current.website,
      },
      proposed: row.proposed === null ? null : detailsOf(row.proposed),
      reason: row.reason,
    };
  }

  async function listChangeRequests({
    tx,
    input,
  }: Args<{ query: ChangeRequestQuery }>): Promise<ChangeRequestList> {
    const { state = 'pending', organisation } = input.query;
    const db = changeDb(tx);
    let query = db
      .selectFrom('party.organisation_change_request')
      .select(columns)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      // One more than the list holds, to tell whether it is cut short.
      .limit(MAX_LISTED_CHANGE_REQUESTS + 1);
    if (state === 'pending') query = query.where('state', '=', 'pending');
    if (state === 'decided') query = query.where('state', '<>', 'pending');
    if (organisation !== undefined) query = query.where('organisation_id', '=', organisation);
    const found = await query.execute();
    const rows = found.slice(0, MAX_LISTED_CHANGE_REQUESTS);
    const pending = await db
      .selectFrom('party.organisation_change_request')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('state', '=', 'pending')
      .executeTakeFirstOrThrow();
    return {
      requests: await summaries(tx, rows),
      pending: Number(pending.count),
      ...(found.length > rows.length ? { truncated: true } : {}),
    };
  }

  async function getChangeRequest({ tx, context, input }: Args<One>): Promise<ChangeRequest> {
    const row = await oneRow(tx, input.params.requestId);
    await context.audit.read({
      action: 'party.organisation.viewed',
      entityId: row.organisation_id,
    });
    return view(tx, row);
  }

  function decide(row: Row): Row {
    if (row.state !== 'pending') throw refuse(409, changeRequestMessages.decided);
    return row;
  }

  async function approveChangeRequest({ tx, context, input }: Args<One>): Promise<ChangeRequest> {
    const row = decide(await oneRow(tx, input.params.requestId, true));
    if (
      row.proposed === null ||
      (await partyState(partyDb(tx), row.organisation_id, 'organisation')) !== 'open'
    ) {
      throw refuse(409, changeRequestMessages.closed);
    }
    const changes = await changeOrganisation(
      tx,
      context.membership.id,
      row.organisation_id,
      row.proposed,
    );
    await changeDb(tx)
      .updateTable('party.organisation_change_request')
      .set({ state: 'approved', decided_by: context.membership.id, decided_at: new Date() })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'party.organisation.change_approved',
      entityId: row.organisation_id,
      changes: {
        'party.organisation_change_request.id': { before: row.id, after: row.id },
        ...changedFieldIds(changes),
      },
    });
    return view(tx, await oneRow(tx, row.id));
  }

  async function declineChangeRequest({
    tx,
    context,
    input,
  }: Args<One & { body: DeclineInput }>): Promise<ChangeRequest> {
    const row = decide(await oneRow(tx, input.params.requestId, true));
    await changeDb(tx)
      .updateTable('party.organisation_change_request')
      .set({
        state: 'declined',
        reason: input.body.reason,
        decided_by: context.membership.id,
        decided_at: new Date(),
      })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'party.organisation.change_declined',
      entityId: row.organisation_id,
      changes: { 'party.organisation_change_request.id': { before: row.id, after: row.id } },
    });
    return view(tx, await oneRow(tx, row.id));
  }

  return {
    getMyOrganisationChange,
    askForOrganisationChange,
    withdrawOrganisationChange,
    listChangeRequests,
    getChangeRequest,
    approveChangeRequest,
    declineChangeRequest,
  };
}
