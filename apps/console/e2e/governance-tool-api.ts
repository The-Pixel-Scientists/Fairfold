// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the Governance tool's specs (governance-api.ts
// is the stub for the data protection screens): a funder with the tool on
// and a member who sets up a group, runs a meeting and writes a delegation
// rule. It keeps what the specs change (one group, one meeting, its
// decisions, its members, the rules and the register of interests). Answers are plain JSON in the shape of the
// contracts in modules/governance/src/contracts.

import type { Page } from '@playwright/test';

import { consoleSession, stubApi } from './auth-api.ts';
import type { Reply, SentRequest } from './auth-api.ts';

const ok = (body: unknown): Reply => ({ status: 200, body });
const created = (body: unknown): Reply => ({ status: 201, body });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const boardId = uuid(1);
export const meetingId = uuid(2);
const proposalId = uuid(60);
const teamId = uuid(3);
const STAMP = '2026-12-01T09:00:00.000Z';

const admin = [
  'governance.records.read',
  'governance.boards.manage',
  'governance.meetings.manage',
  'governance.delegations.manage',
  'governance.interests.read',
  'governance.interests.manage',
  // To choose a person, as the search of the shared record needs.
  'party.records.read',
];

export const personId = uuid(4);
const PERSON_NAME = 'Mary Somerville';

type Row = Record<string, unknown>;

export interface GovernanceStub {
  sent: SentRequest[];
}

