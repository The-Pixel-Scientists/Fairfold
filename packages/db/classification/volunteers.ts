// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the volunteers schema (migrations 0410, 0411, 0429
// and 0465, ADR 0016, ADR 0076). How an organisation runs volunteering, its roles and
// its shifts are its own words and must not name a person; the screens say
// so beside the box. volunteers.volunteer names one person in the shared
// record, and every other row about someone names their volunteer row, so
// one path reaches them all.
//
// Free text about a volunteer is personal: staff's note, why they want to
// help, what a reference or training was, what a claim says. It is cleared
// when the person is erased. What stays is ids, days, codes, times and
// amounts, the organisation's record of who helped and what it paid. A check
// is recorded as seen, with its level and day: what it says is never asked
// for or stored (ADR 0041), so nothing here is special category or about an
// offence.
//
// An insurer or an inquiry may ask years later who volunteered and what was
// checked, so how long someone's record is kept after they stop is the
// organisation's to say (volunteers.setting.keep_years). Then who they were,
// what was written about them, their checks, thank-yous and receipts go, and
// their own account on what they did for themselves on the portal. The roles,
// days, hours and amounts name nobody by then, and stay.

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
const untilCleared = {
  kind: 'tool_setting',
  policy: 'volunteer_records',
  setting: 'volunteers.setting.keep_years',
} as const;
/** What goes once someone's time is up. */
const cleared: FieldClassification = { sensitivity: 'internal', retention: untilCleared };
const personal: FieldClassification = { sensitivity: 'personal', retention: untilCleared };

const clearedKey = { tenant_id: cleared, id: cleared } as const;
const clearedChanged = {
  created_at: cleared,
  created_by: cleared,
  updated_at: cleared,
  updated_by: cleared,
} as const;

const key = { tenant_id: internal, id: internal } as const;
/** On a row someone may make about themselves on the portal: their own account goes, a member's stays. */
const madeByThem = { created_at: internal, created_by: cleared } as const;
const changedByThem = { ...madeByThem, updated_at: internal, updated_by: cleared } as const;
const changed = {
  created_at: internal,
  created_by: internal,
  updated_at: internal,
  updated_by: internal,
} as const;

