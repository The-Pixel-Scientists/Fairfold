// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the engage schema (migration 0173, ADR 0016,
// ADR 0033). A mailing is the funder's own message to many people: its
// name, subject and words are staff's, and must not be about one person, as
// a crm list's description must not; the screen says so beside the box. A
// delivery is the record that one person was sent a mailing or left out,
// and why: ids, a state, a code and times. It holds a person id and never an
// address, a name or the message, so nothing in it is personal, and its
// subject path is the person. A story is staff's words about funded work,
// published only with the consent of the people in it; each consent row
// names its person and holds dates and codes. An event is the funder's own
// gathering; each attendance row names its person, the organisation they
// came for, and a status. A mailing template (migration 0309) is staff's
// reusable words, under the same rule as a mailing's. Nothing is special
// category.
//
// Every row is kept for the tenant's lifetime: a mailing and its deliveries
// are the funder's record of what it sent to whom, and of the consent check
// behind each send. Erasure has nothing to clear here: party erases the
// person, and the delivery keeps the id it was sent to.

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

const key = { tenant_id: internal, id: internal } as const;
const times = { created_at: internal, updated_at: internal } as const;

export const engage = {
  'engage.mailing': {
    ...key,
    name: internal,
    subject: internal,
    body: internal,
    audience_kind: internal,
    audience_id: internal,
    purpose: internal,
    state: internal,
    queued_at: internal,
    queued_by: internal,
    completed_at: internal,
    send_after: internal,
    form_id: internal,
    retries: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
  'engage.mailing_template': {
    ...key,
    name: internal,
    subject: internal,
    body: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
  'engage.delivery': {
    ...key,
    mailing_id: internal,
    person_id: internal,
    state: internal,
    code: internal,
    attempted_at: internal,
    retries: internal,
    ...times,
  },
  'engage.story': {
    ...key,
    title: internal,
    body: internal,
    state: internal,
    published_at: internal,
    published_by: internal,
    withdrawn_at: internal,
    withdrawn_by: internal,
    withdrawal_reason: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
  'engage.story_consent': {
    ...key,
    story_id: internal,
    person_id: internal,
    given_on: internal,
    given_how: internal,
    withdrawn_on: internal,
    withdrawal_reason: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
  'engage.event': {
    ...key,
    title: internal,
    kind: internal,
    starts_on: internal,
    ends_on: internal,
    place: internal,
    description: internal,
    capacity: internal,
    programme_id: internal,
    registration_form_id: internal,
    cancelled_at: internal,
    cancelled_by: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
  'engage.event_attendee': {
    ...key,
    event_id: internal,
    person_id: internal,
    organisation_id: internal,
    status: internal,
    source: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
} satisfies ClassificationRegistry;

/** A mailing is about no person; a delivery is about the person it went to. */
export const engageSubjects: SubjectPathRegistry = {
  'engage.delivery': { kind: 'party', column: 'person_id' },
  'engage.story': {
    kind: 'none',
    reason:
      "Staff's words about funded work, published with consent; who is in it is each consent row.",
  },
  'engage.story_consent': { kind: 'party', column: 'person_id' },
  'engage.event': {
    kind: 'none',
    reason: "The funder's own gathering; who came is each attendance row.",
  },
  'engage.event_attendee': { kind: 'party', column: 'person_id' },
};

const communications = (
  entry: Pick<ProcessingEntry, 'legalBasis' | 'dataSubjects' | 'dataCategories'>,
): ProcessingEntry => ({
  purpose: 'communications',
  processors: ['hosting', 'backup', 'email'],
  ...entry,
});

export const engageProcessing: ProcessingRegistry<typeof engage> = {
  'engage.mailing': communications({
    legalBasis: 'legitimate_interests',
    dataSubjects: [],
    dataCategories: [],
  }),
  // Reusable words for a mailing, about no person (#189).
  'engage.mailing_template': communications({
    legalBasis: 'legitimate_interests',
    dataSubjects: [],
    dataCategories: [],
  }),
  // Marketing is sent only with the person's consent (ADR 0033).
  'engage.delivery': communications({
    legalBasis: 'consent',
    dataSubjects: ['applicant', 'applicant_contact'],
    dataCategories: ['other'],
  }),
  'engage.story': communications({
    legalBasis: 'consent',
    dataSubjects: [],
    dataCategories: [],
  }),
  // The record of a person's consent to appear in a story, and its end.
  'engage.story_consent': communications({
    legalBasis: 'consent',
    dataSubjects: ['applicant', 'applicant_contact'],
    dataCategories: ['other'],
  }),
  'engage.event': communications({
    legalBasis: 'legitimate_interests',
    dataSubjects: [],
    dataCategories: [],
  }),
  // Who was invited to, registered for and came to the funder's events.
  'engage.event_attendee': communications({
    legalBasis: 'legitimate_interests',
    dataSubjects: ['applicant', 'applicant_contact'],
    dataCategories: ['other'],
  }),
};
