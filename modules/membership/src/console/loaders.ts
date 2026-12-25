// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to. A paged list's key is its filters as
// JSON, which stay in memory.

import { call } from '@pixel-scientists/domain/api';
import type { Found } from '@pixel-scientists/ui/tool';

import {
  countReviewPool,
  findOrganisationsToJoin,
  getDevelopmentReview,
  getMemberChoices,
  getMemberDevelopment,
  getMemberEvent,
  getMembershipApplication,
  getMembershipCharge,
  getMembershipFigures,
  getMembershipMember,
  getMembershipOverview,
  countMembersToClear,
  getMembershipSettings,
  listDevelopmentReviews,
  listOrganisationContacts,
  listMemberEvents,
  readPartyMembership,
  searchMemberDevelopment,
  searchMembers,
  searchMembershipApplications,
  searchMembershipCharges,
} from '../contracts/index.ts';
import type {
  ApplicationQuery,
  ChargeQuery,
  DevelopmentQuery,
  FiguresQuery,
  MemberEventQuery,
  MemberQuery,
  Party,
  PartyKind,
  ReviewPoolInput,
} from '../contracts/index.ts';
import { nameOf } from './words.ts';

export const loadOverview = () => call(getMembershipOverview, {});

export const loadSettings = () => call(getMembershipSettings, {});

export const countToClear = (years: number) =>
  call(countMembersToClear, { query: { years: String(years) } });

export const loadChoices = () => call(getMemberChoices, {});

export const loadMember = (memberId: string) => call(getMembershipMember, { params: { memberId } });

/** A member with what their page's dialogs offer. */
export async function loadMemberPage(memberId: string) {
  const [member, choices] = await Promise.all([loadMember(memberId), loadChoices()]);
  return { member, choices };
}

export const loadApplication = (applicationId: string) =>
  call(getMembershipApplication, { params: { applicationId } });

export const loadCharge = (chargeId: string) => call(getMembershipCharge, { params: { chargeId } });

export async function loadChargePage(chargeId: string) {
  const [charge, choices] = await Promise.all([loadCharge(chargeId), loadChoices()]);
  return { charge, choices };
}

export const loadEvent = (eventId: string) => call(getMemberEvent, { params: { eventId } });

export async function loadEventForm(eventId: string) {
  const [event, choices] = await Promise.all([loadEvent(eventId), loadChoices()]);
  return { event, choices };
}

/** `key` is the member's id and, after a space, the year asked for. */
export async function loadMemberDevelopment(key: string) {
  const [memberId = '', year = ''] = key.split(' ');
  const [member, development] = await Promise.all([
    loadMember(memberId),
    call(getMemberDevelopment, {
      params: { memberId },
      query: year === '' ? {} : { year: Number(year) },
    }),
  ]);
  return { member, development };
}

export const loadReviews = () => call(listDevelopmentReviews, {});

export const loadReview = (reviewId: string) =>
  call(getDevelopmentReview, { params: { reviewId } });

/** How many members a review's choices would draw from; `key` is the choices as JSON. */
export const loadPool = (key: string) =>
  call(countReviewPool, { body: JSON.parse(key) as ReviewPoolInput });

const after = (cursor: string | undefined) => (cursor === undefined ? {} : { cursor });

export const pageOfMembers = (key: string, cursor?: string) =>
  call(searchMembers, { body: { ...(JSON.parse(key) as MemberQuery), ...after(cursor) } });

export const pageOfApplications = (key: string, cursor?: string) =>
  call(searchMembershipApplications, {
    body: { ...(JSON.parse(key) as ApplicationQuery), ...after(cursor) },
  });

export const pageOfCharges = (key: string, cursor?: string) =>
  call(searchMembershipCharges, {
    body: { ...(JSON.parse(key) as ChargeQuery), ...after(cursor) },
  });

export const pageOfEvents = (key: string, cursor?: string) =>
  call(listMemberEvents, {
    query: { ...(JSON.parse(key) as MemberEventQuery), ...after(cursor) },
  });

export const pageOfDevelopment = (key: string, cursor?: string) =>
  call(searchMemberDevelopment, {
    body: { ...(JSON.parse(key) as DevelopmentQuery), ...after(cursor) },
  });

export const loadFigures = (key: string) =>
  call(getMembershipFigures, { query: JSON.parse(key) as FiguresQuery });

/** `key` is the kind of record and its id, with a space between. */
export function loadParty(key: string) {
  const [kind = '', partyId = ''] = key.split(' ');
  return call(readPartyMembership, { body: { kind: kind as PartyKind, partyId } });
}

/** Organisations in the shared record, by name. */
export async function findOrganisations(words: string): Promise<readonly Found[]> {
  const { organisations } = await call(findOrganisationsToJoin, { body: { words } });
  return organisations.map(({ id, name }) => ({ id, label: name }));
}

/** The people the shared record says are contacts of an organisation. */
export const loadContacts = (organisationId: string) =>
  call(listOrganisationContacts, { params: { organisationId } });

/** Members whose membership is up to date, by name or number, each with whose it is. */
export async function findMembers(words: string): Promise<readonly FoundMember[]> {
  const { items } = await call(searchMembers, { body: { words } });
  return items
    .filter(({ standing }) => standing === 'current' || standing === 'late')
    .map((member) => ({
      id: member.id,
      label: [nameOf(member.party), ...(member.number === null ? [] : [member.number])].join(', '),
      party: member.party,
    }));
}

export interface FoundMember extends Found {
  readonly party: Party;
}
