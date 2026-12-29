// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the atlas schema (migrations 0439, 0440 and
// 0560, ADR 0016, ADR 0086, ADR 0132). Open grants data is what funders have published about
// organisations, so every column of it is public. A grant to an individual
// keeps nothing that could say who, which a check in the database enforces.
// A grant's rows go when the next load takes their place, or as soon as the
// operator takes the source off its list; what was loaded and when stays.
//
// What a workspace adds is its own working data: themes, stages, choices,
// saved views and the gaps staff note. A gap's title, reason and notes are
// staff's words about places and causes, which must not name a person, as
// Impact's notes must not; the screens say so beside each box. Nothing is
// personal or special category. One table names a party: which published
// recipients an organisation in the shared record is (migration 0560). That is
// an organisation and never a person, as a grant to a person keeps no name.

import type {
  ClassificationRegistry,
  FieldClassification,
  ProcessingEntry,
  ProcessingRegistry,
  SubjectPathRegistry,
} from '../classification.ts';

const internal: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'tenant_lifetime' },
};
const open: FieldClassification = {
  sensitivity: 'public',
  retention: { kind: 'tenant_lifetime' },
};

const key = { tenant_id: internal, id: internal } as const;
const added = { created_at: internal, created_by: internal } as const;
const changed = { ...added, updated_at: internal, updated_by: internal } as const;

export const atlas = {
  'atlas.source': {
    id: open,
    key: open,
    position: open,
    title: open,
    licence: open,
    licence_url: open,
    credit: open,
    since: open,
    current_load_id: open,
    last_checked_at: open,
    last_failure: open,
    withdrawn_at: open,
    created_at: open,
  },
  'atlas.source_load': {
    id: open,
    source_id: open,
    started_at: open,
    finished_at: open,
    replaced_at: open,
    abandoned_at: open,
    since: open,
    sha256: open,
    etag: open,
    grants: open,
    left_out: open,
  },
  'atlas.open_funder': {
    id: open,
    ref: open,
    name: open,
  },
  'atlas.open_grant': {
    load_id: open,
    id: open,
    grant_ref: open,
    funder_id: open,
    recipient_kind: open,
    recipient_name: open,
    recipient_ref: open,
    title: open,
    description: open,
    programme: open,
    subjects: open,
    currency: open,
    amount_minor: open,
    awarded_on: open,
    region_code: open,
    place_name: open,
    place_key: open,
    placed_by: open,
    licence: open,
    licence_url: open,
    publisher: open,
    recipient_charity: open,
    recipient_company: open,
    recipient_key: open,
    counted: open,
    words: open,
  },
  'atlas.setting': {
    ...key,
    years: internal,
    few_grants: internal,
    size_edges: internal,
    own_funder_id: internal,
    ...changed,
  },
  'atlas.theme': {
    ...key,
    name: internal,
    description: internal,
    words: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'atlas.place_choice': {
    ...key,
    place_key: internal,
    place_name: internal,
    region_code: internal,
    ...changed,
  },
  'atlas.recipient_match': {
    ...key,
    organisation_id: internal,
    recipient_ref: internal,
    recipient_key: internal,
    recipient_name: internal,
    same: internal,
    ...changed,
  },
  'atlas.gap_stage': {
    ...key,
    name: internal,
    closes: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'atlas.gap': {
    ...key,
    title: internal,
    why: internal,
    region_code: internal,
    theme_id: internal,
    stage_id: internal,
    owner_id: internal,
    review_on: internal,
    first_year_on: internal,
    last_year_on: internal,
    currency: internal,
    grants_then: internal,
    amount_then_minor: internal,
    own_grants_then: internal,
    own_amount_then_minor: internal,
    closed_at: internal,
    ...changed,
  },
  'atlas.gap_note': {
    ...key,
    gap_id: internal,
    body: internal,
    ...added,
  },
  'atlas.saved_view': {
    ...key,
    name: internal,
    filters: internal,
    shared: internal,
    ...added,
  },
} satisfies ClassificationRegistry;

export const atlasSubjects: SubjectPathRegistry = {};

/** Deciding what to fund next, from what others have published. */
const planning: ProcessingEntry = {
  purpose: 'programme_administration',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: [],
  dataCategories: [],
};

export const atlasProcessing: ProcessingRegistry<typeof atlas> = {
  'atlas.source': planning,
  'atlas.source_load': planning,
  'atlas.open_funder': planning,
  'atlas.open_grant': planning,
  'atlas.setting': planning,
  'atlas.theme': planning,
  'atlas.place_choice': planning,
  'atlas.recipient_match': planning,
  'atlas.gap_stage': planning,
  'atlas.gap': planning,
  'atlas.gap_note': planning,
  'atlas.saved_view': planning,
};
