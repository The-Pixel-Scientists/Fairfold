// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the connect schema (migrations 0183, 0184 and
// 0194; ADR 0044, ADR 0048). connect holds the tenant's API clients, their credentials,
// their webhooks and the log of what was delivered. Only a change an agent
// proposed names a party, where the record it would change is one. A client's name is staff's label for one of
// their own systems and must not name a person; the screen says so beside
// the box. A webhook's address is the tenant's own receiver. Secrets are
// kept as hashes or sealed, and the delivery log holds ids, codes, times
// and status codes: never a body, a header or a value from an event.
// Nothing is personal, except an agent's draft and a change it proposes, and
// nothing is special category.
//
// Clients, their secrets and webhooks are kept for the tenant's lifetime:
// a revoked client stays as the record of what once had access. An access
// token is deleted within a day of running out, and the delivery log is
// kept 30 days.
//
// Agent access (ADR 0048) adds the tenant's switch and enabled tools, the
// agent clients it registers, members' connections, and the record of each
// tool call: ids, tool names and status codes, never an argument or a
// result. A connection names its member by membership id, as an actor
// column does. These are kept for the tenant's lifetime, like the audit
// log they stand beside. A code or a token is deleted within a day of
// running out.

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

/** An access token lasts 15 minutes and is deleted within a day of that. */
const token: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 1, from: 'expires_at' },
};

/** The delivery log: DELIVERY_LOG_DAYS in connect's contracts. */
const log: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 30, from: 'created_at' },
};

/** An agent's draft: words for the member it acts for, kept like a note. */
const personal: FieldClassification = {
  sensitivity: 'personal',
  retention: { kind: 'tenant_lifetime' },
};

/**
 * A change an agent proposed, deleted a year after it was settled unless the
 * tenant sets another time, from 30 days to seven years (ADR 0082). One that
 * nobody settles settles itself when it runs out.
 */
const proposed: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 365, from: 'settled_at' },
};
const proposedWords: FieldClassification = { ...proposed, sensitivity: 'personal' };

const key = { tenant_id: internal, id: internal } as const;
const times = { created_at: internal, updated_at: internal } as const;
const actors = { created_by: internal, updated_by: internal } as const;

