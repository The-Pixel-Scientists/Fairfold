// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words a funder can make its own. Fairfold is one tool for many
// funders, so the names of roles, of what an applicant is told about their
// application, of a decision's outcomes and of the organisations that apply
// are shipped as defaults here and never fixed in a page. A tenant stores
// only the words it has replaced (`app.tenant.wording`, migration 0190); a
// key it has not replaced shows its default, so a new default reaches every
// tenant that kept the old one.
//
// Keys are stable ids, never shown. A key is added here with the page that
// uses it; removing one leaves any stored word for it unread. The words a
// tenant sets are configuration, shown to its staff and applicants: they
// must not name a person.

import { z } from 'zod';

import { messages } from './messages.ts';
import { type ModuleId } from './modules.ts';
import { offeredRole, roles, type Role } from './roles.ts';

/** The headings the settings page lists words under, in order, and the tool each belongs to. `platform` is every tool. */
export const wordingGroups = {
  roles: {
    tool: 'platform',
    title: 'Roles',
    hint: 'What you call the people who use Fairfold. A role keeps its permissions whatever it is called.',
  },
  outcomes: {
    tool: 'grants',
    title: 'Decisions',
    hint: 'What your team calls the outcome of an application.',
  },
  statuses: {
    tool: 'grants',
    title: 'What applicants are told',
    hint: 'The status an applicant sees beside their application.',
  },
  applicants: {
    tool: 'grants',
    title: 'Who applies',
    hint: 'How applicants are asked about the organisation they apply for. Write these in lower case, as they appear inside a sentence.',
  },
  awards: {
    tool: 'grants',
    title: 'After the award',
    hint: 'What your team and grantees call the steps after a grant is awarded.',
  },
  kinds: {
    tool: 'grants',
    title: 'Kinds of programme',
    hint: 'What each kind of programme is called, what a prize or a challenge calls an entry it awards, and the stages a new round of each kind starts with. Staff can still rename, add and remove the stages of any round.',
  },
  forms: {
    tool: 'forms',
    title: 'Kinds of form and response',
    hint: 'What your team calls each kind of standalone form, and how far it has got with a response. Application and progress report forms are made in Programmes.',
  },
  grantStatuses: {
    tool: 'grants',
    title: 'Where a grant stands',
    hint: 'The statuses your team gives a grant as it moves from offer to close. Each change is dated and kept.',
  },
  grantRoles: {
    tool: 'grants',
    title: 'Roles on a grant',
    hint: 'What your team calls the people who look after a grant. Who held each role, and when, is kept.',
  },
  reviews: {
    tool: 'grants',
    title: 'Kinds of review',
    hint: 'What your team calls each kind of review a stage can hold. A kind you add yourself on a rubric keeps the name you give it there.',
  },
  risks: {
    tool: 'grants',
    title: 'Kinds of risk',
    hint: 'How your team sorts the risks it records on applications and grants.',
  },
  partners: {
    tool: 'grants',
    title: 'Partner roles',
    hint: 'What your team calls the part each partner organisation or person plays on an application or grant.',
  },
  fellowships: {
    tool: 'grants',
    title: 'Fellowships',
    hint: 'What your team and fellows call the people, reviews and changes in a fellowship.',
  },
  events: {
    tool: 'engage',
    title: 'Events',
    hint: 'What your team calls each kind of event and each step from invitation to the day itself.',
  },
  risk: {
    tool: 'assure',
    title: 'Risk ratings',
    hint: 'What your team calls each risk rating it gives an organisation in due diligence.',
  },
  relationships: {
    tool: 'crm',
    title: 'Kinds of relationship',
    hint: 'What your team calls each kind of link between a person or an organisation and an organisation. Add kinds of your own on any organisation or person record.',
  },
  cases: {
    tool: 'cases',
    title: 'The people you help',
    hint: 'What your team calls the people it helps. Change the kinds of contact, concern and document in the Case Management settings.',
  },
  regulator: {
    tool: 'privacy',
    title: 'The data protection regulator',
    hint: 'Who has to hear of a serious data breach, and where people can complain about how you handled their data. Leave out “the” from its names.',
  },
} as const satisfies Record<string, { tool: ModuleId; title: string; hint: string }>;

