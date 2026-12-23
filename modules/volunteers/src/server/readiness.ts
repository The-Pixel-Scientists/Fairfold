// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a role asks for against what a person has shown. Something counts
// while it was seen and has not lapsed. This only counts: whether anyone
// moves on is a member's decision, unless the organisation's own stage says
// it stops them (ADR 0076).

import { addDays } from '@pixel-scientists/domain/platform';

import type { EvidenceState, Readiness, RequirementKind } from '../contracts/index.ts';
import { volunteersDb, unique, type Tx } from './context.ts';

export interface EvidenceRow {
  readonly id: string;
  readonly volunteer_id: string;
  readonly requirement_id: string;
  readonly status: string;
  readonly level: string;
  readonly detail: string;
  readonly seen_on: string | null;
  readonly seen_by: string | null;
  readonly expires_on: string | null;
  readonly updated_at: Date;
}

/** Everything recorded for these people, newest first. */
export async function readEvidence(
  tx: Tx,
  volunteerIds: readonly string[],
): Promise<readonly EvidenceRow[]> {
  if (volunteerIds.length === 0) return [];
  return volunteersDb(tx)
    .selectFrom('volunteers.evidence')
    .select((eb) => [
      'id',
      'volunteer_id',
      'requirement_id',
      'status',
      'level',
      'detail',
      eb.cast<string | null>('seen_on', 'text').as('seen_on'),
      'seen_by',
      eb.cast<string | null>('expires_on', 'text').as('expires_on'),
      'updated_at',
    ])
    .where('volunteer_id', 'in', unique(volunteerIds))
    .orderBy((eb) => eb.fn.coalesce('seen_on', eb.cast<string>('created_at', 'date')), 'desc')
    .orderBy('id')
    .execute();
}

/** Whether a piece of evidence counts today, and whether it soon will not. */
export function stateOf(
  row: Pick<EvidenceRow, 'status' | 'expires_on'>,
  today: string,
  remindDays: number,
): EvidenceState {
  if (row.status !== 'seen') return row.status === 'asked' ? 'asked' : 'not_accepted';
  if (row.expires_on === null) return 'good';
  if (row.expires_on < today) return 'lapsed';
  return row.expires_on <= addDays(today, remindDays) ? 'soon' : 'good';
}

export interface Asked {
  readonly role_id: string;
  readonly requirement_id: string;
  readonly name: string;
  readonly kind: string;
  readonly guidance: string;
  readonly quantity: number;
}

/** What each role asks for, in the organisation's order. What it no longer uses is not asked for. */
export async function askedByRoles(tx: Tx, roleIds: readonly string[]): Promise<readonly Asked[]> {
  if (roleIds.length === 0) return [];
  return volunteersDb(tx)
    .selectFrom('volunteers.role_requirement as link')
    .innerJoin('volunteers.requirement as need', 'need.id', 'link.requirement_id')
    .select([
      'link.role_id',
      'link.requirement_id',
      'need.name',
      'need.kind',
      'need.guidance',
      'need.quantity',
    ])
    .where('link.role_id', 'in', unique(roleIds))
    .where('need.archived_at', 'is', null)
    .orderBy('need.position')
    .orderBy('need.id')
    .execute();
}

/** One person's standing against what is asked for. */
export function readinessOf(
  asked: readonly Asked[],
  evidence: readonly Pick<EvidenceRow, 'requirement_id' | 'status' | 'expires_on'>[],
  today: string,
): Readiness[] {
  return asked.map((need) => {
    const good = evidence.filter(
      (row) =>
        row.requirement_id === need.requirement_id &&
        row.status === 'seen' &&
        (row.expires_on === null || row.expires_on >= today),
    );
    // The day it stops being enough: with two needed and three good, the second to lapse.
    const lapses = good
      .flatMap((row) => (row.expires_on === null ? [] : [row.expires_on]))
      .sort()
      .at(good.length - need.quantity);
    return {
      requirementId: need.requirement_id,
      name: need.name,
      kind: need.kind as RequirementKind,
      needed: need.quantity,
      good: good.length,
      met: good.length >= need.quantity,
      lapsesOn: good.length >= need.quantity ? (lapses ?? null) : null,
    };
  });
}

/** How much each person is missing across the roles they are in, by volunteer id. */
export async function missingFor(
  tx: Tx,
  people: readonly { readonly volunteerId: string; readonly roleIds: readonly string[] }[],
  today: string,
): Promise<ReadonlyMap<string, number>> {
  const asked = await askedByRoles(
    tx,
    people.flatMap(({ roleIds }) => roleIds),
  );
  const evidence = await readEvidence(
    tx,
    asked.length === 0 ? [] : people.map(({ volunteerId }) => volunteerId),
  );
  return new Map(
    people.map(({ volunteerId, roleIds }) => {
      const needs = new Map(
        asked
          .filter((need) => roleIds.includes(need.role_id))
          .map((need) => [need.requirement_id, need]),
      );
      const own = evidence.filter((row) => row.volunteer_id === volunteerId);
      const missing = readinessOf([...needs.values()], own, today).filter(({ met }) => !met);
      return [volunteerId, missing.length];
    }),
  );
}
