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
// category. A service person row (migration 0565) says that somebody was sent
// to the funder's mailing service: the id the service knows them by is made
// from their address, so it is personal, and the worker clears it once the
// service has deleted them or the link has ended.
//
// Every row is kept for the tenant's lifetime: a mailing and its deliveries
// are the funder's record of what it sent to whom, and of the consent check
// behind each send. A delivery keeps the id it was sent to, and party erases
// the person. Erasure clears the words of every story the person is in,
// takes down the ones that are published and deletes their pictures
// (engage.erase_subject(), ADR 0071); the consent rows stay as the record
// that consent was held. A story that comes down for any reason loses its
// pictures' files and keeps the rows.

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

/** Words anyone may read once the page is published. */
const published: FieldClassification = {
  sensitivity: 'public',
  retention: { kind: 'tenant_lifetime' },
};

const personal: FieldClassification = {
  sensitivity: 'personal',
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
    covers_pictures: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
  'engage.story_picture': {
    ...key,
    story_id: internal,
    file_id: internal,
    alt_text: internal,
    caption: internal,
    credit: internal,
    usage_right: internal,
    shows_people: internal,
    removed_at: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
  },
  'engage.story_picture_person': {
    ...key,
    story_id: internal,
    picture_id: internal,
    consent_id: internal,
    created_at: internal,
  },
  'engage.public_page': {
    ...key,
    heading: published,
    introduction: published,
    show_stories: internal,
    show_awards: internal,
    show_amounts: internal,
    include_individuals: internal,
    awards_from: internal,
    published: internal,
    ...times,
    updated_by: internal,
  },
  'engage.unlisted_award': {
    ...key,
    application_id: internal,
    reason: internal,
    created_at: internal,
    created_by: internal,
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
  'engage.service_link': {
    ...key,
    service: internal,
    sealed_secret: internal,
    key_version: internal,
    key_changed_at: internal,
    account_name: internal,
    audiences: internal,
    audience_id: internal,
    audience_name: internal,
    purpose: internal,
    status: internal,
    problem: internal,
    read_to: internal,
    synced_at: internal,
    ...times,
    created_by: internal,
    updated_by: internal,
    ended_at: internal,
    ended_by: internal,
  },
  'engage.service_share': {
    ...key,
    link_id: internal,
    audience_kind: internal,
    audience_id: internal,
    tag: internal,
    problem: internal,
    created_at: internal,
    created_by: internal,
    ended_at: internal,
    ended_by: internal,
  },
  'engage.service_person': {
    ...key,
    link_id: internal,
    person_id: internal,
    external_id: personal,
    state: internal,
    code: internal,
    share_ids: internal,
    wanted_ids: internal,
    todo: internal,
    sent_at: internal,
    checked_at: internal,
    ...times,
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
  'engage.story_picture': {
    kind: 'none',
    reason: 'A picture in a story; who can be recognised in it is each story picture person row.',
  },
  'engage.story_picture_person': {
    kind: 'join',
    column: 'consent_id',
    table: 'engage.story_consent',
  },
  'engage.public_page': { kind: 'none', reason: "The funder's own words and choices." },
  'engage.unlisted_award': {
    kind: 'none',
    reason: "The funder's choice about an award, with staff's reason; the grant is its own record.",
  },
  'engage.event': {
    kind: 'none',
    reason: "The funder's own gathering; who came is each attendance row.",
  },
  'engage.event_attendee': { kind: 'party', column: 'person_id' },
  'engage.service_link': {
    kind: 'none',
    reason: "The funder's link to its mailing service, about no one.",
  },
  'engage.service_share': {
    kind: 'none',
    reason:
      'Which list or segment goes to the mailing service; who went is each service person row.',
  },
  'engage.service_person': { kind: 'party', column: 'person_id' },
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
  // Pictures of funded work. Who can be recognised in one is the next table.
  'engage.story_picture': communications({
    legalBasis: 'consent',
    dataSubjects: [],
    dataCategories: [],
  }),
  'engage.story_picture_person': communications({
    legalBasis: 'consent',
    dataSubjects: ['applicant', 'applicant_contact'],
    dataCategories: ['other'],
  }),
  // What the funder's public page says and shows.
  'engage.public_page': communications({
    legalBasis: 'legitimate_interests',
    dataSubjects: [],
    dataCategories: [],
  }),
  'engage.unlisted_award': communications({
    legalBasis: 'legitimate_interests',
    dataSubjects: [],
    dataCategories: [],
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
  // The funder's link to its own mailing service, and who was sent there.
  'engage.service_link': communications({
    legalBasis: 'consent',
    dataSubjects: [],
    dataCategories: [],
  }),
  'engage.service_share': communications({
    legalBasis: 'consent',
    dataSubjects: [],
    dataCategories: [],
  }),
  // An address and a name go to the service, which is the funder's own processor.
  'engage.service_person': {
    ...communications({
      legalBasis: 'consent',
      dataSubjects: ['applicant', 'applicant_contact'],
      dataCategories: ['contact', 'other'],
    }),
    processors: ['hosting', 'backup', 'mailing_service'],
  },
};