/** A funder with no groups or rules yet, which keeps what the member makes. */
export async function stubGovernance(
  page: Page,
  { permissions = admin }: { permissions?: string[] } = {},
): Promise<GovernanceStub> {
  let board: Row | null = null;
  let proposal: Row | null = null;
  let meeting: Row | null = null;
  const decisions: Row[] = [];
  const rules: Row[] = [];
  const members: Row[] = [];
  const interests: Row[] = [];
  const comments = [
    {
      id: uuid(70),
      name: PERSON_NAME,
      staff: false,
      text: 'Do the accounts include the summer appeal?',
      at: STAMP,
    },
  ];

  const meetingRows = () =>
    meeting === null
      ? []
      : [
          {
            id: meetingId,
            boardId,
            title: meeting.title,
            heldOn: meeting.heldOn,
            location: meeting.location,
            status: meeting.status,
            minutesApprovedAt: meeting.minutesApprovedAt,
            decisionCount: decisions.length,
            commentCount: comments.length,
          },
        ];

  const sent = await stubApi(page, {
    'GET /auth/session': ok(consoleSession({ permissions, modules: ['grants', 'governance'] })),
    'GET /console/boards': () => ok({ boards: board === null ? [] : [board] }),
    'POST /console/boards': (body) => {
      board = {
        ...(body as Row),
        id: boardId,
        archivedAt: null,
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      return created(board);
    },
    [`GET /console/boards/${boardId}`]: () => ok(board),
    [`GET /console/boards/${boardId}/meetings`]: () => ok({ meetings: meetingRows() }),
    [`GET /console/boards/${boardId}/decisions`]: () => ok({ decisions }),
    [`GET /console/boards/${boardId}/members`]: () => ok({ members }),
    [`GET /console/boards/${boardId}/proposals`]: () =>
      ok({ today: '2026-12-03', proposals: proposal === null ? [] : [proposal] }),
    'POST /console/board-proposals': (body) => {
      const { title, text, closesOn } = body as Row;
      proposal = {
        id: proposalId,
        title,
        text,
        reading: 'as-first-put',
        closesOn,
        status: 'open',
        answered: 1,
        asked: 3,
        decision: null,
        today: '2026-12-03',
        board: {
          id: boardId,
          name: board?.['name'],
          quorum: 3,
          conflictRule: 'warn',
          archived: false,
        },
        subjects: [{ id: uuid(61), name: 'Harbour Lunch Club' }],
        remindedOn: null,
        people: [
          {
            personId: uuid(62),
            name: 'Mary Somerville',
            choice: 'for',
            answeredAt: '2026-12-03T09:00:00.000Z',
            declaredInterest: true,
            hasAccess: true,
            sits: true,
          },
          {
            personId: uuid(63),
            name: 'Noor Khan',
            choice: null,
            answeredAt: null,
            declaredInterest: false,
            hasAccess: true,
            sits: true,
          },
          {
            personId: uuid(64),
            name: null,
            choice: null,
            answeredAt: null,
            declaredInterest: false,
            hasAccess: false,
            sits: true,
          },
        ],
        comments: [
          {
            id: uuid(65),
            name: 'Mary Somerville',
            staff: false,
            text: 'Is there a break clause?',
            at: '2026-12-03T09:05:00.000Z',
          },
        ],
        createdAt: '2026-12-02T09:00:00.000Z',
        updatedAt: '2026-12-02T09:00:00.000Z',
      };
      return { status: 201, body: proposal };
    },
    [`GET /console/board-proposals/${proposalId}`]: () => ok(proposal),
    [`GET /console/boards/${boardId}/attendance`]: () =>
      ok({ since: '2025-12-01', held: 0, people: [] }),
    'GET /console/terms-ending': ok({ seats: [] }),
    'GET /console/governance-overview': ok({
      today: '2026-12-03',
      upcoming: [],
      unfinished: [],
      unfinishedCount: 0,
      proposals: [],
      meetingsThisYear: 0,
      decisionsThisYear: 0,
      delegationsEnding: [],
    }),
    [`POST /console/boards/${boardId}/members`]: (body) => {
      const member = {
        ...(body as Row),
        id: uuid(80 + members.length),
        boardId,
        personName: PERSON_NAME,
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      members.push(member);
      return created(member);
    },
    'POST /console/party-search': ok({
      audience: 'staff',
      groups: [
        {
          module: 'party',
          results: [{ kind: 'party.person', id: personId, label: PERSON_NAME }],
          more: false,
        },
      ],
    }),
    'GET /console/declared-interests': () => ok({ interests }),
    'POST /console/declared-interests': (body) => {
      const interest = {
        ...(body as Row),
        id: uuid(90 + interests.length),
        personName: PERSON_NAME,
        organisationName: null,
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      interests.unshift(interest);
      return created(interest);
    },
    'POST /console/board-meetings': (body) => {
      const { agenda, ...rest } = body as Row & { agenda: Row[] };
      meeting = {
        ...rest,
        id: meetingId,
        status: 'planned',
        minutes: '',
        minutesApprovedAt: null,
        agenda: agenda.map((item, index) => ({ ...item, id: uuid(20 + index) })),
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      return created(meeting);
    },
    [`GET /console/board-meetings/${meetingId}`]: () => ok(meeting),
    [`GET /console/board-meetings/${meetingId}/comments`]: () => ok({ comments, open: true }),
    [`GET /console/board-meetings/${meetingId}/attendance`]: () =>
      ok({
        people: members.map((member) => ({
          personId: member.personId,
          personName: PERSON_NAME,
          role: member.role,
          status: null,
        })),
        updatedAt: STAMP,
      }),
    [`PUT /console/board-meetings/${meetingId}`]: (body) => {
      const { agenda, ...rest } = body as Row & { agenda: Row[] };
      meeting = {
        ...meeting,
        ...rest,
        agenda: agenda.map((item, index) => ({ ...item, id: uuid(20 + index) })),
      };
      return ok(meeting);
    },
    [`POST /console/board-meetings/${meetingId}/approve-minutes`]: () => {
      meeting = { ...meeting, minutesApprovedAt: STAMP };
      return ok(meeting);
    },
    'POST /console/board-decisions': (body) => {
      const { namedVotes, ...input } = body as Row & { namedVotes: Row[] };
      // The request's own fields, which the answer gives back in other shapes.
      const rest = Object.fromEntries(
        Object.entries(input).filter(
          ([key]) => key !== 'subjectIds' && key !== 'conflictsConfirmed',
        ),
      );
      const decision = {
        ...rest,
        namedVotes: namedVotes.map((vote) => ({
          ...vote,
          personName: PERSON_NAME,
          declaredInterest: false,
        })),
        subjects: [],
        proposed: false,
        id: uuid(40 + decisions.length),
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      decisions.unshift(decision);
      return created(decision);
    },
    'GET /console/delegation-rules': () => ok({ rules }),
    'GET /console/delegation-holders': ok({
      roles: [
        { id: 'tenant_admin', name: 'Administrator', approves: [] },
        { id: 'programme_manager', name: 'Programme manager', approves: ['award', 'variation'] },
      ],
      teams: [{ id: teamId, name: 'Finance team' }],
      boards: [],
    }),
    'POST /console/delegation-rules': (body) => {
      const rule = {
        ...(body as Row),
        id: uuid(60 + rules.length),
        currency: 'GBP',
        holderName: 'Finance team',
        daysLeft: null,
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      rules.push(rule);
      return created(rule);
    },
  });
  return { sent };
}
