// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the import routes and the parse job read from the platform (ADR 0016,
// ADR 0017). crm never touches a party table or the object store: the
// platform passes in party's contract and the file service's clean-only
// read, in the caller's transaction, so row-level security keeps every
// answer in the caller's tenant.

import { currencyOf, fieldsFor, readCustomFields } from '@pixel-scientists/domain/platform';
import type { DateOrder, ImportChoice } from '@pixel-scientists/domain/platform';
import type {
  DuplicateCandidate,
  NewParty,
  NewPartyPermission,
  PartyImportRecords,
  PartyKind,
} from '@pixel-scientists/party/contracts';

import type { ImportRules } from '../../contracts/index.ts';
import type { Tx } from '../context.ts';

export interface ImportDependencies {
  readonly files: {
    /** The bytes of a clean file in this tenant; null for one that is missing, not clean or erased. */
    open(tx: Tx, fileId: string): Promise<AsyncIterable<Uint8Array> | null>;
  };
  readonly parties: {
    /**
     * Party's candidates for a record that does not exist yet, strongest first. Nothing is
     * stored, linked or flagged (ADR 0025).
     */
    duplicates(tx: Tx, party: NewParty): Promise<readonly DuplicateCandidate[]>;
    /**
     * Creates the record for `by`, as staff's own: identifiers unverified, no contact link,
     * consent, preference or account. It writes no audit event; the caller does.
     */
    create(
      tx: Tx,
      party: NewParty,
      by: { readonly membershipId: string; readonly permission?: NewPartyPermission },
    ): Promise<string>;
    /** The records a file's rows match, and the staff change of one (ADR 0067). */
    readonly existing: PartyImportRecords<Tx>['existing'];
    readonly changedByHand: PartyImportRecords<Tx>['changedByHand'];
    readonly held: PartyImportRecords<Tx>['held'];
    readonly change: PartyImportRecords<Tx>['change'];
  };
  /** A SHA-256 digest, so a row keeps what it was compared with and no value. */
  readonly digest: (text: string) => string;
  /** Sends the parse job in the request's transaction, for the job's own id and nothing else. */
  readonly queueParse: (
    tx: Tx,
    importId: string,
    by: { readonly membershipId: string; readonly requestId: string },
  ) => Promise<void>;
}

type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type Tables = {
  'crm.import_job': {
    tenant_id: string;
    id: Generated<string>;
    file_id: string;
    target_kind: PartyKind;
    header_row: boolean;
    column_mapping: unknown;
    source_id: string | null;
    choices: unknown;
    dates: DateOrder;
    state: Generated<string>;
    row_count: Generated<number>;
    valid_count: Generated<number>;
    created_count: Generated<number>;
    changed_count: Generated<number>;
    linked_count: Generated<number>;
    error_code: string | null;
    requested_by: string;
    confirmed_by: string | null;
    completed_at: Date | null;
    created_at: Generated<Date>;
  };
  'crm.import_row': {
    tenant_id: string;
    id: Generated<string>;
    job_id: string;
    row_number: number;
    cells: unknown;
    errors: unknown;
    duplicate_party_id: string | null;
    created_party_id: string | null;
    matched_party_id: string | null;
    changed_fields: Generated<string[]>;
    compared: string | null;
    outcome: string | null;
  };
  'crm.external_reference': {
    id: Generated<string>;
    tenant_id: string;
    party_id: string;
    system: string;
    source_id: string | null;
    external_id: string;
    added_by: string;
  };
  'app.import_source': { id: string; name: string };
  'app.tenant': { custom_fields: unknown; base_currency: string };
  'app.file': {
    id: string;
    content_type: string;
    job_output: boolean;
    created_by: string;
  };
  'app.tenant_module': { module: string; enabled: boolean };
};

/** The transaction typed to the tables an import uses. */
export const importDb = (tx: Tx) => tx.$extendTables<Tables>();

export type ImportDb = ReturnType<typeof importDb>;

/** Whether the tenant has crm switched on; a missing row is off. */
export async function crmEnabled(tx: Tx): Promise<boolean> {
  const row = await importDb(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'crm')
    .executeTakeFirst();
  return row?.enabled === true;
}

/** How a job's file is read: its own choices and dates, with the funder's fields and currency now. */
export async function importRules(
  tx: Tx,
  job: { readonly target_kind: PartyKind; readonly choices: unknown; readonly dates: DateOrder },
): Promise<ImportRules> {
  const tenant = await importDb(tx)
    .selectFrom('app.tenant')
    .select(['custom_fields', 'base_currency'])
    .executeTakeFirst();
  return {
    choices: job.choices as ImportChoice[],
    dates: job.dates,
    currency: currencyOf(tenant?.base_currency ?? 'GBP'),
    fields: fieldsFor(readCustomFields(tenant?.custom_fields), job.target_kind),
  };
}

/** Which record holds each reference in one of the funder's systems. */
export async function partiesByReference(
  tx: Tx,
  sourceId: string | null,
  references: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const found = new Map<string, string>();
  if (sourceId === null) return found;
  const wanted = [...new Set(references)];
  for (let start = 0; start < wanted.length; start += 1000) {
    const rows = await importDb(tx)
      .selectFrom('crm.external_reference')
      .select(['external_id', 'party_id'])
      .where('source_id', '=', sourceId)
      .where('external_id', 'in', wanted.slice(start, start + 1000))
      .execute();
    for (const row of rows) found.set(row.external_id, row.party_id);
  }
  return found;
}
