// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisation Profile's own warehouse tables (ADR 0016, #364): the
// documents an organisation keeps and when each runs out, its yearly
// figures, the shares it was asked for and how each ended, and the profiles
// a funder asked organisations for. So Reporting can say how long a share
// takes, how many documents have run out and how income has moved.
//
// Only ids, codes, counts, dates, figures and the tenant's own words for a
// kind of document or a request go, each internal in the classification
// map. No person goes, and nor does anything an organisation says about
// itself: its details, contacts, extra answers, bank evidence, the title of
// a document, what was shared or why a share was refused.

import { column, nullable, type WarehouseTable } from './model.ts';

export const passportTables = {
  passport_document: {
    module: 'passport',
    rows: 'Every document on the profile at its newest version, archived ones included, without its title or file.',
    key: 'id',
    columns: {
      id: column('uuid', 'passport.document.id'),
      kind: column('text', 'passport.document_kind.name'),
      // Whether the organisation says every funder is likely to want one.
      needed: column('boolean', 'passport.document_kind.needed'),
      versions: column('integer', 'passport.document_version.number'),
      approved_on: nullable('date', 'passport.document_version.approved_on'),
      // Null where it has no last day.
      expires_on: nullable('date', 'passport.document_version.expires_on'),
      created_at: column('timestamptz', 'passport.document.created_at'),
      archived_at: nullable('timestamptz', 'passport.document.archived_at'),
    },
  },
  passport_year: {
    module: 'passport',
    rows: "Every financial year on the profile, with the organisation's own figures for it.",
    key: 'id',
    columns: {
      id: column('uuid', 'passport.profile_year.id'),
      ended_on: column('date', 'passport.profile_year.ended_on'),
      currency: column('text', 'passport.profile_year.currency'),
      income_minor: column('bigint', 'passport.profile_year.income_minor'),
      spending_minor: column('bigint', 'passport.profile_year.spending_minor'),
      reserves_minor: nullable('bigint', 'passport.profile_year.reserves_minor'),
      employees: nullable('integer', 'passport.profile_year.employees'),
      volunteers: nullable('integer', 'passport.profile_year.volunteers'),
      // audited, examined or not_checked.
      accounts_checked: column('text', 'passport.profile_year.accounts_checked'),
    },
  },
  passport_share: {
    module: 'passport',
    rows: 'Every share a funder asked for and how it ended, without what was shared.',
    key: 'id',
    columns: {
      id: column('uuid', 'passport.share.id'),
      funder: column('text', 'passport.funder_connection.funder_name'),
      purpose: column('text', 'passport.share.purpose'),
      // waiting, approved or refused.
      status: column('text', 'passport.share.status'),
      opened_at: column('timestamptz', 'passport.share.opened_at'),
      closes_on: column('date', 'passport.share.closes_on'),
      decided_at: nullable('timestamptz', 'passport.share.decided_at'),
      // The documents that went with it; those answered "not held" are not counted.
      documents: column('integer', 'passport.share_document.document_id'),
    },
  },
  passport_request: {
    module: 'passport',
    rows: 'Every profile asked of an organisation, and how far it has got, without what came back.',
    key: 'id',
    columns: {
      id: column('uuid', 'passport.profile_request.id'),
      organisation_id: column('uuid', 'passport.profile_request.organisation_id'),
      application_id: nullable('uuid', 'passport.profile_request.application_id'),
      purpose: column('text', 'passport.profile_request.purpose'),
      // open, received, refused or cancelled.
      status: column('text', 'passport.profile_request.status'),
      created_at: column('timestamptz', 'passport.profile_request.created_at'),
      closes_on: column('date', 'passport.profile_request.closes_on'),
      opened_at: nullable('timestamptz', 'passport.profile_request.opened_at'),
      answered_at: nullable('timestamptz', 'passport.profile_request.answered_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
