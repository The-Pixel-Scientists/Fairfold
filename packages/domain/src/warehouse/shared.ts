// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The shared warehouse tables (ADR 0016) that every module's rows join to.
// `organisation`, its identifiers and `person` come only from the party
// module. `programme` and `commitment` take rows from any module, with
// `source_module`; grants feeds both. `date` is the platform's calendar and
// `commitment_month` its rollup of commitments.

import { column, nullable, sourceModule, type WarehouseTable } from './model.ts';

/** The dates that bound the `date` table, in the tenant's time zone. */
const commitmentDay = ['grants.decision.released_at', 'app.tenant.timezone'] as const;

const fiscalDay = [...commitmentDay, 'app.tenant.fiscal_year_start_month'] as const;

const identifierSources = [
  'party.organisation_identifier.scheme',
  'party.organisation_identifier.identifier',
  'party.organisation_identifier.verified_at',
] as const;

/**
 * The registers with their own checks, as the party module lists them
 * (identifierSchemeIds), each as a column: GB-CHC is `identifier_gb_chc`.
 * The party contribution's tests check the two lists match.
 */
export const identifierColumnSchemes = {
  identifier_gb_chc: 'GB-CHC',
  identifier_gb_sc: 'GB-SC',
  identifier_gb_nic: 'GB-NIC',
  identifier_gb_coh: 'GB-COH',
  identifier_gb_mpr: 'GB-MPR',
  identifier_xi_ror: 'XI-ROR',
} as const;

const verifiedIdentifiers = {
  identifier_gb_chc: nullable('text', ...identifierSources),
  identifier_gb_sc: nullable('text', ...identifierSources),
  identifier_gb_nic: nullable('text', ...identifierSources),
  identifier_gb_coh: nullable('text', ...identifierSources),
  identifier_gb_mpr: nullable('text', ...identifierSources),
  identifier_xi_ror: nullable('text', ...identifierSources),
} as const;