export type WordingGroup = keyof typeof wordingGroups;

interface Word {
  readonly group: WordingGroup;
  /** The word shown until a tenant sets its own. */
  readonly default: string;
  /** What the word names, for the settings page, where the default alone does not say. */
  readonly label?: string;
}

/**
 * A word for every role (roles.ts), so a role added there can be renamed
 * with no change here. The Team page says what each role may do.
 */
const roleWords = Object.fromEntries(
  (Object.keys(roles) as Role[]).map((role) => [
    `role.${role}`,
    { group: 'roles', default: roles[role].label },
  ]),
) as { readonly [R in Role as `role.${R}`]: Word };

export const wordingCatalogue = {
  ...roleWords,
  'outcome.accepted': {
    group: 'outcomes',
    label: 'The application is funded',
    default: 'Accepted',
  },
  'outcome.waitlisted': {
    group: 'outcomes',
    label: 'The application may be funded later',
    default: 'Waitlisted',
  },
  'outcome.declined': {
    group: 'outcomes',
    label: 'The application is not funded',
    default: 'Declined',
  },
  'status.in_progress': { group: 'statuses', label: 'Not yet submitted', default: 'In progress' },
  'status.submitted': {
    group: 'statuses',
    label: 'Submitted, still in the first stage',
    default: 'Submitted',
  },
  'status.under_review': {
    group: 'statuses',
    label: 'Past the first stage, no decision released',
    default: 'Under review',
  },
  'status.changes_requested': {
    group: 'statuses',
    label: 'Sent back to the applicant to change and send again',
    default: 'Changes requested',
  },
  'status.awarded': { group: 'statuses', label: 'Funded', default: 'Awarded' },
  'status.closed': { group: 'statuses', label: 'Funded, and the grant closed', default: 'Closed' },
  'status.waitlisted': {
    group: 'statuses',
    label: 'May be funded later',
    default: 'On the waiting list',
  },
  'status.not_funded': { group: 'statuses', label: 'Not funded', default: 'Not funded' },
  'status.withdrawn': {
    group: 'statuses',
    label: 'Withdrawn by the applicant',
    default: 'Withdrawn',
  },
  'award.agreement': {
    group: 'awards',
    label: 'The terms a grantee accepts',
    default: 'Grant agreement',
  },
  'award.conditions': {
    group: 'awards',
    label: 'What must happen before money moves',
    default: 'Conditions',
  },
  'award.variation': {
    group: 'awards',
    label: 'A change to an agreed award',
    default: 'Variation',
  },
  'award.move': {
    group: 'awards',
    label: 'Moving money between payments, keeping the award',
    default: 'Money moved between payments',
  },
  'award.writeback': {
    group: 'awards',
    label: 'Lowering an award by money the grantee will not need',
    default: 'Writeback',
  },
  'award.dates': {
    group: 'awards',
    label: 'Changing when a grant starts and ends, keeping the award',
    default: 'New dates',
  },
  'award.repayment': {
    group: 'awards',
    label: 'Money a grantee pays back',
    default: 'Repayments',
  },
  'award.closeout': {
    group: 'awards',
    label: 'Closing an award at its end',
    default: 'Closeout',
  },
  'award.overview': {
    group: 'awards',
    label: "The grantee's page for an award: what is due and what was sent",
    default: 'Your grant',
  },
  'applicant.organisation': {
    group: 'applicants',
    label: 'One organisation that applies',
    default: 'organisation',
  },
  'applicant.organisations': {
    group: 'applicants',
    label: 'Several of them',
    default: 'organisations',
  },
  'applicant.registration_number': {
    group: 'applicants',
    label: 'The number a register gave it',
    default: 'registration number',
  },
  'kind.grant': {
    group: 'kinds',
    label: 'A programme that funds applications',
    default: 'Grant programme',
  },
  'kind.prize': {
    group: 'kinds',
    label: 'A programme that names winners, judged by a panel',
    default: 'Prize',
  },
  'kind.challenge': {
    group: 'kinds',
    label: 'A programme that moves entrants on or out through its stages',
    default: 'Staged challenge',
  },
  'kind.fellowship': {
    group: 'kinds',
    label: 'A programme that supports people over a set time, hosted by an organisation',
    default: 'Fellowship',
  },
  'relationship.parent_organisation': {
    group: 'relationships',
    label: 'Owns or runs another organisation',
    default: 'Parent organisation',
  },
  'relationship.partner': {
    group: 'relationships',
    label: 'Works in partnership with an organisation',
    default: 'Partner',
  },
  'relationship.alumni': {
    group: 'relationships',
    label: 'Was once part of or funded by an organisation',
    default: 'Alumni',
  },
  'relationship.staff_member': {
    group: 'relationships',
    label: 'Works for an organisation',
    default: 'Staff member',
  },
  'relationship.trustee': {
    group: 'relationships',
    label: "Sits on an organisation's board",
    default: 'Trustee',
  },
  'relationship.ambassador': {
    group: 'relationships',
    label: 'Speaks for an organisation',
    default: 'Ambassador',
  },
  'relationship.network_member': {
    group: 'relationships',
    label: 'Belongs to a network or membership body',
    default: 'Network member',
  },
  'kind.winner': {
    group: 'kinds',
    label: 'What a prize or a challenge tells an entrant it awards',
    default: 'Winner',
  },
  'kind.prize.stage_1': {
    group: 'kinds',
    label: "A prize round's first stage",
    default: 'Entries',
  },
  'kind.prize.stage_2': {
    group: 'kinds',
    label: "A prize round's second stage",
    default: 'Judging',
  },
  'kind.challenge.stage_1': {
    group: 'kinds',
    label: "A challenge round's first stage",
    default: 'Entries',
  },
  'kind.challenge.stage_2': {
    group: 'kinds',
    label: "A challenge round's second stage",
    default: 'First round of judging',
  },
  'kind.challenge.stage_3': {
    group: 'kinds',
    label: "A challenge round's third stage",
    default: 'Final judging',
  },
  'kind.fellowship.stage_1': {
    group: 'kinds',
    label: "A fellowship round's first stage",
    default: 'Applications',
  },
  'kind.fellowship.stage_2': {
    group: 'kinds',
    label: "A fellowship round's second stage",
    default: 'Shortlisting',
  },
  'kind.fellowship.stage_3': {
    group: 'kinds',
    label: "A fellowship round's third stage",
    default: 'Interviews',
  },
  'programme.case': {
    group: 'kinds',
    label: 'The case a programme is approved on, before any round opens',
    default: 'Business case',
  },
  'programme_activity.grant_making': {
    group: 'kinds',
    label: 'A programme that gives grants to others',
    default: 'Grant-making',
  },
  'programme_activity.direct_charitable': {
    group: 'kinds',
    label: "A programme that is your organisation's own charitable work",
    default: 'Direct charitable activity',
  },
  'review.assessment': {
    group: 'reviews',
    label: 'Scoring an application on its merits',
    default: 'Assessment',
  },
  'review.due_diligence': {
    group: 'reviews',
    label: 'Checking the organisation that applied',
    default: 'Due diligence',
  },
  'review.peer_review': {
    group: 'reviews',
    label: 'A review by people outside your team',
    default: 'Peer review',
  },
  'review.committee_readiness': {
    group: 'reviews',
    label: 'Checking an application is ready for a decision',
    default: 'Ready for committee',
  },
  'review.closeout': {
    group: 'reviews',
    label: 'Looking back once the work is done',
    default: 'Closeout',
  },
  'form_kind.feedback': {
    group: 'forms',
    label: 'Feedback on your organisation or a service you fund',
    default: 'Feedback survey',
  },
  'form_kind.survey': {
    group: 'forms',
    label: 'A survey or consultation',
    default: 'Survey or consultation',
  },
  'form_kind.registration': {
    group: 'forms',
    label: 'Signing up, such as for an event',
    default: 'Registration',
  },
  'form_kind.enquiry': {
    group: 'forms',
    label: 'Getting in touch with your team',
    default: 'Enquiry',
  },
  'form_kind.interest': {
    group: 'forms',
    label: 'An outline ahead of a full application',
    default: 'Expression of interest',
  },
  'form_kind.other': {
    group: 'forms',
    label: 'Anything else',
    default: 'Other form',
  },
  'form_follow_up.new': {
    group: 'forms',
    label: 'A response nobody has started on',
    default: 'New',
  },
  'form_follow_up.in_hand': {
    group: 'forms',
    label: 'A response someone is dealing with',
    default: 'In hand',
  },
  'form_follow_up.done': {
    group: 'forms',
    label: 'A response with nothing left to do',
    default: 'Done',
  },
  'grant_status.under_offer': {
    group: 'grantStatuses',
    label: 'Offered, not yet accepted',
    default: 'Under offer',
  },
  'grant_status.awarded': {
    group: 'grantStatuses',
    label: 'Accepted and running',
    default: 'In delivery',
  },
  'grant_status.offer_withdrawn': {
    group: 'grantStatuses',
    label: 'The offer was taken back or turned down',
    default: 'Offer withdrawn',
  },
  'grant_status.completed': {
    group: 'grantStatuses',
    label: 'The work was done and the grant closed',
    default: 'Completed',
  },
  'grant_status.closed_incomplete': {
    group: 'grantStatuses',
    label: 'Closed before the work was done',
    default: 'Closed incomplete',
  },
  'grant_role.case_officer': {
    group: 'grantRoles',
    label: 'Looks after the grant day to day',
    default: 'Case officer',
  },
  'grant_role.lead': { group: 'grantRoles', label: 'Leads on the grant', default: 'Lead' },
  'grant_role.director': {
    group: 'grantRoles',
    label: 'Signs off for the organisation',
    default: 'Director',
  },
  'grant_role.budget_holder': {
    group: 'grantRoles',
    label: 'Holds the budget the grant is paid from',
    default: 'Budget holder',
  },
  'grant_role.finance_contact': {
    group: 'grantRoles',
    label: 'Answers questions about payments',
    default: 'Finance contact',
  },
  'risk_category.delivery': {
    group: 'risks',
    label: 'The work may not happen as planned',
    default: 'Delivery',
  },
  'risk_category.financial': {
    group: 'risks',
    label: 'Money may be lost, wasted or run short',
    default: 'Financial',
  },
  'risk_category.fraud': {
    group: 'risks',
    label: 'Money may be taken or claimed dishonestly',
    default: 'Fraud',
  },
  'risk_category.safeguarding': {
    group: 'risks',
    label: 'People the work reaches may come to harm',
    default: 'Safeguarding',
  },
  'risk_category.reputation': {
    group: 'risks',
    label: 'Trust in your organisation may suffer',
    default: 'Reputation',
  },
  'risk_category.compliance': {
    group: 'risks',
    label: 'A law, regulation or condition may be broken',
    default: 'Legal and compliance',
  },
  'partner_role.joint_applicant': {
    group: 'partners',
    label: 'Applies jointly with the lead organisation',
    default: 'Joint applicant',
  },
  'partner_role.delivery_partner': {
    group: 'partners',
    label: 'Does part of the work',
    default: 'Delivery partner',
  },
  'partner_role.co_funder': {
    group: 'partners',
    label: 'Puts money into the work as well',
    default: 'Co-funder',
  },
  'partner_role.adviser': {
    group: 'partners',
    label: 'Gives advice or expertise',
    default: 'Adviser',
  },
  'partner_role.collaborator': {
    group: 'partners',
    label: 'Works alongside in another way',
    default: 'Collaborator',
  },
  'case.client': {
    group: 'cases',
    label: 'One person your team helps',
    default: 'Client',
  },
  'event_kind.convening': {
    group: 'events',
    label: 'A gathering of grantees, partners or experts',
    default: 'Convening',
  },
  'event_kind.workshop': {
    group: 'events',
    label: 'A hands-on session',
    default: 'Workshop',
  },
  'event_kind.briefing': {
    group: 'events',
    label: 'A talk to share news or plans',
    default: 'Briefing',
  },
  'event_kind.webinar': {
    group: 'events',
    label: 'A session held online',
    default: 'Webinar',
  },
  'event_kind.visit': {
    group: 'events',
    label: 'A visit to funded work',
    default: 'Visit',
  },
  'event_kind.other': {
    group: 'events',
    label: 'Anything else',
    default: 'Other event',
  },
  'attendance.invited': {
    group: 'events',
    label: 'Asked to come, with no answer yet',
    default: 'Invited',
  },
  'attendance.registered': {
    group: 'events',
    label: 'Said they will come',
    default: 'Registered',
  },
  'attendance.attended': {
    group: 'events',
    label: 'Came',
    default: 'Attended',
  },
  'attendance.spoke': {
    group: 'events',
    label: 'Came and spoke or led a session',
    default: 'Spoke',
  },
  'attendance.did_not_attend': {
    group: 'events',
    label: 'Registered but did not come',
    default: 'Did not attend',
  },
  'fellowship.fellow': {
    group: 'fellowships',
    label: 'Someone your organisation has awarded a fellowship',
    default: 'Fellow',
  },
  'fellowship.host': {
    group: 'fellowships',
    label: 'The organisation a fellow works at',
    default: 'Host organisation',
  },
  'fellowship.stipend': {
    group: 'fellowships',
    label: 'The money paid to a fellow in instalments',
    default: 'Stipend',
  },
  'fellowship_role.supervisor': {
    group: 'fellowships',
    label: "Guides the fellow's work day to day",
    default: 'Supervisor',
  },
  'fellowship_role.co_supervisor': {
    group: 'fellowships',
    label: 'Shares the supervision',
    default: 'Second supervisor',
  },
  'fellowship_role.mentor': {
    group: 'fellowships',
    label: 'Supports the fellow from outside their work',
    default: 'Mentor',
  },
  'fellowship_role.host_contact': {
    group: 'fellowships',
    label: 'Speaks for the host organisation',
    default: 'Host contact',
  },
  'fellowship_outcome.on_track': {
    group: 'fellowships',
    label: 'A review that found nothing to change',
    default: 'On track',
  },
  'fellowship_outcome.needs_support': {
    group: 'fellowships',
    label: 'A review that found the fellow needs help',
    default: 'Needs support',
  },
  'fellowship_outcome.concerns': {
    group: 'fellowships',
    label: 'A review that found serious problems',
    default: 'Concerns raised',
  },
  'fellowship_outcome.complete': {
    group: 'fellowships',
    label: 'The review at the end of a fellowship',
    default: 'Finished well',
  },
  'fellowship_reason.agreed_leave': {
    group: 'fellowships',
    label: 'Leave of any sort. Say no more than this here.',
    default: 'Agreed leave',
  },
  'fellowship_reason.more_time': {
    group: 'fellowships',
    label: 'The work needs longer',
    default: 'More time for the work',
  },
  'fellowship_reason.host_change': {
    group: 'fellowships',
    label: 'The fellow moves to another host',
    default: 'Change of host',
  },
  'fellowship_reason.working_pattern': {
    group: 'fellowships',
    label: 'The fellow works more or fewer hours',
    default: 'Change of hours',
  },
  'fellowship_reason.new_role': {
    group: 'fellowships',
    label: 'The fellow takes another post',
    default: 'New role elsewhere',
  },
  'fellowship_reason.other': {
    group: 'fellowships',
    label: 'Anything else',
    default: 'Another reason',
  },
  'risk.low': { group: 'risk', label: 'The lowest rating', default: 'Low risk' },
  'risk.medium': { group: 'risk', label: 'The middle rating', default: 'Medium risk' },
  'risk.high': { group: 'risk', label: 'The highest rating', default: 'High risk' },
  'regulator.short': {
    group: 'regulator',
    label: 'What your team calls it',
    default: 'ICO',
  },
  'regulator.name': {
    group: 'regulator',
    label: 'Its full name, for the people whose data you hold',
    default: 'Information Commissioner’s Office',
  },
  'regulator.complaints': {
    group: 'regulator',
    label: 'The web page where people complain to it, starting https://',
    default: 'https://ico.org.uk/make-a-complaint/',
  },
} as const satisfies Record<string, Word>;

