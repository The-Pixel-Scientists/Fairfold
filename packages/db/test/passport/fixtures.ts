// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the passport tests (migrations 0420 and 0421), with plainly
// synthetic values. Rows are added through a client with the tenant set, as
// migrator.

import { randomBytes, randomUUID } from 'node:crypto';

import type pg from 'pg';

import { addOrganisation, addPerson } from '../party/fixtures.ts';
import {
  addMember,
  insertRow,
  insertStatement,
  setTestTenant,
  testSlug,
  type Row,
  type TestTenant,
} from '../tenants.ts';

const by = (member: string) => ({ created_by: member, updated_by: member });

/** Another workspace, added in the open transaction, which goes back to `tenant` after it. */
async function addOtherTenant(client: pg.ClientBase, tenant: TestTenant): Promise<string> {
  const id = randomUUID();
  await setTestTenant(client, id);
  await client.query(`INSERT INTO app.tenant (id, slug, name) VALUES ($1, $2, 'Test tenant')`, [
    id,
    testSlug(),
  ]);
  await setTestTenant(client, tenant.id);
  return id;
}

export const profileRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: 'Synthetic community trust',
  ...by(member),
  ...change,
});

export const extraDetailRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  label: `Synthetic detail ${randomUUID()}`,
  ...by(member),
  ...change,
});

export const profilePersonRow = (
  tenant: TestTenant,
  member: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  person_id: person,
  role: 'Treasurer',
  ...by(member),
  ...change,
});

export const kindRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic policy ${randomUUID()}`,
  ...by(member),
  ...change,
});

export const documentRow = (
  tenant: TestTenant,
  member: string,
  kind: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  kind_id: kind,
  title: 'Synthetic policy',
  ...by(member),
  ...change,
});

export const versionRow = (
  tenant: TestTenant,
  member: string,
  document: string,
  file: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  document_id: document,
  number: 1,
  file_id: file,
  ...by(member),
  ...change,
});

export const yearRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  ended_on: '2026-03-31',
  currency: 'GBP',
  income_minor: 100_000,
  spending_minor: 90_000,
  ...by(member),
  ...change,
});

export const bankRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  account_name: 'Synthetic community trust',
  bank_name: 'Synthetic bank',
  last_four: '0042',
  ...by(member),
  ...change,
});

export const templateRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic questions ${randomUUID()}`,
  sections: ['details'],
  documents: '[]',
  ...by(member),
  ...change,
});

/** What every request below asks for: two sections and one document. */
const asked = {
  sections: ['details', 'people'],
  documents: JSON.stringify([
    { code: 'safeguarding_policy', name: 'Safeguarding policy', needed: true },
  ]),
};

export const requestRow = (
  tenant: TestTenant,
  member: string,
  organisation: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  organisation_id: organisation,
  purpose: 'Synthetic fund',
  ...asked,
  closes_on: '2099-01-01',
  ...by(member),
  ...change,
});

/** A code's hash, which is all the database ever holds of one. */
export const codeHash = (): Buffer => randomBytes(32);

/** A clean file of the member's, as an upload is once it has been scanned. */
export async function addCleanFile(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
): Promise<string> {
  const id = await insertRow(client, 'app.file', {
    tenant_id: tenant.id,
    name: 'Synthetic policy.pdf',
    content_type: 'application/pdf',
    size_bytes: 10,
    created_by: member,
  });
  await client.query(
    `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3, scan_version = 100
      WHERE id = $1`,
    [id, randomBytes(32), `clean/${tenant.id}/${id}`],
  );
  return id;
}

/** Switches the tool on or off, as migrator. An update needs a member of the tenant as its author. */
export const setPassport = (client: pg.ClientBase, tenant: TestTenant, on: boolean) =>
  client.query(
    `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by_kind)
     VALUES ($1, 'passport', $2, 'operator')
     ON CONFLICT (tenant_id, module) DO UPDATE
       SET enabled = excluded.enabled,
           updated_by = (SELECT id FROM app.membership WHERE tenant_id = $1 LIMIT 1)`,
    [tenant.id, on],
  );

export interface CharityParts {
  readonly member: string;
  readonly person: string;
  readonly kind: string;
  readonly document: string;
  readonly version: string;
}

