// SPDX-License-Identifier: AGPL-3.0-or-later
//
// CRM's own warehouse tables (ADR 0016, #370): its lists and who is on them
// by kind, each note, call, meeting, email and event on a record's timeline,
// the relationships between records, and the merges staff made. So Reporting
// can say how often an organisation was spoken to, how its lists grow and
// how much tidying the shared record needs.
//
// Only ids, codes, dates and the tenant's own names for relationship kinds
// go, each internal in the classification map. An organisation goes by its
// party id, which joins to `organisation`; a person never does, even by id:
// a row about one says `person` and no more. A timeline item's summary, an
// email's words and addresses, a list's or segment's name and description,
// external ids, imports and who did what stay behind.

import { column, nullable, type WarehouseTable } from './model.ts';

export const crmTables = {
  crm_list: {
    module: 'crm',
    rows: 'Every CRM list, archived ones included, without its name or description.',
    key: 'id',
    columns: {
      id: column('uuid', 'crm.list.id'),
      archived_at: nullable('timestamptz', 'crm.list.archived_at'),
      created_at: column('timestamptz', 'crm.list.created_at'),
    },
  },
  crm_list_member: {
    module: 'crm',
    rows: 'Every organisation and person on a CRM list now; a person is counted, not identified.',
    key: 'id',
    columns: {
      id: column('uuid', 'crm.list_member.id'),
      list_id: column('uuid', 'crm.list_member.list_id'),
      // organisation or person.
      party_kind: column('text', 'party.party.kind'),
      // Null for a person.
      organisation_id: nullable('uuid', 'crm.list_member.party_id', 'party.party.kind'),
      added_at: column('timestamptz', 'crm.list_member.created_at'),
    },
  },
  crm_interaction: {
    module: 'crm',
    rows: "Every item on a record's timeline, without its summary; a person is counted, not identified.",
    key: 'id',
    columns: {
      id: column('uuid', 'crm.interaction.id'),
      // organisation or person.
      party_kind: column('text', 'party.party.kind'),
      // Null for a person.
      organisation_id: nullable('uuid', 'crm.interaction.party_id', 'party.party.kind'),
      // note, call, meeting, email, application_submitted or decision_released.
      kind: column('text', 'crm.interaction.kind'),
      // The tool it came from: crm for one staff recorded.
      recorded_in: column('text', 'crm.interaction.source_module'),
      occurred_at: column('timestamptz', 'crm.interaction.occurred_at'),
    },
  },
  crm_relationship: {
    module: 'crm',
    rows: 'Every relationship between two records, ended ones included; a person is counted, not identified.',
    key: 'id',
    columns: {
      id: column('uuid', 'crm.relationship.id'),
      // Such as partner or trustee; custom for a kind the organisation added.
      kind: column('text', 'crm.relationship.kind'),
      // The organisation's own name for a kind it added; null for the rest.
      kind_label: nullable('text', 'crm.relationship_kind.label'),
      // organisation or person, for each end.
      from_kind: column('text', 'crm.relationship.from_kind'),
      from_organisation_id: nullable(
        'uuid',
        'crm.relationship.from_party_id',
        'crm.relationship.from_kind',
      ),
      to_kind: column('text', 'crm.relationship.to_kind'),
      to_organisation_id: nullable(
        'uuid',
        'crm.relationship.to_party_id',
        'crm.relationship.to_kind',
      ),
      starts_on: nullable('date', 'crm.relationship.starts_on'),
      ends_on: nullable('date', 'crm.relationship.ends_on'),
    },
  },
  crm_merge: {
    module: 'crm',
    rows: 'Every merge of two records, and every merge undone, without which records they were.',
    key: 'id',
    columns: {
      id: column('uuid', 'crm.merge_record.id'),
      // organisation or person.
      party_kind: column('text', 'crm.merge_record.kind'),
      // merge or unmerge.
      action: column('text', 'crm.merge_record.action'),
      merged_at: column('timestamptz', 'crm.merge_record.merged_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