const pageSchema = z.url({ protocol: /^https$/, hostname: z.regexes.domain });

/** The words that are the address of a web page, which a page links to. */
const pageKeys: readonly WordingKey[] = ['regulator.complaints'];

/** Whether a word can stand for `key`: anything readable, or an address where it is one. */
function wordFits(key: WordingKey, word: string): boolean {
  return !pageKeys.includes(key) || pageSchema.safeParse(word).success;
}

/** The kinds of programme a funder runs. Every kind uses the same rounds, stages, reviews, decisions and payments. */
export const programmeKinds = ['grant', 'prize', 'challenge', 'fellowship'] as const;

export type ProgrammeKind = (typeof programmeKinds)[number];

/** The stage words each kind's new rounds start with, in order; a grant programme uses the tenant's default stages. */
const kindStageKeys = {
  grant: [],
  prize: ['kind.prize.stage_1', 'kind.prize.stage_2'],
  challenge: ['kind.challenge.stage_1', 'kind.challenge.stage_2', 'kind.challenge.stage_3'],
  fellowship: ['kind.fellowship.stage_1', 'kind.fellowship.stage_2', 'kind.fellowship.stage_3'],
} as const satisfies Record<ProgrammeKind, readonly WordingKey[]>;

/**
 * The stages a new round of a prize, a challenge or a fellowship starts with, in the
 * tenant's own words where it has set them; none for a grant programme, which
 * starts with the tenant's default stages. Two stages that read the same are
 * kept once.
 */