export const sharedTables = {
  organisation: {
    module: 'party',
    rows: 'Every organisation.',
    key: 'id',
    columns: {
      id: column('uuid', 'party.organisation.id'),
      status: column('text', 'party.party.status'),
      name: column('text', 'party.organisation.name'),
      legal_form: column('text', 'party.organisation.legal_form'),
      website: nullable('text', 'party.organisation.website'),
      // Its first identifier by scheme (GB-CHC, GB-SC, GB-NIC, GB-COH,
      // GB-MPR), as org-id.guide writes it: GB-CHC-1234567. Null if none.
      org_id: nullable(
        'text',
        'party.organisation_identifier.scheme',
        'party.organisation_identifier.identifier',
      ),
      // Whether staff verified that identifier. Null if none.
      org_id_verified: nullable(
        'boolean',
        'party.organisation_identifier.scheme',
        'party.organisation_identifier.verified_at',
      ),
      created_at: column('timestamptz', 'party.organisation.created_at'),
      // Its verified identifier on each register with its own checks, for
      // joining other data without matching names. Null if it has none there,
      // or staff have not verified it. brg_organisation_identifier holds
      // every identifier, any register's, verified or not.
      ...verifiedIdentifiers,
    },
  },
  organisation_identifier: {
    module: 'party',
    rows: 'Every identifier of every organisation, on any register, whether or not staff verified it.',
    key: 'id',
    columns: {
      id: column('uuid', 'party.organisation_identifier.id'),
      organisation_id: column('uuid', 'party.organisation_identifier.organisation_id'),
      // An org-id.guide list code, such as GB-CHC or US-EIN.
      scheme: column('text', 'party.organisation_identifier.scheme'),
      identifier: column('text', 'party.organisation_identifier.identifier'),
      verified: column('boolean', 'party.organisation_identifier.verified_at'),
      verified_at: nullable('timestamptz', 'party.organisation_identifier.verified_at'),
    },
  },
  organisation_field: {
    module: 'party',
    rows: "Each answer to one of the funder's own fields on an organisation, other than those marked personal: one row for each choice held in a list or yes-or-no field, and one row for a field of any other type.",
    key: 'id',
    columns: {
      // The organisation's id, the field's key and, for a choice, the choice's key:
      // `<id>:<field>:<choice>`, or `<id>:<field>` for a field of any other type.
      id: column(
        'text',
        'party.organisation.custom',
        'party.organisation.id',
        'app.tenant.custom_fields',
      ),
      organisation_id: column('uuid', 'party.organisation.id'),
      // The field's key and its name as the funder gives it now.
      field: column('text', 'app.tenant.custom_fields'),
      field_label: column('text', 'app.tenant.custom_fields'),
      // The field's type, such as `choice`, `text`, `number`, `money` or `date`.
      field_type: column('text', 'app.tenant.custom_fields'),
      // The choice's key (`yes` or `no` for a yes-or-no field) and its words
      // now; for any other field, its value as text and in words.
      value: column('text', 'party.organisation.custom'),
      value_label: column('text', 'party.organisation.custom', 'app.tenant.custom_fields'),
      // A number field's value; a money field's in minor units of the
      // funder's base currency; a date field's.
      value_number: nullable('numeric', 'party.organisation.custom'),
      value_minor: nullable('bigint', 'party.organisation.custom'),
      currency: nullable('text', 'app.tenant.base_currency'),
      value_date: nullable('date', 'party.organisation.custom'),
    },
  },
  person: {
    module: 'party',
    rows: 'Every person, applicants and staff alike, with no names or contact details.',
    key: 'id',
    columns: {
      id: column('uuid', 'party.person.id'),
      status: column('text', 'party.party.status'),
      created_at: column('timestamptz', 'party.person.created_at'),
    },
  },
  programme: {
    module: 'grants',
    rows: 'Every grants programme, whatever its status.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.programme.id'),
      source_module: sourceModule,
      title: column('text', 'grants.programme.title'),
      summary: column('text', 'grants.programme.summary'),
      status: column('text', 'grants.programme.status'),
      created_at: column('timestamptz', 'grants.programme.created_at'),
    },
  },
  commitment: {
    module: 'grants',
    rows: 'Released awards only: decisions accepted and released. Nothing from a decision before its release.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.decision.id'),
      source_module: sourceModule,
      programme_id: column('uuid', 'grants.round.programme_id'),
      // Null where the award is to a person, as a fellowship is.
      organisation_id: nullable('uuid', 'grants.application.organisation_id'),
      // The award as it was released.
      amount_minor: column('bigint', 'grants.decision.amount_minor'),
      // The award as it stands: after the last variation applied to it, or as released (#737).
      // 0 once the funder has withdrawn the offer (#1207).
      // Empty only in a version of the row kept before this column was.
      current_amount_minor: nullable(
        'bigint',
        'grants.decision.amount_minor',
        'grants.variation.award_after_minor',
        'grants.grant_status.status',
      ),
      currency: column('text', 'grants.decision.currency'),
      // The day it was released, in the tenant's time zone.
      committed_on: column('date', ...commitmentDay),
    },
  },
  date: {
    module: 'platform',
    rows: "Every day from the first commitment's day to the last.",
    key: 'date',
    columns: {
      date: column('date', ...commitmentDay),
      year: column('integer', ...commitmentDay),
      quarter: column('integer', ...commitmentDay),
      month: column('integer', ...commitmentDay),
      // The calendar year in which its fiscal year starts, and its quarter of that fiscal year.
      fiscal_year: column('integer', ...fiscalDay),
      fiscal_quarter: column('integer', ...fiscalDay),
    },
  },
  commitment_month: {
    module: 'platform',
    rows: 'Released awards added up by programme, month of release and currency, from current commitments, without those whose offer was withdrawn.',
    key: 'id',
    columns: {
      // The programme's id, the month's first day and the currency, joined by colons.
      id: column('text', 'grants.round.programme_id', ...commitmentDay, 'grants.decision.currency'),
      month: column('date', ...commitmentDay),
      programme_id: column('uuid', 'grants.round.programme_id'),
      currency: column('text', 'grants.decision.currency', ...commitmentDay),
      awards: column('integer', 'grants.decision.id', ...commitmentDay),
      amount_minor: column('bigint', 'grants.decision.amount_minor', ...commitmentDay),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
