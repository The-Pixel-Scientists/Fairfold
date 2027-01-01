// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkRoute, type RouteContract } from '@pixel-scientists/domain/api';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  sendMessageInputSchema,
  sendStaffMessageInputSchema,
  startApplicantConversationInputSchema,
  startStaffConversationInputSchema,
} from './conversations.ts';
import * as dropped from './dropped.ts';
import * as messages from './routes.ts';

const routes = Object.values(messages.messageRoutes);
const ID = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';

describe('message routes', () => {
  it('keep every route rule and are all listed in messageRoutes', () => {
    for (const route of routes) expect(checkRoute(route), route.path).toEqual([]);
    const exported = Object.values({ ...messages, ...dropped }).filter(
      (value) => typeof value === 'object' && 'audience' in value,
    );
    expect(new Set(exported)).toEqual(new Set(routes));
  });

  it("let a person reach conversations on applications they work on, staff a submission's, and list those waiting", () => {
    const mine = '/portal/applications/:applicationId/conversations';
    const theirs = '/console/submissions/:submissionId/conversations';
    expect(routes.map((route) => `${route.method} ${route.path}`)).toEqual([
      `GET ${mine}`,
      `POST ${mine}`,
      `GET ${mine}/:conversationId`,
      `POST ${mine}/:conversationId/messages`,
      `POST ${mine}/:conversationId/read`,
      `GET ${mine}/:conversationId/files/:fileId`,
      `GET ${theirs}`,
      `POST ${theirs}`,
      `GET ${theirs}/:conversationId`,
      `POST ${theirs}/:conversationId/messages`,
      `POST ${theirs}/:conversationId/read`,
      `GET ${theirs}/:conversationId/files/:fileId`,
      `PUT ${theirs}/:conversationId/emails/:emailId`,
      'POST /console/submissions/:submissionId/read-email-files',
      `POST ${theirs}/:conversationId/email-files`,
      'POST /console/submissions/:submissionId/email-files',
      'GET /console/waiting-conversations',
    ]);
    for (const route of routes) {
      expect(route, route.path).toMatchObject(
        route.audience === 'portal'
          ? { module: 'grants', permission: 'grants.applications.apply', scope: 'own_application' }
          : {
              audience: 'console',
              module: 'grants',
              // Reading what was said takes one permission, and saying something another.
              permission:
                route.method === 'GET' || route.path.endsWith('/read')
                  ? 'grants.applications.read'
                  : 'grants.applications.message',
              scope: 'tenant',
            },
      );
    }
  });

  it('start and send idempotently, and mark read with no body or answer', () => {
    for (const route of [
      messages.startApplicantConversation,
      messages.sendApplicantMessage,
      messages.startStaffConversation,
      messages.sendStaffMessage,
    ]) {
      expect(route.idempotent, route.path).toBe(true);
    }
    for (const route of [
      messages.markApplicantConversationRead,
      messages.markStaffConversationRead,
    ]) {
      expect(route).not.toHaveProperty('body');
      expect(route.responses).toEqual({ 204: null });
    }
  });

  it('take no side and no author: they come from the audience and the session', () => {
    const inputs = [
      [sendMessageInputSchema, { body: 'Hi' }],
      [startApplicantConversationInputSchema, { subject: 'A date', body: 'Hi' }],
      [sendStaffMessageInputSchema, { body: 'Hi', wordsInEmail: true }],
      [
        startStaffConversationInputSchema,
        { subject: 'A date', personId: null, body: 'Hi', wordsInEmail: false },
      ],
    ] as const;
    for (const [schema, input] of inputs) {
      expect(schema.parse({ ...input, body: ' Hi ' })).toEqual(input);
      for (const extra of ['side', 'authorId', 'tenantId', 'threadId', 'applicationId']) {
        expect(schema.safeParse({ ...input, [extra]: ID }).success, extra).toBe(false);
      }
    }
  });

  it("tell the applicant's side nothing of who was emailed, a sender's address or a held email", () => {
    const schemaOf = (route: RouteContract) =>
      JSON.stringify(z.toJSONSchema(route.responses[200] as z.ZodType));
    const theirs = /"(?:emailedTo|fromAddress|held|heldCount|with|people)"/;
    expect(schemaOf(messages.getStaffConversation)).toMatch(theirs);
    expect(schemaOf(messages.getApplicantConversation)).not.toMatch(theirs);
    expect(schemaOf(messages.listApplicantConversations)).not.toMatch(theirs);
  });
});

describe('grants contracts', () => {
  it('give no reviewer route any note or message data', { timeout: 30_000 }, async () => {
    const contracts = await import('../index.ts');
    const all = Object.values<unknown>(contracts).filter(
      (value): value is RouteContract =>
        typeof value === 'object' && value !== null && 'audience' in value && 'path' in value,
    );
    const reviewer = all.filter(
      (route) => route.scope === 'assigned_review' || route.permission === 'grants.reviews.score',
    );
    expect(reviewer.length).toBeGreaterThan(0);
    for (const route of reviewer) {
      expect(route.path, route.path).not.toMatch(/notes|messages|conversations|mention/);
      for (const body of Object.values(route.responses)) {
        if (body === null || 'raw' in body) continue;
        const schema = JSON.stringify(
          z.toJSONSchema(body, { io: 'output', unrepresentable: 'any' }),
        );
        expect(schema, route.path).not.toMatch(/"(?:notes|mentions|unreadCount|authorName)"/);
      }
    }
    const carrying = all.filter((route) =>
      /\/(?:notes|conversations|mentionable-members)/.test(route.path),
    );
    expect(carrying).toHaveLength(17);
    for (const route of carrying) expect(route.scope, route.path).not.toBe('assigned_review');
  });
});
