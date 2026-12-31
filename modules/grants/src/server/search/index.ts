// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants' search providers for the console's search across tools (ADR 0025).
// Staff find a submission by the organisation that made it: the term goes to
// party's organisation search, which matches a name or an identifier, and the
// submissions of the organisations it finds come back newest first under the
// best match. One awarded a grant is found as that grant and not a second time
// as a submission, by the rule the grants register keeps. Each says where it
// stands. Drafts are never found. Row-level security keeps every match in
// the caller's tenant. A hit is an id and a label built from the
// organisation's name and the round's title.

import {
  clipLabel,
  defineSearchProvider,
  searchableFields,
  type SearchFunction,
  type SearchHit,
  type SearchRequest,
} from '@pixel-scientists/domain/platform/search';
import { partySearch } from '@pixel-scientists/party/server';

import { withdrawnOffers } from '../award/status.ts';
import { grantStatuses, outcomes, submissionStatuses } from '../../contracts/index.ts';
import type { ApplicationStatus, Outcome } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { submissionsDb } from '../submissions/tables.ts';

const staff = ['staff'] as const;

export const applicationSearch = defineSearchProvider({
  module: 'grants',
  kind: 'grants.application',
  permission: 'grants.applications.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [
    { id: 'organisation_name', sensitivity: 'internal', audiences: staff },
    { id: 'organisation_identifier', sensitivity: 'internal', audiences: staff },
  ],
  label: 'internal',
});

export const awardSearch = defineSearchProvider({ ...applicationSearch, kind: 'grants.award' });

/** The longest word for where a record stands the response contract allows. */
const DETAIL_MAX = 100;

const STATUSES = Object.keys(submissionStatuses) as [
  keyof typeof submissionStatuses,
  ...(keyof typeof submissionStatuses)[],
];

const organisations = partySearch.find(
  ({ provider }) => provider.kind === 'party.organisation',
)?.search;

type StandingTables = {
  'grants.decision': { application_id: string; outcome: Outcome; amount_minor: string | null };
  'grants.agreement': { application_id: string; state: string };
  'grants.closeout': { application_id: string };
  'grants.application_revision': { application_id: string; closing: string | null };
};

interface Standing {
  readonly status: ApplicationStatus;
  readonly stage: string | null;
  readonly outcome: Outcome | null;
  readonly released: Date | null;
  readonly agreement: string | null;
  readonly closed: boolean;
  readonly takenBack: boolean;
  readonly revising: boolean;
}

/** Where a grant stands, as the grants register has it. */
const grantStanding = ({ closed, takenBack, released, agreement }: Standing): string =>
  grantStatuses[
    closed
      ? 'closed'
      : takenBack
        ? 'withdrawn'
        : released === null
          ? 'to_release'
          : agreement !== null && agreement !== 'accepted'
            ? 'agreement'
            : 'live'
  ];

/** Where a submission stands: withdrawn, back with its applicant, decided, or the stage it is in. */
function submissionStanding({ status, outcome, revising, stage }: Standing): string {
  if (status === 'withdrawn') return submissionStatuses.withdrawn;
  if (revising) return 'With the applicant';
  return outcome === null ? (stage ?? submissionStatuses.submitted) : outcomes[outcome];
}

async function find(tx: Tx, request: SearchRequest, awarded: boolean) {
  if (organisations === undefined) return [];
  const provider = awarded ? awardSearch : applicationSearch;
  if (searchableFields(provider, request.audience).length === 0) return [];
  const found = await organisations(tx)(request);
  if (found.length === 0) return [];
  const rank = new Map(found.map((hit, index) => [hit.id, { index, name: hit.label }]));
  const rows = await submissionsDb(tx)
    .$extendTables<StandingTables>()
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .leftJoin('grants.stage as s', 's.id', 'a.stage_id')
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('grants.decision')
          .select(['outcome', 'amount_minor', 'released_at'])
          .whereRef('application_id', '=', 'a.id')
          .orderBy('recorded_at', 'desc')
          .orderBy('id', 'desc')
          .limit(1)
          .as('d'),
      (join) => join.onTrue(),
    )
    .leftJoin('grants.agreement as g', 'g.application_id', 'a.id')
    .select((eb) => [
      'a.id',
      'a.organisation_id',
      'a.status',
      'r.title',
      'p.title as programme',
      's.name as stage',
      'd.outcome',
      'd.released_at as released',
      'g.state as agreement',
      eb
        .exists(
          eb
            .selectFrom('grants.closeout')
            .select('application_id')
            .whereRef('application_id', '=', 'a.id'),
        )
        .as('closed'),
      eb
        .exists(
          eb
            .selectFrom('grants.application_revision')
            .select('application_id')
            .whereRef('application_id', '=', 'a.id')
            .where('closing', 'is', null),
        )
        .as('revising'),
    ])
    .where((eb) => {
      const isAward = eb.and([
        eb('d.outcome', 'is not distinct from', 'accepted'),
        eb('d.amount_minor', 'is not', null),
        // Withdrawn before its award was released, it is no grant (#1162).
        eb('a.status', '<>', 'withdrawn'),
      ]);
      return awarded ? isAward : eb.not(isAward);
    })
    .where('a.status', 'in', STATUSES)
    .where('a.organisation_id', 'in', [...rank.keys()])
    // Matched by organisation, so never an individual's (#209).
    .$narrowType<{ organisation_id: string }>()
    .orderBy('a.submitted_at', 'desc')
    .orderBy('a.id')
    .limit(request.limit)
    .execute();
  const at = (organisationId: string) => rank.get(organisationId)?.index ?? found.length;
  const takenBack = awarded
    ? await withdrawnOffers(
        tx,
        rows.map((row) => row.id),
      )
    : new Set<string>();
  return rows
    .map((row, order) => ({ row, order }))
    .sort((a, b) => at(a.row.organisation_id) - at(b.row.organisation_id) || a.order - b.order)
    .map(({ row }) => ({
      id: row.id,
      label: clipLabel(
        `${rank.get(row.organisation_id)?.name ?? ''}, ${row.programme}, ${row.title}`,
      ),
      detail: clipLabel(
        (awarded ? grantStanding : submissionStanding)({
          ...row,
          closed: Boolean(row.closed),
          takenBack: takenBack.has(row.id),
          revising: Boolean(row.revising),
        }),
        DETAIL_MAX,
      ),
    }));
}

const applications =
  (tx: Tx): SearchFunction<typeof applicationSearch> =>
  async (request) =>
    (await find(tx, request, false)).map((row): SearchHit<'grants.application'> => ({
      kind: 'grants.application',
      ...row,
      module: 'grants',
    }));

const awards =
  (tx: Tx): SearchFunction<typeof awardSearch> =>
  async (request) =>
    (await find(tx, request, true)).map((row): SearchHit<'grants.award'> => ({
      kind: 'grants.award',
      ...row,
      module: 'grants',
    }));

/** Each provider with the search that runs it in the request's transaction. */
export const grantsSearch = [
  { provider: applicationSearch, search: applications },
  { provider: awardSearch, search: awards },
] as const;