export const connect = {
  'connect.api_client': {
    ...key,
    name: internal,
    permissions: internal,
    ceiling: internal,
    requests_per_minute: internal,
    changes_approved_by: internal,
    changes_approved_at: internal,
    last_used_at: internal,
    revoked_at: internal,
    ...times,
    ...actors,
  },
  'connect.api_client_secret': {
    ...key,
    client_id: internal,
    secret_hash: internal,
    expires_at: internal,
    revoked_at: internal,
    created_at: internal,
    created_by: internal,
  },
  'connect.api_token': {
    tenant_id: token,
    id: token,
    client_id: token,
    token_hash: token,
    expires_at: token,
    created_at: token,
  },
  'connect.webhook': {
    ...key,
    client_id: internal,
    url: internal,
    event_types: internal,
    paused: internal,
    failing_since: internal,
    disabled_at: internal,
    removed_at: internal,
    secret: internal,
    secret_key_version: internal,
    secret_rotated_at: internal,
    previous_secret: internal,
    previous_secret_key_version: internal,
    previous_secret_until: internal,
    ...times,
    ...actors,
  },
  'connect.webhook_delivery': {
    tenant_id: log,
    id: log,
    webhook_id: log,
    event_id: log,
    event_type: log,
    sequence: log,
    resent_from: log,
    state: log,
    code: log,
    next_attempt_at: log,
    created_at: log,
    updated_at: log,
  },
  'connect.webhook_attempt': {
    tenant_id: log,
    id: log,
    delivery_id: log,
    number: log,
    http_status: log,
    duration_ms: log,
    code: log,
    created_at: log,
  },
  'connect.agent_settings': {
    ...key,
    enabled: internal,
    proposal_days: internal,
    second_person: internal,
    keep_proposals_days: internal,
    ...times,
    updated_by: internal,
  },
  'connect.agent_tool': {
    ...key,
    tool: internal,
    personal: internal,
    ...times,
    updated_by: internal,
  },
  'connect.agent_client': {
    ...key,
    name: internal,
    redirect_uris: internal,
    calls_per_hour: internal,
    removed_at: internal,
    ...times,
    ...actors,
  },
  'connect.agent_connection': {
    ...key,
    agent_client_id: internal,
    membership_id: internal,
    tools: internal,
    ceiling: internal,
    last_used_at: internal,
    expires_at: internal,
    created_at: internal,
    revoked_at: internal,
    revoke_reason: internal,
  },
  'connect.agent_code': {
    tenant_id: token,
    id: token,
    connection_id: token,
    code_hash: token,
    challenge: token,
    redirect_uri: token,
    used_at: token,
    expires_at: token,
    created_at: token,
  },
  'connect.agent_token': {
    tenant_id: token,
    id: token,
    connection_id: token,
    kind: token,
    token_hash: token,
    used_at: token,
    expires_at: token,
    created_at: token,
  },
  'connect.agent_call': {
    ...key,
    connection_id: internal,
    tool: internal,
    status: internal,
    record_ids: internal,
    created_at: internal,
  },
  // An agent's draft for its member (migration 0222): its words may be
  // about anyone the member works with, so they count as personal.
  'connect.agent_draft': {
    ...key,
    connection_id: internal,
    membership_id: internal,
    kind: internal,
    title: personal,
    body: personal,
    record_id: internal,
    state: internal,
    settled_at: internal,
    created_at: internal,
  },
  // A change an agent proposed (migration 0441): the values and the words
  // are a record's own, so they count as personal whatever the record is.
  'connect.agent_proposal': {
    tenant_id: proposed,
    id: proposed,
    connection_id: proposed,
    membership_id: proposed,
    tool: proposed,
    record_id: proposed,
    subject_party_id: proposed,
    label: proposedWords,
    path: proposed,
    params: proposed,
    change: proposedWords,
    was: proposedWords,
    becomes: proposedWords,
    // Not `reason`, which the logs keep for the code of a refusal.
    agent_reason: proposedWords,
    state: proposed,
    note: proposedWords,
    settled_by: proposed,
    settled_at: proposed,
    expires_at: proposed,
    created_at: proposed,
  },
} satisfies ClassificationRegistry;

export const connectSubjects: SubjectPathRegistry = {
  'connect.agent_proposal': { kind: 'party', column: 'subject_party_id' },
  'connect.agent_draft': {
    kind: 'none',
    reason:
      "An agent's words for the member it acts for, about their work: like a note, it is about others, and its member reads it in the console.",
  },
};

const administration: ProcessingEntry = {
  purpose: 'tenant_administration',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: [],
  dataCategories: [],
};

export const connectProcessing: ProcessingRegistry<typeof connect> = {
  'connect.api_client': administration,
  'connect.api_client_secret': administration,
  'connect.api_token': administration,
  'connect.webhook': administration,
  'connect.webhook_delivery': administration,
  'connect.webhook_attempt': administration,
  'connect.agent_settings': administration,
  'connect.agent_tool': administration,
  'connect.agent_client': administration,
  'connect.agent_connection': administration,
  'connect.agent_code': administration,
  'connect.agent_token': administration,
  'connect.agent_call': administration,
  'connect.agent_draft': {
    purpose: 'grant_applications',
    legalBasis: 'contract',
    processors: ['hosting', 'backup'],
    dataSubjects: ['applicant', 'staff_member'],
    dataCategories: ['other'],
  },
  'connect.agent_proposal': {
    purpose: 'tenant_administration',
    legalBasis: 'legitimate_interests',
    processors: ['hosting', 'backup'],
    dataSubjects: ['applicant', 'applicant_contact', 'staff_member'],
    dataCategories: ['identity', 'contact', 'other'],
  },
};
