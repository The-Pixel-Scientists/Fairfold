// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables community votes use (migration 0416), as staff and the worker
// may read them. No column here says how anybody voted, and `key_hash`,
// `links_sent` and `link_sent_at` are the worker's alone. Inserts take
// `tenant_id` from `app.current_tenant_id()`, never from a value.

import type { Outcome, VoteKind, VoterRoute } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

export type VoteStatus = 'draft' | 'set' | 'counted' | 'confirmed' | 'published' | 'cancelled';
export type LinkState = 'none' | 'waiting' | 'sent' | 'failed';

export type VoteTables = {
  'grants.vote': {
    id: Generated<string>;
    tenant_id: string;
    round_id: string;
    title: string;
    introduction: string;
    eligibility: string;
    kind: VoteKind;
    max_choices: number | null;
    /** A bigint, which the driver reads as text. */
    budget_minor: string | null;
    opens_at: Date;
    closes_at: Date;
    timezone: string;
    sign_up: boolean;
    postcode_areas: string[];
    keep_voters_days: number;
    status: Generated<VoteStatus>;
    outcome_note: Generated<string>;
    reminded_at: Generated<Date | null>;
    created_by: string;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'grants.vote_option': {
    id: Generated<string>;
    tenant_id: string;
    vote_id: string;
    application_id: string;
    position: number;
    title: string;
    summary: string;
    cost_minor: string | null;
    agreed: boolean;
    goes_forward: Generated<boolean | null>;
    outcome_reason: Generated<string>;
    created_by: string;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'grants.vote_voter': {
    id: Generated<string>;
    tenant_id: string;
    vote_id: string;
    route: VoterRoute;
    email: string | null;
    email_key: string | null;
    name: Generated<string>;
    batch: Generated<string>;
    key_hash: Buffer | null;
    link_state: Generated<LinkState>;
    links_sent: Generated<number>;
    link_sent_at: Generated<Date | null>;
    removed: Generated<boolean>;
    created_at: Generated<Date>;
    created_by: string | null;
  };
  'grants.vote_mark': { id: string; vote_id: string; voter_id: string };
  'grants.vote_ballot': { id: string; vote_id: string; choices: string[] };
  'grants.vote_day': { vote_id: string; day: string; ballots: number };
  'grants.vote_count': {
    id: Generated<string>;
    tenant_id: string;
    vote_id: string;
    number: number;
    voters: number;
    marks: number;
    ballots: number;
    audited: number;
    results: unknown;
    digest: Buffer;
    counted_at: Generated<Date>;
    counted_by: string;
  };
  'grants.round': {
    id: string;
    programme_id: string;
    title: string;
    timezone: string;
    currency: string;
    status: string;
  };
  'grants.programme': { id: string; title: string };
  'grants.stage': { id: string; name: string };
  'grants.application': {
    id: string;
    round_id: string;
    status: string;
    stage_id: string;
    applicant_person_id: string;
    organisation_id: string | null;
    submitted_at: Date;
  };
  'grants.decision': {
    id: string;
    application_id: string;
    outcome: Outcome;
    released_at: Date | null;
  };
  'app.audit_event': { action: string; entity_id: string };
  'app.tenant': { id: string; slug: string; name: string };
};

export const voteDb = (tx: Tx) => tx.$extendTables<VoteTables>();
export type VoteDb = ReturnType<typeof voteDb>;

export interface VoteRecord {
  readonly id: string;
  readonly round_id: string;
  readonly title: string;
  readonly introduction: string;
  readonly eligibility: string;
  readonly kind: VoteKind;
  readonly max_choices: number | null;
  readonly budget_minor: string | null;
  readonly opens_at: Date;
  readonly closes_at: Date;
  readonly timezone: string;
  readonly sign_up: boolean;
  readonly postcode_areas: string[];
  readonly keep_voters_days: number;
  readonly status: VoteStatus;
  readonly outcome_note: string;
  readonly reminded_at: Date | null;
  readonly updated_by: string;
  readonly updated_at: Date;
}