export const volunteers = {
  'volunteers.setting': {
    ...key,
    intro: internal,
    hours_need_confirming: internal,
    lead_confirms_hours: internal,
    own_moves: internal,
    cancel_notice_hours: internal,
    remind_days: internal,
    takes_expenses: internal,
    emails_volunteers: internal,
    keep_years: internal,
    ...changed,
  },
  'volunteers.stage': {
    ...key,
    name: internal,
    kind: internal,
    position: internal,
    gate: internal,
    portal_words: internal,
    archived_at: internal,
    ...changed,
  },
  'volunteers.requirement': {
    ...key,
    name: internal,
    kind: internal,
    guidance: internal,
    levels: internal,
    quantity: internal,
    valid_months: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'volunteers.list_item': {
    ...key,
    list: internal,
    name: internal,
    unit: internal,
    rate_minor: internal,
    currency: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'volunteers.role': {
    ...key,
    title: internal,
    summary: internal,
    description: internal,
    place: internal,
    commitment: internal,
    status: internal,
    places: internal,
    closes_on: internal,
    application_form_id: internal,
    lead_id: internal,
    opened_at: internal,
    ...changed,
  },
  'volunteers.role_requirement': {
    ...key,
    role_id: internal,
    requirement_id: internal,
    created_at: internal,
    created_by: internal,
  },
  'volunteers.volunteer': {
    ...key,
    person_id: cleared,
    since_on: internal,
    left_on: internal,
    back_on: internal,
    leaving_reason_id: internal,
    note: personal,
    cleared_at: internal,
    ...changedByThem,
  },
  'volunteers.involvement': {
    ...key,
    volunteer_id: internal,
    role_id: internal,
    stage_id: internal,
    source: internal,
    response_id: cleared,
    message: personal,
    started_on: internal,
    ended_on: internal,
    ...changedByThem,
  },
  'volunteers.stage_move': {
    ...key,
    involvement_id: internal,
    from_stage_id: internal,
    to_stage_id: internal,
    missing: internal,
    note: personal,
    ...madeByThem,
  },
  'volunteers.evidence': {
    ...clearedKey,
    volunteer_id: cleared,
    requirement_id: cleared,
    status: cleared,
    level: cleared,
    detail: personal,
    seen_on: cleared,
    seen_by: cleared,
    expires_on: cleared,
    soon_told_at: cleared,
    lapsed_told_at: cleared,
    ...clearedChanged,
  },
  'volunteers.thanks': {
    ...clearedKey,
    volunteer_id: cleared,
    kind_id: cleared,
    given_on: cleared,
    message: personal,
    shown: cleared,
    ...clearedChanged,
  },
  'volunteers.shift': {
    ...key,
    role_id: internal,
    series_id: internal,
    starts_at: internal,
    ends_at: internal,
    place: internal,
    note: internal,
    places: internal,
    self_booking: internal,
    status: internal,
    ...changed,
  },
  'volunteers.booking': {
    ...key,
    shift_id: internal,
    volunteer_id: internal,
    status: internal,
    source: internal,
    ...changedByThem,
  },
  'volunteers.hours': {
    ...key,
    volunteer_id: internal,
    role_id: internal,
    booking_id: internal,
    worked_on: internal,
    minutes: internal,
    note: personal,
    status: internal,
    return_note: personal,
    decided_at: internal,
    decided_by: internal,
    ...changedByThem,
  },
  'volunteers.expense_claim': {
    ...key,
    volunteer_id: internal,
    status: internal,
    currency: internal,
    total_minor: internal,
    note: personal,
    return_note: personal,
    approval_request_id: internal,
    definition_key: internal,
    step_id: internal,
    paid_on: internal,
    paid_by: internal,
    paid_reference: internal,
    ...changedByThem,
  },
  'volunteers.receipt': {
    ...clearedKey,
    claim_id: cleared,
    file_id: cleared,
    created_at: cleared,
    created_by: cleared,
  },
  'volunteers.expense_item': {
    ...key,
    claim_id: internal,
    kind_id: internal,
    position: internal,
    spent_on: internal,
    detail: personal,
    quantity: internal,
    amount_minor: internal,
    receipt_seen: internal,
    ...madeByThem,
  },
  'volunteers.reminder': {
    ...key,
    day: internal,
    recipient_membership_id: internal,
    soon: internal,
    lapsed: internal,
    status: internal,
    outcome_code: internal,
    created_at: internal,
    updated_at: internal,
  },
  'volunteers.notice': {
    ...key,
    volunteer_id: internal,
    kind: internal,
    shift_id: internal,
    shifts: internal,
    status: internal,
    outcome_code: internal,
    created_at: internal,
    updated_at: internal,
  },
} satisfies ClassificationRegistry;

const viaVolunteer = {
  kind: 'join',
  column: 'volunteer_id',
  table: 'volunteers.volunteer',
} as const;

/** Every row about someone reaches them through their volunteer row. */
export const volunteersSubjects: SubjectPathRegistry = {
  'volunteers.volunteer': { kind: 'party', column: 'person_id' },
  'volunteers.involvement': viaVolunteer,
  'volunteers.stage_move': {
    kind: 'join',
    column: 'involvement_id',
    table: 'volunteers.involvement',
  },
  'volunteers.evidence': viaVolunteer,
  'volunteers.thanks': viaVolunteer,
  'volunteers.booking': viaVolunteer,
  'volunteers.hours': viaVolunteer,
  'volunteers.expense_claim': viaVolunteer,
  'volunteers.notice': viaVolunteer,
  'volunteers.receipt': {
    kind: 'join',
    column: 'claim_id',
    table: 'volunteers.expense_claim',
  },
  'volunteers.expense_item': {
    kind: 'join',
    column: 'claim_id',
    table: 'volunteers.expense_claim',
  },
};

const setUp: ProcessingEntry = {
  purpose: 'volunteering',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: [],
  dataCategories: [],
};
const about = (
  ...dataCategories: ProcessingEntry['dataCategories'][number][]
): ProcessingEntry => ({
  ...setUp,
  dataSubjects: ['volunteer'],
  dataCategories,
});

export const volunteersProcessing: ProcessingRegistry<typeof volunteers> = {
  'volunteers.setting': setUp,
  'volunteers.stage': setUp,
  'volunteers.requirement': setUp,
  'volunteers.list_item': setUp,
  'volunteers.role': setUp,
  'volunteers.role_requirement': setUp,
  'volunteers.volunteer': about('identity', 'other'),
  'volunteers.involvement': about('other'),
  'volunteers.stage_move': about('other'),
  'volunteers.evidence': about('other'),
  'volunteers.thanks': about('other'),
  'volunteers.shift': setUp,
  'volunteers.booking': about('other'),
  'volunteers.hours': about('other'),
  'volunteers.expense_claim': about('financial', 'other'),
  'volunteers.expense_item': about('financial', 'other'),
  'volunteers.receipt': {
    ...about('financial', 'other'),
    processors: ['hosting', 'backup', 'malware_scanning'],
  },
  'volunteers.reminder': { ...setUp, processors: ['hosting', 'backup', 'email'] },
  'volunteers.notice': { ...about('other'), processors: ['hosting', 'backup', 'email'] },
};
