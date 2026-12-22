// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the field schema (migration 0413, ADR 0080): the
// phones members use without a signal, the records taken out on them and
// what was sent back.
//
// Ids, kinds, codes, counts and times are internal, as are member ids, as
// elsewhere in the map. A phone's name is the member's own word for it: it
// may say whose it is, so it is personal, about the tenant's own staff.
//
// base holds a digest of each answer as it was taken out. Someone who can
// guess the answer could check the guess, so it is personal like the answer.
// answers holds what the phone sent, only while a clash waits for a person.
// Both are about the party in subject_party_id, and erasing it empties them.
//
// The rows stay for the tenant's lifetime as the record of what left the
// server and came back; nothing in them says what was written.

import type {
  ClassificationRegistry,
  FieldClassification,
  ProcessingEntry,
  ProcessingRegistry,
  Sensitivity,
  SubjectPathRegistry,
} from '../classification.ts';

const kept = (sensitivity: Sensitivity): FieldClassification => ({
  sensitivity,
  retention: { kind: 'tenant_lifetime' },
});

const internal = kept('internal');
const personal = kept('personal');

const key = { tenant_id: internal, id: internal } as const;

export const field = {
  'field.setting': {
    ...key,
    hold_days: internal,
    lock_minutes: internal,
    passcode_tries: internal,
    photos: internal,
    kinds_off: internal,
    created_at: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'field.device': {
    ...key,
    membership_id: internal,
    name: personal,
    last_seen_at: internal,
    stopped_at: internal,
    stopped_by: internal,
    created_at: internal,
  },
  'field.packet': {
    ...key,
    device_id: internal,
    membership_id: internal,
    record_kind: internal,
    record_id: internal,
    subject_party_id: internal,
    base: personal,
    expires_at: internal,
    closed_at: internal,
    created_at: internal,
  },
  'field.submission': {
    ...key,
    packet_id: internal,
    device_id: internal,
    membership_id: internal,
    send_id: internal,
    record_kind: internal,
    record_id: internal,
    subject_party_id: internal,
    status: internal,
    answers: personal,
    changed: internal,
    clashed: internal,
    kept_phone: internal,
    rewritten: internal,
    photo_count: internal,
    captured_at: internal,
    created_at: internal,
    settled_at: internal,
    settled_by: internal,
  },
} as const satisfies ClassificationRegistry;

export const fieldSubjects: SubjectPathRegistry = {
  'field.device': {
    kind: 'none',
    reason:
      "The tenant's own phones, by the membership that uses them. The account holds who that is.",
  },
  'field.packet': { kind: 'party', column: 'subject_party_id' },
  'field.submission': { kind: 'party', column: 'subject_party_id' },
};

const work = (about: boolean): ProcessingEntry => ({
  purpose: 'tenant_administration',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: about ? ['staff_member', 'applicant', 'applicant_contact'] : ['staff_member'],
  dataCategories: about ? ['identity', 'other'] : ['other'],
});

export const fieldProcessing: ProcessingRegistry<typeof field> = {
  'field.setting': { ...work(false), dataSubjects: [], dataCategories: [] },
  'field.device': { ...work(false), dataCategories: ['online_identifiers', 'other'] },
  'field.packet': work(true),
  'field.submission': work(true),
};