export function kindStageNames(wording: Wording, kind: ProgrammeKind): string[] {
  const names: string[] = [];
  for (const key of kindStageKeys[kind]) {
    const name = wording[key] ?? wordingCatalogue[key].default;
    if (!names.some((kept) => kept.toLocaleLowerCase('en') === name.toLocaleLowerCase('en'))) {
      names.push(name);
    }
  }
  return names;
}

/** What the word for `key` names, for the settings page; nothing where its default says enough. */
export function wordingLabel(key: WordingKey): string | undefined {
  return wordingCatalogue[key].label;
}

export type WordingKey = keyof typeof wordingCatalogue;

/** The words a funder is shown to change: all but the name of a role nobody is offered yet (roles.ts). */
export function wordOffered(key: WordingKey): boolean {
  const role = key.startsWith('role.') ? key.slice('role.'.length) : null;
  return role === null || offeredRole(role as Role);
}

export const wordingKeys = Object.keys(wordingCatalogue) as [WordingKey, ...WordingKey[]];

export const wordingKeySchema = z.enum(wordingKeys);

/** The longest word or stage name, in characters. The database checks the same bound. */
export const MAX_WORD_LENGTH = 60;

/** The most stages a tenant's new rounds start with: a round's own limit. */
export const MAX_DEFAULT_STAGES = 10;

