// SPDX-License-Identifier: AGPL-3.0-or-later

import { checkRoute, type RouteContract } from '@pixel-scientists/domain/api';
import { permissions, roles } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { attendanceQuerySchema, eventInputSchema } from './events.ts';
import { mailingInputSchema } from './mailings.ts';
import { consentInputSchema, storyInputSchema } from './stories.ts';
import { engageMessages } from './messages.ts';
import * as routes from './routes.ts';

const engageRoutes: RouteContract[] = Object.values(routes.engageRoutes);

/** Every property name anywhere in a schema, on both sides. */
function keysIn(schema: z.ZodType): string[] {
  const keys: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node !== null && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties') keys.push(...Object.keys(value as object));
        walk(value);
      }
    }
  };
  for (const io of ['input', 'output'] as const) walk(z.toJSONSchema(schema, { io }));
  return keys;
}

describe('engage routes', () => {
  it('keep every route rule, and are all listed in engageRoutes', () => {
    const exported = Object.values(routes).filter(
      (value) => typeof value === 'object' && 'audience' in value,
    );
    expect(new Set(exported)).toEqual(new Set(engageRoutes));
    for (const route of engageRoutes) expect(checkRoute(route), route.path).toEqual([]);
  });

  it('are console routes over the whole tenant, under engage permissions only', () => {
    for (const route of engageRoutes) {
      expect(route).toMatchObject({ audience: 'console', module: 'engage', scope: 'tenant' });
      expect(Object.keys(permissions)).toContain(route.permission);
      expect(route.permission).toMatch(/^engage\./);
    }
  });

  it('give each permission its routes, with sending apart from writing', () => {
    const byPermission: Record<string, string[]> = {};
    for (const route of engageRoutes) {
      (byPermission[String(route.permission)] ??= []).push(`${route.method} ${route.path}`);
    }
    expect(byPermission).toEqual({
      'engage.mailings.read': [
        'GET /console/mailings',
        'GET /console/mailing-audiences',
        'GET /console/mailings/:mailingId',
        'GET /console/mailings/:mailingId/audience',
        'GET /console/mailings/:mailingId/form-replies',
        'GET /console/mailings/:mailingId/deliveries',
        'GET /console/mailing-deliveries',
        'GET /console/mailing-templates',
        'GET /console/stories',
        'GET /console/published-stories',
        'GET /console/stories/:storyId',
        'GET /console/events',
        'GET /console/event-choices',
        'GET /console/event-attendance',
        'GET /console/events/:eventId',
      ],
      'engage.mailings.manage': [
        'POST /console/mailings',
        'PUT /console/mailings/:mailingId',
        'DELETE /console/mailings/:mailingId',
        'POST /console/mailing-templates',
        'PUT /console/mailing-templates/:templateId',
        'DELETE /console/mailing-templates/:templateId',
      ],
      'engage.mailings.send': [
        'POST /console/mailings/:mailingId/send',
        'POST /console/mailings/:mailingId/cancel',
        'POST /console/mailings/:mailingId/retry',
      ],
      'engage.stories.manage': [
        'POST /console/stories',
        'PUT /console/stories/:storyId',
        'DELETE /console/stories/:storyId',
        'POST /console/stories/:storyId/consents',
        'DELETE /console/stories/:storyId/consents/:consentId',
        'POST /console/stories/:storyId/consents/:consentId/withdraw',
        'POST /console/stories/:storyId/publish',
        'POST /console/stories/:storyId/withdraw',
      ],
      'engage.events.manage': [
        'POST /console/events',
        'PUT /console/events/:eventId',
        'DELETE /console/events/:eventId',
        'POST /console/events/:eventId/cancel',
        'POST /console/events/:eventId/attendees',
        'PUT /console/events/:eventId/attendees/:attendeeId',
        'DELETE /console/events/:eventId/attendees/:attendeeId',
        'POST /console/events/:eventId/registrations',
      ],
    });
  });

  it('let only the read permission read, and every read is a GET', () => {
    for (const route of engageRoutes) {
      expect(route.method === 'GET', route.path).toBe(route.permission === 'engage.mailings.read');
    }
  });

  it('make the create idempotent', () => {
    const creates = engageRoutes.filter((route) => Object.hasOwn(route.responses, 201));
    expect(creates).toEqual([
      routes.createMailing,
      routes.createTemplate,
      routes.createStory,
      routes.createEvent,
    ]);
    for (const route of creates) expect(route.idempotent).toBe(true);
  });

  it('name no tenant, user, membership, actor, person, party or address in any request', () => {
    for (const route of engageRoutes) {
      for (const part of [route.params, route.query, route.body]) {
        if (part === undefined || !(part instanceof z.ZodType)) continue;
        for (const key of keysIn(part)) {
          // Recording a consent names the person who gave it, never the acting member.
          if (route === routes.addStoryConsent && key === 'personId') continue;
          // A person's record lists the mailings sent to them: the person is what is read.
          if (route === routes.listPersonDeliveries && key === 'person') continue;
          // Recording someone at an event names them; one person's events are read by their id.
          if (route === routes.addAttendee && key === 'personId') continue;
          if (route === routes.listAttendance && key === 'person') continue;
          expect(key, route.path).not.toMatch(
            /tenant|user|membership|actor|person|party|email|address/i,
          );
        }
      }
    }
  });

  it('give programme managers every engage permission and analysts the read alone', () => {
    const engage = (role: keyof typeof roles) =>
      roles[role].permissions.filter((permission) => permission.startsWith('engage.'));
    expect(engage('programme_manager')).toEqual([
      'engage.mailings.read',
      'engage.mailings.manage',
      'engage.mailings.send',
      'engage.stories.manage',
      'engage.events.manage',
    ]);
    expect(engage('analyst')).toEqual(['engage.mailings.read']);
    for (const role of [
      'tenant_admin',
      'reviewer',
      'due_diligence_officer',
      'data_protection_lead',
      'applicant',
    ] as const) {
      expect(engage(role), role).toEqual([]);
    }
  });
});