/** A profile with somebody in it and one document. */
export async function addCharityParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<CharityParts> {
  const member = await addMember(client, tenant);
  const person = await addPerson(client, tenant);
  // An organisation has one, so a second call in the same tenant keeps the first.
  const profile = insertStatement(client, 'passport.profile', profileRow(tenant, member));
  await client.query(`${profile.text} ON CONFLICT DO NOTHING`, profile.values);
  const kind = await insertRow(client, 'passport.document_kind', kindRow(tenant, member));
  const document = await insertRow(client, 'passport.document', documentRow(tenant, member, kind));
  const version = await insertRow(
    client,
    'passport.document_version',
    versionRow(tenant, member, document, await addCleanFile(client, tenant, member)),
  );
  return { member, person, kind, document, version };
}

export interface ShareParts extends CharityParts {
  readonly connection: string;
  readonly share: string;
}

export const shareRow = (
  tenant: TestTenant,
  connection: string,
  member: string | null,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  connection_id: connection,
  request_id: randomUUID(),
  purpose: 'Synthetic fund',
  asked_sections: asked.sections,
  asked_documents: asked.documents,
  closes_on: '2099-01-01',
  sections: asked.sections,
  opened_by: member,
  updated_by: member,
  ...change,
});

export const connectionRow = (
  tenant: TestTenant,
  funder: string,
  member: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  funder_tenant_id: funder,
  funder_name: 'Synthetic funder',
  ...by(member),
  ...change,
});

/** A share still waiting, from a funder that `funder` names, or a new one. */
export async function addShareParts(
  client: pg.ClientBase,
  tenant: TestTenant,
  funder?: string,
  change: Row = {},
): Promise<ShareParts> {
  const parts = await addCharityParts(client, tenant);
  const from = funder ?? (await addOtherTenant(client, tenant));
  const connection = await insertRow(
    client,
    'passport.funder_connection',
    connectionRow(tenant, from, parts.member),
  );
  const share = await insertRow(
    client,
    'passport.share',
    shareRow(tenant, connection, parts.member, change),
  );
  return { ...parts, connection, share };
}

export const sharePersonRow = (
  tenant: TestTenant,
  share: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  share_id: share,
  position: 0,
  person_id: person,
  name: 'Ada Example',
  role: 'Treasurer',
  is_trustee: true,
  is_main_contact: false,
  is_signatory: false,
  ...change,
});

export const shareDocumentRow = (
  tenant: TestTenant,
  share: string,
  document: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  share_id: share,
  position: 0,
  document_id: document,
  not_held: false,
  ...change,
});

export interface FunderParts {
  readonly member: string;
  readonly organisation: string;
  readonly request: string;
}

/** A member who asked an organisation on record for its profile. */
export async function addFunderParts(
  client: pg.ClientBase,
  tenant: TestTenant,
  change: Row = {},
): Promise<FunderParts> {
  const member = await addMember(client, tenant);
  const organisation = await addOrganisation(client, tenant);
  const request = await insertRow(
    client,
    'passport.profile_request',
    requestRow(tenant, member, organisation, change),
  );
  return { member, organisation, request };
}

export interface ReceivedParts extends FunderParts {
  readonly received: string;
}

/** A copy a funder holds, in answer to its request. */
export async function addReceivedParts(
  client: pg.ClientBase,
  tenant: TestTenant,
  change: Row = {},
): Promise<ReceivedParts> {
  const parts = await addFunderParts(client, tenant);
  const received = await insertRow(client, 'passport.received_profile', {
    tenant_id: tenant.id,
    request_id: parts.request,
    source_tenant_id: await addOtherTenant(client, tenant),
    sections: ['details'],
    shared_content: '{}',
    ...change,
  });
  return { ...parts, received };
}

export const receivedPersonRow = (tenant: TestTenant, received: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  received_id: received,
  position: 0,
  name: 'Ada Example',
  role: 'Treasurer',
  is_trustee: true,
  is_main_contact: false,
  is_signatory: false,
  ...change,
});

export const receivedDocumentRow = (
  tenant: TestTenant,
  received: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  received_id: received,
  position: 0,
  title: 'Synthetic policy',
  not_held: false,
  source_document_id: randomUUID(),
  ...change,
});