/**
 * One line a tenant writes for its own pages: trimmed, with something to
 * read, and no control, format or separator character that could hide or
 * reorder text.
 */
export const wordSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_WORD_LENGTH)
  .regex(/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]*$/u, { error: messages.wordHidden })
  .refine((word) => /[\p{L}\p{N}]/u.test(word), { error: messages.wordVisible });

/** A word a tenant uses in place of a default. */
export const wordingEntrySchema = z
  .strictObject({ key: wordingKeySchema, text: wordSchema })
  .refine(({ key, text }) => wordFits(key, text), { path: ['text'], error: messages.wordPage });

export type WordingEntry = z.infer<typeof wordingEntrySchema>;

function once<T>(items: readonly T[], key: (item: T) => string): boolean {
  return new Set(items.map(key)).size === items.length;
}

/**
 * A tenant's own words and default stages, as the settings page sends them
 * whole. A key left out goes back to its default; no stages means new rounds
 * start with the shipped ones.
 */
export const wordingSettingsSchema = z.strictObject({
  words: z
    .array(wordingEntrySchema)
    .max(wordingKeys.length)
    .refine((words) => once(words, (word) => word.key), { error: messages.wordOnce }),
  defaultStages: z
    .array(wordSchema)
    .max(MAX_DEFAULT_STAGES)
    .refine((stages) => once(stages, (stage) => stage.toLocaleLowerCase('en')), {
      error: messages.stageOnce,
    }),
});