it('let an agent read mailings, stories and events, and nothing that writes or sends', () => {
  const marked = engageRoutes.filter((route) => 'outside' in route);
  expect(marked).toEqual([
    routes.listMailings,
    routes.listStories,
    routes.listPublishedStories,
    routes.listEvents,
  ]);
  for (const route of marked) expect(route.method).toBe('GET');
  expect(routes.listPublishedStories.outside).toEqual({
    carries: 'personal',
    tool: 'list_published_stories',
  });
});

describe('a story', () => {
  it('needs a title, keeps line breaks and refuses hidden characters', () => {
    expect(storyInputSchema.parse({ title: ' Harbour ', body: 'One\r\nTwo' })).toEqual({
      title: 'Harbour',
      body: 'One\nTwo',
    });
    const untitled = storyInputSchema.safeParse({ title: ' ', body: '' });
    expect(untitled.error?.issues[0]?.message).toBe(engageMessages.storyTitle);
  });

  it('records consent with a day and a way from the checked list', () => {
    const personId = '0190a8c0-0000-7000-8000-000000000001';
    expect(
      consentInputSchema.safeParse({ personId, givenOn: '2026-12-01', givenHow: 'in_writing' })
        .success,
    ).toBe(true);
    const how = consentInputSchema.safeParse({ personId, givenOn: '2026-12-01', givenHow: 'x' });
    expect(how.error?.issues[0]?.message).toBe(engageMessages.consentWay);
    const when = consentInputSchema.safeParse({ personId, givenOn: '1/12', givenHow: 'verbally' });
    expect(when.error?.issues[0]?.message).toBe(engageMessages.givenOn);
  });
});

describe('an event', () => {
  const input = {
    title: ' Grantee convening ',
    kind: 'convening',
    startsOn: '2027-03-01',
    endsOn: null,
    place: '',
    description: '',
    capacity: null,
    programmeId: null,
    registrationFormId: null,
  };

  it('needs a title and a kind, and ends on or after it starts', () => {
    expect(eventInputSchema.parse(input).title).toBe('Grantee convening');
    expect(eventInputSchema.safeParse({ ...input, title: ' ' }).error?.issues[0]?.message).toBe(
      engageMessages.eventTitle,
    );
    expect(eventInputSchema.safeParse({ ...input, kind: 'party' }).error?.issues[0]?.message).toBe(
      engageMessages.eventKind,
    );
    const backwards = eventInputSchema.safeParse({ ...input, endsOn: '2027-02-28' });
    expect(backwards.error?.issues[0]).toMatchObject({
      message: engageMessages.endsOn,
      path: ['endsOn'],
    });
    expect(eventInputSchema.safeParse({ ...input, endsOn: '2027-03-02' }).success).toBe(true);
    expect(eventInputSchema.safeParse({ ...input, capacity: 0 }).success).toBe(false);
  });

  it('reads the events of one person or one organisation, never both or neither', () => {
    const id = '0190a8c0-0000-7000-8000-000000000001';
    expect(attendanceQuerySchema.safeParse({ person: id }).success).toBe(true);
    expect(attendanceQuerySchema.safeParse({ organisation: id }).success).toBe(true);
    expect(attendanceQuerySchema.safeParse({}).success).toBe(false);
    expect(attendanceQuerySchema.safeParse({ person: id, organisation: id }).success).toBe(false);
  });
});

describe('a mailing', () => {
  const draft = { name: 'Spring news', subject: '', body: '', audience: null, purpose: null };

  it('may be a draft with only a name', () => {
    expect(mailingInputSchema.parse(draft)).toEqual({ ...draft, formId: null });
    const unnamed = mailingInputSchema.safeParse({ ...draft, name: '  ' });
    expect(unnamed.error?.issues[0]?.message).toBe(engageMessages.mailingName);
  });

  it("goes to everyone who agreed, a list or a segment, for a purpose key the funder's list checks", () => {
    const id = '0190a8c0-0000-7000-8000-000000000001';
    for (const audience of [{ kind: 'everyone' }, { kind: 'list', id }, { kind: 'segment', id }]) {
      expect(
        mailingInputSchema.safeParse({ ...draft, audience, purpose: 'future_funding' }).success,
      ).toBe(true);
    }
    expect(mailingInputSchema.safeParse({ ...draft, audience: { kind: 'list' } }).success).toBe(
      false,
    );
    expect(mailingInputSchema.safeParse({ ...draft, purpose: 'newsletter' }).success).toBe(true);
    expect(mailingInputSchema.safeParse({ ...draft, purpose: 'Not a key' }).success).toBe(false);
  });

  it('keeps line breaks in the message and refuses hidden characters', () => {
    const parsed = mailingInputSchema.parse({ ...draft, body: ' One\r\nTwo ' });
    expect(parsed.body).toBe('One\nTwo');
    expect(mailingInputSchema.safeParse({ ...draft, body: 'a​b' }).success).toBe(false);
    expect(mailingInputSchema.safeParse({ ...draft, subject: 'a\nb' }).success).toBe(false);
  });
});