export type WordingSettings = z.infer<typeof wordingSettingsSchema>;

/** What the API answers: the stored words the catalogue still has, in catalogue order. */
export const wordingSettingsResponseSchema = z.object({
  words: z.array(z.object({ key: wordingKeySchema, text: z.string() })),
  defaultStages: z.array(z.string()),
  /** When any of the organisation's own settings last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

/** A tenant's own words by key; a key it has not set is absent. */
export type Wording = Readonly<Partial<Record<WordingKey, string>>>;

/** The word for `key`: the tenant's own, or the default. */
export function wordFor(wording: Wording | undefined, key: WordingKey): string {
  return wording?.[key] ?? wordingCatalogue[key].default;
}

/** `word` with its first letter in upper case, for the start of a sentence or a heading. */
export function capitalised(word: string): string {
  const [first = ''] = Array.from(word);
  return first.toLocaleUpperCase('en') + word.slice(first.length);
}

/**
 * The words stored for a tenant, read from `app.tenant.wording`. Anything
 * that is not a word for a key the catalogue has is left out, so a stored
 * value never reaches a page unchecked.
 */
export function readWording(stored: unknown): Wording {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
  const wording: Partial<Record<WordingKey, string>> = {};
  for (const key of wordingKeys) {
    if (!Object.hasOwn(stored, key)) continue;
    const word = wordSchema.safeParse((stored as Record<string, unknown>)[key]);
    if (word.success && wordFits(key, word.data)) wording[key] = word.data;
  }
  return wording;
}

/** The stage names stored for a tenant, read from `app.tenant.default_stages`; none for anything else. */
export function readDefaultStages(stored: unknown): string[] {
  const stages = z.array(wordSchema).max(MAX_DEFAULT_STAGES).safeParse(stored);
  return stages.success ? stages.data : [];
}

/** A tenant's words as a list in catalogue order, as the API and the session send them. */
export function wordingEntries(wording: Wording): WordingEntry[] {
  return wordingKeys.flatMap((key) => {
    const text = wording[key];
    return text === undefined ? [] : [{ key, text }];
  });
}

/** The list form back to words by key. A later entry for a key replaces an earlier one. */
export function wordingOf(entries: readonly WordingEntry[] | undefined): Wording {
  return Object.fromEntries((entries ?? []).map(({ key, text }) => [key, text]));
}
